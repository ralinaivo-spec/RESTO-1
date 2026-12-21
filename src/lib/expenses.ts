// Achats, dépenses et recettes diverses. Chaque opération indique :
//  - son imputation : à quel jour, quelle semaine (lundi → dimanche) ou quel mois elle se rapporte ;
//  - qui l'a payée : la caisse (diminue l'argent à verser) ou le propriétaire (directement).
// Une opération n'est jamais modifiée : on l'annule (contre-écriture) et, si besoin, on en saisit une nouvelle.
import { all, get, getMeta, newId, nowIso, save, setMeta, type BaseRecord } from './db';
import { audit, can, currentUser } from './auth';
import { perm } from './permissions';
import { groupDigits, lineTotal } from './format';
import { addDays, mondayOf, overlap, rangeOf, type Range } from './period';
import { assertWeekOpen, cashDateOf, isDayClosed, isPaid, validSales, type Sale } from './sales';
import { ymd } from './format';

export type Flow = 'expense' | 'income';
export type Imputation = 'day' | 'week' | 'month';
/**
 * Qui a payé (1.7.4, circuit réel de l'argent) : cash = caisse tenue par la Gérante (Caisse du jour) ;
 * admin = l'Administrateur, avec l'argent que la Gérante lui remet à chaque clôture (ne touche pas la Caisse du jour) ;
 * owner = le propriétaire, avec son propre argent, hors restaurant.
 */
export type PaidBy = 'cash' | 'admin' | 'owner';
export const IMPUTATIONS: { value: Imputation; label: string; hint: string }[] = [
  { value: 'day', label: 'Du jour', hint: 'Achat consommé le jour même (viande, légumes, charbon…).' },
  { value: 'week', label: 'De la semaine', hint: 'Achat pour toute la semaine (du lundi au dimanche de la semaine de l’achat) : réparti entre les jours selon leurs ventes encaissées.' },
  { value: 'month', label: 'Du mois', hint: 'Charge mensuelle (loyer, électricité, salaires…) : répartie entre les jours du mois selon leurs ventes encaissées.' },
];
export const PAID_BY: { value: PaidBy; label: string }[] = [{ value: 'cash', label: 'Caisse (Gérante)' }, { value: 'admin', label: 'Administrateur (argent remis par la Gérante)' }, { value: 'owner', label: 'Propriétaire (hors restaurant)' }];
export const RECEIVED_BY: { value: PaidBy; label: string }[] = [{ value: 'cash', label: 'Mis dans la caisse' }, { value: 'admin', label: 'Remis à l’Administrateur' }, { value: 'owner', label: 'Remis au propriétaire' }];
/** Libellé court du payeur (listes, exports, journal). */
export const PAID_SHORT: Record<PaidBy, string> = { cash: 'caisse', admin: 'Administrateur', owner: 'propriétaire' };
export const paidShort = (p: string) => PAID_SHORT[p as PaidBy] ?? p;
/** Seuls l'Administrateur et le Super Administrateur (droit Versements) paient avec l'argent remis par la Gérante. */
export const canPayAsAdmin = (u = currentUser()) => can(u, perm('payouts', 'view'));

export interface Category extends BaseRecord {
  name: string; flow: Flow; imputation: Imputation; active: boolean; order: number;
  /** Créée depuis la saisie d'un achat (1.7.8) : par qui. */
  createdById?: string; createdByName?: string;
  /** Fusionnée dans une autre catégorie (désactivée ; les dépenses déjà saisies gardent leur nom). */
  mergedInto?: string;
}
export interface Expense extends BaseRecord {
  flow: Flow; date: string; time: string; at: string;
  categoryId: string; categoryName: string;
  /** Destination (facultative) : un type de menu (destination) ou un plat précis (destItem, depuis 1.7.0). Aucune = Général. */
  destination?: string; destinationName?: string; destItem?: string; destItemName?: string;
  /** Plusieurs plats (1.7.0) : la charge est répartie entre ces plats seulement ; destGroup = nom du groupe utilisé. */
  destItems?: string[]; destItemNames?: string[]; destGroup?: string;
  description: string; qty: number; unit: string; unitPrice: number; total: number;
  imputation: Imputation; paidBy: PaidBy; byId?: string; byName?: string;
  cancelOf?: string; reason?: string;
}

