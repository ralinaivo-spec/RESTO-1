// 1.7.4 Versements : les 7 jours de la semaine, le rapprochement « À verser » → « Résultat », le rapport WhatsApp de la semaine.
declare const process: { exit(code?: number): never };
import { lastFinishedWeek, weekFinished, lockBlocker, payWeek, weekDays, weekPayState, weekReconcile, weekSummary, type Closing, type Payout } from '../src/lib/cash';
import type { Expense } from '../src/lib/expenses';
import type { Sale } from '../src/lib/sales';
import { buildWeekReport } from '../src/lib/weekReport';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const N = (s: string) => s.replace(/[  ]/g, ' ');

const b = { createdAt: '', updatedAt: '' };
const sale = (id: string, date: string, total: number, extra: Partial<Sale> = {}): Sale => ({ ...b, id, kind: 'sale', number: id, date, at: date + 'T10:00:00', lines: [], total, ...extra });
const exp = (id: string, date: string, total: number, imputation: Expense['imputation'], paidBy: Expense['paidBy'], flow: Expense['flow'] = 'expense'): Expense =>
  ({ ...b, id, flow, date, time: '08:00', at: '', categoryId: 'c', categoryName: 'c', description: '', qty: 1, unit: '', unitPrice: total, total, imputation, paidBy });
const pay = (id: string, date: string, amount: number, extra: Partial<Payout> = {}): Payout => ({ ...b, id, date, time: '18:00', at: '', amount, receivedBy: 'M. Rakoto', note: '', ...extra });
const close = (date: string, counted: number, by = 'Hanta', note = ''): Closing => ({ ...b, id: 'cl-' + date, date, status: 'closed', counted, closedByName: by, closedAt: date + 'T19:30:00', note });

// (1.7.9 : la caisse repart de 0 chaque matin : l'argent compté à chaque clôture est celui du jour.)
// Semaine du 07/12 au 13/12/2026, comme le retour de test : 11/12 = 104 900 Ar, autres jours = 13 900 Ar → 118 800 Ar.
// Circuit réel : la Gérante remet l'argent à chaque clôture ; l'Administrateur paie les 40 000 Ar (henakisoa) avec cet argent.
const sales = [sale('a', '2026-12-10', 8900), sale('b', '2026-12-11', 60000), sale('c', '2026-12-11', 44900), sale('d', '2026-12-12', 5000)];
const expenses = [exp('e1', '2026-12-11', 25000, 'day', 'cash'), exp('e2', '2026-12-07', 40000, 'day', 'admin')];
const closings = [close('2026-12-10', 8900), close('2026-12-11', 79900, 'Hanta', 'RAS')];
const data = { sales, expenses, payouts: [pay('p1', '2026-12-13', 50000, { handedBy: 'Ando Admin', from: 'admin' })], closings };
const days = weekDays('2026-12-11', data, '2026-12-14');
ok(days.length === 7 && days[0].date === '2026-12-07' && days[6].date === '2026-12-13', '7 jours du lundi 07/12 au dimanche 13/12');
ok(days[4].sales === 104900 && days[4].salesCount === 2, 'vendredi 11/12 : 104 900 Ar (comme la Caisse du jour)');
const w = weekSummary('2026-12-11', data);
ok(w.sales === 118800 && days.reduce((s, x) => s + x.sales, 0) === w.sales, 'ventes de la semaine 118 800 Ar = somme des 7 jours (écart 13 900 Ar = jeudi 8 900 + samedi 5 000)');
ok(days[4].status === 'closed' && days[4].closedBy === 'Hanta' && days[4].note === 'RAS' && days[4].cashExpenses === 25000 && days[4].gap === 0, 'clôture du vendredi : par Hanta, remarque, dépenses caisse, caisse juste');
ok(days[0].cashExpenses === 0 && days[0].theoretical === 0, 'lundi : l’achat payé par l’Administrateur ne touche pas la Caisse du jour');
ok(days[4].handed === 79900 && days[3].handed === 8900 && days[5].handed === undefined, 'argent remis à l’Administrateur : jeudi 8 900, vendredi 79 900 ; samedi pas encore (non clôturé)');
ok(days[5].status === 'none' && days[5].activity && !days[5].future, 'samedi : ventes sans clôture → à signaler « non clôturé »');
ok(days[6].payouts === 0, 'dimanche : le versement de l’Administrateur ne sort pas de la Caisse du jour');
ok(w.handed === 88800 && w.pending === 5000 && w.adminExpenses === 40000 && w.adminList.length === 1, 'remis 88 800 + pas encore clôturé 5 000 − Administrateur 40 000');
const r = weekReconcile('2026-12-11', data, w);
ok(w.due === 53800 && w.result === 53800 && r.ok && r.lines.length === 0, 'à verser 53 800 Ar = résultat 53 800 Ar : ça tombe juste');
ok(w.paid === 50000 && w.remaining === 3800, 'versé 50 000 ; reste 3 800 Ar');
// Même semaine, achat marqué « Propriétaire » (ancienne saisie) : différence −40 000 expliquée
const asOwner = { ...data, expenses: [expenses[0], { ...expenses[1], paidBy: 'owner' as const }] };
const wo = weekSummary('2026-12-11', asOwner); const ro = weekReconcile('2026-12-11', asOwner, wo);
ok(wo.due === 93800 && wo.result === 53800 && ro.ok && ro.lines.length === 1 && ro.lines[0].key === 'owner' && ro.lines[0].amount === -40000, 'payé par le Propriétaire : à verser 93 800, résultat 53 800, ligne « Propriétaire hors restaurant » −40 000');
// Écart de caisse (1.8.8) : compris dans le bénéfice réel, donc plus de ligne de différence
const withGap = { ...data, closings: [close('2026-12-10', 8900), close('2026-12-11', 78900)] };
const wg = weekSummary('2026-12-11', withGap); const rg = weekReconcile('2026-12-11', withGap, wg);
ok(wg.due === 52800 && wg.result === 53800 && wg.realResult === 52800 && rg.ok && rg.lines.length === 0, 'manque 1 000 à la clôture : à verser 52 800 = bénéfice réel 52 800 (selon ventes saisies 53 800)');

