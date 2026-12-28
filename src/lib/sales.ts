// Ventes au comptant (espèces). Une vente n'est jamais modifiée ni effacée : une annulation est une
// contre-écriture (enregistrement « cancel » de montant négatif) qui garde la trace de qui a autorisé et pourquoi.
import { idsOf } from './userMergePlan';
import { all, get, getMeta, newId, nowIso, save, setMeta, type BaseRecord } from './db';
import { audit, can, checkAuthorizer, currentUser, type User } from './auth';
import { perm } from './permissions';
import { ymd } from './format';
import { addDays as addD, mondayOf } from './period';
import { prefixOf } from './ticketNo';
export { prefixOf, shortNumber } from './ticketNo';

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
  // Paiement (1.6.0). Absent : vente enregistrée avant 1.6.0, considérée comme payée à sa date.
  // « unpaid » : commande prise par le serveur, le client règle ensuite à la caisse.
  payState?: 'unpaid' | 'paid';
  paidAt?: string; paidDate?: string; paidById?: string; paidByName?: string; paidDevice?: string;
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

/** Lettre de l'appareil devant les numéros de ticket (T-245 tablette, P-245 téléphone) : jamais deux tickets identiques, même hors connexion. */
export const deviceCode = () => getMeta<string>('deviceCode', '') || proposeDeviceCode(getMeta<string>('deviceName', ''), usedDeviceCodes(getMeta<string>('deviceId', '')));
/** Ancien code par défaut (avant 1.6.2), gardé pour les tests et les anciens tickets. */
export const defaultDeviceCode = (deviceId: string) => 'C' + (deviceId.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || '1');
export const checkDeviceCode = (s: string) => (/^[A-Z][A-Z0-9]?$/.test(s) ? null : '1 ou 2 caractères en majuscules : une lettre, puis éventuellement une lettre ou un chiffre (ex. T, P, C2).');

interface DeviceInfo extends BaseRecord { name?: string; code?: string; lastSeen?: string }
/** Lettres déjà prises par les AUTRES appareils : celles déclarées dans le cloud, et celles vues sur leurs tickets. */
export function usedDeviceCodes(me: string, devices: Pick<DeviceInfo, 'id' | 'name' | 'code'>[] = all<DeviceInfo>('devices'), sales: Pick<Sale, 'kind' | 'number' | 'device'>[] = all<Sale>('sales')): Map<string, string> {
  const used = new Map<string, string>();
  for (const d of devices) if (d.id !== me && d.code) used.set(d.code.toUpperCase(), d.name || 'un autre appareil');
  const names = new Map(devices.map((d) => [d.id, d.name] as const));
  for (const x of sales) {
    if (x.kind !== 'sale' || !x.device || x.device === me) continue;
    const p = prefixOf(x.number);
    if (p && !used.has(p)) used.set(p, names.get(x.device) || 'un autre appareil');
  }
  return used;
}
/** Type d'appareil deviné (nom donné, sinon écran) : T tablette, P téléphone, C caisse / ordinateur. */
export function guessDeviceLetter(name: string, ua = typeof navigator !== 'undefined' ? navigator.userAgent : '', wide = typeof screen !== 'undefined' ? Math.min(screen.width, screen.height) : 1000): string {
  const n = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/tablette|tablet|ipad|tab\b/.test(n)) return 'T';
  if (/telephone|phone|portable|mobile|smartphone/.test(n)) return 'P';
  if (/caisse|comptoir|ordi|pc\b|mac|laptop/.test(n)) return 'C';
  if (/bar\b|buvette/.test(n)) return 'B';
  if (/cuisine/.test(n)) return 'K';
  const first = n.replace(/[^a-z]/g, '').charAt(0).toUpperCase();
  if (first) return first;
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) return 'T';
  if (/iPhone|Mobile|Android/.test(ua)) return wide >= 600 ? 'T' : 'P';
  return 'C';
}
/** Lettre proposée, différente de celles des autres appareils : la lettre devinée, puis A, B, C…, puis T2, T3… */
export function proposeDeviceCode(name: string, used: Map<string, string> | Set<string>, ua?: string, wide?: number): string {
  const first = guessDeviceLetter(name, ua, wide);
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const tries = [first, ...letters.filter((l) => l !== first), ...[2, 3, 4, 5, 6, 7, 8, 9].map((d) => first + d), ...letters.flatMap((l) => [2, 3, 4, 5, 6, 7, 8, 9].map((d) => l + d))];
  return tries.find((c) => !used.has(c)) ?? first;
}
/** Fixe la lettre de l'appareil à la première vente (elle ne change plus ensuite toute seule). */
export async function ensureDeviceCode(): Promise<string> {
  const saved = getMeta<string>('deviceCode', '');
  if (saved) return saved;
  const c = deviceCode();
  await setMeta('deviceCode', c);
  return c;
}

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
  /** Parmi ces ventes (commandées) : réglées et pas encore réglées. */
  paidCount: number; paidTotal: number; unpaidCount: number; unpaidTotal: number;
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
    paidCount: valid.filter(isPaid).length, paidTotal: valid.filter(isPaid).reduce((a, s) => a + s.total, 0),
    unpaidCount: valid.filter((s) => !isPaid(s)).length, unpaidTotal: valid.filter((s) => !isPaid(s)).reduce((a, s) => a + s.total, 0),
    cancelledCount: cancelled.length, cancelledTotal: cancelled.reduce((a, s) => a + s.total, 0),
    byItem: [...items.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'fr')),
    byType: [...typesM.values()].sort((a, b) => b.total - a.total),
    bySeller: [...sellers.values()].sort((a, b) => b.total - a.total),
    byHour: [...hours.values()].sort((a, b) => a.hour - b.hour),
  };
}