// ---------- Catégories proposées (identifiants fixes : pas de doublon entre appareils) ----------
export const DEFAULT_CATEGORIES: [string, string, Flow, Imputation][] = [
  ['cat-viande', 'Viande et volaille', 'expense', 'day'], ['cat-poisson', 'Poisson', 'expense', 'day'], ['cat-legumes', 'Légumes et brèdes', 'expense', 'day'],
  ['cat-riz', 'Riz', 'expense', 'day'], ['cat-condiments', 'Huile, sel et condiments', 'expense', 'day'], ['cat-boissons', 'Boissons et ingrédients des jus', 'expense', 'day'],
  ['cat-combustible', 'Charbon, gaz, bois', 'expense', 'day'], ['cat-epicerie', 'Épicerie de la semaine', 'expense', 'week'], ['cat-emballages', 'Emballages et ustensiles', 'expense', 'week'],
  ['cat-loyer', 'Loyer', 'expense', 'month'], ['cat-electricite', 'Électricité et eau (JIRAMA)', 'expense', 'month'], ['cat-salaires', 'Salaires', 'expense', 'month'],
  ['cat-telephone', 'Téléphone et Internet', 'expense', 'month'], ['cat-divers', 'Divers', 'expense', 'day'],
  ['cat-recette-divers', 'Autres recettes', 'income', 'day'],
];
export async function seedCategories() {
  if (all('expenseCategories').length || getMeta<boolean>('catsSeeded', false)) return;
  await save('expenseCategories', DEFAULT_CATEGORIES.map(([id, name, flow, imputation], i) => ({ id, name, flow, imputation, active: true, order: i + 1 })));
  await setMeta('catsSeeded', true);
}

// ---------- Calculs (purs) ----------
/** Période couverte par une charge : son jour, sa semaine (lundi → dimanche) ou son mois. */
export const imputationPeriod = (e: Pick<Expense, 'date' | 'imputation'>): Range =>
  e.imputation === 'day' ? { from: e.date, to: e.date } : e.imputation === 'week' ? rangeOf('week', mondayOf(e.date)) : rangeOf('month', e.date);

/** Partage d'un montant au prorata (plus forts restes : la somme des parts est exacte, au franc près). */
export function prorata(amount: number, weights: [string, number][]): Map<string, number> {
  const out = new Map<string, number>();
  const tot = weights.reduce((s, [, w]) => s + w, 0);
  if (!tot) return out;
  const abs = Math.abs(amount), sign = amount < 0 ? -1 : 1;
  const raw = weights.map(([k, w]) => ({ k, exact: (abs * w) / tot }));
  let given = 0;
  for (const x of raw) { const f = Math.floor(x.exact); out.set(x.k, f); given += f; }
  raw.sort((a, b) => (b.exact - Math.floor(b.exact)) - (a.exact - Math.floor(a.exact)) || a.k.localeCompare(b.k));
  for (let i = 0; given < abs; i++, given++) out.set(raw[i % raw.length].k, out.get(raw[i % raw.length].k)! + 1);
  if (sign < 0) for (const [k, v] of out) out.set(k, -v);
  return out;
}

/** Plats visés par un achat (pour peser les jours) : null = tous les plats (Général). */
type Target = { key: string; match: (itemKey: string, typeId: string) => boolean } | null;
const targetOf = (e: Pick<Expense, 'destItem' | 'destItems' | 'destination'>): Target => {
  if (e.destItems && e.destItems.length > 1) { const set = new Set(e.destItems); return { key: 'g:' + [...set].sort().join(','), match: (k) => set.has(k) }; }
  if (e.destItem) return { key: 'i:' + e.destItem, match: (k) => k === e.destItem };
  if (e.destination) return { key: 't:' + e.destination, match: (_k, t) => t === e.destination };
  return null;
};

export interface ImputedDetail {
  amount: number; period: Range; kind: Imputation;
  /** Ventes (des plats visés) sur la partie de la période affichée / sur toute la semaine ou le mois. */
  salesIn: number; salesPeriod: number;
  /** Aucune vente sur toute la semaine (ou le mois) : la charge n'est pas répartie entre les jours. */
  noSales: boolean;
  /** La semaine (ou le mois) n'est pas terminée : la part change encore avec les ventes et achats suivants. */
  provisional: boolean;
}
/**
 * Répartition des charges dans le temps (1.7.0) :
 *  - charge « du jour » : comptée entière le jour de sa date ;
 *  - charge « de la semaine » (lundi → dimanche de la semaine de sa date) ou « du mois » : répartie entre les jours de
 *    cette période AU PRORATA DES VENTES ENCAISSÉES de chaque jour (des plats visés si l'achat a une destination).
 *    La somme des parts journalières est exactement le total ; le résultat de la semaine ne dépend pas du jour d'achat.
 *  - sans aucune vente sur la période : rien n'est réparti entre les jours, mais la période entière compte la charge.
 */
