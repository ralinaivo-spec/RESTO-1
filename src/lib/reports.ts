// Rapports financiers d'une période (jour, semaine, mois, année) : ventes, recettes, charges imputées,
// bénéfice, trésorerie de la caisse, versements, détail par menu / type / vendeur / catégorie, et séries pour les graphiques.
import type { Closing, Payout } from './cash';
import { imputedAmount, totals, type Expense } from './expenses';
import { addDays, daysIncl, rangeOf, type Range } from './period';
import { recap, type Sale } from './sales';

export interface ReportData { sales: Sale[]; expenses: Expense[]; payouts: Payout[]; closings: Closing[] }
export interface Bucket { key: string; label: string; from: string; to: string; sales: number; charges: number }

const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const JOURS = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];

/** Découpage pour les graphiques : par jour jusqu'à un mois, par mois pour une année. */
export function buckets(r: Range): Omit<Bucket, 'sales' | 'charges'>[] {
  const n = daysIncl(r.from, r.to);
  if (n > 31) {
    const out = [];
    for (let m = 1; m <= 12; m++) { const d = `${r.from.slice(0, 4)}-${String(m).padStart(2, '0')}-01`; const mr = rangeOf('month', d); out.push({ key: d.slice(0, 7), label: MOIS[m - 1], from: mr.from, to: mr.to }); }
    return out;
  }
  return Array.from({ length: n }, (_, i) => {
    const d = addDays(r.from, i);
    return { key: d, label: n <= 7 ? `${JOURS[i % 7]} ${Number(d.slice(8))}` : String(Number(d.slice(8))), from: d, to: d };
  });
}

export function buildReport(r: Range, d: ReportData) {
  const inR = <T extends { date: string }>(l: T[]) => l.filter((x) => x.date >= r.from && x.date <= r.to);
  const sales = inR(d.sales);
  const rc = recap(sales);
  const t = totals(d.expenses, r);
  const payouts = inR(d.payouts).reduce((s, p) => s + p.amount, 0);
  // Charges imputées par catégorie (part de la période, prorata des jours pour la semaine et le mois).
  const cat = new Map<string, number>();
  for (const e of d.expenses) {
    if (e.flow !== 'expense') continue;
    const v = imputedAmount(e, r);
    if (v) cat.set(e.categoryName, (cat.get(e.categoryName) ?? 0) + v);
  }
  const chargesByCategory = [...cat.entries()].map(([name, total]) => ({ name, total })).filter((x) => x.total !== 0).sort((a, b) => b.total - a.total);
  const series: Bucket[] = buckets(r).map((b) => ({
    ...b,
    sales: d.sales.filter((s) => s.date >= b.from && s.date <= b.to).reduce((a, s) => a + s.total, 0),
    charges: d.expenses.filter((e) => e.flow === 'expense').reduce((a, e) => a + imputedAmount(e, { from: b.from, to: b.to }), 0),
  }));
  const closings = inR(d.closings).filter((c) => c.status === 'closed');
  return {
    range: r, recap: rc, expenses: t, payouts, chargesByCategory, series,
    result: rc.total + t.income - t.imputed,
    cashFlow: rc.total + t.incomeCash - t.byCash - payouts,
    gaps: closings.reduce((s, c) => s + (c.gap ?? 0), 0), closedDays: closings.length, days: daysIncl(r.from, r.to),
  };
}
export type Report = ReturnType<typeof buildReport>;

/** Le CSV du rapport : une section par tableau, lisible dans Excel. */
export function reportRows(rep: Report, label: string): (string | number)[][] {
  const rows: (string | number)[][] = [['Rapport RESTO-1', label], ['Du', rep.range.from, 'au', rep.range.to], []];
  rows.push(['Résumé', 'Montant (Ar)']);
  rows.push(['Ventes', rep.recap.total], ['Nombre de ventes', rep.recap.count], ['Montant moyen par vente', rep.recap.average], ['Ventes annulées', rep.recap.cancelledTotal]);
  rows.push(['Recettes diverses', rep.expenses.income], ['Charges imputées à la période', rep.expenses.imputed], ['Bénéfice (ou perte)', rep.result]);
  rows.push(['Dépenses payées par la caisse', rep.expenses.byCash], ['Dépenses payées par le propriétaire', rep.expenses.byOwner], ['Versements au propriétaire', rep.payouts], ['Écarts de caisse', rep.gaps], []);
  rows.push(['Charges par catégorie', 'Montant imputé (Ar)'], ...rep.chargesByCategory.map((c) => [c.name, c.total]), []);
  rows.push(['Ventes par menu', 'Type', 'Quantité', 'Montant (Ar)'], ...rep.recap.byItem.map((i) => [i.name, i.typeName, i.qty, i.total]), []);
  rows.push(['Ventes par vendeur', 'Ventes', 'Montant (Ar)'], ...rep.recap.bySeller.map((s) => [s.name, s.count, s.total]), []);
  rows.push(['Période', 'Ventes (Ar)', 'Charges imputées (Ar)'], ...rep.series.map((b) => [b.key, b.sales, b.charges]));
  return rows;
}
