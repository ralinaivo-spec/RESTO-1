// 1.8.8 : les écarts de caisse des jours clôturés comptent dans le bénéfice réel.
// Cas demandé : excédent +5 000 le mardi, manque −1 500 le jeudi de la même semaine ; mercredi pas encore clôturé.
declare const process: { exit(code?: number): never };
import { closedGaps, daySummary, lockWithoutGaps, sumGaps, weekReconcile, weekSummary, type Closing } from '../src/lib/cash';
import { buildDayReport, dayReportPdf, dayReportText } from '../src/lib/dayReport';
import { marginRows, menuMargin } from '../src/lib/margin';
import { buildReport, reportRows } from '../src/lib/reports';
import type { Expense } from '../src/lib/expenses';
import type { Sale, WeekLock } from '../src/lib/sales';
import { buildWeekReport } from '../src/lib/weekReport';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const N = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ');
const b = { createdAt: '', updatedAt: '' };
const TUE = '2026-12-08', WED = '2026-12-09', THU = '2026-12-10';
const week = { from: '2026-12-07', to: '2026-12-13' };
const S = (id: string, date: string, total: number): Sale => ({ ...b, id, kind: 'sale', number: id, date, at: date + 'T09:00:00Z', lines: [{ itemId: 'a', typeId: 't', name: 'Ravitoto', typeName: 'Vary', qty: 1, unitPrice: total, total }], total, payState: 'paid', paidDate: date } as Sale);
const E = (id: string, date: string, total: number, x: Partial<Expense> = {}): Expense => ({ ...b, id, flow: 'expense', date, time: '08:00', at: '', categoryId: 'c', categoryName: 'Viande', description: '', qty: 1, unit: '', unitPrice: total, total, imputation: 'day', paidBy: 'cash', ...x } as Expense);
const C = (date: string, counted: number, x: Partial<Closing> = {}): Closing => ({ ...b, id: 'cl-' + date, date, status: 'closed', counted, note: 'x', closedByName: 'Soa', closedAt: date + 'T18:00:00Z', ...x });
const data = {
  sales: [S('1', TUE, 60000), S('2', WED, 30000), S('3', THU, 40000)],
  expenses: [E('e1', TUE, 10000), E('e2', THU, 5000), E('e3', THU, 20000, { paidBy: 'admin' }), E('i1', TUE, 2000, { flow: 'income' })],
  payouts: [], contributions: [],
  // Mardi : théorique 52 000, compté 57 000 (+5 000). Jeudi : théorique 35 000, compté 33 500 (−1 500).
  closings: [C(TUE, 57000), C(THU, 33500), C(WED, 0, { status: 'open', counted: undefined, opening: 1000 })],
};
const frozen = JSON.stringify(data);

const r = buildReport(week, data);
ok(r.result === 97000 && r.gaps === 3500 && r.realResult === 100500 && r.closedDays === 2, 'semaine : selon ventes saisies 97 000, écarts +5 000 − 1 500 = +3 500, bénéfice réel 100 500');
const day = (d: string) => buildReport({ from: d, to: d }, data);
ok(day(TUE).realResult === 57000 && day(THU).realResult === 13500, 'mardi : 52 000 + 5 000 ; jeudi : 15 000 − 1 500');
ok(day(WED).gaps === 0 && day(WED).closedDays === 0 && day(WED).realResult === day(WED).result, 'mercredi pas encore clôturé : aucun écart');
ok(r.series.map((x) => x.profit).join() === '0,57000,30000,13500,0,0,0' && r.series.reduce((t, x) => t + x.profit, 0) === r.realResult, 'graphique : bénéfice réel par jour, somme = semaine');
ok(buildReport({ from: '2026-12-01', to: '2026-12-31' }, data).realResult === 100500 && buildReport({ from: '2026-01-01', to: '2026-12-31' }, data).series[11].profit === 100500, 'mois et année : mêmes écarts');
ok(buildReport({ from: WED, to: THU }, data).gaps === -1500, 'période libre : seulement les jours clôturés de la période');

const w = weekSummary(TUE, data);
ok(w.result === 97000 && w.gaps === 3500 && w.realResult === r.realResult, 'Versements : même bénéfice réel que les Rapports');
ok(w.due === 57000 + 33500 + 30000 - 20000, 'À verser inchangé : argent compté + jour non clôturé − Administrateur = 100 500');
const rc = weekReconcile(TUE, data, w);
ok(rc.ok && rc.lines.length === 0 && rc.total === 100500, 'rapprochement : À verser = Bénéfice réel, sans ligne d’écart');