export function makeImputer(sales: Sale[], today = ymd()) {
  // Ventes encaissées par jour et par plat (jour de caisse = jour de la commande).
  const byDay = new Map<string, Map<string, { v: number; t: string }>>();
  const dayTotal = new Map<string, number>();
  for (const s of validSales(sales)) {
    if (!isPaid(s)) continue;
    const d = cashDateOf(s);
    dayTotal.set(d, (dayTotal.get(d) ?? 0) + s.total);
    const m = byDay.get(d) ?? new Map(); byDay.set(d, m);
    for (const l of s.lines) { const k = l.itemId || 'nom:' + l.name; const x = m.get(k) ?? { v: 0, t: l.typeId }; x.v += l.total; m.set(k, x); }
  }
  const daySales = (day: string, tg: Target) => { if (!tg) return dayTotal.get(day) ?? 0; const m = byDay.get(day); if (!m) return 0; let v = 0; for (const [k, x] of m) if (!tg || tg.match(k, x.t)) v += x.v; return v; };
  const cache = new Map<string, Map<string, number>>();
  /** Part de chaque jour de la période (clé : date). Vide s'il n'y a aucune vente. */
  const perDay = (e: Pick<Expense, 'date' | 'total' | 'imputation' | 'destItem' | 'destItems' | 'destination'>) => {
    const p = imputationPeriod(e), tg = targetOf(e);
    const ck = `${p.from}|${tg?.key ?? '*'}|${e.total}`;
    let shares = cache.get(ck);
    if (!shares) {
      const w: [string, number][] = [];
      for (let d = p.from; d <= p.to; d = addDays(d, 1)) { const v = daySales(d, tg); if (v > 0) w.push([d, v]); }
      shares = prorata(e.total, w); cache.set(ck, shares);
    }
    return shares;
  };
  const detail = (e: Pick<Expense, 'date' | 'total' | 'imputation' | 'destItem' | 'destItems' | 'destination'>, r: Range): ImputedDetail => {
    const p = imputationPeriod(e);
    if (e.imputation === 'day') { const inR = e.date >= r.from && e.date <= r.to; return { amount: inR ? e.total : 0, period: p, kind: 'day', salesIn: 0, salesPeriod: 0, noSales: false, provisional: false }; }
    const tg = targetOf(e);
    const whole = r.from <= p.from && r.to >= p.to;
    let salesIn = 0, salesPeriod = 0;
    for (let d = p.from; d <= p.to; d = addDays(d, 1)) { const v = daySales(d, tg); salesPeriod += v; if (d >= r.from && d <= r.to) salesIn += v; }
    const noSales = salesPeriod <= 0;
    let amount = 0;
    if (whole) amount = e.total;
    else if (!noSales && overlap(p, r) > 0) for (const [d, v] of perDay(e)) if (d >= r.from && d <= r.to) amount += v;
    return { amount, period: p, kind: e.imputation, salesIn, salesPeriod, noSales, provisional: today <= p.to && !whole };
  };
  return { amount: (e: Parameters<typeof detail>[0], r: Range) => detail(e, r).amount, detail, perDay };
}
export type Imputer = ReturnType<typeof makeImputer>;

/** Part d'une opération qui revient à une période (voir makeImputer). Sans ventes fournies : aucune vente connue. */
export function imputedAmount(e: Parameters<Imputer['amount']>[0], r: Range, imp: Imputer = makeImputer([])): number { return imp.amount(e, r); }

