// Caisse journalière (fonds, ventes, dépenses payées par la caisse, versements, solde théorique, argent compté,
// écart, clôture et réouverture) et versements hebdomadaires (semaine du lundi au dimanche).
// Un versement n'est PAS une dépense : c'est l'argent de la caisse remis au propriétaire.
import { all, get, newId, nowIso, save, type BaseRecord } from './db';
import { audit, can, currentUser } from './auth';
import { perm } from './permissions';
import { groupDigits } from './format';
import { addDays, mondayOf, rangeOf, type Range } from './period';
import { cancelMap, cashedIn, paidLater, unpaidSales, validSales, type Sale } from './sales';
import { makeImputer, visibleExpenses, type Expense } from './expenses';

export interface Closing extends BaseRecord {
  date: string; status: 'open' | 'closed'; opening?: number; counted?: number; theoretical?: number; gap?: number; note?: string;
  closedAt?: string; closedByName?: string;
  unpaidAtClose?: { id: string; number: string; total: number }[];   // commandes non payées au moment de la clôture
  history?: { at: string; byName?: string; action: 'close' | 'reopen' | 'opening'; detail: string }[];
}
export interface Payout extends BaseRecord {
  date: string; time: string; at: string; amount: number; receivedBy: string; note: string; byId?: string; byName?: string;
  cancelOf?: string; reason?: string;
}

/**
 * Apport du propriétaire : argent mis dans la caisse pour aider au fonctionnement. Mouvement de trésorerie, symétrique
 * du versement : il augmente l'argent en caisse mais n'est ni une recette ni une charge (le bénéfice ne change pas).
 */
export interface Contribution extends BaseRecord {
  date: string; time: string; at: string; amount: number; givenBy: string; note: string; byId?: string; byName?: string;
  cancelOf?: string; reason?: string;
}
export const contributionsIn = (list: Contribution[] | undefined, r: Range) => (list ?? []).filter((p) => p.date >= r.from && p.date <= r.to);
/** Données d'une caisse (les apports sont facultatifs pour les anciens appels). */
export interface CashData { sales: Sale[]; expenses: Expense[]; payouts: Payout[]; closings: Closing[]; contributions?: Contribution[] }

export const closingId = (date: string) => 'cl-' + date;

// ---------- Calculs (purs) ----------
const sum = (l: { total?: number; amount?: number }[]) => l.reduce((s, x) => s + (x.total ?? x.amount ?? 0), 0);
/** Ventes ENCAISSÉES dans la période (jour du paiement) : une commande non payée n'entre pas dans la caisse. */
export const salesTotal = (sales: Sale[], r: Range) => cashedIn(sales, r.from, r.to).total;
export const payoutsIn = (payouts: Payout[], r: Range) => payouts.filter((p) => p.date >= r.from && p.date <= r.to);

/** Fonds de caisse au début du jour : celui saisi, sinon l'argent compté à la dernière clôture de la veille. */
export function openingOf(date: string, closings: Closing[]): { amount: number; from: 'set' | 'previous' | 'none'; prevDate?: string; prevClosed?: boolean } {
  const c = closings.find((x) => x.date === date);
  if (c?.opening != null) return { amount: c.opening, from: 'set' };
  const prev = closings.find((x) => x.date === addDays(date, -1));
  if (prev?.status === 'closed' && prev.counted != null) return { amount: prev.counted, from: 'previous', prevDate: prev.date, prevClosed: true };
  return { amount: 0, from: 'none', prevDate: addDays(date, -1), prevClosed: prev?.status === 'closed' };
}