// ---------- Paiement ----------
/** Vente payée ? (les ventes d'avant 1.6.0 n'ont pas de statut : elles sont payées.) */
export const isPaid = (s: Pick<Sale, 'payState'>) => s.payState !== 'unpaid';
/**
 * Jour de caisse (comptable) d'une vente et de son encaissement : TOUJOURS le jour de la commande, même si elle est
 * réglée plus tard (1.6.3). L'heure réelle du paiement (paidAt, paidDate) et la personne qui a encaissé restent notées.
 */
export const cashDateOf = (s: Pick<Sale, 'date'>) => s.date;
/** Encaissée un autre jour que celui de la commande ? */
export const paidLater = (s: Pick<Sale, 'date' | 'paidDate' | 'payState'>) => isPaid(s) && !!s.paidDate && s.paidDate !== s.date;
const frD = (d: string) => d.split('-').reverse().join('/');
/** Encaissement refusé parce que la caisse du jour de la commande est clôturée : l'écran propose de la rouvrir. */
export class ClosedDayError extends Error {
  constructor(public date: string, number: string) {
    super(`La caisse du ${frD(date)} est clôturée. Le ticket ${number} appartient au ${frD(date)} : son encaissement doit être compté dans la caisse du ${frD(date)}, pas dans celle d’aujourd’hui. Rouvrez la caisse du ${frD(date)} (avec un motif) pour l’encaisser, puis clôturez-la de nouveau.`);
  }
}
/** Ventes valides (ni annulations, ni ventes annulées). */
export function validSales(sales: Sale[], cancels = cancelMap(sales)) { return sales.filter((s) => s.kind === 'sale' && !cancels.has(s.id)); }
/** Commandes pas encore réglées (non annulées). */
export const unpaidSales = (sales: Sale[], cancels = cancelMap(sales)) => validSales(sales, cancels).filter((s) => !isPaid(s));
/** Argent encaissé pour les ventes commandées entre deux jours (jour de la commande), ventes annulées exclues. `pool` : toutes les ventes (pour les annulations). */
export function cashedIn(pool: Sale[], from: string, to: string) {
  const list = validSales(pool).filter((s) => isPaid(s) && cashDateOf(s) >= from && cashDateOf(s) <= to);
  return { count: list.length, total: list.reduce((a, s) => a + s.total, 0), list };
}
export type PayFilter = 'all' | 'paid' | 'unpaid';
/**
 * Retrouve un ticket par son numéro : complet (T-000245), court (T-245, T245, t 245) ou seulement le nombre (245,
 * tous appareils : plusieurs ventes possibles). Lecteur de code compris.
 */
