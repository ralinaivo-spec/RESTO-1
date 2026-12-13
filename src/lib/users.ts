// Gestion des utilisateurs et des rôles, avec les règles de sécurité :
// - personne ne crée de compte ni ne donne de droits sans y être autorisé ;
// - personne ne peut s'attribuer un droit (ni modifier son propre rôle ou ses propres droits) ;
// - seul un Super Administrateur gère les comptes et le rôle Super Administrateur ;
// - on ne donne que des droits que l'on possède soi-même ;
// - il reste toujours au moins un Super Administrateur actif.
import { all, get, newId, save } from './db';
import { hashSecret } from './crypto';
import { audit, can, checkPasswordStrength, checkUsername, currentUser, normUsername, permissionsOf, clearLocalLocks, type Role, type User } from './auth';
import { ADMIN_ROLE, ALL_PERMISSIONS, DEFAULT_ROLES, RIGHTS_172, SUPERADMIN_ROLE, effectivePermissions, perm } from './permissions';

// ---------- Règles (fonctions pures, testées) ----------
export interface Actor { id: string; isSuper: boolean; perms: Set<string> }
export const actorOf = (u: User): Actor => ({ id: u.id, isSuper: u.roleId === SUPERADMIN_ROLE, perms: u.roleId === SUPERADMIN_ROLE ? new Set(ALL_PERMISSIONS) : permissionsOf(u) });

/** Peut-on donner ce rôle ? Il faut posséder tous ses droits ; le rôle Super Administrateur est réservé au Super Administrateur. */
export function canAssignRole(a: Actor, role: Pick<Role, 'id' | 'permissions'>): boolean {
  if (a.isSuper) return true;
  if (role.id === SUPERADMIN_ROLE) return false;
  if (!a.perms.has(perm('users', 'add')) && !a.perms.has(perm('users', 'edit'))) return false;
  return role.permissions.every((p) => a.perms.has(p));
}

/** Peut-on modifier ce compte (profil, rôle, droits, statut, mot de passe) ? */
export function canManageUser(a: Actor, target: Pick<User, 'id' | 'roleId'>, action: 'edit' | 'rights'): string | null {
  if (!a.perms.has(perm('users', 'edit'))) return "Vous n'avez pas le droit de modifier les comptes.";
  if (target.roleId === SUPERADMIN_ROLE && !a.isSuper) return 'Seul un Super Administrateur peut modifier ce compte.';
  if (action === 'rights' && target.id === a.id) return 'Personne ne peut modifier son propre rôle ou ses propres droits.';
  return null;
}

/** Qui peut donner ou réinitialiser le mot de passe d'un autre (règle propre à RESTO-1) :
 *  le Super Administrateur pour tout le monde ; le Responsable / Administrateur pour la Gérante, les vendeurs
 *  et les autres rôles, mais ni pour un Super Administrateur ni pour un autre Administrateur. Personne d'autre. */
export function canSetPassword(a: Actor, actorRoleId: string, target: Pick<User, 'id' | 'roleId'>): string | null {
  if (target.id === a.id) return 'Pour votre propre mot de passe, allez dans « Mon compte ».';
  if (a.isSuper) return null;
  if (actorRoleId !== ADMIN_ROLE || !a.perms.has(perm('users', 'edit'))) return 'Seuls l’Administrateur et le Super Administrateur donnent les mots de passe.';
  if (target.roleId === SUPERADMIN_ROLE) return 'Seul un Super Administrateur peut changer le mot de passe d’un Super Administrateur.';
  if (target.roleId === ADMIN_ROLE) return 'Le mot de passe d’un Administrateur est changé par le Super Administrateur.';
  return null;
}

/** Droits ajoutés ou retirés : seulement ceux que l'on possède soi-même. */
export function checkGrant(a: Actor, before: Set<string>, after: Set<string>): string | null {
  for (const p of ALL_PERMISSIONS) {
    if (before.has(p) !== after.has(p) && !a.perms.has(p)) return `Vous ne pouvez pas donner ou retirer un droit que vous n'avez pas (${p}).`;
  }
  return null;
}