export interface DaySummary {
  opening: number; sales: number; salesCount: number; cancelled: number; incomeCash: number;
  /** Commandes du jour pas encore réglées (non comptées dans la caisse). */
  unpaid: Sale[]; unpaidTotal: number;
  /** Ventes de ce jour encaissées un jour suivant (comptées ici, jour de la commande). */
  paidLater: Sale[];
  /** Ventes d'autres jours encaissées ce jour-là (comptées dans la caisse de leur jour de commande, pas ici). */
  paidForOtherDays: Sale[];
  /** Apports du propriétaire mis dans la caisse ce jour (annulations déduites). */
  contributions: number;
  dailyPurchases: number; otherCharges: number; payouts: number; theoretical: number;
  counted?: number; gap?: number; status: 'open' | 'closed';
}
export function daySummary(date: string, d: CashData): DaySummary {
  const day = { from: date, to: date };
  const sales = d.sales.filter((s) => s.date === date);
  const cancels = cancelMap(sales);
  const cashed = cashedIn(d.sales, date, date);
  const unpaid = unpaidSales(sales, cancels).sort((a, b) => a.at.localeCompare(b.at));
  const cashOps = d.expenses.filter((e) => e.date === date && e.paidBy === 'cash');
  const opening = openingOf(date, d.closings).amount;
  const salesNet = cashed.total;
  const incomeCash = sum(cashOps.filter((e) => e.flow === 'income'));
  const dailyPurchases = sum(cashOps.filter((e) => e.flow === 'expense' && e.imputation === 'day'));
  const otherCharges = sum(cashOps.filter((e) => e.flow === 'expense' && e.imputation !== 'day'));
  const payouts = sum(payoutsIn(d.payouts, day));
  const contributions = sum(contributionsIn(d.contributions, day));
  const theoretical = opening + salesNet + incomeCash + contributions - dailyPurchases - otherCharges - payouts;
  const c = d.closings.find((x) => x.date === date);
  const closed = c?.status === 'closed';
  return {
    paidLater: cashed.list.filter(paidLater),
    paidForOtherDays: validSales(d.sales).filter((x) => paidLater(x) && x.paidDate === date),
    opening, sales: salesNet, salesCount: cashed.count, unpaid, unpaidTotal: unpaid.reduce((a, s) => a + s.total, 0),
    cancelled: sales.filter((s) => s.kind === 'sale' && cancels.has(s.id)).length, incomeCash, contributions, dailyPurchases, otherCharges, payouts, theoretical,
    counted: closed ? c!.counted : undefined, gap: closed && c!.counted != null ? c!.counted - theoretical : undefined, status: closed ? 'closed' : 'open',
  };
}

export interface WeekSummary {
  range: Range; sales: number; incomeCash: number; cashExpenses: number; due: number; paid: number; remaining: number;
  /** Apports du propriétaire de la semaine et net reçu par le propriétaire (versements − apports). */
  contributed: number; netPaid: number; contributions: Contribution[];
  payouts: Payout[]; gaps: number; closedDays: number;
  chargesImputed: number; income: number; result: number;
  days: { date: string; sales: number; cashExpenses: number; payouts: number; status: 'open' | 'closed' | 'none'; gap?: number }[];
}
/**
 * Semaine de versement (lundi → dimanche).
 *  - À verser = ventes + recettes mises en caisse − dépenses payées par la caisse.
 *  - Net reçu par le propriétaire = versements − apports du propriétaire (mouvements de trésorerie, hors bénéfice).
 *  - Reste à verser = à verser − net reçu (négatif : trop versé).
 *  - Résultat = ventes + recettes − charges imputées à la semaine (achats du jour, part des achats de la semaine,
 *    part des charges du mois au prorata des jours), qu'elles soient payées par la caisse ou par le propriétaire.
 */
