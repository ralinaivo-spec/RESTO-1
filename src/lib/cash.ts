// Caisse journalière (fonds, ventes, dépenses payées par la caisse, versements, solde théorique, argent compté,
// écart, clôture et réouverture) et versements hebdomadaires (semaine du lundi au dimanche).
// Un versement n'est PAS une dépense : c'est l'argent de la caisse remis au propriétaire.
import { all, get, newId, nowIso, save, type BaseRecord } from './db';
import { audit, can, currentUser } from './auth';
import { perm } from './permissions';
import { groupDigits } from './format';
import { addDays, mondayOf, rangeOf, type Range } from './period';
import { assertWeekOpen, cancelMap, cashDateOf, cashedIn, paidLater, unpaidSales, validSales, weekLockId, weekLockRecord, type Sale, type WeekLock } from './sales';
import { SUPERADMIN_ROLE } from './permissions';
import { makeImputer, scopeExpenses, type Expense } from './expenses';

export interface Closing extends BaseRecord {
  date: string; status: 'open' | 'closed'; opening?: number; counted?: number; theoretical?: number; gap?: number; note?: string;
  closedAt?: string; closedByName?: string;
  unpaidAtClose?: { id: string; number: string; total: number }[];   // commandes non payées au moment de la clôture
  history?: { at: string; byName?: string; action: 'close' | 'reopen' | 'opening' | 'fix'; detail: string }[];
}
export interface Payout extends BaseRecord {
  date: string; time: string; at: string; amount: number; receivedBy: string; note: string; byId?: string; byName?: string;
  /** Personne qui a remis l'argent au patron (1.7.4 ; avant : la personne qui a saisi). */
  handedBy?: string;
  /** D'où vient l'argent versé (1.7.4) : 'admin' = argent remis par la Gérante à l'Administrateur (ne touche pas la Caisse du jour) ;
   *  'cash' ou absent (anciens versements) = pris directement dans la caisse du jour. */
  from?: 'cash' | 'admin';
  /** Semaine payée (lundi, 1.7.5) : un versement fait le lundi 14/12 pour la semaine du 07/12 compte pour la semaine du 07/12.
   *  Absent (anciens versements) : semaine de sa date. */
  week?: string;
  /** Versé avant la fin de la semaine payée, sur choix explicite et confirmé (1.7.6). */
  early?: boolean;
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
/** Versements sortis de la Caisse du jour (les anciens, ou « pris dans la caisse ») : seuls ceux-là changent le solde du jour. */
/** Semaine (lundi) à laquelle un versement est rattaché. */
export const payWeek = (p: Pick<Payout, 'date' | 'week'>) => p.week ?? mondayOf(p.date);
export const fromCash = (p: Payout) => (p.from ?? 'cash') === 'cash';

/**
 * Fonds de caisse au début du jour (1.7.9) : 0 Ar par défaut. Chaque soir, après la clôture, la Gérante remet tout l'argent
 * compté à l'Administrateur : la caisse repart de 0 le lendemain (plus de report de la clôture de la veille).
 * Seule exception : « Monnaie laissée en caisse ce matin », saisie à la main (notée au journal), ou le fonds enregistré
 * dans une clôture déjà faite (inchangée).
 */
export function openingOf(date: string, closings: Closing[]): { amount: number; from: 'set' | 'previous' | 'none'; prevDate?: string; prevClosed?: boolean } {
  const c = closings.find((x) => x.date === date);
  const prev = closings.find((x) => x.date === addDays(date, -1));
  if (c?.opening != null) return { amount: c.opening, from: 'set', prevDate: addDays(date, -1), prevClosed: prev?.status === 'closed' };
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
  const payouts = sum(payoutsIn(d.payouts, day).filter(fromCash));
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

// ---------- Bénéfice réel (1.8.8) : bénéfice selon ventes saisies + écarts de caisse des jours clôturés ----------
/** Libellés des 3 lignes, les mêmes partout (Rapports, Versements, WhatsApp, PDF, exports). */
export const PROFIT_LABELS = { entered: 'Bénéfice selon ventes saisies', gaps: 'Écarts de caisse (ventes non saisies / manques)', real: 'Bénéfice réel', unshared: 'Écarts de caisse (non répartis)' };
/**
 * Écart (compté − solde théorique) de chaque jour clôturé de la période : + excédent, − manque. Un jour pas encore clôturé
 * n'a pas d'écart. Mêmes chiffres que la Caisse du jour (daySummary), calculés en un seul passage (une année de données).
 */
export function closedGaps(r: Range, d: CashData): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of d.closings) if (c.status === 'closed' && c.counted != null && c.date >= r.from && c.date <= r.to) out.set(c.date, c.counted - (c.opening ?? 0));
  if (!out.size) return out;
  const add = (date: string, v: number) => { const g = out.get(date); if (g != null) out.set(date, g + v); };
  for (const s of cashedIn(d.sales, r.from, r.to).list) add(cashDateOf(s), -s.total);
  for (const e of d.expenses) if (e.paidBy === 'cash') add(e.date, e.flow === 'income' ? -e.total : e.total);
  for (const p of d.payouts) if (fromCash(p)) add(p.date, p.amount);
  for (const p of d.contributions ?? []) add(p.date, -p.amount);
  return out;
}
export const sumGaps = (g: Map<string, number>, r?: Range) => { let t = 0; for (const [date, v] of g) if (!r || (date >= r.from && date <= r.to)) t += v; return t; };

