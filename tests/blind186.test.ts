// 1.8.6 : comptage à l'aveugle (solde attendu masqué avant la clôture), caisse toujours complète dans le rapport, horaires du jour.
declare const process: { exit(code?: number): never; env: Record<string, string | undefined> };
import { buildDayReport, dayReportPdf, dayReportText, gapText } from '../src/lib/dayReport';
import { blindDetail, recountsOf } from '../src/lib/cash';
import { dayHours, hoursLines, localDay, restaurantDevices } from '../src/lib/dayHours';
import { ADMIN_ROLE, ADMIN_SEEDS, DEFAULT_ROLES, GERANTE_PERMS, MANAGER_ROLE, SPECIAL } from '../src/lib/permissions';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const b = { createdAt: '', updatedAt: '' };
const D = '2026-12-11';
// Heures locales (les tests tournent dans le fuseau de la machine) : on fabrique des dates-heures locales.
const at = (day: string, h: number, m = 0) => new Date(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).toISOString();
const L = (name: string, qty: number, p: number) => ({ itemId: name, typeId: 't', name, typeName: 'Vary sy laoka', qty, unitPrice: p, total: qty * p });
const S = (id: string, h: number, m: number, x: any = {}) => ({ ...b, id, kind: 'sale', number: 'T-' + id, date: D, at: at(D, h, m), lines: [L('Henakisoa', 1, 8000)], total: 8000, payState: 'paid', sellerName: 'Vola', device: 'dev-tab', ...x });
const users = [{ id: 'u-ger', fullName: 'Gérante Soa', username: 'soa' }, { id: 'u-adm', fullName: 'Admin Rakoto', username: 'rakoto' }];
const base: any = {
  sales: [S('245', 9, 40), S('246', 12, 5), S('247', 20, 15, { sellerName: 'Hery' }), S('248', 21, 0), { ...S('c248', 21, 5), kind: 'cancel', cancelOf: '248', total: -8000 }],
  expenses: [{ ...b, id: 'e1', flow: 'expense', date: D, time: '07:30', at: at(D, 7, 30), categoryId: 'c', categoryName: 'Viande', description: '', qty: 1, unit: '', unitPrice: 4000, total: 4000, imputation: 'day', paidBy: 'cash', byId: 'u-ger', byName: 'Gérante Soa' }],
  payouts: [], contributions: [],
  closings: [{ ...b, id: 'cl-' + D, date: D, status: 'closed', opening: 0, counted: 19000, theoretical: 0, gap: 0, note: '', closedAt: at(D, 21, 30), closedByName: 'Gérante Soa',
    history: [{ at: at(D, 21, 20), byName: 'Gérante Soa', action: 'recount', detail: 'Comptage de 15 000 Ar repris après l’annonce d’un écart' }, { at: at(D, 21, 30), byName: 'Gérante Soa', action: 'close', detail: 'Compté 19 000 Ar · théorique 20 000 Ar · écart -1 000 Ar' }] }],
};
const logins = [
  { at: at(D, 6, 50), ok: true, userId: 'u-adm', username: 'rakoto', device: 'dev-home' },     // téléphone de l'Administrateur à la maison : pas un appareil du restaurant
  { at: at(D, 7, 5), ok: false, userId: 'u-ger', username: 'soa', device: 'dev-tab' },         // connexion refusée : ne compte pas
  { at: at(D, 7, 12), ok: true, userId: 'u-ger', username: 'soa', device: 'dev-tab' },
];

// ---------- Rapport : caisse toujours complète ----------
const r = buildDayReport(D, base, 'Chez Fara', 'Ar', { hours: { logins, users, devices: [] } });
const t = dayReportText(r);
ok(t.includes('Ventes encaissées : 24 000 Ar') && t.includes('Solde attendu en caisse : 20 000 Ar') && t.includes('*Argent compté (remis à l’Administrateur) : 19 000 Ar*') && t.includes('*Écart : −1 000 Ar (manque)*') && t.includes('Remarque : aucune'), 'rapport : ventes encaissées, solde attendu, compté, écart signé (manque), remarque');
ok(gapText(0) === '0 Ar (aucun écart)' && gapText(2000) === '+2 000 Ar (excédent)' && gapText(-1500).endsWith('(manque)'), 'écart signé : aucun écart, excédent, manque');
ok(t.includes('Recomptage après l’annonce d’un écart (comptage précédent) : 15 000 Ar'), 'rapport : un comptage repris après l’annonce d’un écart est signalé avec le premier montant');
ok(recountsOf({ ...base.closings[0], history: [...base.closings[0].history, { at: '', action: 'reopen', detail: 'x' }] }).length === 0, 'recomptages : seulement depuis la dernière réouverture');
const ex = { ...base, closings: [{ ...base.closings[0], counted: 22000, note: 'pourboire laissé' }] };
const tx = dayReportText(buildDayReport(D, ex, 'Chez Fara'));
ok(tx.includes('*Écart : +2 000 Ar (excédent)*') && tx.includes('Remarque : pourboire laissé'), 'rapport : excédent avec le signe + et la remarque');

// ---------- Rapport d'une caisse encore ouverte (personne qui compte à l'aveugle) ----------
const open = { ...base, closings: [] };
const to = dayReportText(buildDayReport(D, open, 'Chez Fara', 'Ar', { seeExpected: false }));
ok(to.includes('Solde attendu en caisse : affiché après la clôture') && !to.includes('20 000 Ar') && to.includes('Argent compté (remis à l’Administrateur) : pas encore compté'), 'caisse ouverte, comptage à l’aveugle : solde attendu masqué dans le rapport');
const ta = dayReportText(buildDayReport(D, open, 'Chez Fara', 'Ar', { seeExpected: true }));
ok(ta.includes('Solde attendu en caisse : 20 000 Ar'), 'caisse ouverte, administration : solde attendu visible');