export function weekSummary(anyDate: string, d: CashData): WeekSummary {
  const range = rangeOf('week', mondayOf(anyDate));
  const inW = (x: { date: string }) => x.date >= range.from && x.date <= range.to;
  const ex = d.expenses.filter(inW);
  const sales = salesTotal(d.sales, range);
  const incomeCash = sum(ex.filter((e) => e.flow === 'income' && e.paidBy === 'cash'));
  const income = sum(ex.filter((e) => e.flow === 'income'));
  const cashExpenses = sum(ex.filter((e) => e.flow === 'expense' && e.paidBy === 'cash'));
  const pays = payoutsIn(d.payouts, range);
  const paid = sum(pays);
  const contribs = contributionsIn(d.contributions, range);
  const contributed = sum(contribs);
  const due = sales + incomeCash - cashExpenses;
  const imp = makeImputer(d.sales);
  const chargesImputed = d.expenses.filter((e) => e.flow === 'expense').reduce((s, e) => s + imp.amount(e, range), 0);
  const days: WeekSummary['days'] = [];
  let gaps = 0, closedDays = 0;
  for (let i = 0; i < 7; i++) {
    const date = addDays(range.from, i);
    const ds = daySummary(date, d);
    const c = d.closings.find((x) => x.date === date);
    if (ds.gap != null) { gaps += ds.gap; closedDays++; }
    days.push({ date, sales: ds.sales, cashExpenses: ds.dailyPurchases + ds.otherCharges - ds.incomeCash, payouts: ds.payouts, status: c ? c.status : 'none', gap: ds.gap });
  }
  return {
    range, sales, incomeCash, cashExpenses, due, paid, remaining: due - (paid - contributed),
    contributed, netPaid: paid - contributed, contributions: contribs.filter((p) => !p.cancelOf),
    payouts: pays.filter((p) => !p.cancelOf),
    gaps, closedDays, chargesImputed, income, result: sales + income - chargesImputed, days,
  };
}

// ---------- Écriture ----------
const need = (p: string, what: string) => { if (!can(currentUser(), p)) throw new Error(`Vous n'avez pas le droit de ${what}.`); };
const fr = (d: string) => d.split('-').reverse().join('/');
const ar = (n: number) => `${groupDigits(n)} Ar`;
const hist = (c: Closing | undefined, action: 'close' | 'reopen' | 'opening', detail: string) =>
  [...(c?.history ?? []), { at: nowIso(), byName: currentUser()?.fullName, action, detail }];

export async function setOpening(date: string, amount: number) {
  need(perm('cash', 'add'), 'saisir le fonds de caisse');
  if (!Number.isInteger(amount) || amount < 0) throw new Error('Montant invalide.');
  const c = get<Closing>('closings', closingId(date));
  if (c?.status === 'closed') throw new Error('La caisse de ce jour est clôturée.');
  await save('closings', { id: closingId(date), date, status: 'open', opening: amount, history: hist(c, 'opening', `Fonds de caisse : ${ar(amount)}`) });
  await audit('cash.opening', `Fonds de caisse du ${fr(date)} : ${ar(amount)}`, 'medium');
}

export async function closeDay(date: string, counted: number, note: string, summary: DaySummary, ackUnpaid = false) {
  need(perm('cash', 'validate'), 'clôturer la caisse');
  if (!Number.isInteger(counted) || counted < 0) throw new Error('Indiquez l’argent compté dans la caisse.');
  const c = get<Closing>('closings', closingId(date));
  if (c?.status === 'closed') throw new Error('Cette caisse est déjà clôturée.');
  const gap = counted - summary.theoretical;
  const unpaid = summary.unpaid ?? [];
  if (unpaid.length && !ackUnpaid) throw new Error(`${unpaid.length} vente(s) non payée(s) : vérifiez la liste et confirmez avant de clôturer.`);
  if (gap !== 0 && note.trim().length < 3) throw new Error('Il y a un écart : expliquez-le dans la remarque (ex. : erreur de monnaie).');
  const u = currentUser()!;
  await save('closings', {
    id: closingId(date), date, status: 'closed', opening: summary.opening, counted, theoretical: summary.theoretical, gap, note: note.trim(),
    closedAt: nowIso(), closedByName: u.fullName, history: hist(c, 'close', `Compté ${ar(counted)} · théorique ${ar(summary.theoretical)} · écart ${ar(gap)}${unpaidTxt(unpaid)}`),
    unpaidAtClose: unpaid.map((x) => ({ id: x.id, number: x.number, total: x.total })),
  } as Partial<Closing>);
  await audit('cash.close', `Clôture de la caisse du ${fr(date)} : compté ${ar(counted)}, théorique ${ar(summary.theoretical)}, écart ${ar(gap)}${unpaidTxt(unpaid)}`, gap || unpaid.length ? 'high' : 'medium');
}