export interface WeekSummary {
  range: Range; sales: number; incomeCash: number; cashExpenses: number; due: number; paid: number; remaining: number;
  /** Apports du propriétaire de la semaine et net reçu par le propriétaire (versements − apports). */
  contributed: number; netPaid: number; contributions: Contribution[];
  payouts: Payout[]; gaps: number; closedDays: number;
  chargesImputed: number; income: number;
  /** Bénéfice selon ventes saisies ; realResult = result + gaps (bénéfice réel, 1.8.8). */
  result: number; realResult: number;
  /** Circuit réel (1.7.4) : argent remis par la Gérante aux clôtures (ventes + recettes − dépenses caisse + écart, jours clôturés),
   *  argent des jours pas encore clôturés (provisoire), achats et recettes passés par l'Administrateur. */
  handed: number;
  /** Dans l'argent remis mais pas gagné par le restaurant cette semaine : monnaie laissée le matin + apports − versements pris dans la caisse. */
  handedAdjust: number;
  pending: number; unclosed: string[]; adminExpenses: number; adminIncome: number; adminList: Expense[];
  days: { date: string; sales: number; cashExpenses: number; payouts: number; status: 'open' | 'closed' | 'none'; gap?: number }[];
}
/**
 * Semaine de versement (lundi → dimanche).
 *  - Circuit réel (1.7.4) : chaque soir la Gérante clôture et remet l'argent à l'Administrateur ; il paie les grosses dépenses
 *    avec cet argent et verse le reste au grand patron.
 *  - À verser = argent remis aux clôtures (ventes + recettes en caisse − dépenses caisse + écart) + jours pas encore clôturés
 *    − dépenses payées par l'Administrateur + recettes reçues par l'Administrateur.
 *  - Net reçu par le propriétaire = versements − apports du propriétaire (mouvements de trésorerie, hors bénéfice).
 *  - Reste à verser = à verser − net reçu (négatif : trop versé).
 *  - Bénéfice réel = résultat + écarts de caisse des jours clôturés (1.8.8) ; « À verser » ne change pas.
 *  - Résultat (selon ventes saisies) = ventes + recettes − charges imputées à la semaine (achats du jour, part des achats de la semaine,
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
  const pays = d.payouts.filter((p) => payWeek(p) === range.from);
  const paid = sum(pays);
  const contribs = contributionsIn(d.contributions, range);
  const contributed = sum(contribs);
  const adminExpenses = sum(ex.filter((e) => e.flow === 'expense' && e.paidBy === 'admin'));
  const adminIncome = sum(ex.filter((e) => e.flow === 'income' && e.paidBy === 'admin'));
  const imp = makeImputer(d.sales);
  const chargesImputed = d.expenses.filter((e) => e.flow === 'expense').reduce((s, e) => s + imp.amount(e, range), 0);
  const days: WeekSummary['days'] = [];
  let gaps = 0, closedDays = 0, handed = 0, handedAdjust = 0, pending = 0;
  const unclosed: string[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(range.from, i);
    const ds = daySummary(date, d);
    const c = d.closings.find((x) => x.date === date);
    const net = ds.sales + ds.incomeCash - ds.dailyPurchases - ds.otherCharges;
    // 1.8.3 : argent remis à l'Administrateur = l'argent compté à la clôture (jamais diminué d'un fonds de caisse).
    if (ds.gap != null) { gaps += ds.gap; closedDays++; handed += ds.counted ?? 0; handedAdjust += ds.opening + ds.contributions - ds.payouts; }
    else { pending += net; if (net || ds.unpaid.length || ds.payouts || ds.contributions || c) unclosed.push(date); }
    days.push({ date, sales: ds.sales, cashExpenses: ds.dailyPurchases + ds.otherCharges - ds.incomeCash, payouts: ds.payouts, status: c ? c.status : 'none', gap: ds.gap });
  }
  // À verser au grand patron = argent remis par la Gérante (+ jours pas encore clôturés) − achats payés par l'Administrateur.
  const due = handed - handedAdjust + pending - adminExpenses + adminIncome;
  const cancelledEx = new Set(d.expenses.filter((e) => e.cancelOf).map((e) => e.cancelOf));
  const adminList = ex.filter((e) => e.flow === 'expense' && e.paidBy === 'admin' && !e.cancelOf && !cancelledEx.has(e.id)).sort((a, b) => b.total - a.total);
  return {
    handed, handedAdjust, pending, unclosed, adminExpenses, adminIncome, adminList,
    range, sales, incomeCash, cashExpenses, due, paid, remaining: due - (paid - contributed),
    contributed, netPaid: paid - contributed, contributions: contribs.filter((p) => !p.cancelOf),
    payouts: pays.filter((p) => !p.cancelOf),
    gaps, closedDays, chargesImputed, income, result: sales + income - chargesImputed, realResult: sales + income - chargesImputed + gaps, days,
  };
}

// ---------- Écriture ----------
const need = (p: string, what: string) => { if (!can(currentUser(), p)) throw new Error(`Vous n'avez pas le droit de ${what}.`); };
const fr = (d: string) => d.split('-').reverse().join('/');
const ar = (n: number) => `${groupDigits(n)} Ar`;
const hist = (c: Closing | undefined, action: 'close' | 'reopen' | 'opening' | 'fix', detail: string) =>
  [...(c?.history ?? []), { at: nowIso(), byName: currentUser()?.fullName, action, detail }];

export async function setOpening(date: string, amount: number) {
  need(perm('cash', 'add'), 'saisir la monnaie laissée en caisse');
  assertWeekOpen(date, 'monnaie laissée en caisse');
  if (!Number.isInteger(amount) || amount < 0) throw new Error('Montant invalide.');
  const c = get<Closing>('closings', closingId(date));
  if (c?.status === 'closed') throw new Error('La caisse de ce jour est clôturée.');
  await save('closings', { id: closingId(date), date, status: 'open', opening: amount, history: hist(c, 'opening', `Monnaie laissée en caisse ce matin : ${ar(amount)}`) });
  await audit('cash.opening', `Monnaie laissée en caisse le matin du ${fr(date)} : ${ar(amount)}`, 'medium');
}

export async function closeDay(date: string, counted: number, note: string, summary: DaySummary, ackUnpaid = false) {
  need(perm('cash', 'validate'), 'clôturer la caisse');
  assertWeekOpen(date, 'clôture');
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
  await lockIfPaid(mondayOf(date)).catch(() => {});
}

const unpaidTxt = (l: Sale[]) => (l.length ? ` · ${l.length} vente(s) non payée(s) : ${l.map((x) => x.number).join(', ')} (${ar(l.reduce((a, x) => a + x.total, 0))})` : '');

export async function reopenDay(date: string, reason: string) {
  need('cash.reopen', 'rouvrir une caisse clôturée');
  assertWeekOpen(date, 'réouverture de la caisse');
  const c = get<Closing>('closings', closingId(date));
  if (c?.status !== 'closed') throw new Error('Cette caisse n’est pas clôturée.');
  const why = reason.replace(/\s+/g, ' ').trim();
  if (why.length < 3) throw new Error('Indiquez le motif de la réouverture.');
  // Fonds repris automatiquement de la veille (avant 1.7.9, jamais saisi à la main) : remis à 0 à la réouverture.
  const auto = c.opening != null && c.opening !== 0 && !(c.history ?? []).some((h) => h.action === 'opening');
  await save('closings', { id: c.id, status: 'open', counted: undefined, gap: undefined, ...(auto ? { opening: undefined } : {}), history: hist(c, 'reopen', `Réouverture : ${why}${auto ? ` · fonds de caisse repris de la veille (${ar(c.opening!)}) remis à 0 Ar` : ''}`) } as any);
  await audit('cash.reopen', `Réouverture de la caisse du ${fr(date)} · motif : ${why}`, 'high');
}

export interface PayoutInput { date: string; time: string; amount: number | null; receivedBy?: string; handedBy?: string; note: string; from?: 'cash' | 'admin'; week?: string; early?: boolean }
export function checkPayout(x: PayoutInput): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date)) return 'Indiquez la date.';
  if (!/^\d{2}:\d{2}$/.test(x.time)) return 'Indiquez l’heure.';
  if (x.amount == null || !Number.isInteger(x.amount) || x.amount <= 0) return 'Indiquez le montant versé.';
  if (x.week && x.date < x.week) return 'La date du versement est avant le début de la semaine payée.';
  return null;
}
export async function addPayout(x: PayoutInput) {
  need(perm('payouts', 'add'), 'enregistrer des versements');
  const err = checkPayout(x); if (err) throw new Error(err);
  const from = x.from ?? 'admin';
  const week = x.week ?? mondayOf(x.date);
  assertWeekOpen(week, 'nouveau versement');
  if (!weekFinished(week) && !x.early) throw new Error(`La semaine du ${fr(week)} au ${fr(addDays(week, 6))} n’est pas terminée : le versement de la semaine se fait pour une semaine terminée (lundi → dimanche). Pour verser quand même, cochez « Verser avant la fin de la semaine ».`);
  if (from === 'cash') assertWeekOpen(x.date, 'versement pris dans la caisse');
  if (from === 'cash' && get<Closing>('closings', closingId(x.date))?.status === 'closed') throw new Error(`La caisse du ${fr(x.date)} est clôturée : un responsable doit d’abord la rouvrir.`);
  const u = currentUser()!;
  const early = !weekFinished(week);
  const [p] = await save('payouts', { id: newId(), from, week, ...(early ? { early: true } : {}), date: x.date, time: x.time, at: nowIso(), amount: x.amount!, receivedBy: (x.receivedBy ?? '').trim() || 'Grand patron', ...((x.handedBy ?? '').trim() ? { handedBy: x.handedBy!.trim() } : {}), note: x.note.trim(), byId: u.id, byName: u.fullName });
  await audit('payout.add', `Versement au grand patron de ${ar(x.amount!)} le ${fr(x.date)} à ${x.time} pour la semaine du ${fr(week)} au ${fr(addDays(week, 6))}${early ? ' (avant la fin de la semaine, confirmé)' : ''}${x.note.trim() ? ` · ${x.note.trim()}` : ''}`, 'medium');
  await lockIfPaid(week);
  return p as Payout;
}
export async function cancelPayout(id: string, reason: string) {
  need(perm('payouts', 'delete'), 'annuler des versements');
  const p = get<Payout>('payouts', id);
  if (!p || p.cancelOf) throw new Error('Versement introuvable.');
  if (all<Payout>('payouts').some((x) => x.cancelOf === id)) throw new Error('Ce versement est déjà annulé.');
  const why = reason.replace(/\s+/g, ' ').trim();
  if (why.length < 3) throw new Error('Indiquez le motif de l’annulation.');
  assertWeekOpen(payWeek(p), 'annulation de versement');
  if (fromCash(p) && get<Closing>('closings', closingId(p.date))?.status === 'closed') throw new Error(`La caisse du ${fr(p.date)} est clôturée : un responsable doit d’abord la rouvrir.`);
  const u = currentUser()!;
  await save('payouts', { id: newId(), from: p.from ?? 'cash', week: payWeek(p), date: p.date, time: p.time, at: nowIso(), amount: -p.amount, receivedBy: p.receivedBy, handedBy: p.handedBy, note: p.note, byId: u.id, byName: u.fullName, cancelOf: id, reason: why });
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
  assertWeekOpen(x.date, 'apport du propriétaire');
  const err = checkContribution(x); if (err) throw new Error(err);
  if (get<Closing>('closings', closingId(x.date))?.status === 'closed') throw new Error(`La caisse du ${fr(x.date)} est clôturée : un responsable doit d’abord la rouvrir.`);
  const u = currentUser()!;
  const [p] = await save('contributions', { id: newId(), date: x.date, time: x.time, at: nowIso(), amount: x.amount!, givenBy: x.givenBy.trim(), note: x.note.trim(), byId: u.id, byName: u.fullName });
  await audit('contribution.add', `Apport du propriétaire de ${ar(x.amount!)} dans la caisse du ${fr(x.date)} par ${x.givenBy.trim()}${x.note.trim() ? ' · ' + x.note.trim() : ''}`, 'medium');
  return p as Contribution;
}
export async function cancelContribution(id: string, reason: string) {
  need('cash.contribution', 'annuler un apport du propriétaire');
  const p0 = get<Contribution>('contributions', id); assertWeekOpen(p0?.date, 'annulation d’apport');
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

// ---------- Semaine de versement : les 7 jours et le rapprochement « À verser » → « Résultat » (1.7.4) ----------
export interface WeekDay {
  date: string; status: 'closed' | 'open' | 'none'; future: boolean; activity: boolean;
  closedBy?: string; closedAt?: string; note?: string;
  sales: number; salesCount: number; cashExpenses: number; incomeCash: number; contributions: number; payouts: number;
  theoretical: number; counted?: number; gap?: number;
  /** Argent du jour : ventes + recettes en caisse − dépenses caisse. Remis à l'Administrateur = l'argent compté à la clôture (1.8.3). */
  net: number; handed?: number;
}
/** Les 7 jours (lundi → dimanche) : clôture de la Gérante et chiffres de la Caisse du jour de chaque jour. */
export function weekDays(anyDate: string, d: CashData, today = ymdLocal()): WeekDay[] {
  const range = rangeOf('week', mondayOf(anyDate));
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(range.from, i);
    const s = daySummary(date, d);
    const c = d.closings.find((x) => x.date === date);
    const cashExpenses = s.dailyPurchases + s.otherCharges;
    const net = s.sales + s.incomeCash - cashExpenses;
    return {
      date, status: c?.status === 'closed' ? 'closed' : c ? 'open' : 'none', future: date > today,
      activity: !!(s.sales || s.salesCount || cashExpenses || s.incomeCash || s.contributions || s.payouts || s.unpaid.length),
      closedBy: c?.status === 'closed' ? c.closedByName : undefined, closedAt: c?.status === 'closed' ? c.closedAt : undefined, note: c?.status === 'closed' ? c.note : undefined,
      sales: s.sales, salesCount: s.salesCount, cashExpenses, incomeCash: s.incomeCash, contributions: s.contributions, payouts: s.payouts,
      theoretical: s.theoretical, counted: s.counted, gap: s.gap, net, handed: s.gap != null ? s.counted ?? 0 : undefined,
    };
  });
}
const ymdLocal = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };

