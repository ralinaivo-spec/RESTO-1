// 1.8.9 : total des dépenses de la semaine (Gérante + Administrateur), dans Versements et le rapport WhatsApp de la semaine.
declare const process: { exit(code?: number): never };
import { weekSummary } from '../src/lib/cash';
import type { Expense } from '../src/lib/expenses';
import { buildWeekReport, weekOutlays } from '../src/lib/weekReport';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const N = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ');
const b = { createdAt: '', updatedAt: '' };
const E = (id: string, date: string, total: number, byId: string, x: Partial<Expense> = {}): Expense => ({ ...b, id, flow: 'expense', date, time: '08:00', at: '', categoryId: 'c', categoryName: 'Viande', description: '', qty: 1, unit: '', unitPrice: total, total, imputation: 'day', paidBy: 'cash', byId, ...x } as Expense);
const isAdm = (e: { byId?: string }) => e.byId === 'adm';
const expenses = [
  E('g1', '2026-12-07', 25000, 'ger'), E('g2', '2026-12-13', 5000, 'ger'),
  E('a1', '2026-12-08', 40000, 'adm', { paidBy: 'admin' }), E('a2', '2026-12-09', 300000, 'adm', { imputation: 'month', paidBy: 'admin' }), E('a3', '2026-12-10', 1000, 'adm'),
  // Annulées : celle de la Gérante est annulée par l'Administrateur
  E('gx', '2026-12-09', 7000, 'ger'), E('gx-', '2026-12-09', -7000, 'adm', { cancelOf: 'gx' }),
  E('ax', '2026-12-09', 9000, 'adm'), E('ax-', '2026-12-09', -9000, 'adm', { cancelOf: 'ax' }),
  // Hors calcul : recette, semaines voisines
  E('i', '2026-12-09', 2000, 'ger', { flow: 'income' }), E('p', '2026-12-06', 800, 'ger'), E('n', '2026-12-14', 900, 'adm'),
];
const data = { sales: [], expenses, payouts: [], closings: [] };
const frozen = JSON.stringify(data), due = weekSummary('2026-12-09', data);
const o = weekOutlays('2026-12-09', expenses, isAdm);
ok(o.staff === 30000 && o.admin === 341000 && o.all === 371000, `Gérante 30 000 + Administrateur 341 000 = 371 000 [${o.all}]`);
const ids = [...o.staffOut, ...o.adminOut].map((e) => e.id);
ok(new Set(ids).size === ids.length && [...ids].sort().join() === 'a1,a2,a3,g1,g2', 'chaque dépense une seule fois ; annulées, recettes et autres semaines exclues');
const line = '*Total des dépenses de la semaine (Gérante + Administrateur) : −371 000 Ar*';
const t = N(buildWeekReport('2026-12-09', data, 'Resto', 'Ar', '2026-12-14', isAdm, true).text);
ok(t.split(line).length === 2 && t.includes('de la Gérante : −30 000 Ar*') && t.includes('de l’Administrateur : −341 000 Ar*') && t.indexOf(line) > t.indexOf('*b)'), 'WhatsApp : ligne en gras, une fois, sous les deux totaux');
const without = N(buildWeekReport('2026-12-09', data, 'Resto', 'Ar', '2026-12-14', isAdm).text);
ok(!without.includes('Total des dépenses de la semaine') && without === t.replace('\n' + line + '\n', ''), 'sans le droit de voir toutes les dépenses : pas de total, reste du message identique');
ok(weekOutlays('2026-11-04', expenses, isAdm).all === 0, 'semaine sans dépense : 0');
ok(JSON.stringify(weekSummary('2026-12-09', data)) === JSON.stringify(due) && JSON.stringify(data) === frozen, 'versement, bénéfice et données inchangés');
console.log(fail ? `\n${fail} échec(s)` : '\nTotal des dépenses de la semaine : tout est OK');
process.exit(fail ? 1 : 0);