export function findByNumber(sales: Sale[], text: string): Sale[] {
  const t = text.trim().toUpperCase().replace(/[\s.]+/g, '');
  if (!t) return [];
  const list = sales.filter((s) => s.kind === 'sale');
  const exact = list.filter((s) => s.number.toUpperCase() === t);
  if (exact.length) return exact;
  const dash = t.lastIndexOf('-');
  const want = dash >= 0 ? { p: t.slice(0, dash).replace(/-/g, ''), n: t.slice(dash + 1) } : null;
  if (want && !(/^\d+$/.test(want.n) && /^[A-Z][A-Z0-9]*$/.test(want.p))) return [];
  if (!want && !/^([A-Z][A-Z0-9]*)?\d+$/.test(t)) return [];
  return list.filter((s) => {
    const p = prefixOf(s.number), n = Number(s.number.slice(s.number.lastIndexOf('-') + 1));
    if (!Number.isFinite(n)) return false;
    if (want) return want.p === p.replace(/-/g, '') && Number(want.n) === n;
    if (/^\d+$/.test(t)) return Number(t) === n;
    const rest = t.startsWith(p) ? t.slice(p.length) : '';
    return /^\d+$/.test(rest) && Number(rest) === n;
  }).sort((a, b) => b.at.localeCompare(a.at));
}

// ---------- Lecture ----------
export const salesOf = (date: string, list = all<Sale>('sales')) => list.filter((s) => s.date === date);
/** La caisse du jour est-elle clôturée ? (clôture : phase « caisse journalière ») */
export const isDayClosed = (date: string) => get<BaseRecord & { status?: string }>('closings', 'cl-' + date)?.status === 'closed';
// ---------- Semaine versée et verrouillée (1.7.5) ----------
/**
 * Une semaine entièrement versée au grand patron est verrouillée comme une caisse clôturée : plus aucune vente,
 * encaissement, achat, dépense, clôture ni versement sur ses 7 jours. Seul le Super Administrateur la rouvre (motif au journal).
 * Enregistrement dans « settings » (synchronisé avec les autres réglages) : id « weeklock-AAAA-MM-JJ » (lundi).
 */
export interface WeekLock extends BaseRecord {
  kind: 'weekLock'; monday: string; status: 'locked' | 'open';
  lockedAt?: string; lockedByName?: string; due?: number; paid?: number;
  /** Bénéfice selon ventes saisies ; depuis la 1.8.8 aussi les écarts de caisse et le bénéfice réel. */
  result?: number; gaps?: number; realResult?: number;
  reopenedAt?: string; reopenedByName?: string; reopenReason?: string; reportSentAt?: string;
  history?: { at: string; byName?: string; action: 'lock' | 'reopen'; detail: string }[];
}
export const weekLockId = (monday: string) => 'weeklock-' + monday;
export const weekLockRecord = (date: string) => get<WeekLock>('settings', weekLockId(mondayOf(date)));
export const weekLockOf = (date: string) => { const l = weekLockRecord(date); return l?.status === 'locked' ? l : undefined; };
const frD2 = (d: string) => d.split('-').reverse().join('/');
export function weekLockedMsg(date: string, what = 'modification') {
  const m = mondayOf(date);
  return `La semaine du ${frD2(m)} au ${frD2(addD(m, 6))} est entièrement versée au grand patron et verrouillée : ${what} impossible. Seul le Super Administrateur peut la rouvrir (page Versements).`;
}
/** Refuse toute modification sur une semaine versée et verrouillée. */
export function assertWeekOpen(date: string | undefined, what?: string) { if (date && weekLockOf(date)) throw new Error(weekLockedMsg(date, what)); }

/** Ventes visibles par la personne : toutes avec le droit « toutes les ventes », sinon les siennes. */
export function visibleSales(u: User | null | undefined, list: Sale[]) {
  if (!u) return [];
  if (can(u, 'sales.all')) return list;
  // Sans « toutes les ventes » : les siennes ; la caissière (droit « Encaisser ») voit aussi les commandes à régler
  // et celles qu'elle a encaissées.
  const mine = idsOf(u), pay = can(u, 'sales.pay');
  const own = new Set(list.filter((s) => s.kind === 'sale' && (mine.includes(s.sellerId ?? '') || (pay && (!isPaid(s) || mine.includes(s.paidById ?? ''))))).map((s) => s.id));
  return list.filter((s) => own.has(s.id) || (s.kind === 'cancel' && own.has(s.cancelOf ?? '')) || mine.includes(s.sellerId ?? ''));
}

