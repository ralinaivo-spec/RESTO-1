// Rapport du jour au patron (1.7.1) : numéro WhatsApp, texte du message, PDF A4.
declare const process: { exit(code?: number): never };
import { buildDayReport, dayReportPdf, dayReportText, waLink, waNumber } from '../src/lib/dayReport';
import { cashLines, daySummary } from '../src/lib/cash';
import { buildReport } from '../src/lib/reports';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const b = { createdAt: '', updatedAt: '' };
const D = '2026-12-11';
const L = (name: string, qty: number, p: number) => ({ itemId: name, typeId: 't', name, typeName: 'Vary sy laoka', qty, unitPrice: p, total: qty * p });
const S = (id: string, lines: any[], x: any = {}) => ({ ...b, id, kind: 'sale', number: 'T-' + id, date: D, at: D + 'T09:00:00Z', lines, total: lines.reduce((s: number, l: any) => s + l.total, 0), payState: 'paid', ...x });
const sales = [S('1', [L('Henakisoa', 3, 8000), L('Jus', 2, 2000)]), S('2', [L('Tilapia', 2, 10000)]), S('3', [L('Henakisoa', 1, 8000)], { payState: 'unpaid' }), S('4', [L('Ravitoto', 1, 6000)])];
const E = (id: string, total: number, x: any = {}) => ({ ...b, id, flow: 'expense', date: D, time: '07:00', at: '', categoryId: 'c', categoryName: 'Viande', description: '', qty: 1, unit: '', unitPrice: total, total, imputation: 'day', paidBy: 'cash', ...x });
const data: any = {
  sales, expenses: [E('e1', 15000), E('e2', 3000, { flow: 'income', categoryName: 'Autres recettes' }), E('e3', 5000, { paidBy: 'owner' })],
  payouts: [{ ...b, id: 'p', date: D, time: '18:00', at: '', amount: 10000, receivedBy: 'P', note: '' }],
  contributions: [{ ...b, id: 'c', date: D, time: '08:00', at: '', amount: 20000, givenBy: 'M. Rakoto', note: '' }],
  closings: [{ ...b, id: 'cl-' + D, date: D, status: 'closed', opening: 10000, counted: 60500, theoretical: 0, gap: 0, note: 'billet abîmé', closedAt: '2026-12-11T17:45:00.000Z', closedByName: 'Gérante Soa' }],
};
ok(waNumber('034 12 345 67') === '261341234567' && waNumber('+261 34 12 345 67') === '261341234567' && waNumber('341234567') === '261341234567' && waNumber('0033 6 12 34 56 78') === '33612345678' && waNumber('') === null && waNumber('034 12') === null, 'numéro WhatsApp : 034…, +261…, 9 chiffres, étranger ; numéro incomplet refusé');
ok(waLink('261341234567', 'a b', false) === 'https://wa.me/261341234567?text=a%20b' && waLink('261341234567', 'a b', true) === 'whatsapp://send?phone=261341234567&text=a%20b', 'liens WhatsApp : application (téléphone, hors connexion) et wa.me (ordinateur)');
const r = buildDayReport(D, data, 'Chez Fara');
const t = dayReportText(r);
const s = daySummary(D, data), rep = buildReport({ from: D, to: D }, data);
const has = (x: string) => t.includes(x);
ok(has('*Chez Fara · Rapport du vendredi 11/12/2026*'), 'titre : restaurant et date');
ok(has('Ventes commandées : 62 000 Ar') && has('Encaissé : 54 000 Ar') && has('Reste à encaisser (1 ticket non payé) : 8 000 Ar') && has('Nombre de tickets (clients) : 4') && has('Nombre de plats et boissons vendus : 9') && has('Montant moyen par ticket : 15 500 Ar') && !has('Nombre de ventes'), 'ventes : tickets (un ticket = un client, quelle que soit la quantité), plats et boissons vendus (somme des quantités), moyenne par ticket');
ok(rep.cashed === 54000 && s.sales === 54000, 'encaissé : même montant que la Caisse du jour et les Rapports');
ok(has('*Les 4 plats les plus vendus*') && has('1. 4 × Henakisoa : 32 000 Ar') && has('2. 2 × Tilapia : 20 000 Ar') && has('3. 1 × Ravitoto : 6 000 Ar') && has('4. 2 × Jus : 4 000 Ar'), 'plats les plus vendus (jusqu’à 10) avec quantité et montant');
ok(has('*Achats et dépenses de la Gérante*') && has('Viande · 1 × 15 000 Ar : 15 000 Ar') && has('Viande · 1 × 5 000 Ar · payé par le propriétaire : 5 000 Ar') && has('*Total (2 achats) : 20 000 Ar*') && has('*Recettes diverses de la Gérante*') && !has('Apports') && !has('Versements') && !has('administration'), 'achats et dépenses de la Gérante en détail (libellé, quantité × prix, montant) avec leur total ; ni apports ni versements');
ok(!has('Fonds') && has('Ventes encaissées : 54 000 Ar') && has('Solde attendu en caisse : 62 000 Ar') && has('*Argent compté (remis à l’Administrateur) : 60 500 Ar*') && has('*Écart : −1 500 Ar (manque)*') && has('Remarque : billet abîmé') && s.theoretical === 10000 + 54000 + 3000 + 20000 - 15000 - 10000, 'caisse (1.8.6) : ventes encaissées, solde attendu, argent compté, écart signé (manque) et remarque ; sans fonds de caisse');
ok(!/Bénéfice|bénéfice/.test(t) && rep.result === 54000 + 3000 - 15000 - 5000, 'rapport journalier sans bénéfice du jour');
ok(/Caisse clôturée par Gérante Soa à \d\d:\d\d\./.test(t), 'qui a clôturé et à quelle heure');
ok(!/[\u202f\u00a0]/.test(t), 'espaces normales (lisible dans WhatsApp)');
const pdf = dayReportPdf(r);
const str = String.fromCharCode(...pdf);
const xref = Number(str.match(/startxref\n(\d+)/)![1]);
ok(str.startsWith('%PDF-1.4') && str.endsWith('%%EOF') && str.slice(xref, xref + 4) === 'xref' && str.includes('(Ventes command\\351es)') && str.includes('/MediaBox [0 0 595 842]'), 'PDF A4 valide (accents, table des objets)');
const offs = [...str.matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
ok(offs.length === 6 && offs.every((o, i) => str.slice(o).startsWith(`${i + 1} 0 obj`)), 'PDF : positions des objets exactes');
// Droits par rôle (1.7.2) : la Gérante n'a ni versements, ni apports, ni détail des charges du mois.
const G = { monthly: false, payouts: false, contributions: false };
const data2: any = { ...data, expenses: [...data.expenses, E('sal', 7000, { categoryName: 'Salaires', imputation: 'month', description: 'Salaire Rabe' })] };
const s2 = daySummary(D, data2);
const full = cashLines(D, data2), lim = cashLines(D, data2, G, s2);
const tot = (l: { value: number }[]) => l.reduce((a, x) => a + x.value, 0);
ok(tot(full) === s2.theoretical && tot(lim) === s2.theoretical, 'caisse : les lignes de chaque rôle donnent le même solde théorique (la caisse tombe juste)');
ok(lim.find((l) => l.kind === 'adminOut')?.value === -(7000 + 10000) && lim.find((l) => l.kind === 'adminIn')?.value === 20000 && !lim.some((l) => l.kind === 'payouts' || l.kind === 'contributions'), 'Gérante : « Sorties administration » (salaire + versement) et « Entrées administration » (apport), sans détail');
ok(lim.find((l) => l.kind === 'charges')?.value === 0 && full.find((l) => l.kind === 'charges')?.value === -7000, 'Gérante : le salaire n’apparaît pas dans les charges qu’elle voit');
const tg = dayReportText(buildDayReport(D, data2, 'Chez Fara', 'Ar', { view: G }));
ok(!tg.includes('Versements') && !tg.includes('Apports') && !tg.includes('Salaire') && !tg.includes('administration') && !/Bénéfice/.test(tg), 'rapport de la Gérante : ni versements, ni apports, ni salaire du mois, ni bénéfice');
const many: any = { ...data, sales: Array.from({ length: 12 }, (_, i) => S('m' + i, [L('Plat ' + String.fromCharCode(65 + i), 12 - i, 1000)])) };
const tm = dayReportText(buildDayReport(D, many, 'Chez Fara'));
ok(tm.includes('*Les 10 plats les plus vendus*') && tm.includes('10. 3 × Plat J : 3 000 Ar') && !tm.includes('Plat K') && tm.includes('Nombre de tickets (clients) : 12') && tm.includes('Nombre de plats et boissons vendus : 78'), '10 plats les plus vendus, pas plus');
// Saisies de l'Administrateur : jamais dans le rapport journalier
const adm: any = { ...data, expenses: [...data.expenses, E('ad', 9000, { description: 'Gaz bouteille', byId: 'u-adm' })] };
const tad = dayReportText(buildDayReport(D, adm, 'Chez Fara', 'Ar', { isAdminEntry: (e) => e.byId === 'u-adm' }));
ok(!tad.includes('Gaz bouteille') && tad.includes('*Total (2 achats) : 20 000 Ar*'), 'achat saisi par l’Administrateur : absent du rapport journalier');
const nogap: any = { ...data, closings: [{ ...data.closings[0], counted: 62000, note: 'rien' }] };
const tn = dayReportText(buildDayReport(D, nogap, 'Chez Fara'));
ok(tn.includes('*Argent compté (remis à l’Administrateur) : 62 000 Ar*') && tn.includes('Solde attendu en caisse : 62 000 Ar') && tn.includes('\nÉcart : 0 Ar (aucun écart)') && tn.includes('Remarque : rien'), 'caisse juste (1.8.6) : écart 0 et remarque toujours affichés');
const pdf2 = String.fromCharCode(...dayReportPdf(buildDayReport(D, many, 'Chez Fara')));
ok(pdf2.startsWith('%PDF-1.4') && !pdf2.includes('(B\\351n'), 'PDF : sans bénéfice');
// Après la 1.7.9 : plus de report du fonds de caisse d'un jour à l'autre (cas de la capture : 498 700 théorique pour 170 800 compté).
const D2 = '2026-12-12';
const two: any = { ...data, sales: [...data.sales, S('j2', [L('Henakisoa', 20, 8000)], { date: D2, at: D2 + 'T09:00:00Z' })], expenses: [], payouts: [], contributions: [],
  closings: [{ ...b, id: 'cl-' + D, date: D, status: 'closed', opening: 0, counted: 54000, theoretical: 54000, gap: 0, note: '', closedAt: D + 'T17:00:00.000Z', closedByName: 'Rojo' },
    { ...b, id: 'cl-' + D2, date: D2, status: 'closed', counted: 160000, theoretical: 160000, gap: 0, note: '', closedAt: D2 + 'T17:00:00.000Z', closedByName: 'Rojo' }] };
const s2b = daySummary(D2, two);
const t2 = dayReportText(buildDayReport(D2, two, 'Chez Fara'));
ok(s2b.opening === 0 && s2b.theoretical === 160000 && s2b.gap === 0 && t2.includes('*Argent compté (remis à l’Administrateur) : 160 000 Ar*') && t2.includes('Solde attendu en caisse : 160 000 Ar') && t2.includes('Écart : 0 Ar (aucun écart)') && t2.includes('Remarque : aucune'), 'jour suivant : la caisse repart de 0, pas de cumul avec la veille, écart 0');
process.exit(fail ? 1 : 0);
