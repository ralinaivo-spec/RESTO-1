// Ventes au comptant (espèces). Une vente n'est jamais modifiée ni effacée : une annulation est une
// contre-écriture (enregistrement « cancel » de montant négatif) qui garde la trace de qui a autorisé et pourquoi.
import { idsOf } from './userMergePlan';
import { all, get, getMeta, newId, nowIso, save, setMeta, type BaseRecord } from './db';
import { audit, can, checkAuthorizer, currentUser, type User } from './auth';
import { perm } from './permissions';
import { ymd } from './format';

/** unitPrice : prix réellement payé. defaultPrice : prix proposé par défaut, gardé seulement s'il a été modifié. */
export interface SaleLine { itemId: string; typeId: string; name: string; typeName: string; qty: number; unitPrice: number; total: number; defaultPrice?: number }
export interface PriceChange { name: string; qty: number; from: number; to: number }
export interface Sale extends BaseRecord {
  kind: 'sale' | 'cancel';
  number: string;          // C1-000245 ; une annulation reprend le numéro de la vente
  date: string;            // jour de caisse (AAAA-MM-JJ)
  at: string;              // date et heure exactes
  lines: SaleLine[];       // négatives pour une annulation
  total: number;           // négatif pour une annulation
  cashGiven?: number;
  sellerId?: string; sellerName?: string; device?: string;
  cancelOf?: string; reason?: string; authorizedById?: string; authorizedByName?: string;
  priceChanges?: PriceChange[];   // prix modifiés à la vente : prix par défaut → prix payé (qui : le vendeur, quand : la vente)
}
export interface CartLine { itemId: string; typeId: string; name: string; typeName: string; unitPrice: number; qty: number; defaultPrice?: number; altPrices?: number[] }

// ---------- Calculs (purs) ----------
export const cartTotal = (lines: { qty: number; unitPrice: number }[]) => lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);

/** Ajoute un menu au panier (ou augmente sa quantité). */
export function addToCart(cart: CartLine[], it: Omit<CartLine, 'qty'>, n = 1): CartLine[] {
  const i = cart.findIndex((l) => l.itemId === it.itemId && l.unitPrice === it.unitPrice);
  if (i < 0) return n > 0 ? [...cart, { ...it, qty: n }] : cart;
  const qty = cart[i].qty + n;
  return qty <= 0 ? cart.filter((_, k) => k !== i) : cart.map((l, k) => (k === i ? { ...l, qty } : l));
}

/** Quantité saisie au clavier : entier de 1 à 999 (0 ou vide : la ligne est retirée, après confirmation à l'écran). */
export function parseQty(txt: string): { qty: number } | { remove: true } | { error: string } {
  const t = txt.replace(/\s/g, '');
  if (t === '' || /^0+$/.test(t)) return { remove: true };
  if (!/^\d+$/.test(t)) return { error: 'Tapez un nombre entier.' };
  const n = Number(t);
  if (n > 999) return { error: '999 au maximum par ligne.' };
  return { qty: n };
}
export function setLineQty(cart: CartLine[], index: number, qty: number): CartLine[] {
  if (!cart[index]) return cart;
  if (qty <= 0) return cart.filter((_, k) => k !== index);
  return cart.map((l, k) => (k === index ? { ...l, qty: Math.min(999, Math.floor(qty)) } : l));
}

/** Change le prix payé d'une ligne du panier (fusionne avec une ligne du même plat au même prix). */
export function setLinePrice(cart: CartLine[], index: number, price: number): CartLine[] {
  const l = cart[index];
  if (!l || !Number.isInteger(price) || price <= 0) return cart;
  const j = cart.findIndex((x, k) => k !== index && x.itemId === l.itemId && x.unitPrice === price);
  if (j >= 0) return cart.map((x, k) => (k === j ? { ...x, qty: x.qty + l.qty } : x)).filter((_, k) => k !== index);
  return cart.map((x, k) => (k === index ? { ...x, unitPrice: price } : x));
}
/** Prix modifiés d'un panier : ceux dont le prix payé diffère du prix par défaut. */
export const priceChangesOf = (lines: CartLine[]): PriceChange[] =>
  lines.filter((l) => l.defaultPrice != null && l.unitPrice !== l.defaultPrice).map((l) => ({ name: l.name, qty: l.qty, from: l.defaultPrice!, to: l.unitPrice }));

/** Code de l'appareil dans les numéros de ticket (C1, C2…). */
export const deviceCode = () => getMeta<string>('deviceCode', '') || defaultDeviceCode(getMeta<string>('deviceId', ''));
export const defaultDeviceCode = (deviceId: string) => 'C' + (deviceId.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || '1');
export const checkDeviceCode = (s: string) => (/^[A-Z][A-Z0-9]{0,3}$/.test(s) ? null : 'De 1 à 4 caractères : une lettre, puis des lettres ou des chiffres (ex. C1, C2, BAR).');