/** Modifier un rôle : jamais le Super Administrateur, jamais son propre rôle (sauf Super Administrateur). */
export function canEditRole(a: Actor, role: Pick<Role, 'id' | 'locked'>, actorRoleId: string): string | null {
  if (!a.perms.has(perm('users', 'edit'))) return "Vous n'avez pas le droit de modifier les rôles.";
  if (role.locked || role.id === SUPERADMIN_ROLE) return 'Le rôle Super Administrateur a toujours tous les droits : il ne se modifie pas.';
  if (!a.isSuper && role.id === actorRoleId) return 'Vous ne pouvez pas modifier votre propre rôle.';
  return null;
}

/** Il doit rester au moins un Super Administrateur actif. */
export function keepsASuperAdmin(users: Pick<User, 'id' | 'roleId' | 'active'>[], changedId: string, next: { roleId?: string; active?: boolean }): boolean {
  return users.some((u) => {
    const roleId = u.id === changedId ? next.roleId ?? u.roleId : u.roleId;
    const active = u.id === changedId ? next.active ?? u.active : u.active;
    return active && roleId === SUPERADMIN_ROLE;
  });
}

/** Mot de passe provisoire facile à dicter : syllabes + 4 chiffres (ex. « Tanaly-4827 »). */
export function tempPassword(): string {
  const c = 'bdfhklmnprstvz', v = 'aeiouy';
  const r = crypto.getRandomValues(new Uint32Array(10));
  const syl = (i: number) => c[r[i] % c.length] + v[r[i + 1] % v.length];
  const word = syl(0) + syl(2) + syl(4);
  return word[0].toUpperCase() + word.slice(1) + '-' + String(1000 + (r[6] % 9000));
}

// ---------- Opérations ----------
function me(): Actor & { user: User } {
  const u = currentUser();
  if (!u) throw new Error('Session terminée. Reconnectez-vous.');
  return { ...actorOf(u), user: u };
}
const roles = () => all<Role>('roles');
export const usersList = () => all<User>('users').filter((u) => !u.mergedInto).slice().sort((x, y) => Number(y.active) - Number(x.active) || x.fullName.localeCompare(y.fullName, 'fr'));
export const roleName = (id: string) => get<Role>('roles', id)?.name ?? 'Rôle inconnu';

export interface NewUser { fullName: string; username: string; roleId: string; email?: string; password?: string }
export function validateNewUser(u: NewUser, existing: Pick<User, 'username'>[]): string | null {
  if (!u.fullName.trim()) return 'Le nom est obligatoire.';
  const ue = checkUsername(u.username); if (ue) return ue;
  if (existing.some((x) => normUsername((x as any).mergedFrom ?? x.username) === normUsername(u.username))) return `Le nom d'utilisateur « ${normUsername(u.username)} » existe déjà.`;
  if (u.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email.trim())) return 'Adresse e-mail invalide.';
  return null;
}

/** Crée un compte. Le mot de passe est provisoire : la personne devra le changer à sa première connexion. */
export async function createUser(input: NewUser, opts: { silent?: boolean } = {}): Promise<{ user: User; password: string }> {
  const a = me();
  if (!a.perms.has(perm('users', 'add'))) throw new Error("Vous n'avez pas le droit de créer des comptes.");
  const role = get<Role>('roles', input.roleId);
  if (!role) throw new Error('Rôle inconnu.');
  if (!canAssignRole(a, role)) throw new Error(`Vous ne pouvez pas donner le rôle « ${role.name} ».`);
  const err = validateNewUser(input, all<User>('users')); if (err) throw new Error(err);
  const password = input.password?.trim() || tempPassword();
  const [user] = (await save('users', {
    id: newId(), username: normUsername(input.username), fullName: input.fullName.trim(), roleId: role.id, email: input.email?.trim() || undefined,
    active: true, passwordHash: await hashSecret(password), mustChangePassword: true, createdBy: a.user.fullName,
  })) as User[];
  if (!opts.silent) await audit('user.create', `Création du compte « ${user.username} » (${user.fullName}), rôle ${role.name}`, 'high');
  return { user, password };
}

