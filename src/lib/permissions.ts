// Droits d'accès : chaque module a 7 actions (consulter, ajouter, modifier, supprimer, valider, imprimer, exporter).
// Un rôle est une liste de droits « module.action ». Le Super Administrateur a tout, et son rôle est verrouillé.

export const ACTIONS = [
  { key: 'view', label: 'Consulter' },
  { key: 'add', label: 'Ajouter' },
  { key: 'edit', label: 'Modifier' },
  { key: 'delete', label: 'Supprimer' },
  { key: 'validate', label: 'Valider' },
  { key: 'print', label: 'Imprimer' },
  { key: 'export', label: 'Exporter' },
] as const;
export type ActionKey = (typeof ACTIONS)[number]['key'];

export const MODULES = [
  { key: 'sales', label: 'Ventes (caisse)' },
  { key: 'dayMenu', label: 'Menu du jour' },
  { key: 'menus', label: 'Menus et prix' },
  { key: 'expenses', label: 'Achats et dépenses' },
  { key: 'cash', label: 'Caisse journalière' },
  { key: 'payouts', label: 'Versements' },
  { key: 'reports', label: 'Rapports' },
  { key: 'dashboard', label: 'Tableau de bord' },
  { key: 'users', label: 'Utilisateurs et rôles' },
  { key: 'company', label: "Paramètres de l'entreprise" },
  { key: 'backup', label: 'Sauvegardes et restauration' },
  { key: 'audit', label: "Journal d'activité" },
  { key: 'sync', label: 'Synchronisation' },
] as const;
export type ModuleKey = (typeof MODULES)[number]['key'];

export const perm = (m: ModuleKey, a: ActionKey) => `${m}.${a}`;

/** Droits particuliers, en plus de la grille modules × actions. */
export const SPECIAL = [
  { key: 'sales.price', label: 'Modifier le prix à la vente (prix réellement payé)' },
  { key: 'sales.all', label: 'Voir les ventes de tous les utilisateurs (sinon : seulement les siennes)' },
  { key: 'cash.reopen', label: 'Rouvrir une journée clôturée' },
  { key: 'system.reset', label: 'Réinitialiser le logiciel (Super Administrateur)' },
] as const;

export const ALL_PERMISSIONS: string[] = [
  ...MODULES.flatMap((m) => ACTIONS.map((a) => perm(m.key, a.key))),
  ...SPECIAL.map((s) => s.key),
];

const every = (m: ModuleKey) => ACTIONS.map((a) => perm(m, a.key));
const some = (m: ModuleKey, ...a: ActionKey[]) => a.map((x) => perm(m, x));

export const SUPERADMIN_ROLE = 'role-superadmin';
export const ADMIN_ROLE = 'role-admin';
export const MANAGER_ROLE = 'role-gerante';
export const SELLER_ROLE = 'role-vendeur';

export interface RoleSeed { id: string; name: string; description: string; permissions: string[]; locked?: boolean }

/** Rôles de départ (identifiants fixes : identiques sur tous les appareils). Modifiables ensuite, sauf le Super Administrateur. */
export const DEFAULT_ROLES: RoleSeed[] = [
  {
    id: SUPERADMIN_ROLE, name: 'Super Administrateur', locked: true,
    description: 'Accès complet : utilisateurs, paramètres, sauvegardes, restauration, réinitialisation.',
    permissions: ALL_PERMISSIONS,
  },
  {
    id: ADMIN_ROLE, name: 'Responsable / Administrateur',
    description: "Gère l'activité, les membres et leurs droits, sans les privilèges réservés au Super Administrateur.",
    permissions: [
      ...every('sales'), ...every('dayMenu'), ...every('menus'), ...every('expenses'), ...every('cash'), ...every('payouts'),
      ...every('reports'), ...every('dashboard'), ...every('users'), ...some('company', 'view', 'edit'),
      ...some('backup', 'view', 'add', 'export'), ...some('audit', 'view', 'print', 'export'), ...some('sync', 'view'),
      'sales.all', 'sales.price', 'cash.reopen',
    ],
  },
  {
    id: MANAGER_ROLE, name: 'Gérante',
    description: 'Ventes, menu du jour, achats et dépenses, caisse journalière, versements.',
    permissions: [
      ...some('sales', 'view', 'add', 'validate', 'print'), ...some('dayMenu', 'view', 'add', 'edit'), ...some('menus', 'view'),
      ...some('expenses', 'view', 'add', 'print'), ...some('cash', 'view', 'add', 'validate', 'print'),
      ...some('payouts', 'view', 'add', 'print'), ...some('reports', 'view', 'print'), ...some('dashboard', 'view'),
      ...some('company', 'view'), ...some('sync', 'view'), 'sales.all', 'sales.price',
    ],
  },
  {
    id: SELLER_ROLE, name: 'Vendeur / Vendeuse',
    description: 'Interface de vente, tickets de caisse, ses propres ventes et son récapitulatif.',
    permissions: [...some('sales', 'view', 'add', 'print'), ...some('dayMenu', 'view'), ...some('dashboard', 'view'), ...some('sync', 'view'), 'sales.price'],
  },
];

/** Droits effectifs : ceux du rôle, plus les ajouts et moins les retraits propres à la personne. */
export function effectivePermissions(rolePerms: string[] | undefined, extra: string[] = [], removed: string[] = []): Set<string> {
  const s = new Set(rolePerms ?? []);
  extra.forEach((p) => s.add(p));
  removed.forEach((p) => s.delete(p));
  return s;
}
