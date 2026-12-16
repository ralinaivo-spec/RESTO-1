// Suivi du paiement (1.6.0) : commande non payée, encaissement, caisse du jour, rapports, recherche de ticket, fusion.
declare const process: { exit(code?: number): never };
import { cashDateOf, cashedIn, findByNumber, isPaid, recap, unpaidSales, type Sale } from '../src/lib/sales';
import { cashDetail, daySummary, pendingDays, weekSummary } from '../src/lib/cash';
import { buildReport } from '../src/lib/reports';
import { computeNotifications } from '../src/lib/notify';
import { mergeRecords, stampWrite } from '../src/lib/merge';
import { DEFAULT_ROLES, WAITER_ROLE } from '../src/lib/permissions';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const line = (total: number) => [{ itemId: 'a', typeId: 't', name: 'Henakisoa', typeName: 'Plat', qty: 1, unitPrice: total, total }];
const S = (id: string, date: string, total: number, x: Partial<Sale> = {}): Sale => ({ id, kind: 'sale', number: 'C1-' + id.padStart(6, '0'), date, at: date + 'T09:00:00Z', total, lines: line(total), createdAt: '', updatedAt: '', sellerId: 'u1', sellerName: 'Jean', ...x } as Sale);
const D = '2026-12-11', D2 = '2026-12-12';
const legacy = S('1', D, 5000);                                                   // vente d'avant 1.6.0 (sans statut)
const direct = S('2', D, 3000, { payState: 'paid', paidAt: D + 'T09:01:00Z', paidDate: D });
const order = S('3', D, 8000, { payState: 'unpaid' });
const orderLate = S('4', D, 4000, { payState: 'unpaid' });
const lateP = { ...orderLate, payState: 'paid' as const, paidAt: D2 + 'T08:00:00Z', paidDate: D2, paidById: 'u2', paidByName: 'Marie' };
const cancelled = S('5', D, 2000, { payState: 'unpaid' });
const cancelRec = { ...S('6', D, -2000), kind: 'cancel' as const, number: cancelled.number, cancelOf: '5' };
const sales = [legacy, direct, order, lateP, cancelled, cancelRec];