export async function updateUser(id: string, patch: { fullName?: string; email?: string; roleId?: string }) {
  const a = me();
  const target = get<User>('users', id);
  if (!target) throw new Error('Compte introuvable.');
  const roleChange = patch.roleId && patch.roleId !== target.roleId;
  const e = canManageUser(a, target, roleChange ? 'rights' : 'edit'); if (e) throw new Error(e);
  const changes: string[] = [];
  if (patch.fullName !== undefined && patch.fullName.trim() !== target.fullName) {
    if (!patch.fullName.trim()) throw new Error('Le nom est obligatoire.');
    changes.push(`nom : ${target.fullName} → ${patch.fullName.trim()}`);
  }
  if (patch.email !== undefined && (patch.email.trim() || undefined) !== target.email) {
    if (patch.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.email.trim())) throw new Error('Adresse e-mail invalide.');
    changes.push('e-mail');
  }
  if (roleChange) {
    const role = get<Role>('roles', patch.roleId!);
    if (!role) throw new Error('Rôle inconnu.');
    if (!canAssignRole(a, role)) throw new Error(`Vous ne pouvez pas donner le rôle « ${role.name} ».`);
    if (!keepsASuperAdmin(all<User>('users'), id, { roleId: role.id })) throw new Error('Il doit rester au moins un Super Administrateur actif.');
    changes.push(`rôle : ${roleName(target.roleId)} → ${role.name}`);
  }
  if (!changes.length) return;
  await save('users', { id, ...(patch.fullName !== undefined ? { fullName: patch.fullName.trim() } : {}), ...(patch.email !== undefined ? { email: patch.email.trim() || undefined } : {}), ...(roleChange ? { roleId: patch.roleId, extraPermissions: [], removedPermissions: [] } : {}) });
  await audit('user.edit', `Compte « ${target.username} » modifié (${changes.join(', ')})`, roleChange ? 'high' : 'medium');
}

export async function setUserActive(id: string, active: boolean) {
  const a = me();
  const target = get<User>('users', id);
  if (!target) throw new Error('Compte introuvable.');
  const e = canManageUser(a, target, 'edit'); if (e) throw new Error(e);
  if (target.id === a.id && !active) throw new Error('Vous ne pouvez pas désactiver votre propre compte.');
  if (!active && !keepsASuperAdmin(all<User>('users'), id, { active: false })) throw new Error('Il doit rester au moins un Super Administrateur actif.');
  await save('users', { id, active });
  await audit(active ? 'user.enable' : 'user.disable', `Compte « ${target.username} » ${active ? 'réactivé' : 'désactivé'}`, 'high');
}

/** Changer le mot de passe d'un autre : saisi par l'administrateur ou provisoire (généré, affiché une seule fois).
 *  Débloque aussi le compte et efface son code PIN sur tous les appareils (champs synchronisés). */
export async function setUserPassword(id: string, opts: { password?: string; mustChange: boolean }): Promise<string> {
  const a = me();
  const target = get<User>('users', id);
  if (!target) throw new Error('Compte introuvable.');
  const e = canSetPassword(a, a.user.roleId, target); if (e) throw new Error(e);
  const typed = opts.password?.trim();
  if (typed !== undefined && opts.password !== undefined) { const pe = checkPasswordStrength(typed, target.username); if (pe) throw new Error(pe); }
  const password = typed || tempPassword();
  const now = new Date().toISOString();
  await save('users', { id, passwordHash: await hashSecret(password), mustChangePassword: opts.mustChange, passwordChangedAt: now, unlockAt: now, pinResetAt: now });
  await clearLocalLocks(target);
  await audit('user.password.reset', `Mot de passe de « ${target.username} » ${typed ? 'changé (saisi par l’administrateur)' : 'réinitialisé (provisoire)'}${opts.mustChange ? ', à changer à la prochaine connexion' : ''} ; compte débloqué et code PIN effacé`, 'high');
  return password;
}
/** Nouveau mot de passe provisoire (à changer à la prochaine connexion). */
export const resetUserPassword = (id: string) => setUserPassword(id, { mustChange: true });

