// Périodes et dépenses : semaine du lundi au dimanche, prorata des charges, totaux (sans navigateur).
declare const process: { exit(code?: number): never };
import { addDays, daysInMonth, mondayOf, periodLabel, rangeOf, shift } from '../src/lib/period';
import { checkExpense, imputedAmount, totals, type Expense } from '../src/lib/expenses';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

// Périodes
ok(mondayOf('2026-12-10') === '2026-12-07' && mondayOf('2026-12-13') === '2026-12-07' && mondayOf('2026-12-14') === '2026-12-14', 'semaine : du lundi 07/12 au dimanche 13/12');
ok(JSON.stringify(rangeOf('week', '2026-12-10')) === '{"from":"2026-12-07","to":"2026-12-13"}', 'semaine de paiement lundi → dimanche');
ok(JSON.stringify(rangeOf('month', '2026-02-10')) === '{"from":"2026-02-01","to":"2026-02-28"}' && daysInMonth('2028-02-03') === 29, 'mois : février 28 jours, 29 en année bissextile');
ok(addDays('2026-12-31', 1) === '2027-01-01' && shift('month', '2026-12-31', 1) === '2027-01-01' && shift('week', '2026-12-10', -1) === '2026-12-03', 'navigation entre périodes');
ok(periodLabel('week', '2026-12-10') === 'semaine du lundi 07/12/2026 au dimanche 13/12/2026', 'libellé de la semaine');

// Prorata (exemple du cahier des charges : loyer 300 000 Ar sur un mois de 30 jours = 70 000 Ar par semaine complète)
const rent = { date: '2026-11-05', total: 300000, imputation: 'month' as const };
ok(imputedAmount(rent, rangeOf('week', '2026-11-11')) === 70000, 'loyer 300 000 Ar (novembre, 30 jours) : 70 000 Ar pour la semaine du 09 au 15/11');
ok(imputedAmount(rent, rangeOf('day', '2026-11-20')) === 10000, 'loyer : 10 000 Ar par jour');
ok(imputedAmount(rent, rangeOf('month', '2026-11-01')) === 300000 && imputedAmount(rent, rangeOf('month', '2026-12-01')) === 0, 'loyer : tout le mois concerné, rien le mois suivant');
ok(imputedAmount(rent, { from: '2026-11-30', to: '2026-12-06' }) === 10000, 'semaine à cheval sur deux mois : seulement le 30/11');
const weekBuy = { date: '2026-12-08', total: 70000, imputation: 'week' as const };
ok(imputedAmount(weekBuy, rangeOf('day', '2026-12-13')) === 10000 && imputedAmount(weekBuy, rangeOf('week', '2026-12-13')) === 70000 && imputedAmount(weekBuy, rangeOf('day', '2026-12-14')) === 0, 'achat de la semaine : 1/7 par jour, du lundi au dimanche');
const dayBuy = { date: '2026-12-10', total: 25000, imputation: 'day' as const };
ok(imputedAmount(dayBuy, rangeOf('day', '2026-12-10')) === 25000 && imputedAmount(dayBuy, rangeOf('day', '2026-12-11')) === 0, 'achat du jour : compté ce jour-là seulement');

// Totaux
const base = { createdAt: '', updatedAt: '', time: '08:00', at: '', categoryId: 'c', destination: '', description: '', unit: 'kg', unitPrice: 1 };
const E = (id: string, date: string, total: number, imputation: Expense['imputation'], paidBy: Expense['paidBy'], flow: Expense['flow'] = 'expense', extra: Partial<Expense> = {}): Expense =>
  ({ ...base, id, date, total, qty: total, imputation, paidBy, flow, categoryName: flow === 'income' ? 'Autres recettes' : 'Viande', ...extra });
const list = [
  E('1', '2026-12-10', 25000, 'day', 'cash'), E('2', '2026-12-10', 8000, 'day', 'owner'),
  E('3', '2026-12-10', 5000, 'day', 'cash'), E('3x', '2026-12-10', -5000, 'day', 'cash', 'expense', { cancelOf: '3', qty: -5000 }),
  E('4', '2026-12-01', 300000, 'month', 'owner', 'expense', { categoryName: 'Loyer' }), E('5', '2026-12-10', 3000, 'day', 'cash', 'income'),
];
const t = totals(list, rangeOf('day', '2026-12-10'));
ok(t.expenses === 33000 && t.byCash === 25000 && t.byOwner === 8000, 'jour : 33 000 Ar de dépenses (25 000 caisse + 8 000 propriétaire), annulation déduite');
ok(t.income === 3000 && t.incomeCash === 3000, 'recettes diverses : 3 000 Ar mis dans la caisse');
ok(t.imputed === 33000 + Math.round(300000 / 31), 'charges imputées au jour : achats du jour + 1/31 du loyer de décembre');
ok(t.byCategory.find((c) => c.name === 'Viande')?.total === 33000 && t.byCategory.find((c) => c.name === 'Viande')?.count === 2, 'par catégorie : opération annulée retirée');

// Contrôles de saisie
const good = { flow: 'expense' as const, date: '2026-12-10', time: '09:30', categoryId: 'c', description: 'porc', qty: 2.5, unit: 'kg', unitPrice: 14000, imputation: 'day' as const, paidBy: 'cash' as const };
const cat = { flow: 'expense' as const, active: true };
ok(checkExpense(good, cat) === null, 'saisie correcte acceptée (2,5 kg × 14 000 Ar)');
ok(checkExpense({ ...good, qty: 0 }, cat) !== null && checkExpense({ ...good, unitPrice: null }, cat) !== null, 'quantité et prix obligatoires');
ok(checkExpense(good, undefined) !== null && checkExpense(good, { flow: 'income', active: true }) !== null, 'catégorie obligatoire et du bon type');

console.log(fail ? `\n${fail} échec(s)` : '\nDépenses : tout est OK');
process.exit(fail ? 1 : 0);