const m = menuMargin(week, data);
ok(m.ok && m.entered === 97000 && m.gaps === 3500 && m.result === 100500 && m.total.margin === 95000, 'marge par plat : écarts non répartis, contrôle égal au bénéfice réel');
const mr = marginRows(m, 's');
ok(mr.some((x) => x[1] === 'Écarts de caisse (non répartis)' && x[6] === 3500) && mr.some((x) => x[1] === 'Bénéfice réel' && x[6] === 100500) && mr.some((x) => x[1] === 'Contrôle : égal au bénéfice réel des Rapports'), 'export Excel / CSV de la marge : ligne des écarts, contrôle');
const rr = reportRows(r, 's');
const val = (l: string) => rr.find((x) => x[0] === l)?.[1];
ok(val('Bénéfice selon ventes saisies') === 97000 && val('Écarts de caisse (ventes non saisies / manques)') === 3500 && val('Bénéfice réel') === 100500, 'export CSV des Rapports : les 3 lignes');

const t = N(buildWeekReport(TUE, data, 'Resto', 'Ar', '2026-12-14').text);
ok(t.includes('Bénéfice selon ventes saisies : 97 000 Ar') && t.includes('Écarts de caisse (ventes non saisies / manques) : +3 500 Ar (2 jours clôturés)') && t.includes('*Bénéfice réel (excédent) : 100 500 Ar*') && t.includes('*À verser (100 500 Ar) = Bénéfice réel (100 500 Ar)*'), 'WhatsApp de la semaine : les 3 lignes et l’égalité');
const adm = buildDayReport(THU, data, 'Resto', 'Ar', { profit: true }), ta = N(dayReportText(adm));
ok(ta.includes('Bénéfice selon ventes saisies : 15 000 Ar') && ta.includes('Écarts de caisse (ventes non saisies / manques) : −1 500 Ar') && ta.includes('*Bénéfice réel : 13 500 Ar*'), 'WhatsApp du jour envoyé par l’administration : les 3 lignes');
ok(new TextDecoder('latin1').decode(dayReportPdf(adm)).includes('B\\351n\\351fice r\\351el'), 'PDF du jour (administration) : bénéfice réel');
ok(!/énéfice/.test(dayReportText(buildDayReport(THU, data, 'Resto'))), 'rapport du jour de la Gérante : toujours sans bénéfice');
ok(N(dayReportText(buildDayReport(WED, data, 'Resto', 'Ar', { profit: true }))).includes('caisse pas encore clôturée'), 'jour non clôturé : pas d’écart annoncé');

// Mêmes écarts que la Caisse du jour, avec toutes les sortes de mouvements de caisse
const big: any = { ...data, closings: [...data.closings, C('2026-12-11', 12345, { opening: 700 })],
  payouts: [{ ...b, id: 'p', date: '2026-12-11', amount: 4000 }, { ...b, id: 'p2', date: '2026-12-11', amount: 9000, from: 'admin' }], contributions: [{ ...b, id: 'k', date: '2026-12-11', amount: 2500 }],
  sales: [...data.sales, S('4', '2026-12-11', 8000), { ...S('5', '2026-12-11', 3000), payState: 'unpaid' }, S('6', '2026-12-11', 500), { ...S('6x', '2026-12-11', -500), kind: 'cancel', cancelOf: '6' }],
  expenses: [...data.expenses, E('w', '2026-12-11', 1100, { imputation: 'week' }), E('o', '2026-12-11', 9900, { paidBy: 'owner' })] };
const g = closedGaps(week, big);
ok([...g].every(([d, v]) => v === daySummary(d, big).gap) && g.size === 3 && sumGaps(g) === weekSummary(TUE, big).gaps, `écart de chaque jour = Caisse du jour (${[...g.values()].join(', ')})`);
ok(menuMargin(week, big).ok && weekReconcile(TUE, big).ok, 'tous mouvements : contrôles justes');

// Semaine verrouillée avant la 1.8.8 : chiffre enregistré gardé, mention
const lock = { ...b, id: 'l', kind: 'weekLock', monday: week.from, status: 'locked', result: 97000 } as WeekLock;
ok(lockWithoutGaps(lock, w) === 97000 && lockWithoutGaps({ ...lock, realResult: 100500 }, w) === null && lockWithoutGaps(lock, { gaps: 0 }) === null && lockWithoutGaps({ ...lock, status: 'open' }, w) === null, 'semaine verrouillée sans les écarts : mention seulement si nécessaire');
ok(JSON.stringify(data) === frozen, 'aucune donnée modifiée par les calculs');
console.log(fail ? `\n${fail} échec(s)` : '\nÉcarts de caisse dans le bénéfice : tout est OK');
process.exit(fail ? 1 : 0);
