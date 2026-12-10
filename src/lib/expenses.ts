// Achats, dépenses et recettes diverses. Chaque opération indique :
//  - son imputation : à quel jour, quelle semaine (lundi → dimanche) ou quel mois elle se rapporte ;
//  - qui l'a payée : la caisse (diminue l'argent à verser) ou le propriétaire (directement).
// Une opération n'est jamais modifiée : on l'annule (contre-écriture) et, si besoin, on en saisit une nouvelle.
import { all, get, getMeta, newId, nowIso, save, setMeta, type BaseRecord } from './db';
import { audit, can, currentUser } from './auth';
import { perm } from './permissions';
import { groupDigits, lineTotal } from './format';
import { daysInMonth, mondayOf, overlap, rangeOf, type Range } from './period';
import { isDayClosed } from './sales';

export type Flow = 'expense' | 'income';
export type Imputation = 'day' | 'week' | 'month';
export type PaidBy = 'cash' | 'owner';
export const IMPUTATIONS: { value: Imputation; label: string; hint: string }[] = [
  { value: 'day', label: 'Du jour', hint: 'Achat consommé le jour même (viande, légumes, charbon…).' },
  { value: 'week', label: 'De la semaine', hint: 'Achat pour toute la semaine : réparti sur les 7 jours, du lundi au dimanche.' },
  { value: 'month', label: 'Du mois', hint: 'Charge mensuelle (loyer, électricité, salaires…) : répartie selon le nombre de jours du mois.' },
];
export const PAID_BY: { value: PaidBy; label: string }[] = [{ value: 'cash', label: 'Payé avec l’argent de la caisse' }, { value: 'owner', label: 'Payé par le propriétaire' }];
export const RECEIVED_BY: { value: PaidBy; label: string }[] = [{ value: 'cash', label: 'Mis dans la caisse' }, { value: 'owner', label: 'Remis au propriétaire' }];

export interface Category extends BaseRecord { name: string; flow: Flow; imputation: Imputation; active: boolean; order: number }
export interface Expense extends BaseRecord {
  flow: Flow; date: string; time: string; at: string;
  categoryId: string; categoryName: string; destination?: string; destinationName?: string;
  description: string; qty: number; unit: string; unitPrice: number; total: number;
  imputation: Imputation; paidBy: PaidBy; byId?: string; byName?: string;
  cancelOf?: string; reason?: string;
}

// ---------- Catégories proposées (identifiants fixes : pas de doublon entre appareils) ----------
export const DEFAULT_CATEGORIES: [string, string, Flow, Imputation][] = [
  ['cat-viande', 'Viande et volaille', 'expense', 'day'], ['cat-poisson', 'Poisson', 'expense', 'day'], ['cat-legumes', 'Légumes et brèdes', 'expense', 'day'],
  ['cat-riz', 'Riz', 'expense', 'day'], ['cat-condiments', 'Huile, sel et condiments', 'expense', 'day'], ['cat-boissons', 'Boissons et ingrédients des jus', 'expense', 'day'],
  ['cat-combustible', 'Charbon, gaz, bois', 'expense', 'day'], ['cat-epicerie', 'Épicerie de la semaine', 'expense', 'week'], ['cat-emballages', 'Emballages et ustensiles', 'expense', 'week'],
  ['cat-loyer', 'Loyer', 'expense', 'month'], ['cat-electricite', 'Électricité et eau (JIRAMA)', 'expense', 'month'], ['cat-salaires', 'Salaires', 'expense', 'month'],
  ['cat-telephone', 'Téléphone et Internet', 'expense', 'month'], ['cat-divers', 'Divers', 'expense', 'day'],
  ['cat-recette-divers', 'Autres recettes', 'income', 'day'],
];
export async function seedCategories() {
  if (all('expenseCategories').length || getMeta<boolean>('catsSeeded', false)) return;
  await save('expenseCategories', DEFAULT_CATEGORIES.map(([id, name, flow, imputation], i) => ({ id, name, flow, imputation, active: true, order: i + 1 })));
  await setMeta('catsSeeded', true);
}