/** « 12,5 % des ventes de la semaine = 112 500 Ar (provisoire) » : part d'une charge de la semaine ou du mois. */
export function imputedShareText(e: Parameters<Imputer['amount']>[0], r: Range, imp: Imputer): string | null {
  if (e.imputation === 'day') return null;
  const x = imp.detail(e, r);
  if (overlap(x.period, r) <= 0 || (r.from <= x.period.from && r.to >= x.period.to)) return null;
  const per = e.imputation === 'week' ? 'de la semaine' : 'du mois';
  if (x.noSales) return `aucune vente ${per} : pas encore répartie (reste dans « Charges non réparties » ${per})${x.provisional ? ' · provisoire' : ''}`;
  const pct = Math.round((x.salesIn / x.salesPeriod) * 1000) / 10;
  return `${String(pct).replace('.', ',')} % des ventes ${per} (${groupDigits(x.salesIn)} sur ${groupDigits(x.salesPeriod)} Ar) = ${groupDigits(x.amount)} Ar${x.provisional ? ' (provisoire)' : ''}`;
}

/** Opérations visibles selon le droit « charges du mois » (Gérante, Vendeurs : sans les opérations imputées au mois). */
export const visibleExpenses = <T extends Pick<Expense, 'imputation'>>(list: T[], v: { monthly: boolean }): T[] => (v.monthly ? list : list.filter((e) => e.imputation !== 'month'));

/**
 * Ce qu'un utilisateur voit des achats et dépenses (1.8.1).
 * monthly : charges du mois ; all : opérations saisies par tout le monde. Sans `all` (Gérante, Vendeurs) :
 * seulement les opérations que la personne a saisies elle-même (une annulation suit l'opération annulée).
 * `all` absent = tout (calculs internes, Administrateur).
 */
export interface ExpenseScope { monthly: boolean; all?: boolean; meId?: string; meName?: string }
type Owned = Pick<Expense, 'id' | 'imputation' | 'byId' | 'byName' | 'cancelOf'>;
export function ownsExpense<T extends Owned>(e: T, s: ExpenseScope, byId: Map<string, T>): boolean {
  const o = (e.cancelOf && byId.get(e.cancelOf)) || e;
  if (o.byId) return !!s.meId && o.byId === s.meId;
  return !!s.meName && o.byName === s.meName; // très anciennes saisies sans identifiant
}
/** Opérations valides (ni annulées, ni annulations) saisies par l'équipe (Gérante, Vendeurs) ou par l'administration (1.8.2). */
export function splitByAuthor<T extends Owned & { flow: Flow }>(list: T[], isAdminEntry: (e: Pick<Expense, 'byId' | 'byName'>) => boolean): { staff: T[]; admin: T[] } {
  const cancelled = new Set(list.filter((e) => e.cancelOf).map((e) => e.cancelOf!));
  const ok = list.filter((e) => !e.cancelOf && !cancelled.has(e.id));
  return { staff: ok.filter((e) => !isAdminEntry(e)), admin: ok.filter((e) => isAdminEntry(e)) };
}
export function scopeExpenses<T extends Owned>(list: T[], s: ExpenseScope): T[] {
  const byId = new Map(list.map((e) => [e.id, e]));
  return list.filter((e) => (s.monthly || e.imputation !== 'month') && (s.all !== false || ownsExpense(e, s, byId)));
}

export const cancelledIds = (list: Expense[]) => new Set(list.filter((e) => e.cancelOf).map((e) => e.cancelOf!));

export interface ExpenseTotals { expenses: number; byCash: number; byAdmin: number; byOwner: number; income: number; incomeCash: number; imputed: number; byCategory: { name: string; flow: Flow; total: number; count: number }[] }
/**
 * Totaux d'une période. `paid` : ce qui a été payé (ou reçu) pendant la période, à la date de l'opération.
 * `imputed` : charges qui reviennent à la période (une charge du mois compte pour sa part de jours).
 * `everything` sert au calcul imputé : il doit contenir les opérations des semaines et mois voisins.
 */
export function totals(everything: Expense[], r: Range, imp: Imputer = makeImputer([])): ExpenseTotals {
  const inP = everything.filter((e) => e.date >= r.from && e.date <= r.to);
  const sum = (l: Expense[]) => l.reduce((s, e) => s + e.total, 0);
  const out = inP.filter((e) => e.flow === 'expense');
  const inc = inP.filter((e) => e.flow === 'income');
  const cats = new Map<string, ExpenseTotals['byCategory'][number]>();
  for (const e of inP) {
    const c = cats.get(e.categoryName + e.flow) ?? { name: e.categoryName, flow: e.flow, total: 0, count: 0 };
    c.total += e.total; c.count += e.cancelOf ? -1 : 1; cats.set(e.categoryName + e.flow, c);
  }
  return {
    expenses: sum(out), byCash: sum(out.filter((e) => e.paidBy === 'cash')), byAdmin: sum(out.filter((e) => e.paidBy === 'admin')), byOwner: sum(out.filter((e) => e.paidBy === 'owner')),
    income: sum(inc), incomeCash: sum(inc.filter((e) => e.paidBy === 'cash')),
    imputed: everything.filter((e) => e.flow === 'expense').reduce((s, e) => s + imp.amount(e, r), 0),
    byCategory: [...cats.values()].filter((c) => c.count > 0 || c.total !== 0).sort((a, b) => b.total - a.total),
  };
}