// ---------- Horaires ----------
const h = dayHours(D, { ...base, logins, users, devices: [] });
ok(restaurantDevices({ sales: base.sales }).has('dev-tab') && !restaurantDevices({ sales: base.sales }).has('dev-home'), 'appareils du restaurant : ceux qui ont enregistré des ventes');
ok(h.opening?.at === at(D, 7, 12) && h.opening.by === 'Gérante Soa' && h.opening.what === 'connexion', 'ouverture : première connexion réussie sur un appareil du restaurant (pas le téléphone de l’Administrateur à la maison)');
ok(h.firstSale?.at === at(D, 9, 40) && h.firstSale.by === 'Vola' && h.firstSale.what === 'T-245', 'première vente : heure, vendeur, ticket');
ok(h.lastSale?.at === at(D, 20, 15) && h.lastSale.by === 'Hery', 'dernière vente : la vente annulée de 21 h ne compte pas');
ok(h.closing?.at === at(D, 21, 30) && h.closing.by === 'Gérante Soa', 'clôture : heure et nom');
const h2 = dayHours(D, { ...base, users, devices: [] });
ok(h2.opening?.at === at(D, 7, 30) && h2.opening.what === 'achat' && h2.opening.by === 'Gérante Soa', 'ancien jour sans connexion enregistrée : ouverture = première opération de caisse (achat payé par la caisse)');
// Appareil resté connecté depuis la veille : aucune connexion le matin, la première commande fait l'ouverture.
const h3 = dayHours(D, { ...base, expenses: [], logins: [], users });
ok(h3.opening?.at === at(D, 9, 40) && h3.opening.what === 'vente' && h3.opening.by === 'Vola', 'sans connexion ni achat : ouverture = première vente');
// Clôture tardive de la veille après minuit : la connexion de 00 h 10 pour clôturer la veille ne fait pas l'ouverture du jour.
const prev = { ...b, id: 'cl-2026-12-10', date: '2026-12-10', status: 'closed', counted: 1, closedAt: at(D, 0, 20), closedByName: 'Gérante Soa' };
const h4 = dayHours(D, { ...base, closings: [...base.closings, prev], logins: [{ at: at(D, 0, 10), ok: true, userId: 'u-ger', device: 'dev-tab' }, ...logins], users });
ok(h4.opening?.at === at(D, 7, 12), 'connexion après minuit pour clôturer la veille : pas l’ouverture du jour');
const lines = hoursLines(h, D);
ok(lines.map((l) => l.label).join('|') === 'Ouverture de la caisse|Première vente|Dernière vente|Clôture' && /^07:12 · Gérante Soa \(connexion\)$/.test(lines[0].value) && /^21:30 · Gérante Soa$/.test(lines[3].value), 'lignes « Horaires » : ouverture, première et dernière vente, clôture, avec les noms');
ok(t.includes('*Horaires*') && t.includes('Ouverture de la caisse : 07:12 · Gérante Soa (connexion)') && t.includes('Première vente : 09:40 · Vola (T-245)') && t.includes('Dernière vente : 20:15 · Hery (T-247)') && t.includes('Clôture : 21:30 · Gérante Soa'), 'rapport WhatsApp : partie « Horaires »');
const pdf = String.fromCharCode(...dayReportPdf(r));
ok(pdf.includes('(Horaires)') && pdf.includes('(Solde attendu en caisse)') && pdf.includes('(Remarque)'), 'PDF A4 : caisse complète et horaires');
ok(localDay(at(D, 23, 59)) === D && localDay(at(D, 0, 1)) === D, 'jour local d’une heure');
const empty = hoursLines(dayHours('2026-12-12', { ...base, logins, users }), '2026-12-12');
ok(empty.every((l, i) => (i === 3 ? l.value === 'pas encore clôturée' : l.value === '—')), 'jour sans activité : horaires vides');

// ---------- Droits : qui voit le solde attendu avant la clôture ----------
const adm = DEFAULT_ROLES.find((x) => x.id === ADMIN_ROLE)!, ger = DEFAULT_ROLES.find((x) => x.id === MANAGER_ROLE)!;
ok(SPECIAL.some((x) => x.key === 'cash.expected') && adm.permissions.includes('cash.expected') && ADMIN_SEEDS.includes('cash.expected'), 'Administrateur : voit le solde attendu (rôle de départ et ajout une fois au rôle existant)');
ok(!ger.permissions.includes('cash.expected') && !GERANTE_PERMS.includes('cash.expected') && DEFAULT_ROLES.filter((x) => x.id !== ADMIN_ROLE && x.id !== 'role-superadmin').every((x) => !x.permissions.includes('cash.expected')), 'Gérante, Vendeur, Serveur : comptage à l’aveugle');
ok(blindDetail('Compté 19 000 Ar · théorique 20 000 Ar · écart -1 000 Ar · 1 vente(s) non payée(s)') === 'Compté 19 000 Ar · 1 vente(s) non payée(s)' && blindDetail('Clôture de la caisse du 11/12/2026 : compté 19 000 Ar, théorique 20 000 Ar, écart -1 000 Ar') === 'Clôture de la caisse du 11/12/2026 : compté 19 000 Ar', 'historique et journal : sans théorique ni écart pour la personne qui compte à l’aveugle');
process.exit(fail ? 1 : 0);
