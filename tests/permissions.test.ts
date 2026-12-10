// Rôles de départ : chacun a exactement ce que prévoit le cahier des charges.
declare const process: { exit(code?: number): never };
import { ALL_PERMISSIONS, DEFAULT_ROLES, effectivePermissions } from '../src/lib/permissions';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const role = (id: string) => new Set(DEFAULT_ROLES.find((r) => r.id === id)!.permissions);
const sa = role('role-superadmin'), ad = role('role-admin'), ge = role('role-gerante'), ve = role('role-vendeur');

ok(ALL_PERMISSIONS.every((p) => sa.has(p)), 'Super Administrateur : tous les droits');
ok(!ad.has('system.reset') && !ad.has('backup.edit') && !ad.has('company.add'), 'Responsable : pas de réinitialisation ni de restauration');
ok(ad.has('users.add') && ad.has('users.edit') && ad.has('reports.view'), 'Responsable : gère les membres et voit les rapports');
ok(ge.has('expenses.add') && ge.has('cash.validate') && ge.has('payouts.add') && ge.has('dayMenu.edit'), 'Gérante : dépenses, clôture, versements, menu du jour');
ok(!ge.has('users.add') && !ge.has('menus.edit') && !ge.has('sales.delete'), 'Gérante : ne crée pas de comptes, ne change pas les prix, n’annule pas seule');
ok(ve.has('sales.add') && ve.has('sales.print') && !ve.has('sales.all'), 'Vendeur : vend, imprime, voit seulement ses ventes');
ok(!ve.has('expenses.view') && !ve.has('users.view') && !ve.has('reports.view'), 'Vendeur : pas d’accès aux dépenses, utilisateurs, rapports');
ok(DEFAULT_ROLES.every((r) => r.permissions.every((p) => ALL_PERMISSIONS.includes(p))), 'aucun droit inconnu');
const eff = effectivePermissions(['sales.add', 'sales.view'], ['sales.print'], ['sales.view']);
ok(eff.has('sales.add') && eff.has('sales.print') && !eff.has('sales.view'), 'ajouts et retraits propres à une personne');
process.exit(fail ? 1 : 0);
