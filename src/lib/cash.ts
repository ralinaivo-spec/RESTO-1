// Caisse journalière (fonds, ventes, dépenses payées par la caisse, versements, solde théorique, argent compté,
// écart, clôture et réouverture) et versements hebdomadaires (semaine du lundi au dimanche).
// Un versement n'est PAS une dépense : c'est l'argent de la caisse remis au propriétaire.
import { all, get, newId, nowIso, save, type BaseRecord } from './db';
import { audit, can, currentUser } from './auth';
import { perm } from './permissions';
import { groupDigits } from './format';
import { addDays, mondayOf, rangeOf, type Range } from './period';
import { cancelMap, cashedIn, paidLater, unpaidSales, validSales, type Sale } from './sales';
import { imputedAmount, type Expense } from './expenses';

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
  dailyPurchases: number; otherCharges: number; payouts: number; theoretical: number;
  counted?: number; gap?: number; status: 'open' | 'closed';
}
export function daySummary(date: string, d: { sales: Sale[]; expenses: Expense[]; payouts: Payout[]; closings: Closing[] }): DaySummary {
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
  const theoretical = opening + salesNet + incomeCash - dailyPurchases - otherCharges - payouts;
  const c = d.closings.find((x) => x.date === date);
  const closed = c?.status === 'closed';
  return {
    paidLater: cashed.list.filter(paidLater),
    paidForOtherDays: validSales(d.sales).filter((x) => paidLater(x) && x.paidDate === date),
    opening, sales: salesNet, salesCount: cashed.count, unpaid, unpaidTotal: unpaid.reduce((a, s) => a + s.total, 0),
    cancelled: sales.filter((s) => s.kind === 'sale' && cancels.has(s.id)).length, incomeCash, dailyPurchases, otherCharges, payouts, theoretical,
    counted: closed ? c!.counted : undefined, gap: closed && c!.counted != null ? c!.counted - theoretical : undefined, status: closed ? 'closed' : 'open',
  };
}

export interface WeekSummary {
  range: Range; sales: number; incomeCash: number; cashExpenses: number; due: number; paid: number; remaining: number;
  payouts: Payout[]; gaps: number; closedDays: number;
  chargesImputed: number; income: number; result: number;
  days: { date: string; sales: number; cashExpenses: number; payouts: number; status: 'open' | 'closed' | 'none'; gap?: number }[];
}
/**
 * Semaine de versement (lundi → dimanche).
 *  - À verser = ventes + recettes mises en caisse − dépenses payées par la caisse.
 *  - Reste à verser = à verser − versements de la semaine (négatif : trop versé).
 *  - Résultat = ventes + recettes − charges imputées à la semaine (achats du jour, part des achats de la semaine,
 *    part des charges du mois au prorata des jours), qu'elles soient payées par la caisse ou par le propriétaire.
 */
export function weekSummary(anyDate: string, d: { sales: Sale[]; expenses: Expense[]; payouts: Payout[]; closings: Closing[] }): WeekSummary {
  const range = rangeOf('week', mondayOf(anyDate));
  const inW = (x: { date: string }) => x.date >= range.from && x.date <= range.to;
  const ex = d.expenses.filter(inW);
  const sales = salesTotal(d.sales, range);
  const incomeCash = sum(ex.filter((e) => e.flow === 'income' && e.paidBy === 'cash'));
  const income = sum(ex.filter((e) => e.flow === 'income'));
  const cashExpenses = sum(ex.filter((e) => e.flow === 'expense' && e.paidBy === 'cash'));
  const pays = payoutsIn(d.payouts, range);
  const paid = sum(pays);
  const due = sales + incomeCash - cashExpenses;
  const chargesImputed = d.expenses.filter((e) => e.flow === 'expense').reduce((s, e) => s + imputedAmount(e, range), 0);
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
    range, sales, incomeCash, cashExpenses, due, paid, remaining: due - paid,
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