const unpaidTxt = (l: Sale[]) => (l.length ? ` · ${l.length} vente(s) non payée(s) : ${l.map((x) => x.number).join(', ')} (${ar(l.reduce((a, x) => a + x.total, 0))})` : '');

export async function reopenDay(date: string, reason: string) {
  need('cash.reopen', 'rouvrir une caisse clôturée');
  const c = get<Closing>('closings', closingId(date));
  if (c?.status !== 'closed') throw new Error('Cette caisse n’est pas clôturée.');
  const why = reason.replace(/\s+/g, ' ').trim();
  if (why.length < 3) throw new Error('Indiquez le motif de la réouverture.');
  await save('closings', { id: c.id, status: 'open', counted: undefined, gap: undefined, history: hist(c, 'reopen', `Réouverture : ${why}`) } as any);
  await audit('cash.reopen', `Réouverture de la caisse du ${fr(date)} · motif : ${why}`, 'high');
}

export interface PayoutInput { date: string; time: string; amount: number | null; receivedBy: string; note: string }
export function checkPayout(x: PayoutInput): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date)) return 'Indiquez la date.';
  if (!/^\d{2}:\d{2}$/.test(x.time)) return 'Indiquez l’heure.';
  if (x.amount == null || !Number.isInteger(x.amount) || x.amount <= 0) return 'Indiquez le montant versé.';
  if (!x.receivedBy.trim()) return 'Indiquez qui a reçu l’argent.';
  return null;
}
export async function addPayout(x: PayoutInput) {
  need(perm('payouts', 'add'), 'enregistrer des versements');
  const err = checkPayout(x); if (err) throw new Error(err);
  if (get<Closing>('closings', closingId(x.date))?.status === 'closed') throw new Error(`La caisse du ${fr(x.date)} est clôturée : un responsable doit d’abord la rouvrir.`);
  const u = currentUser()!;
  const [p] = await save('payouts', { id: newId(), date: x.date, time: x.time, at: nowIso(), amount: x.amount!, receivedBy: x.receivedBy.trim(), note: x.note.trim(), byId: u.id, byName: u.fullName });
  await audit('payout.add', `Versement de ${ar(x.amount!)} le ${fr(x.date)} à ${x.receivedBy.trim()}`, 'medium');
  return p as Payout;
}
export async function cancelPayout(id: string, reason: string) {
  need(perm('payouts', 'delete'), 'annuler des versements');
  const p = get<Payout>('payouts', id);
  if (!p || p.cancelOf) throw new Error('Versement introuvable.');
  if (all<Payout>('payouts').some((x) => x.cancelOf === id)) throw new Error('Ce versement est déjà annulé.');
  const why = reason.replace(/\s+/g, ' ').trim();
  if (why.length < 3) throw new Error('Indiquez le motif de l’annulation.');
  if (get<Closing>('closings', closingId(p.date))?.status === 'closed') throw new Error(`La caisse du ${fr(p.date)} est clôturée : un responsable doit d’abord la rouvrir.`);
  const u = currentUser()!;
  await save('payouts', { id: newId(), date: p.date, time: p.time, at: nowIso(), amount: -p.amount, receivedBy: p.receivedBy, note: p.note, byId: u.id, byName: u.fullName, cancelOf: id, reason: why });
  await audit('payout.cancel', `Versement de ${ar(p.amount)} du ${fr(p.date)} annulé · motif : ${why}`, 'high');
}