export interface RecoLine { key: string; label: string; amount: number; hint?: string }
/**
 * Rapprochement « À verser au grand patron » → « Bénéfice réel de la semaine », ligne par ligne avec la cause.
 * Les écarts de caisse sont des deux côtés (argent compté et bénéfice réel) : ils ne font plus de différence (1.8.8).
 * Avec le circuit réel (achats payés par la caisse ou par l'Administrateur), les deux tombent juste ; ce qui reste vient de :
 * recettes remises au propriétaire, dépenses payées par le propriétaire hors restaurant, et le décalage entre
 * l'argent sorti cette semaine et la part de la semaine (charges du mois, achats de la semaine payés une autre semaine).
 * La somme est exacte (contrôle `ok`). Info hors calcul : commandes de la semaine pas encore payées.
 */
export function weekReconcile(anyDate: string, d: CashData, w = weekSummary(anyDate, d)) {
  const r = w.range;
  const inW = (x: { date: string }) => x.date >= r.from && x.date <= r.to;
  const imp = makeImputer(d.sales);
  let monthPaid = 0, monthShare = 0, owner = 0, weekDiff = 0, dayDiff = 0;
  for (const e of d.expenses) {
    if (e.flow !== 'expense') continue;
    const share = imp.amount(e, r);
    const out = e.paidBy !== 'owner' && inW(e) ? e.total : 0;
    if (e.paidBy === 'owner') owner -= share;
    else if (e.imputation === 'month') { monthPaid += out; monthShare -= share; }
    else if (e.imputation === 'week') weekDiff += out - share;
    else dayDiff += out - share;
  }
  const ownerIncome = sum(d.expenses.filter((e) => inW(e) && e.flow === 'income' && e.paidBy === 'owner'));
  const lines: RecoLine[] = [
    { key: 'ownerIncome', label: 'Recettes diverses remises directement au propriétaire', amount: ownerIncome, hint: 'comptent dans le résultat, mais ne sont passées ni par la caisse ni par l’Administrateur' },
    { key: 'owner', label: 'Dépenses payées par le Propriétaire, hors restaurant (part de cette semaine)', amount: owner, hint: 'jamais sorties de l’argent du restaurant, mais ce sont bien des charges' },
    { key: 'monthPaid', label: 'Charges du mois payées cette semaine (sorties en entier)', amount: monthPaid, hint: 'salaires, loyer, JIRAMA… payés en entier cette semaine, mais répartis sur tout le mois dans le résultat' },
    { key: 'monthShare', label: 'Part de cette semaine des charges du mois', amount: monthShare, hint: 'part qui revient à cette semaine, au prorata des ventes, même si la charge est payée une autre semaine' },
    { key: 'weekDiff', label: 'Achats de la semaine : argent sorti cette semaine − part de cette semaine', amount: weekDiff, hint: 'un achat « de la semaine » payé une autre semaine, ou pas encore réparti' },
    { key: 'dayDiff', label: 'Achats du jour : argent sorti cette semaine − part de cette semaine', amount: dayDiff },
  ].filter((l) => l.amount !== 0);
  const total = w.due + lines.reduce((a, l) => a + l.amount, 0);
  const unpaid = unpaidSales(d.sales.filter(inW), cancelMap(d.sales.filter(inW)));
  return { due: w.due, lines, result: w.realResult, total, ok: total === w.realResult, unpaidCount: unpaid.length, unpaidTotal: unpaid.reduce((a, x) => a + x.total, 0) };
}