/**
 * Charge du mois (1.8.7) : saisie par montant seul (loyer, salaires, JIRAMA…). Enregistrée qty = 1, unité vide,
 * prix unitaire = total = montant, pour que tous les calculs restent identiques.
 */
export const isMonthlyCharge = (x: Pick<ExpenseInput, 'flow' | 'imputation'>) => x.flow === 'expense' && x.imputation === 'month';
/** Une charge du mois saisie (ou annulée) avec quantité 1 s'affiche avec son montant seul, sans « 1 × … ». */
export const amountOnly = (e: Pick<Expense, 'imputation' | 'qty'>) => e.imputation === 'month' && Math.abs(e.qty) === 1;
export interface ExpenseInput {
  flow: Flow; date: string; time: string; categoryId: string; destination?: string; destItem?: string; destItems?: string[]; destGroup?: string; description: string;
  qty: number | null; unit: string; unitPrice: number | null; imputation: Imputation; paidBy: PaidBy;
}
export function checkExpense(x: ExpenseInput, cat?: Pick<Category, 'flow' | 'active'>): string | null {
  if (isMonthlyCharge(x)) x = { ...x, qty: 1 };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date)) return 'Indiquez la date.';
  if (!/^\d{2}:\d{2}$/.test(x.time)) return 'Indiquez l’heure.';
  if (!cat) return 'Choisissez une catégorie.';
  if (cat.flow !== x.flow) return 'Cette catégorie ne correspond pas au type d’opération.';
  if (x.qty == null || !(x.qty > 0)) return 'Indiquez une quantité supérieure à 0.';
  if (x.qty > 100000) return 'Quantité trop grande.';
  if (x.unitPrice == null || !Number.isInteger(x.unitPrice) || x.unitPrice <= 0) return isMonthlyCharge(x) ? 'Indiquez le montant (en Ariary).' : 'Indiquez le prix unitaire (en Ariary).';
  if (lineTotal(x.qty, x.unitPrice) <= 0) return 'Le montant total doit être supérieur à 0.';
  return null;
}

// ---------- Écriture ----------
const need = (p: string, what: string) => { if (!can(currentUser(), p)) throw new Error(`Vous n'avez pas le droit de ${what}.`); };
const closedMsg = (d: string) => `La caisse du ${d.split('-').reverse().join('/')} est clôturée : un responsable doit d’abord la rouvrir.`;

