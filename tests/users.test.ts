// Règles de sécurité des comptes et importation (sans navigateur).
declare const process: { exit(code?: number): never };
import { canSetPassword, canAssignRole, canEditRole, canManageUser, checkGrant, keepsASuperAdmin, tempPassword, type Actor } from '../src/lib/users';
import { ALL_PERMISSIONS, DEFAULT_ROLES } from '../src/lib/permissions';
import { analyse } from '../src/lib/importUsers';
import { parseCsv, toCsv } from '../src/lib/csv';
import { checkPasswordStrength } from '../src/lib/auth';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

const roles = DEFAULT_ROLES.map((r) => ({ ...r, createdAt: '', updatedAt: '' }));
const R = (id: string) => roles.find((r) => r.id === id)!;
const superA: Actor = { id: 'sa', isSuper: true, perms: new Set(ALL_PERMISSIONS) };
const admin: Actor = { id: 'ad', isSuper: false, perms: new Set(R('role-admin').permissions) };
const gerante: Actor = { id: 'ge', isSuper: false, perms: new Set(R('role-gerante').permissions) };

// Attribution des rôles
ok(canAssignRole(superA, R('role-superadmin')), 'Super Admin : peut nommer un autre Super Admin');
ok(!canAssignRole(admin, R('role-superadmin')), 'Responsable : ne peut pas nommer un Super Admin');
ok(canAssignRole(admin, R('role-gerante')) && canAssignRole(admin, R('role-vendeur')), 'Responsable : peut nommer gérante et vendeur');
ok(!canAssignRole(gerante, R('role-vendeur')), 'Gérante : ne peut pas attribuer de rôle (pas le droit de gérer les comptes)');
const bigRole = { id: 'x', permissions: [...R('role-admin').permissions, 'system.reset'] };
ok(!canAssignRole(admin, bigRole), 'Responsable : ne peut pas donner un rôle ayant plus de droits que lui');

// Gestion des comptes
ok(canManageUser(admin, { id: 'v1', roleId: 'role-vendeur' }, 'edit') === null, 'Responsable : modifie un vendeur');
ok(canManageUser(admin, { id: 'sa', roleId: 'role-superadmin' }, 'edit') !== null, 'Responsable : ne touche pas au compte Super Admin');
ok(canManageUser(admin, { id: 'ad', roleId: 'role-admin' }, 'rights') !== null, 'personne ne modifie ses propres droits');
ok(canManageUser(superA, { id: 'sa', roleId: 'role-superadmin' }, 'rights') !== null, 'même le Super Admin ne modifie pas ses propres droits');
ok(canManageUser(gerante, { id: 'v1', roleId: 'role-vendeur' }, 'edit') !== null, 'Gérante : ne gère pas les comptes');

// Droits donnés
ok(checkGrant(admin, new Set(['sales.view']), new Set(['sales.view', 'sales.add'])) === null, 'Responsable : peut donner un droit qu’il a');
ok(checkGrant(admin, new Set(['sales.view']), new Set(['sales.view', 'system.reset'])) !== null, 'Responsable : ne peut pas donner « réinitialiser le logiciel »');
ok(checkGrant(admin, new Set(['backup.edit']), new Set([])) !== null, 'Responsable : ne peut pas non plus retirer un droit qu’il n’a pas');

// Rôles modifiables
ok(canEditRole(superA, R('role-superadmin'), 'role-superadmin') !== null, 'rôle Super Admin verrouillé');
ok(canEditRole(admin, R('role-admin'), 'role-admin') !== null, 'Responsable : ne modifie pas son propre rôle');
ok(canEditRole(admin, R('role-vendeur'), 'role-admin') === null, 'Responsable : modifie le rôle Vendeur');

// Toujours un Super Admin actif
const us = [{ id: 'sa', roleId: 'role-superadmin', active: true }, { id: 'ad', roleId: 'role-admin', active: true }];
ok(!keepsASuperAdmin(us, 'sa', { active: false }), 'impossible de désactiver le dernier Super Admin');
ok(!keepsASuperAdmin(us, 'sa', { roleId: 'role-admin' }), 'impossible de retirer le rôle au dernier Super Admin');
ok(keepsASuperAdmin([...us, { id: 'sb', roleId: 'role-superadmin', active: true }], 'sa', { active: false }), 'possible s’il en reste un autre');

// Mots de passe provisoires
const pw = Array.from({ length: 50 }, tempPassword);
ok(pw.every((p) => checkPasswordStrength(p) === null), 'mots de passe provisoires assez solides (50 essais)');
ok(new Set(pw).size === 50, 'mots de passe provisoires tous différents');