export interface ContributionInput { date: string; time: string; amount: number | null; givenBy: string; note: string }
export function checkContribution(x: ContributionInput): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date)) return 'Indiquez la date de caisse.';
  if (!/^\d{2}:\d{2}$/.test(x.time)) return 'Indiquez l’heure.';
  if (x.amount == null || !Number.isInteger(x.amount) || x.amount <= 0) return 'Indiquez le montant apporté.';
  if (!x.givenBy.trim()) return 'Indiquez qui a apporté l’argent.';
  return null;
}
export async function addContribution(x: ContributionInput) {
  need('cash.contribution', 'enregistrer un apport du propriétaire');
  const err = checkContribution(x); if (err) throw new Error(err);
  if (get<Closing>('closings', closingId(x.date))?.status === 'closed') throw new Error(`La caisse du ${fr(x.date)} est clôturée : un responsable doit d’abord la rouvrir.`);
  const u = currentUser()!;
  const [p] = await save('contributions', { id: newId(), date: x.date, time: x.time, at: nowIso(), amount: x.amount!, givenBy: x.givenBy.trim(), note: x.note.trim(), byId: u.id, byName: u.fullName });
  await audit('contribution.add', `Apport du propriétaire de ${ar(x.amount!)} dans la caisse du ${fr(x.date)} par ${x.givenBy.trim()}${x.note.trim() ? ' · ' + x.note.trim() : ''}`, 'medium');
  return p as Contribution;
}
export async function cancelContribution(id: string, reason: string) {
  need('cash.contribution', 'annuler un apport du propriétaire');
  const p = get<Contribution>('contributions', id);
  if (!p || p.cancelOf) throw new Error('Apport introuvable.');
  if (all<Contribution>('contributions').some((x) => x.cancelOf === id)) throw new Error('Cet apport est déjà annulé.');
  const why = reason.replace(/\s+/g, ' ').trim();
  if (why.length < 3) throw new Error('Indiquez le motif de l’annulation.');
  if (get<Closing>('closings', closingId(p.date))?.status === 'closed') throw new Error(`La caisse du ${fr(p.date)} est clôturée : un responsable doit d’abord la rouvrir.`);
  const u = currentUser()!;
  await save('contributions', { id: newId(), date: p.date, time: p.time, at: nowIso(), amount: -p.amount, givenBy: p.givenBy, note: p.note, byId: u.id, byName: u.fullName, cancelOf: id, reason: why });
  await audit('contribution.cancel', `Apport de ${ar(p.amount)} du ${fr(p.date)} annulé · motif : ${why}`, 'high');
}

/**
 * Jours précédents à traiter (7 derniers jours) : ventes non payées par jour de commande et caisses non clôturées.
 * Affiché bien en vue à l'ouverture de la Caisse, avec un lien vers le bon jour.
 */
export function pendingDays(today: string, sales: Sale[], closings: Closing[], days = 7) {
  const from = addDaysIso(today, -days);
  const unpaid = new Map<string, { date: string; count: number; total: number }>();
  for (const s of unpaidSales(sales, cancelMap(sales))) {
    if (s.date >= today || s.date < from) continue;
    const x = unpaid.get(s.date) ?? { date: s.date, count: 0, total: 0 };
    x.count++; x.total += s.total; unpaid.set(s.date, x);
  }
  const unclosed: string[] = [];
  for (let i = days; i >= 1; i--) {
    const day = addDaysIso(today, -i);
    if (!sales.some((s) => s.date === day)) continue;
    if (closings.find((c) => c.date === day)?.status !== 'closed') unclosed.push(day);
  }
  return { unpaid: [...unpaid.values()].sort((a, b) => a.date.localeCompare(b.date)), unclosed };
}
const addDaysIso = (d: string, n: number) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

// ---------- Détail d'une ligne de la Caisse du jour (lecture seule) ----------
// ---------- Ce que chaque rôle voit de la caisse (1.7.2) ----------
/**
 * monthly : charges du mois en détail ; payouts : versements au propriétaire ; contributions : apports du propriétaire.
 * Sans ces droits, ces mouvements sont regroupés en « Sorties administration » / « Entrées administration » (montant total
 * seulement) : la caisse tombe toujours juste au comptage.
 */