export async function addExpense(input: ExpenseInput): Promise<Expense> {
  need(perm('expenses', 'add'), 'saisir des dépenses');
  // Charge du mois : montant seul (unitPrice porte le montant).
  const x: ExpenseInput = isMonthlyCharge(input) ? { ...input, qty: 1, unit: '' } : input;
  const cat = get<Category>('expenseCategories', x.categoryId);
  const err = checkExpense(x, cat); if (err) throw new Error(err);
  if (!can(currentUser(), 'expenses.monthly') && (x.imputation === 'month' || cat?.imputation === 'month'))
    throw new Error('Les charges du mois (salaires, loyer, JIRAMA, téléphone…) sont saisies par l’administration.');
  assertWeekOpen(x.date, 'achat ou dépense');
  if (x.paidBy === 'cash' && isDayClosed(x.date)) throw new Error(closedMsg(x.date));
  if (x.paidBy === 'admin' && !canPayAsAdmin()) throw new Error('« Payé par l’Administrateur » est réservé à l’Administrateur : il saisit lui-même les achats qu’il paie.');
  if (!['cash', 'admin', 'owner'].includes(x.paidBy)) throw new Error('Indiquez qui a payé.');
  const u = currentUser()!;
  if (x.flow === 'expense' && x.destItems && x.destItems.length === 0) throw new Error('Cochez les plats concernés par cet achat.');
  // Plusieurs plats > un plat précis > un type ; sans destination, l'achat est « Général ».
  const multi = x.flow === 'expense' ? [...new Set(x.destItems ?? [])].map((id) => get<{ id: string; name: string } & BaseRecord>('menuItems', id)) : [];
  if (multi.some((i) => !i)) throw new Error('Un des plats choisis n’existe plus : vérifiez la liste.');
  const many = multi.length >= 2 ? multi as ({ id: string; name: string } & BaseRecord)[] : null;
  const oneId = many ? undefined : multi.length === 1 ? multi[0]!.id : x.destItem;
  const item = x.flow === 'expense' && oneId ? get<{ id: string; name: string } & BaseRecord>('menuItems', oneId) : undefined;
  if (x.flow === 'expense' && oneId && !item) throw new Error('Ce plat n’existe plus : choisissez une autre destination.');
  const dest = !many && !item && x.flow === 'expense' && x.destination ? get<{ id: string; name: string } & BaseRecord>('menuTypes', x.destination) : undefined;
  const total = lineTotal(x.qty!, x.unitPrice!);
  const [e] = await save('expenses', {
    id: newId(), flow: x.flow, date: x.date, time: x.time, at: nowIso(), categoryId: cat!.id, categoryName: cat!.name,
    destination: dest?.id, destinationName: dest?.name, destItem: item?.id, destItemName: item?.name,
    ...(many ? { destItems: many.map((i) => i.id), destItemNames: many.map((i) => i.name), destGroup: x.destGroup?.trim() || undefined } : {}), description: x.description.replace(/\s+/g, ' ').trim(),
    qty: x.qty!, unit: x.unit.trim(), unitPrice: x.unitPrice!, total, imputation: x.imputation, paidBy: x.paidBy, byId: u.id, byName: u.fullName,
  });
  await audit(x.flow === 'expense' ? 'expense.add' : 'income.add', `${x.flow === 'expense' ? 'Dépense' : 'Recette'} : ${cat!.name}${x.description ? ' · ' + x.description : ''}${x.flow === 'expense' ? ` · pour : ${many ? (x.destGroup?.trim() ? x.destGroup.trim() + ' (' : '') + many.map((i) => i.name).join(', ') + (x.destGroup?.trim() ? ')' : '') : item ? item.name : dest ? dest.name : 'Général'}` : ''} · ${groupDigits(total)} Ar (${paidShort(x.paidBy)})`, 'low');
  return e as Expense;
}

export async function cancelExpense(id: string, reason: string) {
  need(perm('expenses', 'delete'), 'annuler des opérations');
  const e = get<Expense>('expenses', id);
  if (!e || e.cancelOf) throw new Error('Opération introuvable.');
  if (cancelledIds(all<Expense>('expenses')).has(id)) throw new Error('Cette opération est déjà annulée.');
  const why = reason.replace(/\s+/g, ' ').trim();
  if (why.length < 3) throw new Error('Indiquez le motif de l’annulation.');
  assertWeekOpen(e.date, 'annulation');
  if (e.paidBy === 'cash' && isDayClosed(e.date)) throw new Error(closedMsg(e.date));
  const u = currentUser()!;
  const { id: _i, createdAt: _c, updatedAt: _u, _f, _v, _by, _dev, ...rest } = e as any;
  await save('expenses', { ...rest, id: newId(), at: nowIso(), qty: -e.qty, total: -e.total, cancelOf: id, reason: why, byId: u.id, byName: u.fullName });
  await audit('expense.cancel', `${e.flow === 'expense' ? 'Dépense' : 'Recette'} annulée : ${e.categoryName} · ${groupDigits(e.total)} Ar du ${e.date.split('-').reverse().join('/')} · motif : ${why}`, 'medium');
}

/**
 * Corriger « Payé par » d'une opération (1.7.4) : ex. un ancien achat marqué « Propriétaire » que l'Administrateur a payé
 * lui-même. Réservé à l'Administrateur ; refusé si la Caisse du jour concernée est clôturée et que la caisse est en jeu.
 * La modification est notée au journal (avant → après).
 */
