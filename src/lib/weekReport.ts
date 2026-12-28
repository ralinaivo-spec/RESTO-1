// Rapport de la semaine envoyé au patron par WhatsApp depuis « Versements » (1.7.4).
// Mêmes calculs que la page : weekSummary (à verser, versé, reste, résultat), weekDays (les 7 clôtures), weekReconcile.
import { lockWithoutGaps, PROFIT_LABELS, weekDays, weekReconcile, weekSummary, type CashData } from './cash';
import { weekLockRecord } from './sales';
import { splitByAuthor, type Expense } from './expenses';
import { groupDigits } from './format';
import { mondayOf, rangeOf } from './period';

const sp = (s: string) => s.replace(/[  ]/g, ' ');
const ar = (n: number, cur = 'Ar') => sp(`${n < 0 ? '−' : ''}${groupDigits(Math.abs(n))} ${cur}`);
const sg = (n: number, cur = 'Ar') => (n > 0 ? '+' : '') + ar(n, cur);
const dm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;
export const DAY_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

export interface WeekReport {
  from: string; to: string; sales: number; cashExpenses: number; incomeCash: number; gaps: number; closedDays: number;
  unclosed: string[]; due: number; paid: number; contributed: number; remaining: number; result: number; realResult: number; text: string;
}

/** Libellés des totaux de dépenses de la semaine (Versements et WhatsApp). */
export const WEEK_OUT_LABELS = { staff: 'Achats et dépenses de la Gérante', admin: 'Achats et dépenses de l’Administrateur', all: 'Total des dépenses de la semaine (Gérante + Administrateur)' };
type AdminEntry = (e: Pick<Expense, 'byId' | 'byName'>) => boolean;
const tot = (l: Expense[]) => l.reduce((t, e) => t + e.total, 0);
/**
 * Dépenses payées dans la semaine (1.8.9), selon qui les a saisies : Gérante (équipe) ou administration. Chaque dépense est
 * d'un seul côté, les lignes annulées sont exclues ; `all` = somme exacte des deux. Affichage seulement : n'entre ni dans
 * « À verser » ni dans le bénéfice.
 */
export function weekOutlays(anyDate: string, expenses: Expense[], isAdminEntry: AdminEntry) {
  const r = rangeOf('week', mondayOf(anyDate));
  const { staff, admin } = splitByAuthor(expenses.filter((e) => e.date >= r.from && e.date <= r.to), isAdminEntry);
  const out = (l: Expense[]) => l.filter((e) => e.flow === 'expense'), inc = (l: Expense[]) => l.filter((e) => e.flow === 'income');
  const staffOut = out(staff), adminOut = out(admin);
  const s = tot(staffOut), a = tot(adminOut);
  return { staffOut, staffIn: inc(staff), adminOut, adminIn: inc(admin), staff: s, admin: a, all: s + a };
}

const PAID: Record<string, string> = { cash: 'caisse', admin: 'Administrateur', owner: 'propriétaire' };
/**
 * Rapport de la semaine (1.8.2) : achats de la Gérante en TOTAL seulement (le détail est dans ses rapports journaliers),
 * achats de l'Administrateur en détail. `isAdminEntry` : saisie faite par l'administration.
 * `withTotal` (1.8.9) : ligne « Total des dépenses de la semaine », pour les personnes qui voient toutes les dépenses.
 */