// ---------- Semaine versée : verrouillage, réouverture (1.7.5) ----------
const allData = (): CashData => ({ sales: all<Sale>('sales'), expenses: all<Expense>('expenses'), payouts: all<Payout>('payouts'), closings: all<Closing>('closings'), contributions: all<Contribution>('contributions') });
export type WeekPayState = 'none' | 'partial' | 'paid';
/** État du versement d'une semaine : rien, partiel, entièrement versé. */
export const weekPayState = (w: WeekSummary): WeekPayState => (w.paid <= 0 ? 'none' : w.remaining > 0 ? 'partial' : 'paid');
/**
 * Peut-on verrouiller ? Semaine terminée (dimanche passé), entièrement versée, tous les jours avec de l'activité clôturés.
 * Sinon, la raison (affichée sur la page).
 */
export function lockBlocker(w: WeekSummary, today = ymdLocal()): string | null {
  if (weekPayState(w) !== 'paid') return w.paid > 0 ? 'versement partiel : la semaine sera verrouillée quand tout sera versé' : 'rien n’est encore versé';
  if (w.range.to >= today) return 'la semaine n’est pas finie (verrouillage après le dimanche)';
  if (w.unclosed.length) return `jour(s) non clôturé(s) : ${w.unclosed.map(fr).join(', ')}`;
  return null;
}
/** Verrouille la semaine si elle est entièrement versée (appelé après un versement ou une clôture). Ne reverrouille pas une semaine rouverte. */
export async function lockIfPaid(monday: string, force = false) {
  const lock = weekLockRecord(monday);
  if (lock?.status === 'locked' || (lock?.reopenedAt && !force)) return false;
  const w = weekSummary(monday, allData());
  if (lockBlocker(w)) return false;
  const u = currentUser();
  const detail = `À verser ${ar(w.due)} · versé ${ar(w.paid)} · bénéfice réel ${ar(w.realResult)}${w.gaps ? ` (selon ventes saisies ${ar(w.result)}, écarts de caisse ${ar(w.gaps)})` : ''}`;
  await save('settings', { id: weekLockId(w.range.from), kind: 'weekLock', monday: w.range.from, status: 'locked', lockedAt: nowIso(), lockedByName: u?.fullName, due: w.due, paid: w.paid, result: w.result, gaps: w.gaps, realResult: w.realResult,
    history: [...(lock?.history ?? []), { at: nowIso(), byName: u?.fullName, action: 'lock', detail }] } as Partial<WeekLock>);
  await audit('week.lock', `Semaine du ${fr(w.range.from)} au ${fr(w.range.to)} entièrement versée et verrouillée : ${detail}`, 'medium');
  return true;
}
/**
 * Semaine verrouillée avant la 1.8.8 : le bénéfice enregistré ne comprenait pas les écarts de caisse. On garde le chiffre
 * enregistré et on le signale (seulement s'il y a eu des écarts).
 */
