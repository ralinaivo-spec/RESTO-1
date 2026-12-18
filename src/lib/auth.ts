// Comptes, connexion, premier lancement, mots de passe, code de récupération, journal d'activité.
// Aucun mot de passe universel : le Super Administrateur est créé au premier lancement avec SON mot de passe.
import { all, get, getMeta, newId, nowIso, save, setMeta, setWriter, useMeta, useTable, type BaseRecord } from './db';
import { hashSecret, verifySecret } from './crypto';
import { ALL_EXPENSES_SEED, EXPECTED_SEED, GERANTE_DESC, GERANTE_DESC_OLD, MANAGER_MENU_PERMS, MANAGER_SEEDS, ADMIN_ROLE, ADMIN_SEEDS, DEFAULT_ROLES, GERANTE_DROP, MANAGER_ROLE, PERM_SEEDS, RIGHTS_172, SELLER_ROLE, SUPERADMIN_ROLE, WAITER_ROLE, effectivePermissions, rights172Extra } from './permissions';
import { DEFAULT_COMPANY, saveCompany } from './settings';

export interface User extends BaseRecord {
  username: string;          // identifiant unique, en minuscules
  fullName: string;
  roleId: string;
  passwordHash: string;
  mustChangePassword?: boolean;
  active: boolean;
  email?: string;
  recoveryHash?: string;     // code de récupération (Super Administrateur), haché
  extraPermissions?: string[];
  removedPermissions?: string[];
  passwordChangedAt?: string;
  mergedInto?: string | null;  // fiche en double fusionnée dans ce compte (désactivée, gardée pour l'historique)
  mergedFrom?: string | null;  // identifiant d'origine de la fiche fusionnée
  mergedIds?: string[];        // fiches en double rattachées à ce compte
  unlockAt?: string;           // débloqué par un administrateur : les essais manqués d'avant ne comptent plus (tous appareils)
  pinResetAt?: string;         // code PIN effacé par un administrateur : les PIN choisis avant ne valent plus (tous appareils)
}
export interface Role extends BaseRecord { name: string; description: string; permissions: string[]; locked?: boolean; permSeeds?: string[] }
export interface LoginLog extends BaseRecord { at: string; username: string; userId?: string; ok: boolean; reason?: string; device?: string; deviceName?: string }
export type AuditLevel = 'high' | 'medium' | 'low';
export interface AuditEntry extends BaseRecord { at: string; userId?: string; userName?: string; action: string; details: string; level: AuditLevel; device?: string;
  /** Changement de prix d'un plat (1.8.5) : plat, ancien et nouveau prix. */
  itemId?: string; priceFrom?: number; priceTo?: number }

const SEED_TIME = '2000-01-01T00:00:00.000Z';
export const MAX_FAILS = 5;
export const LOCK_MINUTES = 5;

export const normUsername = (s: string) => s.trim().toLowerCase();

