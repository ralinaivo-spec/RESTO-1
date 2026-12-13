// Résultat par menu (1.7.0) : exemple chiffré vorona sy henakisoa, tilapia, riz (type), charbon à la semaine, loyer du mois.
declare const process: { exit(code?: number): never };
import { menuMargin, prorata, destLevel, marginRows } from '../src/lib/margin';
import { buildReport } from '../src/lib/reports';
import type { Sale } from '../src/lib/sales';
import { imputedAmount, imputedShareText, makeImputer, type Expense } from '../src/lib/expenses';
let fail = 0;
const Nn = (t: string | null | undefined) => (t ?? '').replace(/[\u202f\u00a0]/g, ' ');
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

const VL = 'type-vl', BO = 'type-bo', DS = 'type-ds';
const IT: Record<string, [string, string, string, number]> = {
  henak: ['henak', VL, 'Vorona sy henakisoa', 8000], tilap: ['tilap', VL, 'Tilapia sauce', 10000], ravi: ['ravi', VL, 'Ravitoto', 6000], jus: ['jus', BO, 'Jus de fruit', 2000],
  porc1: ['porc1', VL, 'Henakisoa sy ravitoto', 7000], porc3: ['porc3', VL, 'Henakisoa ritra', 9000],
};
const TN: Record<string, string> = { [VL]: 'VARY SY LAOKA', [BO]: 'Boissons', [DS]: 'Desserts' };
let n = 0;
const S = (date: string, lines: [string, number][], x: Partial<Sale> = {}): Sale => {
  const ls = lines.map(([k, q]) => { const [id, t, name, p] = IT[k]; return { itemId: id, typeId: t, name, typeName: TN[t], qty: q, unitPrice: p, total: q * p }; });
  n++;
  return { id: 's' + n, kind: 'sale', number: 'C-' + n, date, at: date + 'T09:00:00Z', lines: ls, total: ls.reduce((s, l) => s + l.total, 0), payState: 'paid', paidDate: date, createdAt: '', updatedAt: '', ...x } as Sale;
};
const MON = '2026-12-07', TUE = '2026-12-08', SUN = '2026-12-13';
const unpaid = S(TUE, [['tilap', 3]], { payState: 'unpaid' });
const cancelled = S(TUE, [['henak', 1]]);
const cancelRec = { ...S(TUE, [['henak', -1]]), kind: 'cancel', cancelOf: cancelled.id, total: -8000 } as Sale;
const sales = [S(MON, [['henak', 3], ['tilap', 2], ['jus', 5]]), S(TUE, [['henak', 2], ['ravi', 1]]), unpaid, cancelled, cancelRec];
let e = 0;
const E = (date: string, total: number, x: Partial<Expense>): Expense => ({ id: 'e' + ++e, flow: 'expense', date, time: '07:00', at: date + 'T04:00:00Z', categoryId: 'c', categoryName: 'Achat', description: '', qty: 1, unit: 'pièce', unitPrice: total, total, imputation: 'day', paidBy: 'cash', createdAt: '', updatedAt: '', ...x } as Expense);
const riz2 = E(TUE, 5000, { categoryName: 'Riz', destination: VL, destinationName: 'VARY SY LAOKA' });
const expenses = [
  E(MON, 15000, { categoryName: 'Viande et volaille', description: 'vorona et henakisoa', destItem: 'henak', destItemName: 'Vorona sy henakisoa' }),
  E(MON, 9000, { categoryName: 'Poisson', description: 'tilapia', destItem: 'tilap', destItemName: 'Tilapia sauce' }),
  E(MON, 6600, { categoryName: 'Riz', description: 'riz et tomates', destination: VL, destinationName: 'VARY SY LAOKA' }),       // ancien format : type
  E(MON, 7000, { categoryName: 'Charbon, gaz, bois', description: 'charbon pour la semaine', imputation: 'week' }),
  E('2026-12-01', 31000, { categoryName: 'Loyer', imputation: 'month' }),
  E(TUE, 3000, { categoryName: 'Légumes', description: 'pour la soupe', destItem: 'lasopy', destItemName: 'Lasopy' }),       // plat sans vente
  E(TUE, 2000, { categoryName: 'Divers', description: 'sucre', destination: DS, destinationName: 'Desserts' }),               // type sans vente
  riz2, { ...riz2, id: 'e-cancel', total: -5000, qty: -1, cancelOf: riz2.id, reason: 'erreur' } as Expense,                    // achat annulé : 0
  E(SUN, 1200, { categoryName: 'Huile', description: 'huile (jour sans vente)' }),                                             // général, jour sans vente
  { ...E(TUE, 1500, { categoryName: 'Autres recettes', description: 'bouteilles vides' }), flow: 'income' } as Expense,
];
const data = { sales, expenses, payouts: [{ id: 'p', date: TUE, amount: 20000 } as any], closings: [], contributions: [{ id: 'c', date: TUE, amount: 10000 } as any] };
const week = { from: MON, to: SUN };
const m = menuMargin(week, data);
const row = (id: string) => m.rows.find((x) => x.itemId === id)!;