// CSV
const csv = toCsv([['Nom complet', "Nom d'utilisateur"], ['Rakoto; Jean', 'jean']]);
ok(JSON.stringify(parseCsv(csv)) === JSON.stringify([['Nom complet', "Nom d'utilisateur"], ['Rakoto; Jean', 'jean']]), 'CSV : écriture puis lecture identiques (avec « ; » dans un nom)');
ok(parseCsv('a,b\n1,"x,y"\n').at(1)?.at(1) === 'x,y', 'CSV avec virgules et guillemets');

// Importation
const table = [
  ['Nom complet', "Nom d'utilisateur", 'Rôle', 'E-mail (facultatif)', 'Mot de passe provisoire (facultatif)'],
  ['Soa Rasoa', 'Soa', 'Vendeur / Vendeuse', '', ''],
  ['Fara Rabe', 'fara', 'gerante', 'fara@exemple.mg', ''],
  ['Doublon', 'soa', 'Vendeur / Vendeuse', '', ''],
  ['Patron 2', 'chef', 'Super Administrateur', '', ''],
  ['Sans rôle', 'vide', '', '', ''],
  ['Rôle inconnu', 'cuisto', 'Cuisinier', '', ''],
  ['Existant', 'patron', 'Vendeur / Vendeuse', '', ''],
  ['Mot faible', 'faible', 'Vendeur / Vendeuse', '', 'abc'],
  ['', '', '', '', ''],
];
const res = analyse(table, roles, [{ username: 'patron' }], admin);
const err = (u: string, i = 0) => res.rows.filter((r) => r.username === u)[i]?.error ?? '';
ok(res.rows.length === 8, 'importation : lignes vides ignorées');
ok(!err('soa') && res.rows[0].roleId === 'role-vendeur', 'importation : identifiant mis en minuscules, rôle reconnu');
ok(!err('fara') && res.rows[1].roleId === 'role-gerante', 'importation : rôle reconnu sans accent (« gerante »)');
ok(err('soa', 1).includes('deux fois'), 'importation : doublon dans le fichier signalé');
ok(err('chef').includes('ne pouvez pas'), 'importation : un Responsable ne peut pas créer de Super Admin');
ok(err('vide').includes('Rôle manquant') && err('cuisto').includes('inconnu'), 'importation : rôle manquant ou inconnu signalé');
ok(err('patron').includes('existe déjà'), 'importation : identifiant déjà utilisé signalé');
ok(err('faible').includes('trop faible'), 'importation : mot de passe provisoire trop faible signalé');
ok(analyse([['a', 'b']], roles, [], admin).error !== undefined, 'importation : fichier sans les bonnes colonnes refusé');

// Mots de passe des autres : Administrateur et Super Administrateur seulement (règle RESTO-1)
ok(canSetPassword(admin, 'role-admin', { id: 'v1', roleId: 'role-vendeur' }) === null && canSetPassword(admin, 'role-admin', { id: 'g1', roleId: 'role-gerante' }) === null, 'Administrateur : donne le mot de passe de la Gérante et des vendeurs');
ok(canSetPassword(admin, 'role-admin', { id: 'sa', roleId: 'role-superadmin' }) !== null, 'Administrateur : pas celui du Super Administrateur');
ok(canSetPassword(admin, 'role-admin', { id: 'ad2', roleId: 'role-admin' }) !== null, 'Administrateur : pas celui d’un autre Administrateur');
ok(canSetPassword(superA, 'role-superadmin', { id: 'ad2', roleId: 'role-admin' }) === null && canSetPassword(superA, 'role-superadmin', { id: 'sa2', roleId: 'role-superadmin' }) === null, 'Super Administrateur : tout le monde');
ok(canSetPassword(gerante, 'role-gerante', { id: 'v1', roleId: 'role-vendeur' }) !== null, 'Gérante : ne change pas le mot de passe des autres');
const geranteAvecDroit: Actor = { id: 'ge', isSuper: false, perms: new Set([...R('role-gerante').permissions, 'users.edit']) };
ok(canSetPassword(geranteAvecDroit, 'role-gerante', { id: 'v1', roleId: 'role-vendeur' }) !== null, 'Gérante même avec le droit « modifier les comptes » : non');
ok(canSetPassword(admin, 'role-admin', { id: 'ad', roleId: 'role-admin' }) !== null, 'personne ne change son propre mot de passe ici (Mon compte)');
process.exit(fail ? 1 : 0);