// ---------- Rôles ----------
/** Crée les rôles de départ s'ils n'existent pas ; garde le Super Administrateur complet à chaque version. */
export async function seedRoles() {
  const missing = DEFAULT_ROLES.filter((r) => !get('roles', r.id));
  if (missing.length) await save('roles', missing.map((r) => ({ ...r, createdAt: SEED_TIME })));
  const sa = get<Role>('roles', SUPERADMIN_ROLE);
  const full = DEFAULT_ROLES[0].permissions;
  if (sa && full.some((p) => !sa.permissions.includes(p))) await save('roles', { id: SUPERADMIN_ROLE, permissions: full });
  // Nouveaux droits donnés une seule fois aux rôles existants (un administrateur peut ensuite les retirer).
  for (const r of all<Role>('roles')) {
    if (r.id === SUPERADMIN_ROLE) continue;
    const todo = PERM_SEEDS.filter((p) => !r.permSeeds?.includes(p));
    if (!todo.length) continue;
    const add = r.permissions.includes('sales.add') ? todo.filter((p) => !r.permissions.includes(p)) : [];
    await save('roles', { id: r.id, permSeeds: [...(r.permSeeds ?? []), ...todo], ...(add.length ? { permissions: [...r.permissions, ...add].sort() } : {}) });
  }
  await migrateRights172();
  const adm = get<Role>('roles', ADMIN_ROLE);
  const admTodo = adm ? ADMIN_SEEDS.filter((p) => !adm.permSeeds?.includes(p)) : [];
  if (adm && admTodo.length) {
    const add = admTodo.filter((p) => !adm.permissions.includes(p));
    await save('roles', { id: adm.id, permSeeds: [...(adm.permSeeds ?? []), ...admTodo], ...(add.length ? { permissions: [...adm.permissions, ...add].sort() } : {}) });
  }
  const ger = get<Role>('roles', MANAGER_ROLE);
  const gerTodo = ger ? MANAGER_SEEDS.filter((p) => !ger.permSeeds?.includes(p)) : [];
  if (ger && gerTodo.length) {
    const add = gerTodo.filter((p) => !ger.permissions.includes(p));
    const desc = gerTodo.some((p) => MANAGER_MENU_PERMS.includes(p)) && ger.description === GERANTE_DESC_OLD ? { description: GERANTE_DESC } : {};
    await save('roles', { id: ger.id, permSeeds: [...(ger.permSeeds ?? []), ...gerTodo], ...desc, ...(add.length ? { permissions: [...ger.permissions, ...add].sort() } : {}) });
    const menuAdd = add.filter((p) => MANAGER_MENU_PERMS.includes(p));
    if (menuAdd.length) await audit('role.rights', `Rôle ${ger.name} (1.8.5) : droits « Menus et prix › ${menuAdd.map((p) => (p === 'menus.add' ? 'Ajouter' : 'Modifier')).join(', ')} » ajoutés (ajouter des plats, fixer et modifier leurs prix). Supprimer un plat reste réservé à l’administration.`, 'medium');
  }
  // 1.8.6 : rôles personnalisés d'administration (voient les versements) : ils continuent à voir le solde attendu.
  for (const r of all<Role>('roles')) {
    if ([SUPERADMIN_ROLE, ADMIN_ROLE, MANAGER_ROLE, SELLER_ROLE, WAITER_ROLE].includes(r.id) || r.permSeeds?.includes(EXPECTED_SEED)) continue;
    const add = r.permissions.includes('payouts.view') && !r.permissions.includes(EXPECTED_SEED);
    await save('roles', { id: r.id, permSeeds: [...(r.permSeeds ?? []), EXPECTED_SEED], ...(add ? { permissions: [...r.permissions, EXPECTED_SEED].sort() } : {}) });
  }
  // 1.8.1 : rôles personnalisés qui voyaient déjà les charges du mois : ils continuent à voir toutes les dépenses.
  for (const r of all<Role>('roles')) {
    if ([SUPERADMIN_ROLE, ADMIN_ROLE, MANAGER_ROLE, SELLER_ROLE, WAITER_ROLE].includes(r.id) || r.permSeeds?.includes(ALL_EXPENSES_SEED)) continue;
    const add = r.permissions.includes('expenses.monthly') && !r.permissions.includes(ALL_EXPENSES_SEED);
    await save('roles', { id: r.id, permSeeds: [...(r.permSeeds ?? []), ALL_EXPENSES_SEED], ...(add ? { permissions: [...r.permissions, ALL_EXPENSES_SEED].sort() } : {}) });
  }
}
/**
 * Droits par rôle (1.7.2), une seule fois par rôle :
 *  - Gérante de départ : plus de versements, apports, rapports, paramètres ; journal de la caisse et des ventes du jour ; bénéfice du jour.
 *  - Vendeur de départ : achats et dépenses du jour et de la semaine.
 *  - Rôles personnalisés : reçoivent les nouveaux droits qui correspondent à ce qu'ils voyaient déjà (rien n'est retiré).
 */