// Toutes les sortes de charges : la somme tombe toujours juste
const big = {
  sales: [...sales, sale('e', '2026-12-02', 200000), sale('f', '2026-12-20', 150000)],
  expenses: [...expenses, exp('m1', '2026-12-08', 300000, 'month', 'cash'), exp('m2', '2026-12-01', 120000, 'month', 'owner'), exp('w1', '2026-12-09', 70000, 'week', 'cash'),
    exp('w0', '2026-12-03', 9000, 'week', 'cash'), exp('a1', '2026-12-09', 33000, 'month', 'admin'), exp('a2', '2026-12-10', 12000, 'week', 'admin'), exp('i3', '2026-12-10', 2000, 'day', 'admin', 'income'), exp('i1', '2026-12-09', 3000, 'day', 'cash', 'income'), exp('i2', '2026-12-09', 7000, 'day', 'owner', 'income')],
  payouts: data.payouts, closings,
};
for (const day of ['2026-12-01', '2026-12-09', '2026-12-16', '2026-12-23']) {
  const wb = weekSummary(day, big); const rb = weekReconcile(day, big, wb);
  ok(rb.ok && rb.total === wb.realResult, `semaine du ${wb.range.from} : à verser ${wb.due} + lignes = bénéfice réel ${wb.realResult}`);
}
const rb = weekReconcile('2026-12-09', big);
ok(rb.lines.some((l) => l.key === 'monthPaid' && l.amount === 333000) && rb.lines.some((l) => l.key === 'ownerIncome' && l.amount === 7000), 'loyer (caisse) et charge du mois (Administrateur) ajoutés en entier puis répartis ; recette remise au propriétaire');