/** Numéro suivant pour ce préfixe : jamais réutilisé, même si le compteur de l'appareil a été perdu. */
export function nextTicketNumber(prefix: string, counter: number, sales: Pick<Sale, 'number' | 'kind'>[]): { number: string; seq: number } {
  let max = counter;
  for (const s of sales) {
    if (s.kind !== 'sale' || !s.number.startsWith(prefix + '-')) continue;
    const n = Number(s.number.slice(prefix.length + 1));
    if (Number.isFinite(n) && n > max) max = n;
  }
  const seq = max + 1;
  return { number: `${prefix}-${String(seq).padStart(6, '0')}`, seq };
}

/** Ventes annulées : id de la vente → contre-écriture. */
export function cancelMap(sales: Sale[]): Map<string, Sale> {
  const m = new Map<string, Sale>();
  for (const s of sales) if (s.kind === 'cancel' && s.cancelOf) m.set(s.cancelOf, s);
  return m;
}

export interface Recap {
  count: number; total: number; average: number; cancelledCount: number; cancelledTotal: number;
  byItem: { name: string; typeName: string; qty: number; total: number }[];
  byType: { name: string; qty: number; total: number }[];
  bySeller: { name: string; count: number; total: number }[];
  byHour: { hour: number; count: number; total: number }[];
}
/** Récapitulatif d'un ensemble de ventes : les ventes annulées sont comptées à part, jamais dans le chiffre. */
export function recap(sales: Sale[]): Recap {
  const cancels = cancelMap(sales);
  const valid = sales.filter((s) => s.kind === 'sale' && !cancels.has(s.id));
  const cancelled = sales.filter((s) => s.kind === 'sale' && cancels.has(s.id));
  const items = new Map<string, Recap['byItem'][number]>();
  const typesM = new Map<string, Recap['byType'][number]>();
  const sellers = new Map<string, Recap['bySeller'][number]>();
  const hours = new Map<number, Recap['byHour'][number]>();
  for (const s of valid) {
    for (const l of s.lines) {
      const k = l.itemId + '|' + l.name;
      const it = items.get(k) ?? { name: l.name, typeName: l.typeName, qty: 0, total: 0 };
      it.qty += l.qty; it.total += l.total; items.set(k, it);
      const t = typesM.get(l.typeName) ?? { name: l.typeName, qty: 0, total: 0 };
      t.qty += l.qty; t.total += l.total; typesM.set(l.typeName, t);
    }
    const sk = s.sellerName || '—';
    const se = sellers.get(sk) ?? { name: sk, count: 0, total: 0 };
    se.count++; se.total += s.total; sellers.set(sk, se);
    const h = new Date(s.at).getHours();
    const hh = hours.get(h) ?? { hour: h, count: 0, total: 0 };
    hh.count++; hh.total += s.total; hours.set(h, hh);
  }
  const total = valid.reduce((a, s) => a + s.total, 0);
  return {
    count: valid.length, total, average: valid.length ? Math.round(total / valid.length) : 0,
    cancelledCount: cancelled.length, cancelledTotal: cancelled.reduce((a, s) => a + s.total, 0),
    byItem: [...items.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'fr')),
    byType: [...typesM.values()].sort((a, b) => b.total - a.total),
    bySeller: [...sellers.values()].sort((a, b) => b.total - a.total),
    byHour: [...hours.values()].sort((a, b) => a.hour - b.hour),
  };
}

// ---------- Lecture ----------
export const salesOf = (date: string, list = all<Sale>('sales')) => list.filter((s) => s.date === date);
/** La caisse du jour est-elle clôturée ? (clôture : phase « caisse journalière ») */
export const isDayClosed = (date: string) => get<BaseRecord & { status?: string }>('closings', 'cl-' + date)?.status === 'closed';
/** Ventes visibles par la personne : toutes avec le droit « toutes les ventes », sinon les siennes. */
export function visibleSales(u: User | null | undefined, list: Sale[]) {
  if (!u) return [];
  return can(u, 'sales.all') ? list : list.filter((s) => idsOf(u).includes(s.sellerId ?? ''));
}