async function migrateRights172() {
  const done: string[] = [];
  for (const r of all<Role>('roles')) {
    if (r.id === SUPERADMIN_ROLE || r.id === ADMIN_ROLE || r.permSeeds?.includes(RIGHTS_172)) continue;
    let perms = [...r.permissions];
    if (r.id === MANAGER_ROLE) perms = [...perms.filter((p) => !GERANTE_DROP(p)), 'audit.view', 'finance.dayProfit'];
    else if (r.id === SELLER_ROLE) perms = [...perms, 'expenses.view', 'expenses.add'];
    else if (r.id !== WAITER_ROLE) perms = [...perms, ...rights172Extra(perms)];
    perms = [...new Set(perms)].sort();
    const changed = perms.join() !== [...r.permissions].sort().join();
    await save('roles', { id: r.id, permSeeds: [...(r.permSeeds ?? []), RIGHTS_172], ...(changed ? { permissions: perms } : {}) });
    if (changed) done.push(r.name);
  }
  // Ajouts personnels déjà donnés à une personne (ex. « Rapports ») : on garde ce qu'elle voyait.
  if (!getMeta<boolean>('rights172Users', false)) {
    for (const u of all<User>('users')) {
      const add = rights172Extra(u.extraPermissions ?? []).filter((p) => !u.extraPermissions!.includes(p));
      if (add.length) await save('users', { id: u.id, extraPermissions: [...u.extraPermissions!, ...add].sort() });
    }
    await setMeta('rights172Users', true);
  }
  if (done.length) await audit('role.rights', `Droits par rôle (1.7.2) appliqués : ${done.join(', ')}`, 'medium');
}
export const roleOf = (u?: User) => (u ? get<Role>('roles', u.roleId) : undefined);

// ---------- Premier lancement ----------
export const activeUsers = () => all<User>('users').filter((u) => u.active);
export function needsSetup(): boolean { return activeUsers().length === 0; }
export function useNeedsSetup(): boolean { useTable('users'); return needsSetup(); }

export function checkPasswordStrength(pwd: string, username = ''): string | null {
  if (pwd.length < 8) return 'Au moins 8 caractères.';
  if (!/[a-zA-Z]/.test(pwd) || !/\d/.test(pwd)) return 'Mélangez des lettres et des chiffres.';
  if (username && pwd.toLowerCase().includes(normUsername(username))) return "Le mot de passe ne doit pas contenir le nom d'utilisateur.";
  if (/^(.)\1+$/.test(pwd) || /^(12345678|password|motdepasse|azerty12)/i.test(pwd)) return 'Mot de passe trop facile à deviner.';
  return null;
}
export function checkUsername(u: string): string | null {
  const n = normUsername(u);
  if (n.length < 3) return "Au moins 3 caractères pour le nom d'utilisateur.";
  if (!/^[a-z0-9._-]+$/.test(n)) return "Lettres sans accent, chiffres, point, tiret ou tiret bas, sans espace.";
  return null;
}

/** Code de récupération : 16 caractères faciles à lire (sans 0/O, 1/I/L), en 4 groupes. */
export function newRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-');
}
export const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface SetupInput { restaurantName: string; fullName: string; username: string; password: string; logo?: string }
/** Crée l'entreprise et le compte Super Administrateur. Renvoie le code de récupération (affiché une seule fois). */
export async function firstLaunchSetup(input: SetupInput): Promise<{ user: User; recoveryCode: string }> {
  if (!needsSetup()) throw new Error('Le logiciel est déjà initialisé sur cet appareil.');
  const uErr = checkUsername(input.username); if (uErr) throw new Error(uErr);
  const pErr = checkPasswordStrength(input.password, input.username); if (pErr) throw new Error(pErr);
  if (!input.fullName.trim()) throw new Error('Indiquez votre nom.');
  if (!input.restaurantName.trim()) throw new Error('Indiquez le nom du restaurant.');
  await seedRoles();
  await saveCompany({ ...DEFAULT_COMPANY, name: input.restaurantName.trim(), ...(input.logo ? { logo: input.logo } : {}) });
  const recoveryCode = newRecoveryCode();
  const [user] = (await save('users', {
    id: newId(), username: normUsername(input.username), fullName: input.fullName.trim(), roleId: SUPERADMIN_ROLE, active: true,
    passwordHash: await hashSecret(input.password), recoveryHash: await hashSecret(normCode(recoveryCode)),
    mustChangePassword: false, passwordChangedAt: nowIso(),
  })) as User[];
  await startSession(user);
  await audit('setup', `Premier lancement : création du Super Administrateur « ${user.username} »`, 'high');
  return { user, recoveryCode };
}