// Rapport WhatsApp de la semaine
const isAdm = (e: { byId?: string }) => e.byId === 'u-adm';
const dataA = { ...data, expenses: [{ ...expenses[0], byId: 'u-ger' }, { ...expenses[1], byId: 'u-adm', description: 'Henakisoa 40 kg' }] };
const t = N(buildWeekReport('2026-12-11', dataA, 'Resto Test', 'Ar', '2026-12-14', isAdm).text);
ok(t.includes('Semaine du lundi 07/12 au dimanche 13/12/2026') && t.includes('*Ventes encaissées : 118 800 Ar*') && t.includes('Ven 11/12 : 104 900 Ar'), 'rapport : semaine, ventes, jour par jour');
ok(t.includes('*a) Achats et dépenses de la Gérante : −25 000 Ar*') && t.includes('le détail est dans les rapports journaliers') && !t.includes('· 11/12') && t.includes('Écarts de caisse') && t.includes('Jours non clôturés : Sam 12/12'), 'rapport (1.8.2) : achats de la Gérante en total seulement, écarts, jour non clôturé');
ok(t.includes('*b) Achats et dépenses de l’Administrateur : −40 000 Ar*') && t.includes('· 07/12 Henakisoa 40 kg (c) : 40 000 Ar') && t.includes('Total des achats de l’Administrateur : 40 000 Ar') && t.includes('Dépenses payées par l’Administrateur (déduites) : −40 000 Ar'), 'rapport (1.8.2) : achats de l’Administrateur en détail (date, libellé, catégorie, montant) avec leur total');
ok(t.includes('*À verser au grand patron : 53 800 Ar*') && t.includes('Déjà versé : 50 000 Ar') && !t.includes('remis par Ando') && !t.includes('M. Rakoto') && t.includes('*Reste à verser : 3 800 Ar*'), 'rapport : à verser, versé, reste (sans « remis par » ni « reçu par »)');
ok(t.includes('*Bénéfice réel (excédent) : 53 800 Ar*') && t.includes('*À verser (53 800 Ar) = Bénéfice réel (53 800 Ar)*'), 'rapport : BÉNÉFICE DE LA SEMAINE et égalité À verser = Bénéfice');
const to = N(buildWeekReport('2026-12-11', asOwner, 'Resto Test', 'Ar', '2026-12-14').text);
ok(to.includes('À verser (93 800 Ar) ≠ Bénéfice réel (53 800 Ar) : différence −40 000 Ar') && to.includes('Dépenses payées par le Propriétaire, hors restaurant (part de cette semaine) : −40 000 Ar'), 'rapport : différence expliquée ligne par ligne');

// 1.7.5 : versement rattaché à la semaine payée ; état versé / partiel ; conditions du verrouillage
const lateP = pay('p2', '2026-12-14', 3800, { week: '2026-12-07', from: 'admin' });
ok(payWeek(lateP) === '2026-12-07' && payWeek(pay('p3', '2026-12-14', 1)) === '2026-12-14', 'versement du lundi 14/12 pour la semaine du 07/12 : compté dans la semaine du 07/12 (ancien versement : semaine de sa date)');
const full = { ...data, closings: [...closings, close('2026-12-12', 5000)], payouts: [...data.payouts, lateP] };
const wf = weekSummary('2026-12-07', full);
ok(wf.paid === 53800 && wf.remaining === 0 && weekPayState(wf) === 'paid', 'versé 50 000 + 3 800 = 53 800 : semaine entièrement versée');
ok(weekSummary('2026-12-14', full).paid === 0, 'la semaine du 14/12 ne compte pas ce versement');
ok(weekPayState(w) === 'partial' && /partiel/.test(lockBlocker(w, '2026-12-14') ?? ''), 'versement partiel : pas de verrouillage');
ok(lockBlocker(wf, '2026-12-14') === null && /pas finie/.test(lockBlocker(wf, '2026-12-13') ?? ''), 'verrouillage possible après le dimanche, tout versé, tous les jours clôturés');
const wu = weekSummary('2026-12-07', { ...full, closings });
ok(/non clôturé/.test(lockBlocker(wu, '2026-12-14') ?? '') || weekPayState(wu) !== 'paid', 'jour non clôturé : pas de verrouillage');

// 1.7.6 : le versement de la semaine paie toujours la semaine PASSÉE (comme TSENA-1)
ok(lastFinishedWeek('2026-12-14') === '2026-12-07' && lastFinishedWeek('2026-12-15') === '2026-12-07' && lastFinishedWeek('2026-12-21') === '2026-12-14', 'lundi 14/12 ou mardi 15/12 : la dernière semaine terminée est celle du 07/12 au 13/12');
ok(!weekFinished('2026-12-14', '2026-12-14') && !weekFinished('2026-12-14', '2026-12-16') && weekFinished('2026-12-07', '2026-12-14'), 'semaine du 14/12 pas terminée le 14 ni le 16 ; semaine du 07/12 terminée le 14');

console.log(fail ? `\n${fail} échec(s)` : '\nSemaine de versement 1.7.4 : tout est OK');
process.exit(fail ? 1 : 0);