ok(prorata(7000, [['a', 40000], ['b', 20000], ['c', 6000], ['d', 10000]]).get('c') === 553 && [...prorata(7000, [['a', 40000], ['b', 20000], ['c', 6000], ['d', 10000]]).values()].reduce((s, v) => s + v, 0) === 7000, 'prorata : la somme des parts est exacte (plus forts restes)');
ok(destLevel({ destination: VL }) === 'type' && destLevel({}) === 'general' && destLevel({ destItem: 'x' }) === 'item', 'anciens achats : type gardé, sans destination = Général');
ok(m.total.sales === 76000 && row('henak').sales === 40000 && row('tilap').sales === 20000 && row('ravi').sales === 6000 && row('jus').sales === 10000, 'ventes encaissées par plat (commande non payée et vente annulée exclues)');
ok(row('henak').qty === 5 && row('tilap').qty === 2, 'quantités vendues');
ok(row('henak').direct === 15000 && row('tilap').direct === 9000 && row('ravi').direct === 0, 'achats directs : vorona et henakisoa → Vorona sy henakisoa seulement ; tilapia → Tilapia sauce');
// Riz 6 600 réparti entre les plats VARY SY LAOKA : 40 000 / 20 000 / 6 000 sur 66 000 → 4 000 / 2 000 / 600 ; rien pour le jus.
const rizShare = (id: string) => row(id).sharedParts.filter((p) => p.categoryName.startsWith('Riz')).reduce((s, p) => s + p.share, 0);
ok(rizShare('henak') === 3600 && rizShare('tilap') === 3000 && rizShare('ravi') === 0 && rizShare('jus') === 0, 'riz du lundi (type VARY SY LAOKA, achat du jour) : réparti entre les plats de ce type vendus ce jour-là (3 600 / 3 000), rien pour les boissons ; achat annulé : 0');
const charbon = (id: string) => row(id).sharedParts.filter((p) => p.categoryName.startsWith('Charbon')).reduce((s, p) => s + p.share, 0);
ok(charbon('henak') === 3684 && charbon('tilap') === 1842 && charbon('ravi') === 553 && charbon('jus') === 921, 'charbon 7 000 à la semaine : réparti sur les ventes de toute la semaine (3 684 / 1 842 / 553 / 921)');
const loyer = (id: string) => row(id).sharedParts.filter((p) => p.categoryName === 'Loyer').reduce((s, p) => s + p.share, 0);
ok(['henak', 'tilap', 'ravi', 'jus'].reduce((s, id) => s + loyer(id), 0) === 31000 && loyer('henak') === 16316 && loyer('jus') === 4079, 'loyer 31 000 du mois : toutes les ventes de décembre sont dans cette semaine → 31 000 répartis selon les ventes des plats');
ok(row('henak').margin === 40000 - 15000 - 3600 - 3684 - 16316 && row('henak').pct === 3.5, 'marge Vorona sy henakisoa : 1 400 Ar (3,5 %)');
ok(row('tilap').margin === -2000 && row('ravi').margin === 3000 && row('jus').margin === 5000, 'marges : tilapia −2 000, ravitoto 3 000, jus 5 000');
ok(m.unallocated === 3000 + 2000 + 1200 && m.unallocParts.length === 3, 'charges non réparties : plat sans vente (3 000), type sans vente (2 000), huile d’un jour sans vente (1 200)');
const rep = buildReport(week, data);
ok(m.income === 1500 && m.result === m.total.margin + 1500 - 6200 && m.result === rep.result && m.ok && rep.result === 2700, 'contrôle : marges 7 400 + recettes 1 500 − non réparti 6 200 = 2 700 = bénéfice des Rapports');
ok(rep.result === buildReport(week, { ...data, payouts: [], contributions: [] }).result, 'versements et apports : jamais des charges');
const vl = m.types.find((t) => t.typeName === 'VARY SY LAOKA')!;
ok(vl.sales === 66000 && vl.margin === 1400 - 2000 + 3000 && vl.rows.length === 3, 'sous-total VARY SY LAOKA : 2 400');
// Chaque jour : le total reste égal au bénéfice ; la somme des jours de la semaine retrouve les charges.
let allOk = true;
for (let i = 0; i < 7; i++) { const d = `2026-12-${String(7 + i).padStart(2, '0')}`; const md = menuMargin({ from: d, to: d }, data); if (!md.ok) allOk = false; }
ok(allOk, 'jour par jour (lundi → dimanche) : total = bénéfice du jour');
const mon = menuMargin({ from: MON, to: MON }, data);
ok(mon.rows.find((x) => x.itemId === 'henak')!.sharedParts.some((p) => p.categoryName.startsWith('Charbon') && p.imputed === 4974), 'lundi seul : part du charbon selon les ventes du lundi (54 000 sur 76 000 → 4 974), répartie entre les plats du lundi');
ok(menuMargin({ from: '2026-12-01', to: '2026-12-31' }, data).ok && menuMargin({ from: '2026-01-01', to: '2026-12-31' }, data).ok && menuMargin({ from: '2026-12-05', to: '2026-12-09' }, data).ok, 'mois, année et période libre : contrôle juste');
const empty = menuMargin({ from: '2026-11-01', to: '2026-11-07' }, data);
ok(empty.rows.length === 0 && empty.ok, 'période sans vente : tableau vide, contrôle juste');
const csv = marginRows(m, 'semaine');
ok(csv.some((r) => r[1] === 'Sous-total VARY SY LAOKA') && csv.some((r) => r[1] === 'Bénéfice (ou perte)' && r[6] === 2700), 'export : sous-totaux et bénéfice');