// ---------- Session ----------
interface Session { userId: string; since: string }
export function currentUser(): User | undefined {
  const s = getMeta<Session | null>('session', null);
  let u = s ? get<User>('users', s.userId) : undefined;
  // Fiche fusionnée (compte en double) : la session continue sur le compte gardé, l'appareil n'est pas bloqué.
  for (let i = 0; u?.mergedInto && i < 5; i++) u = get<User>('users', u.mergedInto);
  return u && u.active ? u : undefined;
}
export function useCurrentUser(): User | undefined {
  useMeta('session', null);
  useTable('users');
  return currentUser();
}
setWriter(() => currentUser()?.fullName);

async function startSession(u: User) {
  // Toujours l'accueil après connexion : décidé avant d'ouvrir la session, pour ne pas annuler un écran ouvert juste après.
  if (typeof location !== 'undefined' && location.hash && location.hash !== '#/') location.hash = '/';
  await setMeta('lastActivity', Date.now());
  await setMeta('locked', false);
  await setMeta('session', { userId: u.id, since: nowIso() });
}

export function findUser(username: string): User | undefined {
  const n = normUsername(username);
  return all<User>('users').find((u) => normUsername(u.username) === n && !u.mergedInto && u.active) ?? all<User>('users').find((u) => normUsername(u.username) === n && !u.mergedInto);
}

// Tentatives manquées : comptées sur l'appareil (blocage temporaire après 5 essais).
interface Fails { count: number; until?: number; at?: number }
const failsKey = (username: string) => 'fails:' + normUsername(username);
/** Essais manqués sur cet appareil, sauf si un administrateur a débloqué le compte depuis. */
function getFails(username: string): Fails | null {
  const f = getMeta<Fails | null>(failsKey(username), null);
  const u = findUser(username);
  if (f && u?.unlockAt && Date.parse(u.unlockAt) > (f.at ?? 0)) return null;
  return f;
}
/** Mot de passe saisi pour une autorisation (annulation…) : mêmes règles de blocage que la connexion. */
export async function checkAuthorizer(username: string, password: string): Promise<User | null> {
  const wait = lockRemaining(username);
  if (wait) throw new Error(`Trop d'essais pour ce compte. Réessayez dans ${Math.ceil(wait / 60)} min.`);
  const u = findUser(username);
  const ok = !!u && u.active && (await verifySecret(password, u.passwordHash));
  if (!ok) {
    const f = getFails(username) ?? { count: 0 };
    const count = f.count + 1;
    await setMeta(failsKey(username), { count, at: Date.now(), until: count >= MAX_FAILS ? Date.now() + LOCK_MINUTES * 60000 : undefined });
    return null;
  }
  await setMeta(failsKey(username), null);
  return u!;
}
export function lockRemaining(username: string): number {
  const f = getFails(username);
  return f?.until && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0;
}

async function logLogin(username: string, ok: boolean, user?: User, reason?: string) {
  await save('logins', { id: newId(), at: nowIso(), username: normUsername(username), userId: user?.id, ok, reason, device: getMeta('deviceId', ''), deviceName: getMeta('deviceName', '') });
}