// ---------- Calculs (purs) ----------
/** Part d'une opération qui revient à une période (prorata des jours pour la semaine et le mois). */
export function imputedAmount(e: Pick<Expense, 'date' | 'total' | 'imputation'>, r: Range): number {
  if (e.imputation === 'day') return e.date >= r.from && e.date <= r.to ? e.total : 0;
  if (e.imputation === 'week') { const w = rangeOf('week', mondayOf(e.date)); return Math.round((e.total * overlap(w, r)) / 7); }
  const m = rangeOf('month', e.date);
  return Math.round((e.total * overlap(m, r)) / daysInMonth(e.date));
}

export const cancelledIds = (list: Expense[]) => new Set(list.filter((e) => e.cancelOf).map((e) => e.cancelOf!));

export interface ExpenseTotals { expenses: number; byCash: number; byOwner: number; income: number; incomeCash: number; imputed: number; byCategory: { name: string; flow: Flow; total: number; count: number }[] }
/**
 * Totaux d'une période. `paid` : ce qui a été payé (ou reçu) pendant la période, à la date de l'opération.
 * `imputed` : charges qui reviennent à la période (une charge du mois compte pour sa part de jours).
 * `everything` sert au calcul imputé : il doit contenir les opérations des semaines et mois voisins.
 */
export function totals(everything: Expense[], r: Range): ExpenseTotals {
  const inP = everything.filter((e) => e.date >= r.from && e.date <= r.to);
  const sum = (l: Expense[]) => l.reduce((s, e) => s + e.total, 0);
  const out = inP.filter((e) => e.flow === 'expense');
  const inc = inP.filter((e) => e.flow === 'income');
  const cats = new Map<string, ExpenseTotals['byCategory'][number]>();
  for (const e of inP) {
    const c = cats.get(e.categoryName + e.flow) ?? { name: e.categoryName, flow: e.flow, total: 0, count: 0 };
    c.total += e.total; c.count += e.cancelOf ? -1 : 1; cats.set(e.categoryName + e.flow, c);
  }
  return {
    expenses: sum(out), byCash: sum(out.filter((e) => e.paidBy === 'cash')), byOwner: sum(out.filter((e) => e.paidBy === 'owner')),
    income: sum(inc), incomeCash: sum(inc.filter((e) => e.paidBy === 'cash')),
    imputed: everything.filter((e) => e.flow === 'expense').reduce((s, e) => s + imputedAmount(e, r), 0),
    byCategory: [...cats.values()].filter((c) => c.count > 0 || c.total !== 0).sort((a, b) => b.total - a.total),
  };
}

export interface ExpenseInput {
  flow: Flow; date: string; time: string; categoryId: string; destination?: string; description: string;
  qty: number | null; unit: string; unitPrice: number | null; imputation: Imputation; paidBy: PaidBy;
}
export function checkExpense(x: ExpenseInput, cat?: Pick<Category, 'flow' | 'active'>): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date)) return 'Indiquez la date.';
  if (!/^\d{2}:\d{2}$/.test(x.time)) return 'Indiquez l’heure.';
  if (!cat) return 'Choisissez une catégorie.';
  if (cat.flow !== x.flow) return 'Cette catégorie ne correspond pas au type d’opération.';
  if (x.qty == null || !(x.qty > 0)) return 'Indiquez une quantité supérieure à 0.';
  if (x.qty > 100000) return 'Quantité trop grande.';
  if (x.unitPrice == null || !Number.isInteger(x.unitPrice) || x.unitPrice <= 0) return 'Indiquez le prix unitaire (en Ariary).';
  if (lineTotal(x.qty, x.unitPrice) <= 0) return 'Le montant total doit être supérieur à 0.';
  return null;
}

