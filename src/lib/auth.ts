// Comptes, connexion, premier lancement, mots de passe, code de récupération, journal d'activité.
// Aucun mot de passe universel : le Super Administrateur est créé au premier lancement avec SON mot de passe.
import { all, get, getMeta, newId, nowIso, save, setMeta, setWriter, useMeta, useTable, type BaseRecord } from './db';
import { hashSecret, verifySecret } from './crypto';
import { DEFAULT_ROLES, SUPERADMIN_ROLE, effectivePermissions } from './permissions';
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
}
export interface Role extends BaseRecord { name: string; description: string; permissions: string[]; locked?: boolean }
export interface LoginLog extends BaseRecord { at: string; username: string; userId?: string; ok: boolean; reason?: string; device?: string; deviceName?: string }
export type AuditLevel = 'high' | 'medium' | 'low';
export interface AuditEntry extends BaseRecord { at: string; userId?: string; userName?: string; action: string; details: string; level: AuditLevel; device?: string }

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
  const u = s ? get<User>('users', s.userId) : undefined;
  return u && u.active ? u : undefined;
}
export function useCurrentUser(): User | undefined {
  useMeta('session', null);
  useTable('users');
  return currentUser();
}
setWriter(() => currentUser()?.fullName);

async function startSession(u: User) {
  await setMeta('session', { userId: u.id, since: nowIso() });
  await setMeta('lastActivity', Date.now());
  await setMeta('locked', false);
  if (typeof location !== 'undefined' && location.hash && location.hash !== '#/') location.hash = '/'; // toujours l'accueil après connexion
}

export function findUser(username: string): User | undefined {
  const n = normUsername(username);
  return all<User>('users').find((u) => u.username === n);
}

// Tentatives manquées : comptées sur l'appareil (blocage temporaire après 5 essais).
interface Fails { count: number; until?: number }
const failsKey = (username: string) => 'fails:' + normUsername(username);
/** Mot de passe saisi pour une autorisation (annulation…) : mêmes règles de blocage que la connexion. */
export async function checkAuthorizer(username: string, password: string): Promise<User | null> {
  const wait = lockRemaining(username);
  if (wait) throw new Error(`Trop d'essais pour ce compte. Réessayez dans ${Math.ceil(wait / 60)} min.`);
  const u = findUser(username);
  const ok = !!u && u.active && (await verifySecret(password, u.passwordHash));
  if (!ok) {
    const f = getMeta<Fails | null>(failsKey(username), null) ?? { count: 0 };
    const count = f.count + 1;
    await setMeta(failsKey(username), { count, until: count >= MAX_FAILS ? Date.now() + LOCK_MINUTES * 60000 : undefined });
    return null;
  }
  await setMeta(failsKey(username), null);
  return u!;
}
export function lockRemaining(username: string): number {
  const f = getMeta<Fails | null>(failsKey(username), null);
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
    const f = getMeta<Fails | null>(failsKey(username), null) ?? { count: 0 };
    const count = f.count + 1;
    await setMeta(failsKey(username), { count, until: count >= MAX_FAILS ? Date.now() + LOCK_MINUTES * 60000 : undefined });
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
    const f = getMeta<Fails | null>(failsKey(username), null) ?? { count: 0 };
    const count = f.count + 1;
    await setMeta(failsKey(username), { count, until: count >= MAX_FAILS ? Date.now() + LOCK_MINUTES * 60000 : undefined });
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
export async function audit(action: string, details: string, level: AuditLevel = 'medium') {
  const u = currentUser();
  await save('audit', { id: newId(), at: nowIso(), userId: u?.id, userName: u?.fullName, action, details, level, device: getMeta('deviceId', '') });
}

// ---------- Verrouillage après inactivité ----------
export const useLocked = () => useMeta<boolean>('locked', false);
export const setLocked = (v: boolean) => setMeta('locked', v);

/** Libellés lisibles des actions du journal. */
export const AUDIT_LABELS: Record<string, string> = {
  setup: 'Premier lancement', logout: 'Déconnexion', 'password.change': 'Changement de mot de passe', 'password.recover': 'Mot de passe oublié',
  'recovery.regenerate': 'Nouveau code de récupération', 'company.edit': 'Paramètres de l’entreprise',
  'user.create': 'Création de compte', 'user.edit': 'Modification de compte', 'user.enable': 'Réactivation de compte', 'user.disable': 'Désactivation de compte',
  'user.password.reset': 'Réinitialisation de mot de passe', 'user.rights': 'Droits d’une personne', 'user.import': 'Importation de comptes',
  'menu.type.add': 'Type de menu ajouté', 'menu.type.edit': 'Type de menu modifié', 'menu.type.delete': 'Type de menu supprimé',
  'menu.item.add': 'Menu ajouté', 'menu.item.edit': 'Menu modifié', 'menu.item.delete': 'Menu supprimé', 'menu.sample': 'Menus d’exemple', 'daymenu.save': 'Menu du jour',
  'sale.cancel': 'Annulation de vente', 'sale.cancel.refused': 'Annulation refusée', 'printer': 'Imprimante',
  'expense.add': 'Dépense', 'income.add': 'Recette diverse', 'expense.cancel': 'Opération annulée', 'expense.category': 'Catégorie de dépenses',
  'cash.opening': 'Fonds de caisse', 'cash.close': 'Clôture de caisse', 'cash.reopen': 'Réouverture de caisse', 'payout.add': 'Versement', 'payout.cancel': 'Versement annulé', 'sync.connect': 'Appareil relié au cloud', 'sync.disconnect': 'Appareil délié du cloud',
  'backup.file': 'Fichier de sauvegarde', 'backup.cloud': 'Copie dans le cloud', 'backup.restore': 'Restauration', 'backup.transfer': 'Installation depuis une sauvegarde',
  'system.reset.operations': 'Remise à zéro des opérations', 'system.reset.all': 'Remise à zéro complète',
  'role.create': 'Création de rôle', 'role.edit': 'Modification de rôle', 'role.delete': 'Suppression de rôle',
};
