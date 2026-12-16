// 1.8.1 : la Gérante et les Vendeurs ne voient QUE les dépenses qu'ils ont saisies (liste, totaux, caisse du jour, rapport WhatsApp).
declare const process: { exit(code?: number): never };
import { scopeExpenses, totals, type Expense } from '../src/lib/expenses';
import { cashDetail, cashLines, cashViewOf, daySummary, FULL_VIEW } from '../src/lib/cash';
import { buildDayReport, dayReportText } from '../src/lib/dayReport';
import { DEFAULT_ROLES, ADMIN_ROLE, MANAGER_ROLE, SELLER_ROLE, SUPERADMIN_ROLE, ADMIN_SEEDS, SPECIAL } from '../src/lib/permissions';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const b = { createdAt: '', updatedAt: '' };
const D = '2026-12-15';
const E = (id: string, total: number, by: [string, string], x: Partial<Expense> = {}): Expense => ({ ...b, id, flow: 'expense', date: D, time: '08:00', at: D + 'T05:00:00Z', categoryId: 'c-' + id, categoryName: 'Cat ' + id, description: 'Desc ' + id, qty: 1, unit: 'forfait', unitPrice: total, total, imputation: 'day', paidBy: 'cash', byId: by[0], byName: by[1], ...x } as Expense);
const ADM: [string, string] = ['u-adm', 'Ando Admin'], GER: [string, string] = ['u-ger', 'Gina Gérante'], VEN: [string, string] = ['u-ven', 'Vola Vendeuse'], SUP: [string, string] = ['u-sup', 'Rado Patron'];
const ex: Expense[] = [
  E('g1', 12000, GER), E('g2', 4000, GER, { imputation: 'week' }), E('g3', 3000, GER, { flow: 'income' }),
  E('v1', 2000, VEN), E('a1', 7000, ADM, { imputation: 'week' }), E('a2', 30000, ADM, { imputation: 'month' }), E('a3', 5000, ADM, { flow: 'income' }),
  E('s1', 9000, SUP), E('a4', 6000, ADM, { paidBy: 'admin', imputation: 'week' }),
  // la Gérante a saisi g4 ; l'Administrateur l'a annulée : l'annulation suit l'opération (visible pour la Gérante)
  E('g4', 1500, GER), E('g4x', -1500, ADM, { cancelOf: 'g4', qty: -1, categoryId: 'c-g4', categoryName: 'Cat g4', description: 'Desc g4' }),
  // l'Administrateur a saisi a5 ; la Gérante ne doit voir ni a5 ni son annulation
  E('a5', 800, ADM), E('a5x', -800, ADM, { cancelOf: 'a5', qty: -1, categoryId: 'c-a5', categoryName: 'Cat a5', description: 'Desc a5' }),
  // très ancienne saisie sans identifiant : rattachée par le nom
  E('old', 1000, ['', 'Gina Gérante'], { byId: undefined }),
];
const G = { monthly: false, all: false, meId: GER[0], meName: GER[1] };
const V = { monthly: false, all: false, meId: VEN[0], meName: VEN[1] };
const ids = (l: Expense[]) => l.map((e) => e.id).sort().join(',');
ok(ids(scopeExpenses(ex, G)) === 'g1,g2,g3,g4,g4x,old', 'Gérante : seulement ses saisies (et l’annulation de la sienne), jamais celles de l’Administrateur ou du Super Administrateur');
ok(ids(scopeExpenses(ex, V)) === 'v1', 'Vendeuse : seulement sa propre saisie');
ok(scopeExpenses(ex, { monthly: true, all: true }).length === ex.length && scopeExpenses(ex, { monthly: true }).length === ex.length, 'Administrateur : tout');
ok(!scopeExpenses(ex, { ...G, monthly: true }).some((e) => e.byId === ADM[0] && !e.cancelOf), 'même avec le droit « charges du mois », sans « toutes les dépenses » : rien de l’Administrateur');
ok(scopeExpenses(ex, { monthly: false, all: false }).length === 0, 'personne connectée inconnue : rien');
// Totaux de la page (Tout / toutes catégories)
const tg = totals(scopeExpenses(ex, G), { from: D, to: D });
ok(tg.expenses === 12000 + 4000 + 1000 && tg.byAdmin === 0 && tg.income === 3000, 'Gérante : totaux calculés sur ses seules saisies (17 000 Ar de dépenses, 3 000 Ar de recettes)');
ok(tg.byCategory.every((c) => ['Cat g1', 'Cat g2', 'Cat g3', 'Cat g4', 'Cat old'].includes(c.name)), 'Gérante : sous-totaux par catégorie sans catégorie d’autrui');
// Caisse du jour : les opérations des autres → une seule ligne « Sorties / Entrées administration », sans détail ; la caisse tombe juste
const data: any = { sales: [{ ...b, id: 's', kind: 'sale', number: 'T-1', date: D, at: D + 'T09:00:00Z', lines: [], total: 100000, payState: 'paid', paidDate: D, paidAt: D + 'T09:05:00Z' }], expenses: ex, payouts: [], contributions: [], closings: [] };
const s = daySummary(D, data);
const vg = cashViewOf((p) => ['cash.view'].includes(p), { id: GER[0], fullName: GER[1] });
ok(vg.all === false && vg.meId === GER[0], 'Caisse du jour : vue de la Gérante limitée à ses saisies');
const lg = cashLines(D, data, vg, s), la = cashLines(D, data, FULL_VIEW, s);
const tot = (l: { value: number }[]) => l.reduce((a, x) => a + x.value, 0);
ok(tot(lg) === s.theoretical && tot(la) === s.theoretical, 'même solde théorique pour la Gérante et l’Administrateur');
const v = (l: typeof lg, k: string) => l.find((x) => x.kind === k)?.value ?? 0;
ok(v(lg, 'purchases') === -(12000 + 1000) && v(lg, 'charges') === -4000 && v(lg, 'income') === 3000, 'Gérante : ses achats du jour (12 000 + ancienne saisie 1 000), de la semaine (4 000) et sa recette (3 000)');
ok(v(lg, 'adminOut') === -(2000 + 7000 + 30000 + 9000) && v(lg, 'adminIn') === 5000, 'Gérante : « Sorties administration » 48 000 (vendeuse, Administrateur, salaire du mois, Super Administrateur) et « Entrées administration » 5 000');
const det = (k: any) => cashDetail(k, D, data, s, vg);
const txt = JSON.stringify([det('purchases'), det('charges'), det('income'), det('theoretical')]);
ok(!/Desc (a|s|v)\d|Cat (a|s|v)\d/.test(txt) && txt.includes('Desc g1'), 'détails de la Caisse du jour : aucune ligne d’autrui (seulement les siennes)');
ok(det('purchases').total === -13000 && det('charges').total === -4000, 'détails : totaux identiques aux lignes de la caisse');
const msg = dayReportText(buildDayReport(D, data, 'Chez Fara', 'Ar', { view: vg, profit: false }));
ok(msg.includes('Achats et dépenses payés par la caisse : −17 000 Ar') && msg.includes('Sorties administration : −48 000 Ar') && !/Desc|Cat a/.test(msg), 'rapport WhatsApp de la Gérante : ses dépenses + une ligne « Sorties administration »');
// Droits
ok(SPECIAL.some((x) => x.key === 'expenses.all'), 'droit « Voir les dépenses de tous les utilisateurs » attribuable dans Rôles');
const role = (id: string) => DEFAULT_ROLES.find((r) => r.id === id)!.permissions;
ok(role(ADMIN_ROLE).includes('expenses.all') && role(SUPERADMIN_ROLE).includes('expenses.all') && ADMIN_SEEDS.includes('expenses.all'), 'Administrateur et Super Administrateur : toutes les dépenses (rôle déjà installé compris)');
ok(!role(MANAGER_ROLE).includes('expenses.all') && !role(SELLER_ROLE).includes('expenses.all'), 'Gérante et Vendeurs : seulement leurs propres saisies');
console.log(fail ? `\n${fail} échec(s)` : '\nDroits des dépenses 1.8.1 : tout est OK');
process.exit(fail ? 1 : 0);
