// Caisse du jour et versements hebdomadaires (sans navigateur).
declare const process: { exit(code?: number): never };
import { checkPayout, daySummary, openingOf, weekSummary, type Closing, type Payout } from '../src/lib/cash';
import type { Expense } from '../src/lib/expenses';
import type { Sale } from '../src/lib/sales';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

const b = { createdAt: '', updatedAt: '' };
const sale = (id: string, date: string, total: number, extra: Partial<Sale> = {}): Sale => ({ ...b, id, kind: 'sale', number: id, date, at: date + 'T10:00:00', lines: [], total, ...extra });
const exp = (id: string, date: string, total: number, imputation: Expense['imputation'], paidBy: Expense['paidBy'], flow: Expense['flow'] = 'expense', extra: Partial<Expense> = {}): Expense =>
  ({ ...b, id, flow, date, time: '08:00', at: '', categoryId: 'c', categoryName: 'c', description: '', qty: 1, unit: '', unitPrice: total, total, imputation, paidBy, ...extra });
const pay = (id: string, date: string, amount: number, extra: Partial<Payout> = {}): Payout => ({ ...b, id, date, time: '18:00', at: '', amount, receivedBy: 'Propriétaire', note: '', ...extra });

// Semaine du lundi 07/12/2026 au dimanche 13/12/2026
const sales = [
  sale('s1', '2026-12-07', 100000), sale('s2', '2026-12-08', 120000), sale('s3', '2026-12-08', 6000),
  sale('s3x', '2026-12-08', -6000, { kind: 'cancel', cancelOf: 's3' }), sale('s4', '2026-12-13', 80000), sale('s5', '2026-12-14', 50000),
];
const expenses = [
  exp('e1', '2026-12-07', 30000, 'day', 'cash'), exp('e2', '2026-12-08', 70000, 'week', 'cash'),
  exp('e3', '2026-12-08', 10000, 'day', 'owner'), exp('e4', '2026-12-01', 310000, 'month', 'owner'),
  exp('i1', '2026-12-08', 3000, 'day', 'cash', 'income'),
];
const payouts = [pay('p1', '2026-12-09', 50000), pay('p2', '2026-12-12', 40000), pay('p3', '2026-12-12', 10000), pay('p3x', '2026-12-12', -10000, { cancelOf: 'p3' })];
const closings: Closing[] = [{ ...b, id: 'cl-2026-12-07', date: '2026-12-07', status: 'closed', opening: 20000, counted: 89000 }];
const data = { sales, expenses, payouts, closings };

// Caisse du jour
const d7 = daySummary('2026-12-07', data);
ok(d7.opening === 20000 && d7.sales === 100000 && d7.dailyPurchases === 30000 && d7.theoretical === 90000, 'lundi : 20 000 + 100 000 − 30 000 = 90 000 Ar');
ok(d7.status === 'closed' && d7.counted === 89000 && d7.gap === -1000, 'clôture du lundi : compté 89 000, manque 1 000 Ar');
const op8 = openingOf('2026-12-08', closings);
ok(op8.amount === 0 && op8.from === 'none', 'mardi : la caisse repart de 0 Ar (l’argent compté lundi soir a été remis à l’Administrateur)');
const d8 = daySummary('2026-12-08', data);
ok(d8.sales === 120000 && d8.salesCount === 1 && d8.cancelled === 1, 'mardi : vente annulée exclue (1 vente, 1 annulation)');
ok(d8.incomeCash === 3000 && d8.otherCharges === 70000 && d8.dailyPurchases === 0, 'mardi : recette en caisse, achat de la semaine payé par la caisse, achat payé par le propriétaire ignoré');
ok(d8.theoretical === 120000 + 3000 - 70000, 'mardi : solde théorique = mouvements du jour seulement, 53 000 Ar');
ok(daySummary('2026-12-09', data).payouts === 50000, 'mercredi : versement sorti de la caisse');
ok(openingOf('2026-12-10', closings).from === 'none' && openingOf('2026-12-10', closings).prevClosed === false, 'veille non clôturée signalée');