// ---------- Écriture ----------
/**
 * Enregistre une vente. `mode` :
 *  - « pay » (par défaut) : le client paie tout de suite (droit « Encaisser une vente ») ;
 *  - « order » : commande prise par le serveur, statut « Non payée », réglée ensuite à la caisse.
 */
export async function createSale(cart: CartLine[], cashGiven?: number | null, mode: 'pay' | 'order' = 'pay'): Promise<Sale> {
  const u = currentUser();
  if (!u || !can(u, perm('sales', 'add'))) throw new Error('Vous n’avez pas le droit d’enregistrer des ventes.');
  if (mode === 'pay' && !can(u, 'sales.pay')) throw new Error('Vous n’avez pas le droit d’encaisser : enregistrez une commande (non payée), le client réglera à la caisse.');
  if (mode === 'order') cashGiven = null;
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
  assertWeekOpen(date, 'nouvelle vente');
  const total = cartTotal(lines);
  if (cashGiven != null && cashGiven > 0 && cashGiven < total) throw new Error('Le montant reçu est inférieur au total.');
  const prefix = await ensureDeviceCode();
  const { number, seq } = nextTicketNumber(prefix, getMeta<number>('ticketSeq:' + prefix, 0), all<Sale>('sales'));
  await setMeta('ticketSeq:' + prefix, seq); // réservé avant l'écriture : un numéro n'est jamais donné deux fois
  const at = nowIso();
  const pay = mode === 'pay'
    ? { payState: 'paid' as const, paidAt: at, paidDate: date, paidById: u!.id, paidByName: u!.fullName, paidDevice: getMeta('deviceId', '') }
    : { payState: 'unpaid' as const };
  const [s] = await save('sales', {
    id: newId(), kind: 'sale', number, date, at, ...pay,
    lines: lines.map((l) => ({ itemId: l.itemId, typeId: l.typeId, name: l.name, typeName: l.typeName, qty: l.qty, unitPrice: l.unitPrice, total: l.qty * l.unitPrice,
      ...(l.defaultPrice != null && l.defaultPrice !== l.unitPrice ? { defaultPrice: l.defaultPrice } : {}) })),
    total, cashGiven: cashGiven && cashGiven > 0 ? cashGiven : undefined,
    ...(changes.length ? { priceChanges: changes } : {}),
    sellerId: u!.id, sellerName: u!.fullName, device: getMeta('deviceId', ''),
  });
  if (mode === 'order') await audit('sale.order', `Commande ${number} enregistrée, non payée (${frAr(total)})`, 'low');
  if (changes.length) {
    const fr = (n: number) => n.toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ');
    await audit('sale.price', `Ticket ${number} : ${changes.map((c) => `${c.name} ${fr(c.from)} → ${fr(c.to)} Ar${c.qty > 1 ? ` (×${c.qty})` : ''}`).join(' ; ')}`, 'medium');
  }
  return s as Sale;
}

const frAr = (n: number) => n.toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ') + ' Ar';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/**
 * Marque une commande « Payée » (espèces) : montant reçu facultatif, monnaie rendue calculée.
 * L'argent compte dans la caisse du jour de la COMMANDE (date du mouvement). Une vente déjà payée ou annulée est refusée :
 * jamais de double encaissement (entre appareils, la synchronisation garde un seul paiement).
 */