export function lockWithoutGaps(lock: WeekLock | undefined, w: Pick<WeekSummary, 'gaps'>): number | null {
  return lock?.status === 'locked' && lock.realResult == null && lock.result != null && w.gaps !== 0 ? lock.result : null;
}
/** Verrouiller à nouveau une semaine rouverte (après correction), par l'Administrateur. */
export async function relockWeek(monday: string) {
  need(perm('payouts', 'add'), 'verrouiller une semaine');
  const w = weekSummary(monday, allData());
  const why = lockBlocker(w); if (why) throw new Error(`Impossible de verrouiller : ${why}.`);
  await lockIfPaid(monday, true);
}
/** Rouvrir une semaine versée : Super Administrateur seulement, motif obligatoire ; le rapport devra être renvoyé au patron. */
export async function reopenWeek(monday: string, reason: string) {
  const u = currentUser();
  if (u?.roleId !== SUPERADMIN_ROLE) throw new Error('Seul le Super Administrateur peut rouvrir une semaine versée.');
  const lock = weekLockRecord(monday);
  if (lock?.status !== 'locked') throw new Error('Cette semaine n’est pas verrouillée.');
  const why = reason.replace(/\s+/g, ' ').trim();
  if (why.length < 3) throw new Error('Indiquez le motif de la réouverture.');
  await save('settings', { id: lock.id, status: 'open', reopenedAt: nowIso(), reopenedByName: u.fullName, reopenReason: why, reportSentAt: undefined,
    history: [...(lock.history ?? []), { at: nowIso(), byName: u.fullName, action: 'reopen', detail: why }] } as Partial<WeekLock>);
  await audit('week.reopen', `Semaine du ${fr(monday)} au ${fr(addDays(monday, 6))} rouverte · motif : ${why} · le rapport de la semaine devra être renvoyé au patron`, 'high');
}
/** Note l'envoi du rapport de la semaine (enlève le rappel « à renvoyer » après une réouverture). */
export async function noteWeekReportSent(monday: string) {
  const lock = weekLockRecord(monday);
  if (lock?.reopenedAt) await save('settings', { id: lock.id, reportSentAt: nowIso() } as Partial<WeekLock>);
}
/** Rattacher un versement à une autre semaine (ex. versement du lundi 14/12 pour la semaine du 07/12). Noté au journal. */
export async function movePayoutWeek(id: string, monday: string) {
  need(perm('payouts', 'add'), 'modifier un versement');
  const p = get<Payout>('payouts', id);
  if (!p || p.cancelOf) throw new Error('Versement introuvable.');
  if (all<Payout>('payouts').some((x) => x.cancelOf === id)) throw new Error('Ce versement est annulé.');
  const to = mondayOf(monday), from = payWeek(p);
  if (to === from) return;
  if (p.date < to) throw new Error('Un versement ne peut pas payer une semaine qui commence après sa date.');
  assertWeekOpen(from, 'changement de semaine'); assertWeekOpen(to, 'changement de semaine');
  await save('payouts', { id: p.id, week: to } as Partial<Payout>);
  await audit('payout.week', `Versement de ${ar(p.amount)} du ${fr(p.date)} rattaché à la semaine du ${fr(to)} au ${fr(addDays(to, 6))} (avant : semaine du ${fr(from)})`, 'medium');
  await lockIfPaid(to);
}

// ---------- Ce que chaque rôle voit de la caisse (1.7.2) ----------
/**
 * monthly : charges du mois en détail ; payouts : versements au propriétaire ; contributions : apports du propriétaire.
 * Sans ces droits, ces mouvements sont regroupés en « Sorties administration » / « Entrées administration » (montant total
 * seulement) : la caisse tombe toujours juste au comptage.
 */
