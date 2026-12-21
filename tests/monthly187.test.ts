// 1.8.7 : charges du mois saisies par montant seul (qty 1, unité vide, prix unitaire = total = montant).
declare const process: { exit(code?: number): never };
import { amountOnly, checkExpense, isMonthlyCharge, makeImputer, totals, type Expense, type ExpenseInput } from '../src/lib/expenses';
import { expenseLabel } from '../src/lib/dayReport';
import { buildReport } from '../src/lib/reports';
import { rangeOf } from '../src/lib/period';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

const input = (x: Partial<ExpenseInput>): ExpenseInput => ({ flow: 'expense', date: '2026-12-05', time: '09:00', categoryId: 'cat-loyer', description: '', qty: null, unit: 'pièce', unitPrice: null, imputation: 'month', paidBy: 'owner', ...x });
const cat = { flow: 'expense' as const, active: true };
ok(isMonthlyCharge(input({})) && !isMonthlyCharge(input({ imputation: 'week' })) && !isMonthlyCharge(input({ flow: 'income' })), 'charge du mois = dépense imputée au mois');
ok(checkExpense(input({ unitPrice: 300000 }), cat) === null, 'charge du mois : le montant suffit (quantité non demandée)');
ok(checkExpense(input({}), cat) === 'Indiquez le montant (en Ariary).', 'charge du mois sans montant : « Indiquez le montant »');
ok(checkExpense(input({ imputation: 'day', unitPrice: 5000 }), cat) === 'Indiquez une quantité supérieure à 0.', 'achat du jour : la quantité reste obligatoire');
ok(checkExpense(input({ imputation: 'week', qty: 2, unitPrice: null }), cat) === 'Indiquez le prix unitaire (en Ariary).', 'achat de la semaine : prix unitaire obligatoire');

const b = { createdAt: '', updatedAt: '' };
const E = (x: Partial<Expense>): Expense => ({ ...b, id: 'e', flow: 'expense', date: '2026-12-05', time: '09:00', at: '2026-12-05T06:00:00Z', categoryId: 'cat-loyer', categoryName: 'Loyer', description: '', qty: 1, unit: '', unitPrice: 300000, total: 300000, imputation: 'month', paidBy: 'owner', ...x } as Expense);
const rent = E({ id: 'r' }), old = E({ id: 'o', qty: 1, unit: 'mois', description: 'Loyer de novembre' }), two = E({ id: 't', qty: 2, unit: 'mois', unitPrice: 150000 });
const meat = E({ id: 'm', categoryName: 'Viande', imputation: 'day', qty: 1, unit: 'kg', unitPrice: 6000, total: 6000 });
ok(amountOnly(rent) && amountOnly(old) && amountOnly({ imputation: 'month', qty: -1 }) && !amountOnly(two) && !amountOnly(meat), 'montant seul : charges du mois de quantité 1 (et leur annulation) ; pas les achats du jour');
ok(expenseLabel(rent) === 'Loyer' && expenseLabel(E({ description: 'Salaires : Rasoa, Hery', categoryName: 'Salaires' })) === 'Salaires : Rasoa, Hery (Salaires)', 'rapport journalier : charge du mois sans « 1 × 300 000 Ar »');
ok(expenseLabel(meat).replace(/[  ]/g, ' ') === 'Viande · 1 kg × 6 000 Ar', 'rapport journalier : achat du jour avec quantité × prix');

// Calculs inchangés : la charge saisie par montant seul compte comme avant (300 000 répartis selon les ventes).
const sale = (date: string, total: number) => ({ ...b, id: 's' + date, kind: 'sale', number: 'X', date, at: date + 'T09:00:00Z', total, payState: 'paid', lines: [{ itemId: 'a', typeId: 't', name: 'Plat', typeName: 'T', qty: 1, unitPrice: total, total }] } as any);
const sales = Array.from({ length: 31 }, (_, i) => sale(`2026-12-${String(i + 1).padStart(2, '0')}`, 10000));
const imp = makeImputer(sales, '2027-01-02');
const t = totals([rent], rangeOf('month', '2026-12-01'), imp);
ok(t.expenses === 300000 && t.byOwner === 300000 && t.imputed === 300000, 'totaux du mois : 300 000 Ar payés par le propriétaire, 300 000 imputés');
const day = totals([rent], rangeOf('day', '2026-12-10'), imp).imputed;
ok(day === 9677 || day === 9678, `part d’un jour : 1/31 du loyer, ventes égales (${day})`);
const rep = buildReport(rangeOf('day', '2026-12-10'), { sales, expenses: [rent, two], payouts: [], contributions: [], closings: [] } as any);
const labels = (rep as any).periodShares?.map((x: any) => x.label) ?? [];
ok(labels.includes('Loyer (mois)') && labels.includes('Loyer 2 mois (mois)'), `rapport : part du loyer sans « 1 » (${labels.join(' / ')})`);

console.log(fail ? `\n${fail} échec(s)` : '\nOK');
process.exit(fail ? 1 : 0);