export async function changePaidBy(id: string, to: PaidBy) {
  if (!canPayAsAdmin()) throw new Error('Seul l’Administrateur peut corriger qui a payé.');
  const e = get<Expense>('expenses', id);
  if (!e || e.cancelOf) throw new Error('Opération introuvable.');
  if (cancelledIds(all<Expense>('expenses')).has(id)) throw new Error('Cette opération est annulée.');
  if (!['cash', 'admin', 'owner'].includes(to)) throw new Error('Choix inconnu.');
  if (e.paidBy === to) return;
  assertWeekOpen(e.date, 'correction');
  if ((e.paidBy === 'cash' || to === 'cash') && isDayClosed(e.date)) throw new Error(closedMsg(e.date) + ' (la Caisse du jour change).');
  // L'éventuelle annulation (montant négatif) suit, pour que les totaux restent justes.
  await save('expenses', { id: e.id, paidBy: to } as any);
  const lab = (p: string) => (e.flow === 'expense' ? PAID_BY : RECEIVED_BY).find((x) => x.value === p)?.label ?? p;
  await audit('expense.paidBy', `${e.flow === 'expense' ? 'Dépense' : 'Recette'} du ${e.date.split('-').reverse().join('/')} : ${e.categoryName}${e.description ? ' · ' + e.description : ''} · ${groupDigits(e.total)} Ar · payé par : ${lab(e.paidBy)} → ${lab(to)}`, 'medium');
}

export async function saveCategory(c: { id?: string; name: string; flow: Flow; imputation: Imputation; active?: boolean }) {
  need(perm('expenses', 'edit'), 'gérer les catégories');
  if (c.flow === 'expense' && c.imputation === 'month' && !can(currentUser(), 'expenses.monthly')) throw new Error('Les catégories du mois sont gérées par l’administration.');
  const name = c.name.replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('Le nom est obligatoire.');
  const list = all<Category>('expenseCategories');
  if (list.some((x) => x.id !== c.id && x.flow === c.flow && normCat(x.name) === normCat(name))) throw new Error('Cette catégorie existe déjà (même nom, sans tenir compte des majuscules et accents).');
  const before = c.id ? get<Category>('expenseCategories', c.id) : undefined;
  await save('expenseCategories', { id: c.id ?? newId(), name, flow: c.flow, imputation: c.imputation, active: c.active ?? true, order: before?.order ?? list.length + 1, ...(c.active !== false && before?.mergedInto ? { mergedInto: undefined } : {}) } as Partial<Category>);
  await audit('expense.category', before ? `Catégorie modifiée : ${before.name}${before.name !== name ? ' → ' + name : ''}` : `Catégorie ajoutée : ${name}`, 'low');
}

// ---------- Créer une catégorie depuis la saisie d'un achat (1.7.8) ----------
/** Nom comparable : sans majuscules, accents ni ponctuation. */
export const normCat = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function lev(a: string, b: string) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { let prev = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
  return d[b.length];
}
const sing = (w: string) => w.replace(/(s|x)$/, '');
/** Catégories du même type dont le nom ressemble (identique sans accents/majuscules, contenu l'un dans l'autre, ou 1-2 lettres d'écart). */
export function similarCategories(name: string, flow: Flow, list = all<Category>('expenseCategories')): Category[] {
  const n = normCat(name); if (n.length < 2) return [];
  const ns = n.split(' ').map(sing).join(' ');
  const score = (c: Category) => {
    const m = normCat(c.name), ms = m.split(' ').map(sing).join(' ');
    if (m === n || ms === ns) return 0;
    if (n.length >= 4 && (m.includes(n) || n.includes(m) || ms.includes(ns) || ns.includes(ms))) return 1;
    if (n.length >= 5 && lev(ns, ms) <= (n.length >= 9 ? 2 : 1)) return 2;
    if (n.length >= 4 && m.split(' ').some((w) => w.length >= 4 && ns.split(' ').includes(sing(w)))) return 3;
    return 9;
  };
  return list.filter((c) => c.flow === flow && !c.mergedInto).map((c) => [c, score(c)] as const).filter(([, s]) => s < 9).sort((a, b) => a[1] - b[1]).map(([c]) => c);
}
export const canCreateCategory = (u = currentUser()) => can(u, 'expenses.category') || can(u, perm('expenses', 'edit'));
/**
 * Création rapide depuis le champ Catégorie. Gérante et Vendeurs : catégories « du jour » ou « de la semaine » seulement ;
 * l'administration (droit charges du mois) peut tout créer. Doublon refusé (sans majuscules ni accents). Noté au journal.
 */