/** Droits propres à une personne, en plus ou en moins de ceux de son rôle. */
export async function setUserPermissions(id: string, wanted: Set<string>) {
  const a = me();
  const target = get<User>('users', id);
  if (!target) throw new Error('Compte introuvable.');
  const e = canManageUser(a, target, 'rights'); if (e) throw new Error(e);
  if (target.roleId === SUPERADMIN_ROLE) throw new Error('Le Super Administrateur a toujours tous les droits.');
  const rolePerms = new Set(get<Role>('roles', target.roleId)?.permissions ?? []);
  const before = effectivePermissions([...rolePerms], target.extraPermissions, target.removedPermissions);
  const g = checkGrant(a, before, wanted); if (g) throw new Error(g);
  const extra = [...wanted].filter((p) => !rolePerms.has(p)).sort();
  const removed = [...rolePerms].filter((p) => !wanted.has(p)).sort();
  await save('users', { id, extraPermissions: extra, removedPermissions: removed });
  await audit('user.rights', `Droits de « ${target.username} » ajustés : ${extra.length} ajouté(s), ${removed.length} retiré(s) par rapport au rôle`, 'high');
}

// ---------- Rôles ----------
export async function createRole(name: string, description: string, copyFrom?: string): Promise<Role> {
  const a = me();
  if (!a.perms.has(perm('users', 'add'))) throw new Error("Vous n'avez pas le droit de créer des rôles.");
  if (!name.trim()) throw new Error('Le nom du rôle est obligatoire.');
  if (roles().some((r) => r.name.trim().toLowerCase() === name.trim().toLowerCase())) throw new Error('Un rôle porte déjà ce nom.');
  const base = copyFrom ? get<Role>('roles', copyFrom)?.permissions ?? [] : [];
  const permissions = base.filter((p) => a.perms.has(p)); // jamais plus que ses propres droits
  const [r] = (await save('roles', { id: newId(), name: name.trim(), description: description.trim(), permissions, custom: true, permSeeds: [RIGHTS_172] })) as Role[];
  await audit('role.create', `Création du rôle « ${r.name} »`, 'high');
  return r;
}

export async function updateRole(id: string, patch: { name?: string; description?: string; permissions?: string[] }) {
  const a = me();
  const role = get<Role>('roles', id);
  if (!role) throw new Error('Rôle introuvable.');
  const e = canEditRole(a, role, a.user.roleId); if (e) throw new Error(e);
  if (patch.permissions) {
    const g = checkGrant(a, new Set(role.permissions), new Set(patch.permissions)); if (g) throw new Error(g);
  }
  if (patch.name !== undefined) {
    if (!patch.name.trim()) throw new Error('Le nom du rôle est obligatoire.');
    if (roles().some((r) => r.id !== id && r.name.trim().toLowerCase() === patch.name!.trim().toLowerCase())) throw new Error('Un rôle porte déjà ce nom.');
  }
  await save('roles', { id, ...(patch.name !== undefined ? { name: patch.name.trim() } : {}), ...(patch.description !== undefined ? { description: patch.description.trim() } : {}), ...(patch.permissions ? { permissions: [...new Set(patch.permissions)].sort() } : {}) });
  const diff = patch.permissions ? ` (${patch.permissions.filter((p) => !role.permissions.includes(p)).length} droit(s) ajouté(s), ${role.permissions.filter((p) => !patch.permissions!.includes(p)).length} retiré(s))` : '';
  await audit('role.edit', `Rôle « ${role.name} » modifié${diff}`, 'high');
}

export async function deleteRole(id: string) {
  const a = me();
  const role = get<Role>('roles', id);
  if (!role) throw new Error('Rôle introuvable.');
  if (!a.perms.has(perm('users', 'delete'))) throw new Error("Vous n'avez pas le droit de supprimer des rôles.");
  if (DEFAULT_ROLES.some((r) => r.id === id)) throw new Error('Les 4 rôles de départ ne se suppriment pas (vous pouvez modifier leurs droits).');
  const n = all<User>('users').filter((u) => u.roleId === id).length;
  if (n) throw new Error(`Ce rôle est attribué à ${n} compte(s) : changez d'abord leur rôle.`);
  await save('roles', { id, deleted: true });
  await audit('role.delete', `Suppression du rôle « ${role.name} »`, 'high');
}

export const isMe = (u: User) => currentUser()?.id === u.id;
export const canDo = (p: string) => can(currentUser(), p);
