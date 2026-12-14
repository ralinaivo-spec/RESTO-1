// Rapport de la semaine envoyé au patron par WhatsApp depuis « Versements » (1.7.4).
// Mêmes calculs que la page : weekSummary (à verser, versé, reste, résultat), weekDays (les 7 clôtures), weekReconcile.
import { weekDays, weekReconcile, weekSummary, type CashData } from './cash';
import { weekLockRecord } from './sales';
import { groupDigits } from './format';

const sp = (s: string) => s.replace(/[  ]/g, ' ');
const ar = (n: number, cur = 'Ar') => sp(`${n < 0 ? '−' : ''}${groupDigits(Math.abs(n))} ${cur}`);
const sg = (n: number, cur = 'Ar') => (n > 0 ? '+' : '') + ar(n, cur);
const dm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;
export const DAY_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

export interface WeekReport {
  from: string; to: string; sales: number; cashExpenses: number; incomeCash: number; gaps: number; closedDays: number;
  unclosed: string[]; due: number; paid: number; contributed: number; remaining: number; result: number; text: string;
}

export function buildWeekReport(anyDate: string, d: CashData, name: string, cur = 'Ar', today?: string): WeekReport {
  const w = weekSummary(anyDate, d);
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
  out.push('', `Dépenses payées par la caisse (Gérante) : ${ar(-w.cashExpenses, cur)}`);
  if (w.incomeCash) out.push(`Recettes diverses mises en caisse : ${sg(w.incomeCash, cur)}`);
  out.push(`Écarts de caisse : ${w.closedDays ? sg(w.gaps, cur) : '0 Ar'} (${w.closedDays} clôture${w.closedDays > 1 ? 's' : ''})`);
  if (unclosed.length) out.push(`⚠ Jours non clôturés : ${unclosed.map((x) => `${DAY_SHORT[days.findIndex((y) => y.date === x)]} ${dm(x)}`).join(', ')}`);
  out.push('', `Argent remis par la Gérante : ${ar(w.handed, cur)}`);
  if (w.pending || unclosed.length) out.push(`Jours pas encore clôturés (provisoire) : ${sg(w.pending, cur)}`);
  out.push(`Dépenses payées par l’Administrateur : ${ar(-w.adminExpenses, cur)}`);
  for (const e of w.adminList) out.push(`  · ${dm(e.date)} ${e.categoryName}${e.description ? ' · ' + e.description : ''} : ${ar(e.total, cur)}`);
  if (w.adminIncome) out.push(`Recettes reçues par l’Administrateur : ${sg(w.adminIncome, cur)}`);
  out.push(`*À verser au grand patron : ${ar(w.due, cur)}*`, `Déjà versé : ${ar(w.paid, cur)}`);
  for (const p of w.payouts) out.push(`  · ${dm(p.date)} ${p.time} : ${ar(p.amount, cur)} remis par ${p.handedBy || p.byName || '—'} à ${p.receivedBy}`);
  if (w.contributed) out.push(`Apports du propriétaire : ${sg(w.contributed, cur)}`);
  out.push(`*${w.remaining >= 0 ? 'Reste à verser' : 'Trop versé'} : ${ar(Math.abs(w.remaining), cur)}*`);
  out.push('', `*BÉNÉFICE DE LA SEMAINE (${w.result >= 0 ? 'excédent' : 'déficit'}) : ${ar(w.result, cur)}*`);
  if (reco.lines.length === 0) out.push(`✅ *À verser (${ar(w.due, cur)}) = Bénéfice (${ar(w.result, cur)})*`);
  else {
    out.push(`À verser (${ar(w.due, cur)}) ≠ Bénéfice (${ar(w.result, cur)}) : différence ${sg(w.result - w.due, cur)}, expliquée ainsi :`);
    for (const l of reco.lines) out.push(`  · ${l.label} : ${sg(l.amount, cur)}`);
  }
  if (lock?.status === 'locked') out.push('', `Semaine entièrement versée et verrouillée${lock.lockedByName ? ` (${lock.lockedByName})` : ''}.`);
  else if (lock?.reopenedAt) out.push('', `_Rapport corrigé : semaine rouverte par ${lock.reopenedByName ?? '—'} · motif : ${lock.reopenReason ?? ''}_`);
  return { from: w.range.from, to: w.range.to, sales: w.sales, cashExpenses: w.cashExpenses, incomeCash: w.incomeCash, gaps: w.gaps, closedDays: w.closedDays, unclosed, due: w.due, paid: w.paid, contributed: w.contributed, remaining: w.remaining, result: w.result, text: out.join('\n') };
}