export interface CashView { monthly: boolean; payouts: boolean; contributions: boolean }
export const FULL_VIEW: CashView = { monthly: true, payouts: true, contributions: true };
export const cashViewOf = (allowed: (p: string) => boolean): CashView => ({
  monthly: allowed('expenses.monthly'), payouts: allowed(perm('payouts', 'view')), contributions: allowed(perm('payouts', 'view')) || allowed('cash.contribution'),
});
export type CashLineKind = 'opening' | 'sales' | 'income' | 'contributions' | 'adminIn' | 'purchases' | 'charges' | 'payouts' | 'adminOut';
export interface CashLine { kind: CashLineKind; label: string; value: number }
/** Lignes de la caisse du jour selon le rôle : leur somme est toujours le solde théorique. */
export function cashLines(date: string, d: CashData, v: CashView = FULL_VIEW, s = daySummary(date, d)): CashLine[] {
  const ops = d.expenses.filter((e) => e.date === date && e.paidBy === 'cash' && e.imputation === 'month');
  const mOut = v.monthly ? 0 : sum(ops.filter((e) => e.flow === 'expense'));
  const mIn = v.monthly ? 0 : sum(ops.filter((e) => e.flow === 'income'));
  const adminIn = mIn + (v.contributions ? 0 : s.contributions);
  const adminOut = mOut + (v.payouts ? 0 : s.payouts);
  const out: CashLine[] = [
    { kind: 'opening', label: 'Fonds de caisse (début de journée)', value: s.opening },
    { kind: 'sales', label: `Ventes encaissées (${s.salesCount} ticket${s.salesCount > 1 ? 's' : ''}${s.cancelled ? `, ${s.cancelled} annulé${s.cancelled > 1 ? 's' : ''}` : ''})`, value: s.sales },
    { kind: 'income', label: 'Recettes diverses mises dans la caisse', value: s.incomeCash - mIn },
  ];
  if (v.contributions) out.push({ kind: 'contributions', label: 'Apports du propriétaire', value: s.contributions });
  if (adminIn) out.push({ kind: 'adminIn', label: 'Entrées administration', value: adminIn });
  out.push({ kind: 'purchases', label: 'Achats du jour payés par la caisse', value: -s.dailyPurchases });
  out.push({ kind: 'charges', label: v.monthly ? 'Autres charges payées par la caisse' : 'Achats de la semaine payés par la caisse', value: -(s.otherCharges - mOut) });
  if (v.payouts) out.push({ kind: 'payouts', label: 'Versements au propriétaire', value: -s.payouts });
  if (adminOut) out.push({ kind: 'adminOut', label: 'Sorties administration', value: -adminOut });
  return out;
}