export async function createCategory(c: { name: string; flow: Flow; imputation: Imputation }): Promise<Category> {
  const u = currentUser();
  if (!canCreateCategory(u)) throw new Error('Vous n’avez pas le droit de créer une catégorie de dépense.');
  const name = c.name.replace(/\s+/g, ' ').trim();
  if (normCat(name).length < 2) throw new Error('Donnez un nom à la catégorie (au moins 2 lettres).');
  if (name.length > 60) throw new Error('Nom trop long (60 caractères au plus).');
  const imputation: Imputation = c.flow === 'income' ? 'day' : c.imputation;
  if (imputation === 'month' && !can(u, 'expenses.monthly')) throw new Error('Les catégories « du mois » (salaires, loyer, JIRAMA…) sont réservées à l’administration : choisissez « du jour » ou « de la semaine ».');
  const list = all<Category>('expenseCategories');
  const same = list.find((x) => x.flow === c.flow && normCat(x.name) === normCat(name));
  if (same) {
    const into = same.mergedInto ? get<Category>('expenseCategories', same.mergedInto) : undefined;
    throw new Error(same.active ? `La catégorie « ${same.name} » existe déjà : choisissez-la dans la liste.` : into?.active ? `« ${same.name} » a été fusionnée dans « ${into.name} » : choisissez « ${into.name} ».` : `La catégorie « ${same.name} » existe mais est désactivée : demandez à l’Administrateur de la réactiver.`);
  }
  const [saved] = await save('expenseCategories', { id: newId(), name, flow: c.flow, imputation, active: true, order: list.length + 1, createdById: u?.id, createdByName: u?.fullName });
  await audit('expense.category', `Catégorie créée depuis la saisie d’un achat : ${name} (${c.flow === 'income' ? 'Recette' : 'Dépense'}${c.flow === 'expense' ? `, ${IMPUTATIONS.find((i) => i.value === imputation)?.label ?? imputation}` : ''})`, 'low');
  return saved as Category;
}
/** Fusionner une catégorie dans une autre (administration) : elle est désactivée ; les dépenses déjà saisies ne changent pas. */
export async function mergeCategory(fromId: string, intoId: string) {
  need(perm('expenses', 'edit'), 'fusionner des catégories');
  const from = get<Category>('expenseCategories', fromId), into = get<Category>('expenseCategories', intoId);
  if (!from || !into || from.id === into.id) throw new Error('Choisissez la catégorie qui la remplace.');
  if (from.flow !== into.flow) throw new Error('On ne peut fusionner qu’entre catégories du même type (dépense ou recette).');
  if (!into.active) throw new Error(`« ${into.name} » est désactivée.`);
  await save('expenseCategories', { id: from.id, active: false, mergedInto: into.id } as Partial<Category>);
  const n = all<Expense>('expenses').filter((e) => e.categoryId === from.id).length;
  await audit('expense.category', `Catégorie fusionnée : ${from.name} → ${into.name} (${n} saisie${n > 1 ? 's' : ''} déjà faite${n > 1 ? 's' : ''} inchangée${n > 1 ? 's' : ''})`, 'medium');
}

// ---------- Groupes de plats réutilisables (ex. « Plats au porc ») ----------
export interface DishGroup extends BaseRecord { name: string; itemIds: string[]; active: boolean }
export async function saveDishGroup(g: { id?: string; name: string; itemIds: string[] }): Promise<DishGroup> {
  need(perm('expenses', 'add'), 'enregistrer un groupe de plats');
  const name = g.name.replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('Donnez un nom au groupe (ex. « Plats au porc »).');
  const ids = [...new Set(g.itemIds)];
  if (ids.length < 2) throw new Error('Choisissez au moins deux plats.');
  const list = all<DishGroup>('dishGroups').filter((x) => x.active);
  const same = list.find((x) => x.id !== g.id && x.name.toLowerCase() === name.toLowerCase());
  const id = g.id ?? same?.id ?? newId();
  const before = get<DishGroup>('dishGroups', id);
  const [r] = await save('dishGroups', { id, name, itemIds: ids, active: true });
  const names = ids.map((i) => get<{ name: string } & BaseRecord>('menuItems', i)?.name ?? '?').join(', ');
  await audit('expense.group', `${before ? 'Groupe de plats modifié' : 'Groupe de plats enregistré'} : ${name} (${names})`, 'low');
  return r as DishGroup;
}