// ---------- Cas réel : 40 kg de henakisoa × 18 000 Ar = 720 000 Ar le lundi, pour la semaine, « Plats au porc » ----------
const porc = E(MON, 720000, { categoryName: 'Viande et volaille', description: 'Henakisoa', qty: 40, unit: 'kg', unitPrice: 18000, imputation: 'week',
  destItems: ['porc1', 'henak', 'porc3'], destItemNames: ['Henakisoa sy ravitoto', 'Vorona sy henakisoa', 'Henakisoa ritra'], destGroup: 'Plats au porc' });
const days = Array.from({ length: 7 }, (_, i) => `2026-12-${String(7 + i).padStart(2, '0')}`);
const salesP = [S(MON, [['porc1', 4], ['henak', 2], ['porc3', 4], ['tilap', 2]]), S(TUE, [['porc1', 6], ['henak', 3], ['porc3', 6]])];
const FRI = '2026-12-11';
const porc2 = E(FRI, 180000, { categoryName: 'Viande et volaille', description: 'Henakisoa', qty: 10, unit: 'kg', unitPrice: 18000, imputation: 'week',
  destItems: ['porc1', 'henak', 'porc3'], destItemNames: ['Henakisoa sy ravitoto', 'Vorona sy henakisoa', 'Henakisoa ritra'], destGroup: 'Plats au porc' });
