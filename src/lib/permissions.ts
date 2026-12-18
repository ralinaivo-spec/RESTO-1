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
  { key: 'sales.pay', label: 'Encaisser une vente (marquer une commande « Payée », encaisser tout de suite)' },
  { key: 'sales.price', label: 'Modifier le prix à la vente (prix réellement payé)' },
  { key: 'sales.all', label: 'Voir les ventes de tous les utilisateurs (sinon : seulement les siennes)' },
  { key: 'cash.reopen', label: 'Rouvrir une journée clôturée' },
  { key: 'cash.expected', label: 'Voir le solde attendu, l’écart en direct et les horaires dans la Caisse du jour avant la clôture (sinon : comptage à l’aveugle, tout s’affiche après la clôture)' },
  { key: 'cash.contribution', label: 'Enregistrer un apport du propriétaire (argent mis dans la caisse)' },
  { key: 'system.reset', label: 'Réinitialiser le logiciel (Super Administrateur)' },
  { key: 'finance.dayProfit', label: 'Voir le bénéfice du jour (provisoire) sur l’Accueil, la Caisse du jour et le rapport WhatsApp' },
  { key: 'finance.margin', label: 'Voir le Résultat par menu (marge par plat)' },
  { key: 'expenses.category', label: 'Créer une catégorie de dépense depuis la saisie d’un achat (du jour ou de la semaine ; « du mois » réservé à l’administration)' },
  { key: 'expenses.all', label: 'Voir les achats et dépenses saisis par tous les utilisateurs (sinon : seulement les siens)' },
  { key: 'expenses.monthly', label: 'Voir et saisir les charges du mois (salaires, loyer, JIRAMA, téléphone…), les versements et apports en détail dans la caisse' },
  { key: 'audit.all', label: 'Voir tout le journal d’activité (sinon : seulement la caisse et les ventes du jour)' },
] as const;

/** Droits réservés à l'administration (1.7.2) : donnés une seule fois à l'Administrateur. */
export const FINANCE_PERMS = ['finance.dayProfit', 'finance.margin', 'expenses.monthly', 'expenses.all', 'audit.all'];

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
export const WAITER_ROLE = 'role-serveur';

export interface RoleSeed { id: string; name: string; description: string; permissions: string[]; locked?: boolean; permSeeds?: string[] }

/** Droits ajoutés après coup : donnés une seule fois aux rôles existants qui peuvent vendre (l'administrateur peut ensuite les retirer). */
export const PERM_SEEDS = ['sales.price', 'sales.pay'];
/** Nouveaux droits donnés une seule fois au rôle Administrateur (il peut ensuite les attribuer à d'autres rôles). */
export const ADMIN_SEEDS = ['cash.expected', 'cash.contribution', 'finance.dayProfit', 'finance.margin', 'expenses.monthly', 'audit.all', 'expenses.category', 'expenses.all'];
/** 1.8.6 : comptage à l'aveugle. Le droit « voir le solde attendu » est donné une seule fois à l'Administrateur et aux rôles
 *  personnalisés d'administration (ceux qui voient les versements) ; jamais à la Gérante ni aux rôles de vente. */
export const EXPECTED_SEED = 'cash.expected';
/** 1.8.1 : un rôle personnalisé qui voyait déjà les charges du mois garde la vue de toutes les dépenses (donné une seule fois). */
export const ALL_EXPENSES_SEED = 'expenses.all';
/** Nouveaux droits donnés une seule fois au rôle Gérante (1.7.8 : catégories ; 1.8.5 : ajouter des plats et fixer leurs prix) ; l'administration peut ensuite les retirer. */
export const MANAGER_SEEDS = ['expenses.category', 'menus.add', 'menus.edit'];
/** 1.8.5 : droits « Menus et prix » de la Gérante (jamais donnés aux Vendeurs ni aux Serveurs ; supprimer reste à l'administration). */
export const MANAGER_MENU_PERMS = ['menus.add', 'menus.edit'];
export const GERANTE_DESC_OLD = 'Ventes, menu du jour, achats et dépenses du jour et de la semaine, caisse journalière, bénéfice du jour.';
export const GERANTE_DESC = 'Ventes, menu du jour, plats et prix, achats et dépenses du jour et de la semaine, caisse journalière, bénéfice du jour.';

/** Droits de départ de la Gérante (1.7.2) : ni versements, ni apports, ni rapports, ni paramètres, ni charges du mois. */
export const GERANTE_PERMS = [
  ...some('sales', 'view', 'add', 'validate', 'print'), ...some('dayMenu', 'view', 'add', 'edit'), ...some('menus', 'view', 'add', 'edit'),
  ...some('expenses', 'view', 'add', 'print'), ...some('cash', 'view', 'add', 'validate', 'print'),
  ...some('dashboard', 'view'), ...some('audit', 'view'), ...some('sync', 'view'), 'sales.all', 'sales.pay', 'sales.price', 'finance.dayProfit', 'expenses.category',
];
/** Mise à jour 1.7.2 des rôles de départ déjà installés (une seule fois). */
export const RIGHTS_172 = 'rights-1.7.2';
export const GERANTE_DROP = (p: string) => /^(payouts|reports|company|backup|users)\./.test(p) || p === 'cash.contribution';

/** Nouveaux droits 1.7.2 qui correspondent à ce qu'un rôle personnalisé voyait déjà (pour ne rien lui retirer). */
export function rights172Extra(perms: string[]): string[] {
  const out: string[] = [];
  if (perms.includes('reports.view')) out.push('finance.dayProfit', 'finance.margin');
  if (perms.includes('expenses.view')) out.push('expenses.monthly');
  if (perms.includes('audit.view')) out.push('audit.all');
  return out;
}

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
      'sales.all', 'sales.pay', 'sales.price', 'cash.reopen', 'cash.expected', 'cash.contribution', 'expenses.category', ...FINANCE_PERMS,
    ],
  },
  {
    id: MANAGER_ROLE, name: 'Gérante',
    description: GERANTE_DESC,
    permissions: GERANTE_PERMS,
  },
  {
    id: SELLER_ROLE, name: 'Vendeur / Vendeuse',
    description: 'Interface de vente, tickets de caisse, ses propres ventes et son récapitulatif.',
    permissions: [...some('sales', 'view', 'add', 'print'), ...some('dayMenu', 'view'), ...some('expenses', 'view', 'add'), ...some('dashboard', 'view'), ...some('sync', 'view'), 'sales.pay', 'sales.price'],
  },
  {
    id: WAITER_ROLE, name: 'Serveur / Serveuse', permSeeds: PERM_SEEDS,
    description: 'Prend les commandes et imprime le ticket ; le client règle ensuite à la caisse (pas d’encaissement).',
    permissions: [...some('sales', 'view', 'add', 'print'), ...some('dayMenu', 'view'), ...some('dashboard', 'view'), ...some('sync', 'view')],
  },
];

/** Droits effectifs : ceux du rôle, plus les ajouts et moins les retraits propres à la personne. */
export function effectivePermissions(rolePerms: string[] | undefined, extra: string[] = [], removed: string[] = []): Set<string> {
  const s = new Set(rolePerms ?? []);
  extra.forEach((p) => s.add(p));
  removed.forEach((p) => s.delete(p));
  return s;
}