export async function login(username: string, password: string): Promise<User> {
  const wait = lockRemaining(username);
  if (wait) throw new Error(`Trop d'essais. Réessayez dans ${Math.ceil(wait / 60)} min.`);
  const u = findUser(username);
  const ok = !!u && u.active && (await verifySecret(password, u.passwordHash));
  if (!ok) {
    const f = getFails(username) ?? { count: 0 };
    const count = f.count + 1;
    await setMeta(failsKey(username), { count, at: Date.now(), until: count >= MAX_FAILS ? Date.now() + LOCK_MINUTES * 60000 : undefined });
    await logLogin(username, false, u, !u ? 'identifiant inconnu' : !u.active ? 'compte désactivé' : 'mot de passe incorrect');
    if (u && !u.active) throw new Error('Ce compte est désactivé. Adressez-vous à un administrateur.');
    const left = MAX_FAILS - count;
    throw new Error(left > 0 ? `Identifiant ou mot de passe incorrect (${left} essai${left > 1 ? 's' : ''} restant${left > 1 ? 's' : ''}).` : `Trop d'essais. Réessayez dans ${LOCK_MINUTES} min.`);
  }
  await setMeta(failsKey(username), null);
  await logLogin(username, true, u);
  await startSession(u!);
  return u!;
}

/** Déverrouille l'écran après inactivité (même utilisateur). */
export async function unlock(password: string): Promise<void> {
  const u = currentUser();
  if (!u) throw new Error('Session terminée.');
  await login(u.username, password);
}

export async function logout() {
  const u = currentUser();
  if (u) await audit('logout', 'Déconnexion', 'low');
  await setMeta('session', null);
  await setMeta('locked', false);
}

// ---------- Mots de passe ----------
export async function changeOwnPassword(oldPwd: string, newPwd: string) {
  const u = currentUser();
  if (!u) throw new Error('Session terminée.');
  if (!(await verifySecret(oldPwd, u.passwordHash))) throw new Error('Mot de passe actuel incorrect.');
  const err = checkPasswordStrength(newPwd, u.username); if (err) throw new Error(err);
  if (await verifySecret(newPwd, u.passwordHash)) throw new Error("Choisissez un mot de passe différent de l'actuel.");
  await save('users', { id: u.id, passwordHash: await hashSecret(newPwd), mustChangePassword: false, passwordChangedAt: nowIso() });
  await audit('password.change', 'Changement de son mot de passe', 'medium');
}

/** Mot de passe oublié (Super Administrateur) : code de récupération → nouveau mot de passe + NOUVEAU code. */
export async function recoverWithCode(username: string, code: string, newPwd: string): Promise<string> {
  const wait = lockRemaining(username);
  if (wait) throw new Error(`Trop d'essais. Réessayez dans ${Math.ceil(wait / 60)} min.`);
  const u = findUser(username);
  const ok = !!u && u.active && !!u.recoveryHash && (await verifySecret(normCode(code), u.recoveryHash));
  if (!ok) {
    const f = getFails(username) ?? { count: 0 };
    const count = f.count + 1;
    await setMeta(failsKey(username), { count, at: Date.now(), until: count >= MAX_FAILS ? Date.now() + LOCK_MINUTES * 60000 : undefined });
    await logLogin(username, false, u, 'code de récupération incorrect');
    throw new Error('Identifiant ou code de récupération incorrect.');
  }
  const err = checkPasswordStrength(newPwd, u!.username); if (err) throw new Error(err);
  const next = newRecoveryCode();
  await save('users', { id: u!.id, passwordHash: await hashSecret(newPwd), recoveryHash: await hashSecret(normCode(next)), mustChangePassword: false, passwordChangedAt: nowIso() });
  await setMeta(failsKey(username), null);
  await logLogin(username, true, u, 'récupération par code');
  await startSession(get<User>('users', u!.id)!);
  await audit('password.recover', 'Mot de passe réinitialisé avec le code de récupération (nouveau code créé)', 'high');
  return next;
}

