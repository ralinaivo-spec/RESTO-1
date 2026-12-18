// Rôles de départ : chacun a exactement ce que prévoit le cahier des charges.
declare const process: { exit(code?: number): never };
import { ALL_PERMISSIONS, DEFAULT_ROLES, GERANTE_DROP, MANAGER_SEEDS, PERM_SEEDS, effectivePermissions, rights172Extra } from '../src/lib/permissions';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const role = (id: string) => new Set(DEFAULT_ROLES.find((r) => r.id === id)!.permissions);
const sa = role('role-superadmin'), ad = role('role-admin'), ge = role('role-gerante'), ve = role('role-vendeur');

ok(ALL_PERMISSIONS.every((p) => sa.has(p)), 'Super Administrateur : tous les droits');
ok(!ad.has('system.reset') && !ad.has('backup.edit') && !ad.has('company.add'), 'Responsable : pas de réinitialisation ni de restauration');
ok(ad.has('users.add') && ad.has('users.edit') && ad.has('reports.view'), 'Responsable : gère les membres et voit les rapports');
ok(ge.has('expenses.add') && ge.has('cash.validate') && ge.has('dayMenu.edit') && ge.has('finance.dayProfit') && ge.has('audit.view'), 'Gérante : dépenses, clôture, menu du jour, bénéfice du jour, journal du jour');
ok(!ge.has('payouts.view') && !ge.has('reports.view') && !ge.has('company.view') && !ge.has('backup.view') && !ge.has('cash.contribution'), 'Gérante (1.7.2) : ni versements, ni apports, ni rapports, ni paramètres');
ok(!ge.has('finance.margin') && !ge.has('expenses.monthly') && !ge.has('audit.all'), 'Gérante (1.7.2) : ni résultat par menu, ni charges du mois, ni journal complet');
ok(!ge.has('users.add') && !ge.has('sales.delete'), 'Gérante : ne crée pas de comptes, n’annule pas seule');
ok(ge.has('menus.view') && ge.has('menus.add') && ge.has('menus.edit') && !ge.has('menus.delete'), 'Gérante (1.8.5) : ajoute des plats et fixe ou modifie leurs prix ; la suppression reste à l’administration');
ok(MANAGER_SEEDS.includes('menus.add') && MANAGER_SEEDS.includes('menus.edit'), 'Gérante déjà installée (1.8.5) : droits Menus et prix donnés une seule fois à la mise à jour');
ok(!PERM_SEEDS.some((p) => p.startsWith('menus.')), 'aucun droit Menus et prix donné à tous les rôles qui vendent');
ok(ve.has('sales.add') && ve.has('sales.print') && !ve.has('sales.all'), 'Vendeur : vend, imprime, voit seulement ses ventes');
ok(ve.has('expenses.view') && ve.has('expenses.add') && !ve.has('expenses.monthly') && !ve.has('users.view') && !ve.has('reports.view'), 'Vendeur : achats du jour et de la semaine, pas d’utilisateurs ni de rapports');
ok(!ve.has('finance.dayProfit') && !ve.has('finance.margin'), 'Vendeur : pas de bénéfice');

ok(['finance.dayProfit', 'finance.margin', 'expenses.monthly', 'audit.all', 'payouts.view', 'reports.view', 'cash.contribution'].every((p) => ad.has(p)), 'Administrateur : tout le volet financier');
const se = new Set(DEFAULT_ROLES.find((r) => r.id === 'role-serveur')!.permissions);
ok(!se.has('finance.dayProfit') && !se.has('expenses.view') && !se.has('cash.view'), 'Serveur : ni bénéfice, ni dépenses, ni caisse');
ok(['menus.add', 'menus.edit', 'menus.delete'].every((p) => !ve.has(p) && !se.has(p)), 'Vendeur et Serveur : ni ajout de plat ni changement de prix (Menus et prix)');
ok(rights172Extra(['reports.view', 'expenses.view', 'audit.view']).sort().join() === 'audit.all,expenses.monthly,finance.dayProfit,finance.margin', 'rôle personnalisé : garde ce qu’il voyait (rapports, charges, journal)');
ok(rights172Extra(['sales.add']).length === 0, 'rôle personnalisé sans rapports : rien de plus');
ok(GERANTE_DROP('payouts.add') && GERANTE_DROP('cash.contribution') && GERANTE_DROP('company.view') && !GERANTE_DROP('cash.validate'), 'mise à jour Gérante : retire versements, apports, paramètres');
ok(DEFAULT_ROLES.every((r) => r.permissions.every((p) => ALL_PERMISSIONS.includes(p))), 'aucun droit inconnu');
const eff = effectivePermissions(['sales.add', 'sales.view'], ['sales.print'], ['sales.view']);
ok(eff.has('sales.add') && eff.has('sales.print') && !eff.has('sales.view'), 'ajouts et retraits propres à une personne');
process.exit(fail ? 1 : 0);