export type CashDetailKind = 'opening' | 'sales' | 'income' | 'contributions' | 'purchases' | 'charges' | 'payouts' | 'theoretical' | 'paidLater' | 'unpaid' | 'otherDays';
export interface CashDetailItem { key: string; title: string; sub: string; amount: number; saleId?: string; lines?: string }
export interface CashDetail {
  kind: CashDetailKind; title: string; intro?: string;
  items: CashDetailItem[];
  /** Total par plat (ventes). */
  byItem?: { name: string; qty: number; total: number }[];
  total: number; totalLabel: string; empty: boolean;
}
const hhmmOf = (iso?: string) => (iso ? new Date(iso).toTimeString().slice(0, 5) : '');
const dmy = (iso: string) => { const d = new Date(iso); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };
const linesOf = (s: Sale) => s.lines.map((l) => `${l.qty} × ${l.name}`).join(', ');
const saleItem = (s: Sale, mode: 'paid' | 'unpaid' | 'other'): CashDetailItem => ({
  key: s.id, saleId: s.id, amount: s.total, lines: linesOf(s),
  title: `${s.number} · commande ${hhmmOf(s.at)}`,
  sub: [
    mode === 'unpaid' ? 'non payée' : s.paidAt ? `encaissé ${s.paidDate && s.paidDate !== s.date ? 'le ' + fr(s.paidDate) + ' ' : ''}à ${hhmmOf(s.paidAt)}${s.paidByName ? ' par ' + s.paidByName : ''}` : `payé à la commande${s.sellerName ? ' par ' + s.sellerName : ''}`,
    mode === 'other' ? `commande du ${fr(s.date)} (comptée ce jour-là)` : '',
    s.sellerName ? `serveur : ${s.sellerName}` : '',
  ].filter(Boolean).join(' · '),
});
const opItem = (e: Expense): CashDetailItem => ({
  key: e.id, amount: e.flow === 'expense' ? -e.total : e.total,
  title: `${e.cancelOf ? 'Annulation : ' : ''}${e.description || e.categoryName}`,
  sub: [e.categoryName, `${e.time || hhmmOf(e.at)}`, e.byName ? `saisi par ${e.byName}` : '', e.qty > 1 ? `${e.qty} ${e.unit || ''} × ${groupDigits(e.unitPrice)} Ar`.replace(/\s+/g, ' ') : '', e.reason ? `motif : ${e.reason}` : '', e.flow === 'expense' && e.imputation === 'week' ? 'charge répartie sur la semaine (entre les jours du lundi au dimanche, selon leurs ventes ; l’argent est sorti en entier ce jour)' : e.flow === 'expense' && e.imputation === 'month' ? 'charge répartie sur le mois (entre les jours, selon leurs ventes ; l’argent est sorti en entier ce jour)' : '', 'justificatif : aucun'].filter(Boolean).join(' · '),
});