/** Nouveau code de récupération (l'ancien ne marche plus). Demande le mot de passe actuel. */
export async function regenerateRecoveryCode(password: string): Promise<string> {
  const u = currentUser();
  if (!u) throw new Error('Session terminée.');
  if (!(await verifySecret(password, u.passwordHash))) throw new Error('Mot de passe incorrect.');
  const code = newRecoveryCode();
  await save('users', { id: u.id, recoveryHash: await hashSecret(normCode(code)) });
  await audit('recovery.regenerate', 'Nouveau code de récupération créé', 'high');
  return code;
}

// ---------- Droits ----------
export function permissionsOf(u?: User): Set<string> {
  if (!u) return new Set();
  return effectivePermissions(roleOf(u)?.permissions, u.extraPermissions, u.removedPermissions);
}
export function can(u: User | undefined, p: string): boolean {
  if (!u) return false;
  if (u.roleId === SUPERADMIN_ROLE) return true;
  return permissionsOf(u).has(p);
}
export function useCan() {
  const u = useCurrentUser();
  useTable('roles');
  return (p: string) => can(u, p);
}

// ---------- Journal d'activité ----------
export async function audit(action: string, details: string, level: AuditLevel = 'medium', extra: Record<string, string | number | undefined> = {}) {
  const u = currentUser();
  // Une action importante doit être vérifiée par un administrateur (« vérifiée » ou « suspecte »), comme dans TSENA-1.
  await save('audit', { ...extra, id: newId(), at: nowIso(), userId: u?.id, userName: u?.fullName, action, details, level, review: level === 'high' ? 'todo' : undefined, device: getMeta('deviceId', '') });
}

// ---------- Verrouillage après inactivité ----------
export const useLocked = () => useMeta<boolean>('locked', false);
export const setLocked = (v: boolean) => setMeta('locked', v);

/** Libellés lisibles des actions du journal. */
export const AUDIT_LABELS: Record<string, string> = {
  setup: 'Premier lancement', logout: 'Déconnexion', 'password.change': 'Changement de mot de passe', 'password.recover': 'Mot de passe oublié',
  'recovery.regenerate': 'Nouveau code de récupération', 'company.edit': 'Paramètres de l’entreprise',
  'user.create': 'Création de compte', 'user.edit': 'Modification de compte', 'user.merge': 'Fusion de comptes en double', 'user.enable': 'Réactivation de compte', 'user.disable': 'Désactivation de compte',
  'user.password.reset': 'Mot de passe changé par un administrateur', 'user.rights': 'Droits d’une personne', 'user.import': 'Importation de comptes',
  'menu.type.add': 'Type de menu ajouté', 'menu.type.edit': 'Type de menu modifié', 'menu.type.delete': 'Type de menu supprimé',
  'menu.item.add': 'Menu ajouté', 'menu.item.edit': 'Menu modifié', 'menu.price': 'Prix d’un plat modifié', 'menu.item.delete': 'Menu supprimé', 'menu.sample': 'Menus d’exemple', 'daymenu.save': 'Menu du jour',
  'sale.cancel': 'Annulation de vente', 'sale.price': 'Prix modifié à la vente', 'sale.order': 'Commande (non payée)', 'sale.pay': 'Vente encaissée', 'sale.reattach': 'Encaissement rattaché au jour de la commande', 'sale.cancel.refused': 'Annulation refusée', 'printer': 'Imprimante',
  'expense.add': 'Dépense', 'expense.group': 'Groupe de plats (achats)', 'income.add': 'Recette diverse', 'expense.cancel': 'Opération annulée', 'expense.paidBy': 'Payé par corrigé', 'expense.category': 'Catégorie de dépenses',
  'cash.opening': 'Monnaie laissée en caisse', 'cash.close': 'Clôture de caisse', 'cash.recount': 'Recomptage avant clôture', 'cash.fix': 'Clôture corrigée', 'report.whatsapp': 'Rapport du jour au patron (WhatsApp)', 'report.week.whatsapp': 'Rapport de la semaine au patron (WhatsApp)', 'cash.reopen': 'Réouverture de caisse', 'payout.add': 'Versement', 'payout.week': 'Versement rattaché à une semaine', 'week.lock': 'Semaine versée et verrouillée', 'week.reopen': 'Semaine versée rouverte', 'payout.cancel': 'Versement annulé', 'contribution.add': 'Apport du propriétaire', 'contribution.cancel': 'Apport du propriétaire annulé', 'sync.connect': 'Appareil relié au cloud', 'sync.disconnect': 'Appareil délié du cloud', 'sync.restore': 'Valeur rétablie (conflit)', 'sync.repair': 'Synchronisation réparée', 'data.export': 'Export Excel complet',
  'backup.file': 'Fichier de sauvegarde', 'backup.cloud': 'Copie dans le cloud', 'backup.restore': 'Restauration', 'backup.transfer': 'Installation depuis une sauvegarde',
  'system.reset.operations': 'Remise à zéro des opérations', 'system.reset.all': 'Remise à zéro complète',
  'pin.set': 'Code PIN choisi', 'pin.remove': 'Code PIN retiré', 'pin.blocked': 'Code PIN désactivé', 'password.recover.email': 'Mot de passe oublié (e-mail)', 'password.reset.request': 'Demande de lien par e-mail',
  'role.rights': 'Droits par rôle mis à jour', 'role.create': 'Création de rôle', 'role.edit': 'Modification de rôle', 'role.delete': 'Suppression de rôle',
};