// 1.7.9 : plusieurs jours de suite — clôture J, ouverture J+1 à 0, clôture J+1 ; argent remis = argent compté, sans double comptage
{
  const cl2: Closing[] = [{ ...b, id: 'cl-2026-12-07', date: '2026-12-07', status: 'closed', opening: 0, counted: 70000 }, { ...b, id: 'cl-2026-12-08', date: '2026-12-08', status: 'closed', opening: 0, counted: 53000 }];
  const d2 = { sales, expenses, payouts: [], closings: cl2 };
  const a = daySummary('2026-12-07', d2), c = daySummary('2026-12-08', d2);
  ok(a.theoretical === 70000 && a.gap === 0 && c.opening === 0 && c.theoretical === 53000 && c.gap === 0, 'lundi compté 70 000 (juste) ; mardi repart de 0, compté 53 000 (juste) : aucun écart, aucun motif');
  const ww = weekSummary('2026-12-07', d2);
  ok(ww.handed === 70000 + 53000 && ww.gaps === 0, 'Versements : argent remis par la Gérante = 70 000 + 53 000 (argent compté à chaque clôture, sans double comptage)');
  const cl3: Closing[] = [...cl2.slice(0, 1), { ...b, id: 'cl-2026-12-08', date: '2026-12-08', status: 'closed', opening: 10000, counted: 63000, history: [{ at: '', action: 'opening', detail: '' }] }];
  const ww3 = weekSummary('2026-12-07', { ...d2, closings: cl3 });
  ok(daySummary('2026-12-08', { ...d2, closings: cl3 }).theoretical === 63000 && ww3.handed === 70000 + 63000 && ww3.handedAdjust === 10000 && ww3.due === ww.due, 'monnaie laissée le matin (10 000) : remis = argent compté (63 000), la monnaie du matin est déduite à part ; « À verser » inchangé');
}

// Semaine
const w = weekSummary('2026-12-10', data);
ok(w.range.from === '2026-12-07' && w.range.to === '2026-12-13', 'semaine du lundi au dimanche');
ok(w.sales === 300000, 'ventes de la semaine : 300 000 Ar (dimanche inclus, lundi suivant exclu, annulation déduite)');
ok(w.due === 300000 + 3000 - 100000 - 1000 && w.handed === 89000 && w.handedAdjust === 20000 && w.pending === 203000 - 70000, 'à verser : argent compté à la clôture du lundi (89 000) − monnaie du matin (20 000), écart −1 000 compris + jours pas encore clôturés (133 000) = 202 000 Ar');
ok(w.paid === 90000 && w.remaining === 112000, 'versements : 50 000 + 40 000 (annulé exclu) ; reste 112 000 Ar');
ok(w.payouts.length === 3, 'liste des versements (l’annulé reste visible)');
ok(w.chargesImputed === 30000 + 70000 + 10000 + 265714, 'charges imputées : jour 30 000 + semaine 70 000 + propriétaire 10 000 + loyer 310 000 × ventes de la semaine (300 000) / ventes de décembre (350 000) = 265 714');
ok(w.result === 300000 + 3000 - 375714, 'résultat de la semaine : 303 000 − 375 714 = −72 714 Ar');
ok(w.gaps === -1000 && w.closedDays === 1, 'écarts de caisse de la semaine');
const over = weekSummary('2026-12-10', { ...data, payouts: [...payouts, pay('p4', '2026-12-13', 150000)] });
ok(over.remaining === -38000, 'trop versé : −38 000 Ar');

// Contrôles
ok(checkPayout({ date: '2026-12-10', time: '18:00', amount: 50000, receivedBy: 'Rado', note: '' }) === null, 'versement correct accepté');
ok(checkPayout({ date: '2026-12-10', time: '18:00', amount: 0, receivedBy: 'Rado', note: '' }) !== null && checkPayout({ date: '2026-12-10', time: '18:00', amount: 5000, note: '' }) === null, 'montant obligatoire ; plus de « Reçu par » (toujours le grand patron)');

console.log(fail ? `\n${fail} échec(s)` : '\nCaisse et versements : tout est OK');
process.exit(fail ? 1 : 0);
