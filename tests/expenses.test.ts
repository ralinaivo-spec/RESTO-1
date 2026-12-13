// Périodes et dépenses : semaine du lundi au dimanche, prorata des charges, totaux (sans navigateur).
declare const process: { exit(code?: number): never };
import { addDays, daysInMonth, mondayOf, periodLabel, rangeOf, shift } from '../src/lib/period';
import { checkExpense, imputedAmount, makeImputer, totals, type Expense } from '../src/lib/expenses';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

// Périodes
ok(mondayOf('2026-12-10') === '2026-12-07' && mondayOf('2026-12-13') === '2026-12-07' && mondayOf('2026-12-14') === '2026-12-14', 'semaine : du lundi 07/12 au dimanche 13/12');
ok(JSON.stringify(rangeOf('week', '2026-12-10')) === '{"from":"2026-12-07","to":"2026-12-13"}', 'semaine de paiement lundi → dimanche');
ok(JSON.stringify(rangeOf('month', '2026-02-10')) === '{"from":"2026-02-01","to":"2026-02-28"}' && daysInMonth('2028-02-03') === 29, 'mois : février 28 jours, 29 en année bissextile');
ok(addDays('2026-12-31', 1) === '2027-01-01' && shift('month', '2026-12-31', 1) === '2027-01-01' && shift('week', '2026-12-10', -1) === '2026-12-03', 'navigation entre périodes');
ok(periodLabel('week', '2026-12-10') === 'semaine du lundi 07/12/2026 au dimanche 13/12/2026', 'libellé de la semaine');

// Répartition des charges de la semaine / du mois entre les jours, au prorata des ventes encaissées de chaque jour (1.7.0)
const sale = (date: string, total: number) => ({ id: 's' + date + total, kind: 'sale', number: 'X', date, at: date + 'T09:00:00Z', total, payState: 'paid', lines: [{ itemId: 'a', typeId: 't', name: 'Plat', typeName: 'T', qty: 1, unitPrice: total, total }], createdAt: '', updatedAt: '' } as any);
const novSales = Array.from({ length: 30 }, (_, i) => sale(`2026-11-${String(i + 1).padStart(2, '0')}`, 10000));   // ventes égales chaque jour
const impNov = makeImputer(novSales, '2027-01-01');
const rent = { date: '2026-11-05', total: 300000, imputation: 'month' as const };
ok(imputedAmount(rent, rangeOf('week', '2026-11-11'), impNov) === 70000, 'loyer 300 000 Ar (novembre, ventes égales chaque jour) : 70 000 Ar pour la semaine du 09 au 15/11');
ok(imputedAmount(rent, rangeOf('day', '2026-11-20'), impNov) === 10000, 'loyer : 10 000 Ar par jour quand les ventes sont égales');
ok(imputedAmount(rent, rangeOf('month', '2026-11-01'), impNov) === 300000 && imputedAmount(rent, rangeOf('month', '2026-12-01'), impNov) === 0, 'loyer : tout le mois concerné, rien le mois suivant');
ok(imputedAmount(rent, { from: '2026-11-30', to: '2026-12-06' }, impNov) === 10000, 'semaine à cheval sur deux mois : seulement le 30/11');
// Semaine : jours aux ventes différentes
const wk = [sale('2026-12-07', 50000), sale('2026-12-08', 30000), sale('2026-12-12', 20000)];
const impW = makeImputer(wk, '2026-12-10');
const weekBuy = { date: '2026-12-08', total: 70000, imputation: 'week' as const };
const dd = ['07', '08', '09', '10', '11', '12', '13'].map((d) => imputedAmount(weekBuy, rangeOf('day', '2026-12-' + d), impW));
ok(dd.join() === '35000,21000,0,0,0,14000,0' && dd.reduce((a, b) => a + b, 0) === 70000, 'achat de la semaine : réparti selon les ventes de chaque jour (35 000 / 21 000 / 14 000), somme exacte');
ok(imputedAmount(weekBuy, rangeOf('week', '2026-12-13'), impW) === 70000 && imputedAmount(weekBuy, rangeOf('day', '2026-12-14'), impW) === 0, 'semaine entière : 70 000 ; rien la semaine suivante');
ok(impW.detail(weekBuy, rangeOf('day', '2026-12-07')).provisional && !makeImputer(wk, '2026-12-14').detail(weekBuy, rangeOf('day', '2026-12-07')).provisional, 'part provisoire tant que la semaine n’est pas finie, définitive après le dimanche');
const noSale = makeImputer([], '2027-01-01');
ok(imputedAmount(weekBuy, rangeOf('day', '2026-12-08'), noSale) === 0 && imputedAmount(weekBuy, rangeOf('week', '2026-12-08'), noSale) === 70000 && noSale.detail(weekBuy, rangeOf('day', '2026-12-08')).noSales, 'aucune vente de la semaine : rien par jour, mais la semaine compte la charge entière');
const monBuy = { date: '2026-12-07', total: 70000, imputation: 'week' as const }, friBuy = { date: '2026-12-11', total: 70000, imputation: 'week' as const };
ok(['07', '08', '12'].every((d) => imputedAmount(monBuy, rangeOf('day', '2026-12-' + d), impW) === imputedAmount(friBuy, rangeOf('day', '2026-12-' + d), impW)), 'le jour de l’achat ne change rien : même répartition (lundi ou vendredi)');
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
ok(t.imputed === 33000, 'charges imputées au jour : achats du jour (loyer non réparti : aucune vente en décembre)');
const decSales = Array.from({ length: 31 }, (_, i) => sale(`2026-12-${String(i + 1).padStart(2, '0')}`, i === 9 ? 40000 : 10000));
ok(totals(list, rangeOf('day', '2026-12-10'), makeImputer(decSales)).imputed - 33000 === 35294, 'avec les ventes de décembre : loyer réparti selon les ventes (le 10 : 40 000 sur 340 000 → 35 294 Ar)');
ok(t.byCategory.find((c) => c.name === 'Viande')?.total === 33000 && t.byCategory.find((c) => c.name === 'Viande')?.count === 2, 'par catégorie : opération annulée retirée');

// Contrôles de saisie
const good = { flow: 'expense' as const, date: '2026-12-10', time: '09:30', categoryId: 'c', description: 'porc', qty: 2.5, unit: 'kg', unitPrice: 14000, imputation: 'day' as const, paidBy: 'cash' as const };
const cat = { flow: 'expense' as const, active: true };
ok(checkExpense(good, cat) === null, 'saisie correcte acceptée (2,5 kg × 14 000 Ar)');
ok(checkExpense({ ...good, qty: 0 }, cat) !== null && checkExpense({ ...good, unitPrice: null }, cat) !== null, 'quantité et prix obligatoires');
ok(checkExpense(good, undefined) !== null && checkExpense(good, { flow: 'income', active: true }) !== null, 'catégorie obligatoire et du bon type');

console.log(fail ? `\n${fail} échec(s)` : '\nDépenses : tout est OK');
process.exit(fail ? 1 : 0);
