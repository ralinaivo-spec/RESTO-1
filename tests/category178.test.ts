// 1.7.8 : créer une catégorie depuis la saisie d'un achat — doublons sans majuscules ni accents, noms qui ressemblent, droit Gérante.
declare const process: { exit(code?: number): never };
import { normCat, similarCategories, DEFAULT_CATEGORIES, type Category } from '../src/lib/expenses';
import { DEFAULT_ROLES, GERANTE_PERMS, MANAGER_SEEDS, ADMIN_SEEDS, SPECIAL, ADMIN_ROLE, SELLER_ROLE } from '../src/lib/permissions';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const cats: Category[] = DEFAULT_CATEGORIES.map(([id, name, flow, imputation], i) => ({ id, name, flow, imputation, active: true, order: i, createdAt: '', updatedAt: '' }));
ok(normCat('Électricité  et EAU !') === 'electricite et eau', 'nom comparé sans accents, majuscules, ponctuation ni espaces en trop');
ok(similarCategories('LEGUMES ET BREDES', 'expense', cats)[0]?.id === 'cat-legumes', 'doublon exact sans majuscules ni accents : « LEGUMES ET BREDES » = « Légumes et brèdes »');
ok(similarCategories('Légume', 'expense', cats).some((c) => c.id === 'cat-legumes'), 'nom qui ressemble : « Légume » → « Légumes et brèdes » proposée');
ok(similarCategories('Poison', 'expense', cats).some((c) => c.id === 'cat-poisson'), 'faute de frappe : « Poison » → « Poisson » proposée');
ok(similarCategories('Charbon', 'expense', cats).some((c) => c.id === 'cat-combustible'), 'mot commun : « Charbon » → « Charbon, gaz, bois » proposée');
ok(similarCategories('Fruits pour les jus', 'expense', cats).length === 0, 'nom nouveau : « Fruits pour les jus » → aucune proposition');
ok(similarCategories('Divers', 'income', cats).every((c) => c.flow === 'income'), 'seulement les catégories du même type (recette / dépense)');
ok(SPECIAL.some((s) => s.key === 'expenses.category'), 'droit « Créer une catégorie de dépense » attribuable dans Rôles');
ok(GERANTE_PERMS.includes('expenses.category') && MANAGER_SEEDS.includes('expenses.category') && ADMIN_SEEDS.includes('expenses.category'), 'actif par défaut pour la Gérante (y compris rôle déjà installé) et l’Administrateur');
ok(DEFAULT_ROLES.find((r) => r.id === ADMIN_ROLE)!.permissions.includes('expenses.category') && !DEFAULT_ROLES.find((r) => r.id === SELLER_ROLE)!.permissions.includes('expenses.category'), 'Vendeurs : pas par défaut (attribuable)');
console.log(fail ? `\n${fail} échec(s)` : '\nCatégories 1.7.8 : tout est OK');
process.exit(fail ? 1 : 0);