// ---------- Code PIN de déverrouillage (repris de TSENA-1) ----------
// Propre à chaque appareil et à chaque personne, gardé haché sur l'appareil (jamais envoyé au cloud).
// Sert seulement à déverrouiller l'écran après inactivité : la connexion demande toujours le mot de passe.
// Après 5 PIN faux, le PIN est désactivé sur l'appareil : il faut le mot de passe.
type Pins = Record<string, string>;
/** PIN de cet appareil pour cette personne, s'il n'a pas été effacé depuis par un administrateur. */
function pinOf(userId: string): string | undefined {
  const h = getMeta<Pins>('pins', {})[userId];
  const resetAt = get<User>('users', userId)?.pinResetAt;
  if (h && resetAt && resetAt > (getMeta<Record<string, string>>('pinsAt', {})[userId] ?? '')) return undefined;
  return h;
}
export const hasPin = (userId: string) => !!pinOf(userId);
/** Sur cet appareil : efface essais manqués et PIN de la personne (mot de passe changé par un administrateur). */
export async function clearLocalLocks(u: Pick<User, 'id' | 'username'>) {
  await setMeta(failsKey(u.username), null);
  const pins = { ...getMeta<Pins>('pins', {}) };
  if (pins[u.id]) { delete pins[u.id]; await setMeta('pins', pins); }
  await setMeta('pinFails:' + u.id, 0);
}
export const checkPinFormat = (pin: string) => (/^\d{4,6}$/.test(pin) ? null : 'Le code PIN doit avoir 4 à 6 chiffres.');
export async function setPin(password: string, pin: string | null) {
  const u = currentUser();
  if (!u) throw new Error('Session terminée.');
  if (!(await verifySecret(password, u.passwordHash))) throw new Error('Mot de passe incorrect.');
  const pins = { ...getMeta<Pins>('pins', {}) };
  if (pin === null) delete pins[u.id];
  else {
    const err = checkPinFormat(pin); if (err) throw new Error(err);
    if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) throw new Error('Code PIN trop facile à deviner (chiffres identiques ou qui se suivent).');
    pins[u.id] = await hashSecret(pin);
    await setMeta('pinsAt', { ...getMeta<Record<string, string>>('pinsAt', {}), [u.id]: nowIso() });
  }
  await setMeta('pins', pins);
  await setMeta('pinFails:' + u.id, 0);
  await audit(pin === null ? 'pin.remove' : 'pin.set', pin === null ? 'Code PIN retiré sur cet appareil' : 'Code PIN de déverrouillage choisi sur cet appareil', 'medium');
}
/** Déverrouille avec le PIN. Renvoie le nombre d'essais restants en cas d'erreur (0 = PIN désactivé). */
export async function unlockWithPin(pin: string): Promise<void> {
  const u = currentUser();
  if (!u) throw new Error('Session terminée.');
  const pins = getMeta<Pins>('pins', {});
  const h = pinOf(u.id);
  if (!h) throw new Error('Aucun code PIN sur cet appareil : utilisez le mot de passe.');
  if (await verifySecret(pin, h)) {
    await setMeta('pinFails:' + u.id, 0);
    await setMeta('lastActivity', Date.now());
    await setMeta('locked', false);
    return;
  }
  const n = (getMeta<number>('pinFails:' + u.id, 0) || 0) + 1;
  await setMeta('pinFails:' + u.id, n);
  await logLogin(u.username, false, u, 'code PIN incorrect');
  if (n >= MAX_FAILS) {
    const p2 = { ...pins }; delete p2[u.id]; await setMeta('pins', p2);
    await audit('pin.blocked', `Code PIN désactivé après ${MAX_FAILS} essais faux`, 'high');
    throw new Error('Trop d’essais : le code PIN est désactivé sur cet appareil. Déverrouillez avec votre mot de passe.');
  }
  throw new Error(`Code PIN incorrect (${MAX_FAILS - n} essai${MAX_FAILS - n > 1 ? 's' : ''} restant${MAX_FAILS - n > 1 ? 's' : ''}).`);
}