export interface CashView { monthly: boolean; payouts: boolean; contributions: boolean; all?: boolean; meId?: string; meName?: string }
export const FULL_VIEW: CashView = { monthly: true, payouts: true, contributions: true, all: true };
/** 1.8.1 : sans le droit « toutes les dépenses », les opérations de caisse saisies par d'autres sont aussi regroupées en « Sorties / Entrées administration ». */
export const cashViewOf = (allowed: (p: string) => boolean, me?: { id: string; fullName: string }): CashView => ({
  monthly: allowed('expenses.monthly'), payouts: allowed(perm('payouts', 'view')), contributions: allowed(perm('payouts', 'view')) || allowed('cash.contribution'),
  all: allowed('expenses.all'), meId: me?.id, meName: me?.fullName,
});
/** Opérations payées par la caisse ce jour, visibles en détail ou non selon le rôle. */
function cashOpsOf(date: string, d: CashData, v: CashView) {
  const day = d.expenses.filter((e) => e.date === date && e.paidBy === 'cash');
  const seen = new Set(scopeExpenses(d.expenses, v).map((e) => e.id));
  return { shown: day.filter((e) => seen.has(e.id)), hidden: day.filter((e) => !seen.has(e.id)) };
}
export type CashLineKind = 'opening' | 'sales' | 'income' | 'contributions' | 'adminIn' | 'purchases' | 'charges' | 'payouts' | 'adminOut';
export interface CashLine { kind: CashLineKind; label: string; value: number }
/** Lignes de la caisse du jour selon le rôle : leur somme est toujours le solde théorique. */
export function cashLines(date: string, d: CashData, v: CashView = FULL_VIEW, s = daySummary(date, d)): CashLine[] {
  const { hidden } = cashOpsOf(date, d, v);
  const hDay = sum(hidden.filter((e) => e.flow === 'expense' && e.imputation === 'day'));
  const hOther = sum(hidden.filter((e) => e.flow === 'expense' && e.imputation !== 'day'));
  const mIn = sum(hidden.filter((e) => e.flow === 'income'));
  const adminIn = mIn + (v.contributions ? 0 : s.contributions);
  const adminOut = hDay + hOther + (v.payouts ? 0 : s.payouts);
  const out: CashLine[] = [
    ...(s.opening ? [{ kind: 'opening' as const, label: 'Monnaie laissée en caisse ce matin', value: s.opening }] : []),
    { kind: 'sales', label: `Ventes encaissées (${s.salesCount} ticket${s.salesCount > 1 ? 's' : ''}${s.cancelled ? `, ${s.cancelled} annulé${s.cancelled > 1 ? 's' : ''}` : ''})`, value: s.sales },
    { kind: 'income', label: 'Recettes diverses mises dans la caisse', value: s.incomeCash - mIn },
  ];
  if (v.contributions) out.push({ kind: 'contributions', label: 'Apports du propriétaire', value: s.contributions });
  if (adminIn) out.push({ kind: 'adminIn', label: 'Entrées administration', value: adminIn });
  out.push({ kind: 'purchases', label: 'Achats du jour payés par la caisse', value: -(s.dailyPurchases - hDay) });
  out.push({ kind: 'charges', label: v.monthly ? 'Autres charges payées par la caisse' : 'Achats de la semaine payés par la caisse', value: -(s.otherCharges - hOther) });
  if (v.payouts) out.push({ kind: 'payouts', label: 'Versements au propriétaire', value: -s.payouts });
  if (adminOut) out.push({ kind: 'adminOut', label: 'Sorties administration', value: -adminOut });
  return out;
}

// ---------- Détail d'une ligne de la Caisse du jour (lecture seule) ----------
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
/** Ligne d'achat dans le détail : nom en gras, puis une ligne courte (catégorie · heure · saisi par · quantité × prix). */
const opItem = (e: Expense): CashDetailItem => ({
  key: e.id, amount: e.flow === 'expense' ? -e.total : e.total,
  title: `${e.cancelOf ? 'Annulation : ' : ''}${e.description || e.categoryName}`,
  sub: [e.categoryName, `${e.time || hhmmOf(e.at)}`, e.byName ? `saisi par ${e.byName}` : '', e.qty > 1 ? `${groupDigits(e.qty)} ${e.unit || ''} × ${groupDigits(e.unitPrice)} Ar`.replace(/\s+/g, ' ') : '', e.reason ? `motif : ${e.reason}` : ''].filter(Boolean).join(' · '),
});
/** Explication des charges réparties, une seule fois en haut de la fenêtre (et non sur chaque ligne). */
const spreadIntro = (l: Expense[]) => {
  const w = l.some((e) => e.flow === 'expense' && e.imputation === 'week'), m = l.some((e) => e.flow === 'expense' && e.imputation === 'month');
  if (!w && !m) return '';
  return ` L’argent est sorti en entier ce jour ; ${w ? 'charge répartie sur la semaine (du lundi au dimanche)' : 'charge répartie sur le mois'}${w && m ? ' ou sur le mois' : ''}, entre les jours selon leurs ventes.`;
};