// ---------- Écriture ----------
export async function createSale(cart: CartLine[], cashGiven?: number | null): Promise<Sale> {
  const u = currentUser();
  if (!u || !can(u, perm('sales', 'add'))) throw new Error('Vous n’avez pas le droit d’enregistrer des ventes.');
  const lines = cart.filter((l) => l.qty > 0);
  if (!lines.length) throw new Error('Le panier est vide.');
  for (const l of lines) {
    if (!Number.isInteger(l.qty) || l.qty <= 0 || l.qty > 999) throw new Error(`Quantité invalide pour « ${l.name} ».`);
    if (!Number.isInteger(l.unitPrice) || l.unitPrice <= 0) throw new Error(`Prix invalide pour « ${l.name} ».`);
  }
  const changes = priceChangesOf(lines);
  if (changes.length && !can(u, 'sales.price')) throw new Error('Vous n’avez pas le droit de modifier le prix à la vente.');
  const date = ymd();
  if (isDayClosed(date)) throw new Error('La caisse du jour est clôturée : demandez à un responsable de la rouvrir.');
  const total = cartTotal(lines);
  if (cashGiven != null && cashGiven > 0 && cashGiven < total) throw new Error('Le montant reçu est inférieur au total.');
  const prefix = deviceCode();
  const { number, seq } = nextTicketNumber(prefix, getMeta<number>('ticketSeq:' + prefix, 0), all<Sale>('sales'));
  await setMeta('ticketSeq:' + prefix, seq); // réservé avant l'écriture : un numéro n'est jamais donné deux fois
  const [s] = await save('sales', {
    id: newId(), kind: 'sale', number, date, at: nowIso(),
    lines: lines.map((l) => ({ itemId: l.itemId, typeId: l.typeId, name: l.name, typeName: l.typeName, qty: l.qty, unitPrice: l.unitPrice, total: l.qty * l.unitPrice,
      ...(l.defaultPrice != null && l.defaultPrice !== l.unitPrice ? { defaultPrice: l.defaultPrice } : {}) })),
    total, cashGiven: cashGiven && cashGiven > 0 ? cashGiven : undefined,
    ...(changes.length ? { priceChanges: changes } : {}),
    sellerId: u!.id, sellerName: u!.fullName, device: getMeta('deviceId', ''),
  });
  if (changes.length) {
    const fr = (n: number) => n.toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ');
    await audit('sale.price', `Ticket ${number} : ${changes.map((c) => `${c.name} ${fr(c.from)} → ${fr(c.to)} Ar${c.qty > 1 ? ` (×${c.qty})` : ''}`).join(' ; ')}`, 'medium');
  }
  return s as Sale;
}

/** Peut-on autoriser soi-même une annulation ? */
export const canAuthorizeCancel = (u: User | null | undefined) => can(u ?? undefined, perm('sales', 'validate'));

/**
 * Annule une vente. Sans le droit « Valider les ventes », une personne autorisée (gérante, responsable)
 * saisit son identifiant et son mot de passe sur le même appareil.
 */
export async function cancelSale(saleId: string, reason: string, authorizer?: { username: string; password: string }) {
  const u = currentUser();
  if (!u) throw new Error('Session terminée.');
  const s = get<Sale>('sales', saleId);
  if (!s || s.kind !== 'sale') throw new Error('Vente introuvable.');
  if (cancelMap(all<Sale>('sales')).has(s.id)) throw new Error('Cette vente est déjà annulée.');
  if (!idsOf(u).includes(s.sellerId ?? '') && !can(u, 'sales.all')) throw new Error('Vous ne pouvez annuler que vos propres ventes.');
  const why = reason.replace(/\s+/g, ' ').trim();
  if (why.length < 3) throw new Error('Indiquez le motif de l’annulation.');
  if (isDayClosed(s.date)) throw new Error('La caisse de ce jour est clôturée : elle doit d’abord être rouverte par un responsable.');
  let by: User = u;
  if (!canAuthorizeCancel(u)) {
    if (!authorizer?.username || !authorizer.password) throw new Error('Une personne autorisée doit saisir son identifiant et son mot de passe.');
    const a = await checkAuthorizer(authorizer.username, authorizer.password);
    const ok = !!a && a.id !== u.id && canAuthorizeCancel(a);
    if (!ok) {
      await audit('sale.cancel.refused', `Autorisation refusée pour annuler le ticket ${s.number} (identifiant saisi : ${authorizer.username})`, 'high');
      throw new Error('Autorisation refusée : identifiant, mot de passe ou droit incorrect.');
    }
    by = a!;
  }
  await save('sales', {
    id: newId(), kind: 'cancel', number: s.number, date: s.date, at: nowIso(),
    lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total,
    sellerId: u.id, sellerName: u.fullName, device: getMeta('deviceId', ''),
    cancelOf: s.id, reason: why, authorizedById: by.id, authorizedByName: by.fullName,
  });
  await audit('sale.cancel', `Ticket ${s.number} annulé (${s.total} Ar) · motif : ${why} · autorisé par ${by.fullName}`, 'high');
}