ok(isPaid(legacy) && isPaid(direct) && !isPaid(order), 'ventes d’avant 1.6.0 : considérées comme payées ; commande : non payée');
ok(cashDateOf(lateP) === D && cashDateOf(legacy) === D && lateP.paidDate === D2, 'jour de caisse = jour de la COMMANDE, même réglée le lendemain (date réelle du paiement gardée)');
ok(unpaidSales(sales).map((s) => s.id).join() === '3', 'non payées : seulement la commande 3 (l’annulée n’y est pas)');
const c1 = cashedIn(sales, D, D);
ok(c1.total === 12000 && c1.count === 3, 'encaissé du 11 : 5 000 + 3 000 + 4 000 réglés le 12 (la commande non payée n’entre pas)');
ok(cashedIn(sales, D2, D2).total === 0, 'encaissé du 12 : rien (la commande du 11 réglée le 12 reste au 11)');
const r = recap(sales.filter((s) => s.date === D));
ok(r.total === 20000 && r.count === 4 && r.paidTotal === 12000 && r.unpaidTotal === 8000 && r.unpaidCount === 1 && r.cancelledCount === 1, 'récap du 11 : commandé 20 000 = payé 12 000 + non payé 8 000 ; annulée à part');
const data = { sales, expenses: [], payouts: [], closings: [] };
const ds = daySummary(D, data);
ok(ds.sales === 12000 && ds.salesCount === 3 && ds.theoretical === 12000, 'caisse du 11 : l’encaissé du 11, y compris le ticket réglé le 12 (12 000)');
ok(ds.paidLater.length === 1 && ds.paidLater[0].id === '4', 'caisse du 11 : « dont 1 vente encaissée plus tard » signalée');
ok(ds.unpaid.length === 1 && ds.unpaidTotal === 8000, 'caisse du jour : 1 vente non payée (8 000) signalée');
const ds2 = daySummary(D2, data);
ok(ds2.sales === 0 && ds2.paidForOtherDays.length === 1, 'caisse du 12 : 0 ; argent reçu le 12 pour la commande du 11 signalé à part');
const pd = pendingDays(D2, sales, []);
ok(pd.unpaid.length === 1 && pd.unpaid[0].date === D && pd.unpaid[0].total === 8000 && pd.unclosed.join() === D, 'ouverture le 12 : 1 vente non payée du 11 et caisse du 11 non clôturée signalées');
ok(pendingDays(D2, sales, [{ id: 'cl-' + D, date: D, status: 'closed' } as any]).unclosed.length === 0 && pendingDays(D, sales, []).unpaid.length === 0, 'caisse du 11 clôturée : plus signalée ; le jour même : rien des jours précédents');
const det = cashDetail('sales', D, data);
ok(det.items.length === 3 && det.total === 12000 && det.byItem!.reduce((a, b) => a + b.total, 0) === 12000 && det.items.every((x) => x.saleId), 'détail « Ventes encaissées » : 3 tickets, total 12 000 = somme par plat');
ok(cashDetail('charges', D, data).empty && cashDetail('theoretical', D, data).items.length === 6 && cashDetail('theoretical', D, data).total === ds.theoretical, 'détail : ligne vide « Aucun mouvement », solde théorique en 6 lignes (apports compris ; pas de monnaie laissée le matin)');
ok(cashDetail('unpaid', D, data).total === 8000 && cashDetail('paidLater', D, data).items[0].sub.includes('encaissé le 12/12/2026'), 'détail : non payées (8 000), encaissée plus tard (le 12/12)');
const withC = { ...data, contributions: [{ id: 'c1', date: D, time: '08:00', at: D + 'T05:00:00Z', amount: 10000, givenBy: 'Propriétaire', note: '' }, { id: 'c2', date: D, time: '09:00', at: D + 'T06:00:00Z', amount: -10000, givenBy: 'Propriétaire', note: '', cancelOf: 'c3' }, { id: 'c3', date: D, time: '09:00', at: D + 'T06:00:00Z', amount: 10000, givenBy: 'Propriétaire', note: '' }] as any };
const dsC = daySummary(D, withC);
ok(dsC.contributions === 10000 && dsC.theoretical === ds.theoretical + 10000, 'apport du propriétaire : +10 000 dans la caisse (l’apport annulé ne compte pas)');
const wC = weekSummary(D, withC), w0 = weekSummary(D, data);
ok(wC.contributed === 10000 && wC.netPaid === w0.paid - 10000 && wC.result === w0.result && wC.remaining === w0.remaining + 10000, 'semaine : net reçu = versements − apports ; résultat inchangé');
const rep0 = buildReport({ from: D, to: D2 } as any, data); const repC = buildReport({ from: D, to: D2 } as any, withC);
ok(repC.contributions === 10000 && repC.result === rep0.result && repC.revenue === rep0.revenue && repC.cashFlow === rep0.cashFlow + 10000 && repC.netToOwner === rep0.payouts - 10000, 'rapport : apports affichés, bénéfice et chiffre d’affaires inchangés');
ok(cashDetail('contributions', D, withC).items.length === 3 && cashDetail('theoretical', D, withC).items.some((x) => x.title.includes('Apports')), 'détail : ligne « Apports du propriétaire »');
ok(weekSummary(D, data).sales === 12000, 'semaine : 12 000 encaissés (non payées exclues)');
const rep = buildReport({ from: D, to: D2 } as any, data);
ok(rep.ordered === 20000 && rep.cashed === 12000 && rep.toCollect === 8000, 'rapport : commandé 20 000, encaissé 12 000, reste à encaisser 8 000');
ok(rep.revenue === 12000 && rep.result === 12000, 'chiffre d’affaires = encaissé');
ok(rep.series.reduce((a, b) => a + b.sales, 0) === 12000, 'graphique : encaissé par jour');
// Recherche par numéro / lecteur
ok(findByNumber(sales, 'C1-000003')[0]?.id === '3', 'numéro complet');
ok(findByNumber(sales, '3')[0]?.id === '3' && findByNumber(sales, 'c1-3')[0]?.id === '3', 'numéro court (3, c1-3)');
ok(findByNumber(sales, ' C1-000003 ').length === 1 && findByNumber(sales, 'C2-3').length === 0 && findByNumber(sales, 'abc').length === 0, 'espaces ignorés, mauvais préfixe ou texte : rien');
// Notifications
const n = computeNotifications({ today: D2, hour: 10, allowed: (p) => p === 'sales.pay', sales: [...sales], expenses: [], closings: [], payouts: [], dayMenus: [{ date: D2, lines: [1] } as any], conflicts: [], lastFile: D, lastCloud: null, now: Date.parse(D2 + 'T10:00:00Z') });
ok(n.some((x) => x.title.includes('1 vente(s) non payée(s) des jours précédents') && x.level === 'urgent'), 'notification urgente : vente non payée de la veille');
const today = [S('9', D2, 1000, { payState: 'unpaid', at: D2 + 'T09:00:00Z' })];
const n2 = computeNotifications({ today: D2, hour: 10, allowed: (p) => p === 'sales.pay', sales: today, expenses: [], closings: [], payouts: [], dayMenus: [{ date: D2, lines: [1] } as any], conflicts: [], lastFile: D, lastCloud: null, now: Date.parse(D2 + 'T09:45:00Z') });
ok(n2.some((x) => x.title.includes('depuis plus de 30 min')), 'notification : commande non payée depuis plus de 30 min');
const n3 = computeNotifications({ today: D2, hour: 10, allowed: () => false, sales: today, expenses: [], closings: [], payouts: [], dayMenus: [], conflicts: [], lastFile: D, lastCloud: null, now: Date.parse(D2 + 'T09:45:00Z') });
ok(!n3.some((x) => x.title.includes('non payée')), 'pas de notification pour un serveur sans droit d’encaisser');
// Double encaissement hors connexion : la fusion garde UN seul paiement
const base = stampWrite(undefined, { ...order } as any, { dev: 'A' }, 1000);
const onA = stampWrite(base, { payState: 'paid', paidAt: 'A', paidDate: D, paidById: 'ua', paidByName: 'A', cashGiven: 10000 }, { dev: 'A' }, 2000);
const onB = stampWrite(base, { payState: 'paid', paidAt: 'B', paidDate: D, paidById: 'ub', paidByName: 'B', cashGiven: 20000 }, { dev: 'B' }, 3000);
const m1 = mergeRecords(onA, onB), m2 = mergeRecords(onB, onA);
const merged = m1.merged as any, merged2 = m2.merged as any;
ok(m1.conflicts.some((c) => c.field === 'paidAt'), 'conflit noté sur le paiement (notification « encaissé sur deux appareils »)');
ok(merged.paidById === 'ub' && merged.cashGiven === 20000 && merged.paidAt === 'B', 'deux caisses hors connexion : le dernier paiement est gardé en entier');
ok(merged2.paidById === merged.paidById && merged2.paidAt === merged.paidAt, 'même résultat sur les deux appareils');
ok(cashedIn([merged], D, D).total === 8000, 'compté une seule fois dans la caisse');
// Droits par défaut
const waiter = DEFAULT_ROLES.find((r) => r.id === WAITER_ROLE)!;
ok(!!waiter && waiter.permissions.includes('sales.add') && !waiter.permissions.includes('sales.pay'), 'rôle Serveur : commande sans encaisser');
ok(['role-admin', 'role-gerante', 'role-vendeur'].every((id) => DEFAULT_ROLES.find((r) => r.id === id)!.permissions.includes('sales.pay')), 'administrateur, gérante, vendeur : droit « Encaisser une vente »');
// Ticket : numéro en très grand, code QR seulement si l'option est activée
import('../src/lib/print/doc').then(({ saleTicketDoc, layout }) => import('../src/lib/settings').then(({ DEFAULT_COMPANY }) => {
  const doc = saleTicketDoc({ ...order, number: 'C1-000245' } as any, DEFAULT_COMPANY);
  const rows = layout(doc, 32);
  const h = rows.find((r) => r.huge);
  ok(!!h && h.s.trim() === 'N° C1-245' && h.s.length <= 10, 'ticket 58 mm : « N° C1-245 » en très grand, tient dans la largeur');
  ok(!rows.some((r) => r.qr), 'pas de code QR par défaut');
  const withQr = layout(saleTicketDoc({ ...order, number: 'C1-000245' } as any, { ...DEFAULT_COMPANY, ticket: { ...DEFAULT_COMPANY.ticket, showQr: true } }), 48);
  ok(withQr.some((r) => r.qr === 'C1-000245'), 'option « code QR » activée : le QR revient');
  ok(findByNumber(sales, '0003')[0]?.id === '3', 'numéro avec zéros (0003)');
  process.exit(fail ? 1 : 0);
}));
