// Rapports : bénéfice, trésorerie, découpage des graphiques (sans navigateur).
declare const process: { exit(code?: number): never };
import { buildReport, buckets, reportRows } from '../src/lib/reports';
import { rangeOf } from '../src/lib/period';
import type { Expense } from '../src/lib/expenses';
import type { Sale } from '../src/lib/sales';
import type { Payout } from '../src/lib/cash';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const b = { createdAt: '', updatedAt: '' };
const sale = (id: string, date: string, total: number, extra: Partial<Sale> = {}): Sale => ({ ...b, id, kind: 'sale', number: id, date, at: date + 'T12:00:00', lines: [{ itemId: 'a', typeId: 't', name: 'Henakisoa', typeName: 'Vary sy laoka', qty: 1, unitPrice: total, total }], total, sellerName: 'Soa', ...extra });
const exp = (id: string, date: string, total: number, imputation: Expense['imputation'], paidBy: Expense['paidBy'], name: string, flow: Expense['flow'] = 'expense'): Expense =>
  ({ ...b, id, flow, date, time: '08:00', at: '', categoryId: name, categoryName: name, description: '', qty: 1, unit: '', unitPrice: total, total, imputation, paidBy });
const data = {
  sales: [sale('s1', '2026-11-30', 40000), sale('s2', '2026-12-07', 100000), sale('s3', '2026-12-09', 60000), sale('s4', '2026-12-09', 5000), { ...sale('s4x', '2026-12-09', -5000), kind: 'cancel' as const, cancelOf: 's4' }],
  expenses: [exp('e1', '2026-12-07', 30000, 'day', 'cash', 'Viande'), exp('e2', '2026-12-08', 14000, 'week', 'owner', 'Épicerie'), exp('e3', '2026-12-01', 310000, 'month', 'owner', 'Loyer'), exp('i1', '2026-12-09', 2000, 'day', 'cash', 'Autres', 'income')],
  payouts: [{ ...b, id: 'p1', date: '2026-12-09', time: '18:00', at: '', amount: 50000, receivedBy: 'R', note: '' } as Payout],
  closings: [],
};
const w = buildReport(rangeOf('week', '2026-12-10'), data);
ok(w.recap.total === 160000 && w.recap.count === 2 && w.recap.cancelledCount === 1, 'semaine : 160 000 Ar de ventes, vente annulée exclue, vente du 30/11 hors semaine');
ok(w.expenses.imputed === 30000 + 14000 + 310000, 'charges : viande 30 000 + épicerie 14 000 + loyer 310 000 (toutes les ventes de décembre sont dans cette semaine)');
ok(w.result === 160000 + 2000 - 354000, 'résultat de la semaine : −192 000 Ar');
ok(w.cashFlow === 160000 + 2000 - 30000 - 50000, 'argent resté dans la caisse : 82 000 Ar');
ok(w.chargesByCategory.map((c) => `${c.name}:${c.total}`).join() === 'Loyer:310000,Viande:30000,Épicerie:14000', 'charges par catégorie, triées');
ok(w.series.length === 7 && w.series[0].label === 'lun 7' && w.series[0].sales === 100000 && w.series[2].sales === 60000, 'graphique de la semaine : 7 jours, lundi en premier');
ok(w.series[1].charges === 0 && w.series[0].charges === 30000 + 8750 + 193750 && w.series.reduce((a, x) => a + x.charges, 0) === 354000, 'par jour selon les ventes : mardi sans vente 0 ; lundi 30 000 + épicerie 8 750 + loyer 193 750 ; somme = semaine');
const m = buildReport(rangeOf('month', '2026-12-10'), data);
ok(m.series.length === 31 && m.expenses.imputed === 30000 + 14000 + 310000, 'mois de décembre : 31 jours, loyer entier');
const yr = buildReport(rangeOf('year', '2026-12-10'), data);
ok(yr.series.length === 12 && yr.series[10].sales === 40000 && yr.series[11].sales === 160000, 'année : 12 mois (novembre 40 000, décembre 160 000)');
ok(buckets(rangeOf('day', '2026-12-10')).length === 1, 'jour : une seule barre');
const rows = reportRows(w, 'semaine');
ok(rows.some((r) => r[0] === 'Bénéfice (ou perte)' && r[1] === -192000) && rows.some((r) => r[0] === 'Henakisoa'), 'export CSV : bénéfice et ventes par menu');
console.log(fail ? `\n${fail} échec(s)` : '\nRapports : tout est OK');
process.exit(fail ? 1 : 0);