/** Ce qui compose une ligne de la Caisse du jour : liste, total par plat, calcul du solde. Rien n'est modifié. */
export function cashDetail(kind: CashDetailKind, date: string, d: CashData, s = daySummary(date, d), v: CashView = FULL_VIEW): CashDetail {
  const cashOps = visibleExpenses(d.expenses, v).filter((e) => e.date === date && e.paidBy === 'cash').sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
  const mk = (title: string, items: CashDetailItem[], total: number, totalLabel = 'Total', extra: Partial<CashDetail> = {}): CashDetail =>
    ({ kind, title, items, total, totalLabel, empty: items.length === 0 && total === 0, ...extra });
  switch (kind) {
    case 'opening': {
      const op = openingOf(date, d.closings);
      const c = d.closings.find((x) => x.date === date);
      const h = [...(c?.history ?? [])].reverse().find((x) => x.action === 'opening');
      const prev = d.closings.find((x) => x.date === op.prevDate);
      const items: CashDetailItem[] = op.from === 'set'
        ? [{ key: 'op', title: 'Fonds de caisse saisi', sub: h ? `par ${h.byName ?? '—'} le ${dmy(h.at)} à ${hhmmOf(h.at)}` : 'saisie sans historique', amount: op.amount }]
        : op.from === 'previous'
          ? [{ key: 'op', title: `Repris de la clôture du ${fr(op.prevDate!)}`, sub: `argent compté par ${prev?.closedByName ?? '—'}${prev?.closedAt ? ` le ${dmy(prev.closedAt)} à ${hhmmOf(prev.closedAt)}` : ''}`, amount: op.amount }]
          : [];
      return mk('Fonds de caisse (début de journée)', items, op.amount, 'Fonds de caisse');
    }
    case 'sales': {
      const list = cashedIn(d.sales, date, date).list.sort((a, b) => a.at.localeCompare(b.at));
      const by = new Map<string, { name: string; qty: number; total: number }>();
      for (const x of list) for (const l of x.lines) { const k = by.get(l.name) ?? { name: l.name, qty: 0, total: 0 }; k.qty += l.qty; k.total += l.total; by.set(l.name, k); }
      return mk(`Ventes encaissées (${list.length} ticket${list.length > 1 ? 's' : ''})`, list.map((x) => saleItem(x, 'paid')), s.sales, 'Total encaissé',
        { byItem: [...by.values()].sort((a, b) => b.total - a.total), intro: s.cancelled ? `${s.cancelled} vente(s) annulée(s) non comptée(s).` : undefined });
    }
    case 'income': { const l = cashOps.filter((e) => e.flow === 'income'); return mk('Recettes diverses mises dans la caisse', l.map(opItem), sum(l)); }
    case 'contributions': {
      const list = contributionsIn(d.contributions, { from: date, to: date }).sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
      return mk('Apports du propriétaire', list.map((p) => ({ key: p.id, amount: p.amount, title: `${p.cancelOf ? 'Annulation de l’apport' : 'Apport'} de ${p.givenBy}`, sub: [`${fr(p.date)} ${p.time}`, p.byName ? `saisi par ${p.byName}` : '', p.note, p.reason ? `motif : ${p.reason}` : ''].filter(Boolean).join(' · ') })), s.contributions, 'Total',
        { intro: 'Argent mis dans la caisse par le propriétaire : ni recette, ni charge (le bénéfice ne change pas).' });
    }
    case 'purchases': return mk('Achats du jour payés par la caisse', cashOps.filter((e) => e.flow === 'expense' && e.imputation === 'day').map(opItem), -s.dailyPurchases);
    case 'charges': { const l = cashOps.filter((e) => e.flow === 'expense' && e.imputation !== 'day'); return mk(v.monthly ? 'Autres charges payées par la caisse' : 'Achats de la semaine payés par la caisse', l.map(opItem), -sum(l), 'Total', { intro: v.monthly ? 'Charges de la semaine ou du mois payées ce jour avec l’argent de la caisse.' : 'Achats de la semaine payés ce jour avec l’argent de la caisse.' }); }
    case 'payouts': {
      const list = payoutsIn(d.payouts, { from: date, to: date }).sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
      return mk('Versements au propriétaire', list.map((p) => ({ key: p.id, amount: -p.amount, title: `${p.cancelOf ? 'Annulation du versement' : 'Versement'} à ${p.receivedBy}`, sub: [`${fr(p.date)} ${p.time}`, p.byName ? `saisi par ${p.byName}` : '', p.note, p.reason ? `motif : ${p.reason}` : ''].filter(Boolean).join(' · ') })), -s.payouts);
    }
    case 'theoretical': {
      const rows: [string, number][] = cashLines(date, d, v, s).map((l, i) => [i === 0 ? l.label : (l.value < 0 || ['purchases', 'charges', 'payouts', 'adminOut'].includes(l.kind) ? '− ' : '+ ') + l.label.replace(/ mises dans la caisse$/, '').replace(/ \(.*\)$/, ''), l.value]);
      return { ...mk('Solde théorique : le calcul', rows.map(([t, v], i) => ({ key: 'r' + i, title: t, sub: '', amount: v })), s.theoretical, 'Solde théorique'), empty: false,
        intro: 'Argent qui doit se trouver dans la caisse : fonds de départ, plus ce qui est entré, moins ce qui est sorti.' };
    }
    case 'paidLater': return mk('Commandées ce jour, encaissées plus tard', s.paidLater.map((x) => saleItem(x, 'paid')), s.paidLater.reduce((a, x) => a + x.total, 0), 'Total', { intro: 'Comptées dans la caisse de ce jour (jour de la commande).' });
    case 'unpaid': return mk('Ventes non payées du jour', s.unpaid.map((x) => saleItem(x, 'unpaid')), s.unpaidTotal, 'Reste à encaisser', { intro: 'Pas comptées dans la caisse tant qu’elles ne sont pas encaissées.' });
    case 'otherDays': return mk('Reçu ce jour pour des commandes d’autres jours', s.paidForOtherDays.map((x) => saleItem(x, 'other')), s.paidForOtherDays.reduce((a, x) => a + x.total, 0), 'Total', { intro: 'Compté dans la caisse du jour de chaque commande, pas ici.' });
  }
}