const impP = makeImputer(salesP, '2026-12-09');
const parts = days.map((d) => imputedAmount(porc, { from: d, to: d }, impP) + imputedAmount(porc2, { from: d, to: d }, impP));
// Ventes des plats au porc : lundi 80 000, mardi 120 000 (le tilapia ne compte pas : il n'est pas visé).
ok(parts.join() === '360000,540000,0,0,0,0,0' && parts.reduce((a, b) => a + b, 0) === 900000, 'henakisoa 720 000 (lundi) + 180 000 (vendredi), semaine : 900 000 répartis selon les ventes des plats au porc de chaque jour (lundi 360 000, mardi 540 000), somme exacte');
ok(Nn(imputedShareText(porc, { from: MON, to: MON }, impP)) === '40 % des ventes de la semaine (80 000 sur 200 000 Ar) = 288 000 Ar (provisoire)' && imputedShareText(porc, week, impP) === null, 'texte du lundi : « 40 % des ventes de la semaine … = 288 000 Ar (provisoire) »');
ok(!Nn(imputedShareText(porc, { from: MON, to: MON }, makeImputer(salesP, '2026-12-14'))).includes('provisoire'), 'après le dimanche : part définitive');
const monOnly = makeImputer([S(MON, [['porc1', 1]])], '2026-12-20');
ok(imputedAmount(porc2, { from: FRI, to: FRI }, monOnly) === 0 && imputedAmount(porc2, { from: MON, to: MON }, monOnly) === 180000, 'achat du vendredi : compté sur les jours de vente de sa semaine (ici le lundi), pas sur le vendredi');
const none = makeImputer([], '2026-12-20');
ok(imputedAmount(porc, { from: MON, to: MON }, none) === 0 && imputedAmount(porc, week, none) === 720000 && Nn(imputedShareText(porc, { from: MON, to: MON }, none)).includes('Charges non réparties'), 'aucune vente de la semaine : rien par jour, la charge reste visible en « Charges non réparties » de la semaine');
const rentDec = E('2026-12-01', 100000, { imputation: 'month' });
const decS = [S('2026-12-01', [['jus', 10]]), S('2026-12-15', [['jus', 30]])];
const iDec = makeImputer(decS, '2027-01-01');
ok(imputedAmount(rentDec, { from: '2026-12-01', to: '2026-12-01' }, iDec) === 25000 && imputedAmount(rentDec, { from: '2026-12-15', to: '2026-12-15' }, iDec) === 75000 && imputedAmount(rentDec, { from: '2026-12-02', to: '2026-12-14' }, iDec) === 0, 'charge du mois : répartie entre les jours du mois selon leurs ventes (25 000 / 75 000)');
const dataP = { sales: salesP, expenses: [porc, porc2], payouts: [], closings: [] };
const mp = menuMargin(week, dataP);
const sh = (id: string) => mp.rows.find((x) => x.itemId === id)!.shared;
ok(sh('porc1') === 315000 && sh('henak') === 180000 && sh('porc3') === 405000 && sh('tilap') === 0 && mp.ok, 'semaine : 900 000 répartis entre les 3 plats au porc seulement (315 000 / 180 000 / 405 000), rien pour le tilapia');
ok(destLevel(porc) === 'items' && mp.rows.find((x) => x.itemId === 'henak')!.sharedParts[0].destName.includes('Plats au porc'), 'destination « Plats au porc » (groupe) affichée');
const mMon = menuMargin({ from: MON, to: MON }, dataP);
const monShares = ['porc1', 'henak', 'porc3'].map((id) => mMon.rows.find((x) => x.itemId === id)!.shared);
ok(monShares.reduce((a, b) => a + b, 0) === 360000 && monShares.join() === '126000,72000,162000' && mMon.ok, 'lundi seul : 360 000 répartis entre les plats au porc selon leurs ventes du lundi (126 000 / 72 000 / 162 000)');
let sumDays = 0, daysOk = true; for (const d of days) { const md = menuMargin({ from: d, to: d }, dataP); sumDays += md.total.shared + md.unallocated; if (!md.ok) daysOk = false; }
ok(sumDays === 900000 && daysOk, 'somme des 7 jours = 900 000 : rien de perdu, chaque jour égal au bénéfice du jour');
const rDay = buildReport({ from: MON, to: MON }, dataP);
ok(rDay.periodShares.length === 2 && rDay.periodShares.some((x) => x.label === 'Henakisoa 40 kg (semaine)' && Nn(x.text).includes('= 288 000 Ar')) && rDay.periodShares.some((x) => x.label === 'Henakisoa 10 kg (semaine)' && Nn(x.text).includes('= 72 000 Ar')), 'Rapport du lundi : « Henakisoa 40 kg (semaine) : 40 % … = 288 000 Ar » et 10 kg : 72 000 Ar');
ok(buildReport(week, dataP).result === buildReport(week, { ...dataP, expenses: [porc, { ...porc2, date: MON }] }).result, 'résultat de la semaine : le même, que l’achat soit fait le lundi ou le vendredi');
process.exit(fail ? 1 : 0);