// ---------- Mot de passe oublié : lien envoyé à l'e-mail du compte cloud du restaurant (repris de TSENA-1) ----------
// Le lien arrive dans la boîte du compte cloud (le propriétaire) : c'est lui qui autorise la réinitialisation.
// Il doit être ouvert sur l'appareil où la demande a été faite, dans l'heure ; ensuite 30 minutes pour choisir le mot de passe.
export const RESET_GRANT_MIN = 30;
export function resetGrant(): { userId: string; at: number } | null {
  const g = getMeta<{ userId: string; at: number } | null>('resetGranted', null);
  return g && Date.now() - g.at < RESET_GRANT_MIN * 60_000 ? g : null;
}
export async function recoverWithEmailGrant(newPwd: string): Promise<User> {
  const g = resetGrant();
  if (!g) throw new Error('Le délai est dépassé : demandez un nouveau lien.');
  const u = get<User>('users', g.userId);
  if (!u || !u.active) throw new Error('Compte introuvable ou désactivé.');
  const err = checkPasswordStrength(newPwd, u.username); if (err) throw new Error(err);
  await save('users', { id: u.id, passwordHash: await hashSecret(newPwd), mustChangePassword: false, passwordChangedAt: nowIso() });
  await setMeta('resetGranted', null);
  await setMeta(failsKey(u.username), null);
  await logLogin(u.username, true, u, 'récupération par e-mail');
  await startSession(get<User>('users', u.id)!);
  await audit('password.recover.email', 'Mot de passe réinitialisé par le lien envoyé à l’e-mail du compte cloud', 'high');
  return u;
}

// ---------- Vérification des actions importantes du journal (repris de TSENA-1) ----------
export async function reviewAudit(id: string, status: 'ok' | 'suspect', note?: string) {
  const u = currentUser();
  if (!can(u, 'audit.validate')) throw new Error('Vous n’avez pas le droit de vérifier le journal.');
  await save('audit', { id, review: status, reviewBy: u?.fullName, reviewAt: nowIso(), reviewNote: note || undefined });
}
