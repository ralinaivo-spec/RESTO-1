// Vérification des données (reprise de TSENA-1, adaptée au restaurant) : cherche les incohérences sans rien modifier.
import { all, outboxCount } from './db';
import type { Sale } from './sales';
import type { Expense } from './expenses';
import type { Payout } from './cash';

export interface CheckIssue { level: 'error' | 'warn'; what: string; detail: string }
export interface CheckResult { at: string; checked: number; issues: CheckIssue[]; pending: number }

const ar = (n: number) => Math.round(n).toLocaleString('fr-FR') + ' Ar';

/** Calcul pur (testé) : incohérences des ventes, dépenses et versements. */
export function findIssues(d: { sales: Sale[]; expenses: Expense[]; payouts: Payout[] }): CheckIssue[] {
  const out: CheckIssue[] = [];
  const seen = new Map<string, number>();
  for (const s of d.sales) {
    const sum = s.lines.reduce((a, l) => a + l.qty * l.unitPrice, 0);
    if (Math.abs(sum - s.total) > 0.5) out.push({ level: 'error', what: `Vente ${s.number}`, detail: `total enregistré ${ar(s.total)} ≠ somme des lignes ${ar(sum)}` });
    if (s.kind === 'sale') {
      if (s.total < 0) out.push({ level: 'error', what: `Vente ${s.number}`, detail: 'montant négatif' });
      seen.set(s.number, (seen.get(s.number) ?? 0) + 1);
    }
    if (s.kind === 'cancel' && !d.sales.some((x) => x.id === s.cancelOf)) out.push({ level: 'warn', what: `Annulation ${s.number}`, detail: 'la vente annulée est introuvable' });
  }
  for (const [n, c] of seen) if (c > 1) out.push({ level: 'error', what: `Vente ${n}`, detail: `numéro utilisé ${c} fois` });
  for (const e of d.expenses) {
    if (!e.cancelOf && !(e.total > 0)) out.push({ level: 'error', what: `Dépense du ${e.date}`, detail: `« ${e.description || e.categoryName} » : montant ${ar(e.total)}` });
    if (!e.cancelOf && Math.abs(e.qty * e.unitPrice - e.total) > 0.5) out.push({ level: 'warn', what: `Dépense du ${e.date}`, detail: `« ${e.description || e.categoryName} » : ${e.qty} × ${ar(e.unitPrice)} ≠ ${ar(e.total)}` });
    if (!e.categoryName) out.push({ level: 'warn', what: `Dépense du ${e.date}`, detail: 'sans catégorie' });
  }
  for (const p of d.payouts) if (!p.cancelOf && !(p.amount > 0)) out.push({ level: 'error', what: `Versement du ${p.date}`, detail: `montant ${ar(p.amount)}` });
  return out;
}

export async function checkData(): Promise<CheckResult> {
  const sales = all<Sale>('sales'), expenses = all<Expense>('expenses'), payouts = all<Payout>('payouts');
  return { at: new Date().toISOString(), checked: sales.length + expenses.length + payouts.length, issues: findIssues({ sales, expenses, payouts }), pending: await outboxCount() };
}