/** Ce qui compose une ligne de la Caisse du jour : liste, total par plat, calcul du solde. Rien n'est modifié. */
export function cashDetail(kind: CashDetailKind, date: string, d: CashData, s = daySummary(date, d), v: CashView = FULL_VIEW): CashDetail {
  const cashOps = cashOpsOf(date, d, v).shown.sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
  const mk = (title: string, items: CashDetailItem[], total: number, totalLabel = 'Total', extra: Partial<CashDetail> = {}): CashDetail =>
    ({ kind, title, items, total, totalLabel, empty: items.length === 0 && total === 0, ...extra });
  switch (kind) {
    case 'opening': {
      const op = openingOf(date, d.closings);
      const c = d.closings.find((x) => x.date === date);
      const h = [...(c?.history ?? [])].reverse().find((x) => x.action === 'opening');
      const prev = d.closings.find((x) => x.date === op.prevDate);
      const items: CashDetailItem[] = op.from === 'set'
        ? [{ key: 'op', title: 'Monnaie laissée en caisse ce matin (saisie)', sub: h ? `par ${h.byName ?? '—'} le ${dmy(h.at)} à ${hhmmOf(h.at)}` : 'saisie sans historique', amount: op.amount }]
        : op.from === 'previous'
          ? [{ key: 'op', title: `Repris de la clôture du ${fr(op.prevDate!)}`, sub: `argent compté par ${prev?.closedByName ?? '—'}${prev?.closedAt ? ` le ${dmy(prev.closedAt)} à ${hhmmOf(prev.closedAt)}` : ''}`, amount: op.amount }]
          : [];
      return mk('Monnaie laissée en caisse ce matin', items, op.amount, 'Monnaie laissée', { intro: 'Par défaut la caisse repart de 0 Ar : chaque soir, tout l’argent compté est remis à l’Administrateur.' });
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
    case 'purchases': { const l = cashOps.filter((e) => e.flow === 'expense' && e.imputation === 'day'); return mk('Achats du jour payés par la caisse', l.map(opItem), -sum(l)); }
    case 'charges': { const l = cashOps.filter((e) => e.flow === 'expense' && e.imputation !== 'day'); return mk(v.monthly ? 'Autres charges payées par la caisse' : 'Achats de la semaine payés par la caisse', l.map(opItem), -sum(l), 'Total', { intro: (v.monthly ? 'Charges de la semaine ou du mois payées ce jour avec l’argent de la caisse.' : 'Achats de la semaine payés ce jour avec l’argent de la caisse.') + spreadIntro(l) }); }
    case 'payouts': {
      const list = payoutsIn(d.payouts, { from: date, to: date }).filter(fromCash).sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
      return mk('Versements au propriétaire', list.map((p) => ({ key: p.id, amount: -p.amount, title: `${p.cancelOf ? 'Annulation du versement' : 'Versement'} ${p.receivedBy && p.receivedBy !== 'Grand patron' ? `à ${p.receivedBy}` : 'au grand patron'}`, sub: [`${fr(p.date)} ${p.time}`, p.byName ? `saisi par ${p.byName}` : '', p.note, p.reason ? `motif : ${p.reason}` : ''].filter(Boolean).join(' · ') })), -s.payouts);
    }
    case 'theoretical': {
      const rows: [string, number][] = cashLines(date, d, v, s).map((l) => [l.kind === 'opening' ? l.label : (l.value < 0 || ['purchases', 'charges', 'payouts', 'adminOut'].includes(l.kind) ? '− ' : '+ ') + l.label.replace(/ mises dans la caisse$/, '').replace(/ \(.*\)$/, ''), l.value]);
      return { ...mk('Solde théorique : le calcul', rows.map(([t, v], i) => ({ key: 'r' + i, title: t, sub: '', amount: v })), s.theoretical, 'Solde théorique'), empty: false,
        intro: 'Argent qui doit se trouver dans la caisse : seulement les mouvements de ce jour (la caisse repart de 0 Ar chaque matin), plus ce qui est entré, moins ce qui est sorti.' };
    }
    case 'paidLater': return mk('Commandées ce jour, encaissées plus tard', s.paidLater.map((x) => saleItem(x, 'paid')), s.paidLater.reduce((a, x) => a + x.total, 0), 'Total', { intro: 'Comptées dans la caisse de ce jour (jour de la commande).' });
    case 'unpaid': return mk('Ventes non payées du jour', s.unpaid.map((x) => saleItem(x, 'unpaid')), s.unpaidTotal, 'Reste à encaisser', { intro: 'Pas comptées dans la caisse tant qu’elles ne sont pas encaissées.' });
    case 'otherDays': return mk('Reçu ce jour pour des commandes d’autres jours', s.paidForOtherDays.map((x) => saleItem(x, 'other')), s.paidForOtherDays.reduce((a, x) => a + x.total, 0), 'Total', { intro: 'Compté dans la caisse du jour de chaque commande, pas ici.' });
  }
}

// ---------- Versement de la semaine = semaine PASSÉE (1.7.6, comme TSENA-1) ----------
/** La semaine (lundi) est-elle terminée ? Dimanche passé, ou dimanche dont la caisse est déjà clôturée. */
export function weekFinished(monday: string, today = ymdLocal()) {
  const sun = addDays(mondayOf(monday), 6);
  return sun < today || (sun === today && get<Closing>('closings', closingId(sun))?.status === 'closed');
}
/** Semaines terminées pas encore entièrement versées (les 12 dernières), la plus récente en premier. */
export function unpaidWeeks(d: CashData, today = ymdLocal()): { monday: string; remaining: number; paid: number }[] {
  const out: { monday: string; remaining: number; paid: number }[] = [];
  let mon = mondayOf(today);
  if (!weekFinished(mon, today)) mon = addDays(mon, -7);
  for (let i = 0; i < 12; i++, mon = addDays(mon, -7)) {
    if (weekLockRecord(mon)?.status === 'locked') continue;
    const w = weekSummary(mon, d);
    if (w.remaining > 0) out.push({ monday: mon, remaining: w.remaining, paid: w.paid });
  }
  return out;
}
/** Dernière semaine terminée (lundi). */
export const lastFinishedWeek = (today = ymdLocal()) => { const m = mondayOf(today); return weekFinished(m, today) ? m : addDays(m, -7); };
/** Semaine proposée par défaut pour un versement : la dernière semaine terminée non encore versée, sinon la dernière terminée. */
export const defaultPayWeek = (d: CashData, today = ymdLocal()) => unpaidWeeks(d, today)[0]?.monday ?? lastFinishedWeek(today);

/**
 * Correction des versements 1.7.4 (sans semaine) : un versement au grand patron fait un lundi (ou plus tard dans la semaine)
 * paie la semaine PASSÉE. On le rattache à la semaine des opérations, sans le supprimer ; la date et l'heure réelles restent.
 * Un versement fait un dimanche reste dans sa semaine (semaine en train de finir). Noté au journal.
 */
export async function fixLegacyPayoutWeeks() {
  if (!can(currentUser(), perm('payouts', 'add'))) return 0;
  const list = all<Payout>('payouts');
  const cancelled = new Set(list.filter((x) => x.cancelOf).map((x) => x.cancelOf));
  let n = 0;
  for (const p of list) {
    if (p.cancelOf || cancelled.has(p.id) || p.week || p.from !== 'admin' || p.early) continue;
    if (new Date(p.date + 'T12:00:00').getDay() === 0) continue;
    const from = mondayOf(p.date), to = addDays(from, -7);
    if (weekLockRecord(from)?.status === 'locked' || weekLockRecord(to)?.status === 'locked') continue;
    await save('payouts', { id: p.id, week: to } as Partial<Payout>);
    await audit('payout.week', `Correction automatique (1.7.6) : versement de ${ar(p.amount)} saisi le ${fr(p.date)} à ${p.time} rattaché à la semaine des opérations du ${fr(to)} au ${fr(addDays(to, 6))} (avant : semaine du ${fr(from)}, jour de la saisie). Le versement de la semaine paie toujours la semaine passée.`, 'medium');
    await lockIfPaid(to);
    n++;
  }
  return n;
}

// ---------- La caisse repart de 0 chaque jour (1.7.9) ----------
/**
 * Jours encore ouverts qui reprenaient avant 1.7.9 l'argent compté à la clôture de la veille comme fonds de caisse :
 * le calcul est déjà corrigé (0 Ar) ; on le note une fois au journal, par jour. Les clôtures déjà faites ne changent pas.
 */
export async function noteOpeningReset(today = ymdLocal()) {
  if (!can(currentUser(), perm('cash', 'view'))) return 0;
  const closings = all<Closing>('closings');
  let n = 0;
  for (let i = 0; i < 14; i++) {
    const date = addDays(today, -i);
    const c = closings.find((x) => x.date === date);
    if (c?.status === 'closed' || c?.opening != null) continue;
    const prev = closings.find((x) => x.date === addDays(date, -1));
    if (prev?.status !== 'closed' || !prev.counted) continue;
    const s = daySummary(date, allData());
    if (date !== today && !(s.sales || s.salesCount || s.incomeCash || s.dailyPurchases || s.otherCharges || s.payouts || s.contributions || c)) continue;
    const mark = 'opening179-' + date;
    if (get('settings', mark)) continue;
    await save('settings', { id: mark, kind: 'openingReset', date, previous: prev.counted, at: nowIso() } as any);
    await audit('cash.opening', `Caisse du ${fr(date)} : le fonds de caisse n’est plus repris de la clôture du ${fr(prev.date)} (${ar(prev.counted)}, remis à l’Administrateur). La caisse repart de 0 Ar (correction 1.7.9).`, 'medium');
    n++;
  }
  return n;
}

// ---------- 1.8.3 : clôtures faites avec le fonds de caisse repris de la veille (avant 1.7.9) ----------
/**
 * Journées dont le fonds de caisse a été repris automatiquement de l'argent compté la veille (règle d'avant la 1.7.9) :
 * fonds > 0 égal à l'argent compté de la veille clôturée, et jamais saisi à la main (pas d'historique « fonds »).
 */
export function carriedOpenings(closings: Closing[]): { closing: Closing; prev: Closing }[] {
  const out: { closing: Closing; prev: Closing }[] = [];
  for (const c of closings) {
    if (!c.opening || c.opening <= 0 || c.history?.some((h) => h.action === 'opening')) continue;
    const prev = closings.find((x) => x.date === addDays(c.date, -1));
    if (prev?.status === 'closed' && prev.counted === c.opening) out.push({ closing: c, prev });
  }
  return out.sort((a, b) => a.closing.date.localeCompare(b.closing.date));
}
/**
 * Corrige ces journées : fonds remis à 0, solde théorique et écart recalculés. L'argent compté, la remarque et la clôture
 * restent ; les anciennes valeurs sont gardées dans l'historique de la journée et notées au journal.
 */
export async function fixCarriedOpenings(d: CashData = allData()): Promise<number> {
  const u = currentUser();
  if (!can(u, perm('cash', 'view')) && !can(u, perm('payouts', 'view'))) return 0;
  let n = 0;
  for (const { closing: c, prev } of carriedOpenings(d.closings)) {
    const fixed = { ...c, opening: 0 };
    const s = daySummary(c.date, { ...d, closings: d.closings.map((x) => (x.id === c.id ? fixed : x)) });
    const closed = c.status === 'closed';
    const gap = closed && c.counted != null ? c.counted - s.theoretical : undefined;
    const before = `fonds de caisse ${ar(c.opening!)} (repris de la clôture du ${fr(prev.date)})${closed ? `, solde théorique ${ar(c.theoretical ?? 0)}, écart ${ar(c.gap ?? 0)}, remis ${ar((c.counted ?? 0) - c.opening!)}` : ''}`;
    const after = `fonds 0 Ar${closed ? `, solde théorique ${ar(s.theoretical)}, écart ${ar(gap ?? 0)}, remis à l’Administrateur ${ar(c.counted ?? 0)} (argent compté)` : ''}`;
    await save('closings', { id: c.id, opening: 0, ...(closed ? { theoretical: s.theoretical, gap } : {}), history: hist(c, 'fix', `Correction 1.8.3 : ${before} → ${after}`) } as Partial<Closing>);
    await audit('cash.fix', `Caisse du ${fr(c.date)} corrigée (1.8.3) : le fonds de caisse de ${ar(c.opening!)} avait été repris de la clôture du ${fr(prev.date)} (argent déjà remis à l’Administrateur). Avant : ${before}. Après : ${after}. Argent compté et remarque inchangés.`, 'medium');
    n++;
  }
  return n;
}