// ---------- Écriture ----------
const need = (p: string, what: string) => { if (!can(currentUser(), p)) throw new Error(`Vous n'avez pas le droit de ${what}.`); };
const closedMsg = (d: string) => `La caisse du ${d.split('-').reverse().join('/')} est clôturée : un responsable doit d’abord la rouvrir.`;

export async function addExpense(x: ExpenseInput): Promise<Expense> {
  need(perm('expenses', 'add'), 'saisir des dépenses');
  const cat = get<Category>('expenseCategories', x.categoryId);
  const err = checkExpense(x, cat); if (err) throw new Error(err);
  if (x.paidBy === 'cash' && isDayClosed(x.date)) throw new Error(closedMsg(x.date));
  const u = currentUser()!;
  const dest = x.destination ? get<{ id: string; name: string } & BaseRecord>('menuTypes', x.destination) : undefined;
  const total = lineTotal(x.qty!, x.unitPrice!);
  const [e] = await save('expenses', {
    id: newId(), flow: x.flow, date: x.date, time: x.time, at: nowIso(), categoryId: cat!.id, categoryName: cat!.name,
    destination: dest?.id, destinationName: dest?.name, description: x.description.replace(/\s+/g, ' ').trim(),
    qty: x.qty!, unit: x.unit.trim(), unitPrice: x.unitPrice!, total, imputation: x.imputation, paidBy: x.paidBy, byId: u.id, byName: u.fullName,
  });
  await audit(x.flow === 'expense' ? 'expense.add' : 'income.add', `${x.flow === 'expense' ? 'Dépense' : 'Recette'} : ${cat!.name}${x.description ? ' · ' + x.description : ''} · ${groupDigits(total)} Ar (${x.paidBy === 'cash' ? 'caisse' : 'propriétaire'})`, 'low');
  return e as Expense;
}

export async function cancelExpense(id: string, reason: string) {
  need(perm('expenses', 'delete'), 'annuler des opérations');
  const e = get<Expense>('expenses', id);
  if (!e || e.cancelOf) throw new Error('Opération introuvable.');
  if (cancelledIds(all<Expense>('expenses')).has(id)) throw new Error('Cette opération est déjà annulée.');
  const why = reason.replace(/\s+/g, ' ').trim();
  if (why.length < 3) throw new Error('Indiquez le motif de l’annulation.');
  if (e.paidBy === 'cash' && isDayClosed(e.date)) throw new Error(closedMsg(e.date));
  const u = currentUser()!;
  const { id: _i, createdAt: _c, updatedAt: _u, _f, _v, _by, _dev, ...rest } = e as any;
  await save('expenses', { ...rest, id: newId(), at: nowIso(), qty: -e.qty, total: -e.total, cancelOf: id, reason: why, byId: u.id, byName: u.fullName });
  await audit('expense.cancel', `${e.flow === 'expense' ? 'Dépense' : 'Recette'} annulée : ${e.categoryName} · ${groupDigits(e.total)} Ar du ${e.date.split('-').reverse().join('/')} · motif : ${why}`, 'medium');
}

export async function saveCategory(c: { id?: string; name: string; flow: Flow; imputation: Imputation; active?: boolean }) {
  need(perm('expenses', 'edit'), 'gérer les catégories');
  const name = c.name.replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('Le nom est obligatoire.');
  const list = all<Category>('expenseCategories');
  if (list.some((x) => x.id !== c.id && x.flow === c.flow && x.name.toLowerCase() === name.toLowerCase())) throw new Error('Cette catégorie existe déjà.');
  const before = c.id ? get<Category>('expenseCategories', c.id) : undefined;
  await save('expenseCategories', { id: c.id ?? newId(), name, flow: c.flow, imputation: c.imputation, active: c.active ?? true, order: before?.order ?? list.length + 1 });
  await audit('expense.category', before ? `Catégorie modifiée : ${before.name}${before.name !== name ? ' → ' + name : ''}` : `Catégorie ajoutée : ${name}`, 'low');
}