export function buildWeekReport(anyDate: string, d: CashData, name: string, cur = 'Ar', today?: string, isAdminEntry: AdminEntry = () => false, withTotal = false): WeekReport {
  const w = weekSummary(anyDate, d);
  const o = weekOutlays(anyDate, d.expenses, isAdminEntry);
  const gOut = o.staffOut, gIn = o.staffIn, aIn = o.adminIn;
  const aOut = [...o.adminOut].sort((a, b) => (a.date + (a.time ?? '')).localeCompare(b.date + (b.time ?? '')));
  const days = weekDays(anyDate, d, today);
  const reco = weekReconcile(anyDate, d, w);
  let lock: ReturnType<typeof weekLockRecord>; try { lock = weekLockRecord(w.range.from); } catch { lock = undefined; }
  const unclosed = days.filter((x) => !x.future && x.status !== 'closed' && (x.activity || x.status === 'open')).map((x) => x.date);
  const out: string[] = [
    `*${name} · Rapport de la semaine*`,
    `Semaine du lundi ${dm(w.range.from)} au dimanche ${dm(w.range.to)}/${w.range.to.slice(0, 4)}`,
    '',
    `*Ventes encaissées : ${ar(w.sales, cur)}*`,
  ];
  days.forEach((x, i) => {
    if (x.future && !x.activity) return;
    const state = x.status === 'closed' ? (x.gap ? `écart ${sg(x.gap, cur)}` : 'caisse juste') : x.activity || x.status === 'open' ? '⚠ non clôturé' : 'pas d’activité';
    out.push(`${DAY_SHORT[i]} ${dm(x.date)} : ${ar(x.sales, cur)} · ${state}`);
  });
  out.push('', `*a) ${WEEK_OUT_LABELS.staff} : ${ar(-o.staff, cur)}*`, `_${gOut.length} achat${gOut.length > 1 ? 's' : ''} sur la semaine ; le détail est dans les rapports journaliers._`);
  if (gIn.length) out.push(`Recettes diverses de la Gérante : ${sg(tot(gIn), cur)}`);
  out.push('', `*b) ${WEEK_OUT_LABELS.admin} : ${ar(-o.admin, cur)}*`);
  if (!aOut.length) out.push('Aucun achat saisi par l’Administrateur cette semaine.');
  for (const e of aOut) out.push(`  · ${dm(e.date)} ${e.description?.trim() || e.categoryName}${e.description?.trim() && e.description.trim() !== e.categoryName ? ` (${e.categoryName})` : ''} : ${ar(e.total, cur)}${e.paidBy !== 'admin' ? ` · payé par ${PAID[e.paidBy] ?? e.paidBy}` : ''}`);
  if (aOut.length) out.push(`Total des achats de l’Administrateur : ${ar(o.admin, cur)}`);
  if (aIn.length) out.push(`Recettes saisies par l’Administrateur : ${sg(tot(aIn), cur)}`);
  if (withTotal) out.push('', `*${WEEK_OUT_LABELS.all} : ${ar(-o.all, cur)}*`);
  if (unclosed.length) out.push('', `⚠ Jours non clôturés : ${unclosed.map((x) => `${DAY_SHORT[days.findIndex((y) => y.date === x)]} ${dm(x)}`).join(', ')}`);
  out.push('', `Argent remis par la Gérante : ${ar(w.handed, cur)}`);
  if (w.handedAdjust) out.push(`Monnaie du matin, apports et versements déjà passés par la caisse : ${sg(-w.handedAdjust, cur)}`);
  if (w.pending || unclosed.length) out.push(`Jours pas encore clôturés (provisoire) : ${sg(w.pending, cur)}`);
  out.push(`Dépenses payées par l’Administrateur (déduites) : ${ar(-w.adminExpenses, cur)}`);
  if (w.adminIncome) out.push(`Recettes reçues par l’Administrateur : ${sg(w.adminIncome, cur)}`);
  out.push(`*À verser au grand patron : ${ar(w.due, cur)}*`, `Déjà versé : ${ar(w.paid, cur)}`);
  for (const p of w.payouts) out.push(`  · ${dm(p.date)} ${p.time} : ${ar(p.amount, cur)}${p.note ? ` (${p.note})` : ''}`);
  if (w.contributed) out.push(`Apports du propriétaire : ${sg(w.contributed, cur)}`);
  out.push(`*${w.remaining >= 0 ? 'Reste à verser' : 'Trop versé'} : ${ar(Math.abs(w.remaining), cur)}*`);
  out.push('', '*BÉNÉFICE DE LA SEMAINE*', `${PROFIT_LABELS.entered} : ${ar(w.result, cur)}`,
    `${PROFIT_LABELS.gaps} : ${sg(w.gaps, cur)} (${w.closedDays} jour${w.closedDays > 1 ? 's' : ''} clôturé${w.closedDays > 1 ? 's' : ''})`,
    `*${PROFIT_LABELS.real} (${w.realResult >= 0 ? 'excédent' : 'déficit'}) : ${ar(w.realResult, cur)}*`);
  const old = lockWithoutGaps(lock, w);
  if (old != null) out.push(`_Semaine verrouillée avec un bénéfice de ${ar(old, cur)}, sans les écarts de caisse._`);
  if (reco.lines.length === 0) out.push(`✅ *À verser (${ar(w.due, cur)}) = Bénéfice réel (${ar(w.realResult, cur)})*`);
  else {
    out.push(`À verser (${ar(w.due, cur)}) ≠ Bénéfice réel (${ar(w.realResult, cur)}) : différence ${sg(w.realResult - w.due, cur)}, expliquée ainsi :`);
    for (const l of reco.lines) out.push(`  · ${l.label} : ${sg(l.amount, cur)}`);
  }
  if (lock?.status === 'locked') out.push('', `Semaine entièrement versée et verrouillée${lock.lockedByName ? ` (${lock.lockedByName})` : ''}.`);
  else if (lock?.reopenedAt) out.push('', `_Rapport corrigé : semaine rouverte par ${lock.reopenedByName ?? '—'} · motif : ${lock.reopenReason ?? ''}_`);
  return { from: w.range.from, to: w.range.to, sales: w.sales, cashExpenses: w.cashExpenses, incomeCash: w.incomeCash, gaps: w.gaps, closedDays: w.closedDays, unclosed, due: w.due, paid: w.paid, contributed: w.contributed, remaining: w.remaining, result: w.result, realResult: w.realResult, text: out.join('\n') };
}