export async function markPaid(saleId: string, cashGiven?: number | null): Promise<Sale> {
  const u = currentUser();
  if (!u || !can(u, 'sales.pay')) throw new Error('Vous n’avez pas le droit d’encaisser une vente.');
  const s = get<Sale>('sales', saleId);
  if (!s || s.kind !== 'sale') throw new Error('Vente introuvable.');
  if (cancelMap(all<Sale>('sales')).has(s.id)) throw new Error(`Le ticket ${s.number} est annulé : il ne peut pas être encaissé.`);
  if (isPaid(s)) throw new Error(`Le ticket ${s.number} est déjà payé${s.paidAt ? ` (encaissé à ${hhmm(s.paidAt)}${s.paidByName ? ' par ' + s.paidByName : ''})` : ''}.`);
  const today = ymd();
  // L'encaissement appartient au jour de la commande : jamais glissé en silence dans la caisse d'aujourd'hui.
  assertWeekOpen(s.date, 'encaissement'); assertWeekOpen(today, 'encaissement');
  if (isDayClosed(s.date)) throw new ClosedDayError(s.date, s.number);
  if (cashGiven != null && cashGiven > 0 && cashGiven < s.total) throw new Error('Le montant reçu est inférieur au total.');
  const given = cashGiven && cashGiven > 0 ? cashGiven : undefined;
  const at = nowIso();
  const [r] = await save('sales', { id: s.id, payState: 'paid', paidAt: at, paidDate: today, paidById: u.id, paidByName: u.fullName, paidDevice: getMeta('deviceId', ''), cashGiven: given } as Partial<Sale>);
  await audit('sale.pay', `Ticket ${s.number} encaissé : ${frAr(s.total)}${given ? ` · reçu ${frAr(given)} · rendu ${frAr(given - s.total)}` : ''}${s.date !== today ? ` (commande du ${frD(s.date)} : compté dans la caisse du ${frD(s.date)})` : ''}`, 'medium');
  return r as Sale;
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
  // Une commande non payée n'a pas touché la caisse : elle peut être annulée même si son jour est clôturé.
  assertWeekOpen(s.date, 'annulation de vente'); if (isPaid(s)) assertWeekOpen(cashDateOf(s), 'annulation de vente');
  if (isPaid(s) && isDayClosed(cashDateOf(s))) throw new Error('La caisse de ce jour est clôturée : elle doit d’abord être rouverte par un responsable.');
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
  await audit('sale.cancel', `${isPaid(s) ? 'Ticket' : 'Commande non payée'} ${s.number} annulé${isPaid(s) ? '' : 'e'} (${s.total} Ar) · motif : ${why} · autorisé par ${by.fullName}`, 'high');
}

/**
 * Mise à jour 1.6.3 : les ventes encaissées un autre jour que leur commande sont désormais comptées au jour de la
 * commande (le calcul se refait tout seul). Rien n'est supprimé ni modifié : une note par vente est ajoutée au journal,
 * avec un identifiant fixe (une seule note, même si plusieurs appareils font la mise à jour).
 */
export async function noteLatePayments(): Promise<number> {
  const list = validSales(all<Sale>('sales')).filter(paidLater);
  const closings = all<BaseRecord & { date?: string; status?: string; closedAt?: string }>('closings');
  const notes: Record<string, unknown>[] = [];
  for (const s of list) {
    const id = 'audit-rattache-' + s.id;
    if (get('audit', id)) continue;
    const orderCl = closings.find((c) => c.id === 'cl-' + s.date);
    const payCl = closings.find((c) => c.id === 'cl-' + s.paidDate);
    const warn = [
      orderCl?.status === 'closed' && (orderCl.closedAt ?? '') < (s.paidAt ?? '') ? `la caisse du ${frD(s.date)} avait été clôturée sans cet encaissement : rouvrez-la pour recompter` : '',
      payCl?.status === 'closed' && (payCl.closedAt ?? '') > (s.paidAt ?? '') ? `la clôture du ${frD(s.paidDate!)} l’avait comptée : son solde théorique a changé` : '',
    ].filter(Boolean);
    notes.push({ id, at: nowIso(), userName: 'RESTO-1 (mise à jour 1.6.3)', action: 'sale.reattach', level: warn.length ? 'high' : 'medium', review: warn.length ? 'todo' : undefined, device: getMeta('deviceId', ''),
      details: `Ticket ${s.number} (${frAr(s.total)}) : commandé le ${frD(s.date)}, encaissé le ${frD(s.paidDate!)}${s.paidAt ? ' à ' + hhmm(s.paidAt) : ''}${s.paidByName ? ' par ' + s.paidByName : ''}. Désormais compté dans la caisse et le chiffre d’affaires du ${frD(s.date)} (règle : date de la commande). Rien n’a été supprimé.${warn.length ? ' À vérifier : ' + warn.join(' ; ') + '.' : ''}` });
  }
  for (let i = 0; i < notes.length; i += 500) await save('audit', notes.slice(i, i + 500) as any);
  return notes.length;
}
