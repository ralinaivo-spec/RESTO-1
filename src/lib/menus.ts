// Menus du restaurant : types (Vary sy laoka, Snack, Boissons…) et sous-types avec leur prix,
// puis le menu du jour (les sous-types disponibles ce jour-là, avec leur prix du jour).
import { all, get, newId, save, type BaseRecord } from './db';
import { audit, can, currentUser, type AuditEntry } from './auth';
import { perm } from './permissions';
import { groupDigits, ymd } from './format';

const ar = (n: number) => `${groupDigits(n)} Ar`;

export interface MenuType extends BaseRecord { name: string; order: number; active: boolean }
export interface MenuItem extends BaseRecord { typeId: string; name: string; price: number; order: number; active: boolean; photo?: string; altPrices?: number[];
  /** Dernier changement du prix par défaut (1.8.5) : « Reprendre le menu du … » propose alors le nouveau prix. */
  priceChangedAt?: string }

/** Prix supplémentaires (facultatifs) : entiers > 0, sans doublon ni le prix par défaut, triés. */
export function cleanAltPrices(list: (number | null | undefined)[], base: number): number[] {
  return [...new Set(list.filter((p): p is number => typeof p === 'number' && Number.isInteger(p) && p > 0 && p !== base))].sort((a, b) => a - b).slice(0, 6);
}
export interface DayMenuLine { itemId: string; price: number }
export interface DayMenu extends BaseRecord { date: string; lines: DayMenuLine[]; byName?: string }

// ---------- Lecture ----------
export const types = () => all<MenuType>('menuTypes').slice().sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'fr'));
export const items = () => all<MenuItem>('menuItems').slice().sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'fr'));
export const itemsOf = (typeId: string) => items().filter((i) => i.typeId === typeId);
export const dayMenuId = (date: string) => 'dm-' + date;
export const dayMenuOf = (date: string) => get<DayMenu>('dayMenus', dayMenuId(date));

/** Menus vendables un jour donné : ceux du menu du jour, encore actifs, groupés par type, avec le prix du jour. */
export function sellable(date: string, dm = dayMenuOf(date), allItems = items(), allTypes = types()) {
  if (!dm) return [];
  const activeTypes = allTypes.filter((t) => t.active);
  return activeTypes.map((t) => ({
    type: t,
    items: dm.lines
      .map((l) => ({ item: allItems.find((i) => i.id === l.itemId), price: l.price }))
      .filter((x): x is { item: MenuItem; price: number } => !!x.item && x.item.active && x.item.typeId === t.id && x.price > 0)
      .sort((a, b) => a.item.order - b.item.order),
  })).filter((g) => g.items.length);
}

/** Vérifie un menu du jour avant de l'enregistrer. */
export function checkDayMenu(lines: DayMenuLine[], allItems: MenuItem[]): string | null {
  if (!lines.length) return 'Choisissez au moins un menu.';
  for (const l of lines) {
    const it = allItems.find((i) => i.id === l.itemId);
    if (!it) return 'Un menu choisi n’existe plus.';
    if (!Number.isInteger(l.price) || l.price <= 0) return `Indiquez un prix pour « ${it.name} ».`;
  }
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length) return 'Un menu apparaît deux fois.';
  return null;
}

/** Le menu du jour précédent le plus récent (pour « Reprendre le menu du … »). */
export function previousDayMenu(date: string, menus = all<DayMenu>('dayMenus')): DayMenu | undefined {
  return menus.filter((m) => m.date < date && m.lines.length).sort((a, b) => b.date.localeCompare(a.date))[0];
}

// ---------- Écriture ----------
function need(p: string, what: string) {
  if (!can(currentUser(), p)) throw new Error(`Vous n'avez pas le droit de ${what}.`);
}
const nextOrder = (list: { order: number }[]) => (list.length ? Math.max(...list.map((x) => x.order)) + 1 : 1);
const cleanName = (s: string) => s.replace(/\s+/g, ' ').trim();

export async function addType(name: string) {
  need(perm('menus', 'add'), 'ajouter des types de menu');
  const n = cleanName(name);
  if (!n) throw new Error('Le nom est obligatoire.');
  if (types().some((t) => t.name.toLowerCase() === n.toLowerCase())) throw new Error('Ce type existe déjà.');
  const [t] = await save('menuTypes', { id: newId(), name: n, order: nextOrder(types()), active: true });
  await audit('menu.type.add', `Type de menu ajouté : ${n}`, 'low');
  return t as MenuType;
}

export async function updateType(id: string, patch: Partial<Pick<MenuType, 'name' | 'active' | 'order'>>) {
  need(perm('menus', 'edit'), 'modifier les menus');
  const t = get<MenuType>('menuTypes', id);
  if (!t) throw new Error('Type introuvable.');
  if (patch.name !== undefined) {
    patch.name = cleanName(patch.name);
    if (!patch.name) throw new Error('Le nom est obligatoire.');
    if (types().some((x) => x.id !== id && x.name.toLowerCase() === patch.name!.toLowerCase())) throw new Error('Ce type existe déjà.');
  }
  await save('menuTypes', { id, ...patch });
  if (patch.name !== undefined && patch.name !== t.name) await audit('menu.type.edit', `Type de menu renommé : ${t.name} → ${patch.name}`, 'low');
  if (patch.active !== undefined && patch.active !== t.active) await audit('menu.type.edit', `Type de menu ${patch.active ? 'réactivé' : 'désactivé'} : ${t.name}`, 'medium');
}

export async function addItem(typeId: string, name: string, price: number) {
  need(perm('menus', 'add'), 'ajouter des menus');
  const n = cleanName(name);
  if (!n) throw new Error('Le nom est obligatoire.');
  if (!get<MenuType>('menuTypes', typeId)) throw new Error('Type introuvable.');
  if (!Number.isInteger(price) || price < 0) throw new Error('Prix invalide.');
  if (itemsOf(typeId).some((i) => i.name.toLowerCase() === n.toLowerCase())) throw new Error('Ce menu existe déjà dans ce type.');
  const [i] = await save('menuItems', { id: newId(), typeId, name: n, price, order: nextOrder(itemsOf(typeId)), active: true });
  await audit('menu.item.add', `Menu ajouté : ${n} (prix ${price > 0 ? ar(price) : 'à définir'})`, 'medium', { itemId: i.id, priceTo: price });
  return i as MenuItem;
}

export async function updateItem(id: string, patch: Partial<Pick<MenuItem, 'name' | 'price' | 'active' | 'order' | 'typeId' | 'photo' | 'altPrices'>>) {
  need(perm('menus', 'edit'), 'modifier les menus');
  const it = get<MenuItem>('menuItems', id);
  if (!it) throw new Error('Menu introuvable.');
  if (patch.name !== undefined) {
    patch.name = cleanName(patch.name);
    if (!patch.name) throw new Error('Le nom est obligatoire.');
    if (itemsOf(patch.typeId ?? it.typeId).some((x) => x.id !== id && x.name.toLowerCase() === patch.name!.toLowerCase())) throw new Error('Ce menu existe déjà dans ce type.');
  }
  if (patch.price !== undefined && (!Number.isInteger(patch.price) || patch.price < 0)) throw new Error('Prix invalide.');
  if (patch.altPrices !== undefined) patch.altPrices = cleanAltPrices(patch.altPrices, patch.price ?? it.price);
  const priceChanged = patch.price !== undefined && patch.price !== it.price;
  // Les ventes déjà enregistrées gardent leur prix : chaque ligne de vente porte son propre prix (unitPrice), jamais relu dans les menus.
  await save('menuItems', { id, ...patch, ...(priceChanged ? { priceChangedAt: new Date().toISOString() } : {}) });
  const ch: string[] = [];
  if (patch.name !== undefined && patch.name !== it.name) ch.push(`nom : ${it.name} → ${patch.name}`);
  if (patch.active !== undefined && patch.active !== it.active) ch.push(patch.active ? 'réactivé' : 'désactivé');
  if (patch.photo !== undefined && patch.photo !== it.photo) ch.push(patch.photo ? 'nouvelle photo' : 'photo retirée');
  if (patch.typeId !== undefined && patch.typeId !== it.typeId) ch.push(`type : ${get<MenuType>('menuTypes', it.typeId)?.name ?? '?'} → ${get<MenuType>('menuTypes', patch.typeId)?.name ?? '?'}`);
  const altList = (l?: number[]) => ((l ?? []).length ? l!.map(ar).join(', ') : 'aucun');
  if (patch.altPrices !== undefined && (patch.altPrices ?? []).join() !== (it.altPrices ?? []).join()) ch.push(`autres prix : ${altList(it.altPrices)} → ${altList(patch.altPrices)}`);
  const label = patch.name && patch.name !== it.name ? patch.name : it.name;
  if (priceChanged) await audit('menu.price', `« ${label} » : prix ${priceText(it.price)} → ${priceText(patch.price!)}`, 'medium', { itemId: id, priceFrom: it.price, priceTo: patch.price });
  if (ch.length) await audit('menu.item.edit', `Menu « ${it.name} » : ${ch.join(', ')}`, ch.some((x) => x.startsWith('autres prix')) ? 'medium' : 'low', { itemId: id });
}
const priceText = (p: number) => (p > 0 ? ar(p) : 'à définir (0 Ar)');

/** Historique des prix d'un plat (ajout et changements de prix), le plus récent en premier. */
export function priceHistory(itemId: string, entries = all<AuditEntry>('audit')): AuditEntry[] {
  return entries.filter((e) => e.itemId === itemId && (e.action === 'menu.price' || e.action === 'menu.item.add')).sort((a, b) => b.at.localeCompare(a.at));
}

/** Prix proposé quand on reprend un ancien menu du jour : le prix de ce jour-là, sauf si le prix du plat a changé depuis. */
export function carriedPrice(line: DayMenuLine, item: MenuItem | undefined, savedAt: string | undefined): number {
  if (item && item.price > 0 && item.priceChangedAt && (!savedAt || item.priceChangedAt > savedAt)) return item.price;
  return line.price;
}

/** Applique le nouveau prix habituel d'un plat au menu du jour (déjà composé) d'une date : seules les ventes à venir changent. */
export async function applyPriceToDayMenu(date: string, itemId: string, price: number) {
  const dm = dayMenuOf(date);
  if (!dm) return false;
  const line = dm.lines.find((l) => l.itemId === itemId);
  if (!line || line.price === price || !(price > 0)) return false;
  need(perm('dayMenu', 'edit'), 'modifier le menu du jour');
  const it = get<MenuItem>('menuItems', itemId);
  await save('dayMenus', { id: dm.id, lines: dm.lines.map((l) => (l.itemId === itemId ? { ...l, price } : l)), byName: currentUser()?.fullName });
  await audit('daymenu.save', `Menu du jour du ${date.split('-').reverse().join('/')} : prix de « ${it?.name ?? '?'} » ${ar(line.price)} → ${ar(price)} (nouveau prix du plat)`, 'medium', { itemId, priceFrom: line.price, priceTo: price });
  return true;
}

/** Suppression : seulement si le menu n'a jamais été vendu (sinon, le désactiver pour garder l'historique). */
export async function removeItem(id: string) {
  need(perm('menus', 'delete'), 'supprimer des menus');
  const it = get<MenuItem>('menuItems', id);
  if (!it) return;
  const sold = all<any>('sales').some((s) => s.lines?.some((l: any) => l.itemId === id));
  if (sold) throw new Error('Ce menu a déjà été vendu : désactivez-le plutôt (l’historique des ventes est conservé).');
  await save('menuItems', { id, deleted: true });
  await audit('menu.item.delete', `Menu supprimé : ${it.name}`, 'medium');
}
export async function removeType(id: string) {
  need(perm('menus', 'delete'), 'supprimer des types de menu');
  const t = get<MenuType>('menuTypes', id);
  if (!t) return;
  if (itemsOf(id).length) throw new Error('Ce type contient encore des menus : supprimez-les ou désactivez le type.');
  await save('menuTypes', { id, deleted: true });
  await audit('menu.type.delete', `Type de menu supprimé : ${t.name}`, 'medium');
}

export async function move(table: 'menuTypes' | 'menuItems', id: string, dir: -1 | 1) {
  need(perm('menus', 'edit'), 'modifier les menus');
  const rec = get<any>(table, id);
  const list = table === 'menuTypes' ? types() : itemsOf(rec.typeId);
  const i = list.findIndex((x) => x.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  const reordered = list.slice();
  [reordered[i], reordered[j]] = [reordered[j], reordered[i]];
  await save(table, reordered.map((x, k) => ({ id: x.id, order: k + 1 })));
}

export async function saveDayMenu(date: string, lines: DayMenuLine[]) {
  const existing = dayMenuOf(date);
  need(perm('dayMenu', existing ? 'edit' : 'add'), 'composer le menu du jour');
  const err = checkDayMenu(lines, items()); if (err) throw new Error(err);
  await save('dayMenus', { id: dayMenuId(date), date, lines, byName: currentUser()?.fullName });
  await audit('daymenu.save', `Menu du jour du ${date.split('-').reverse().join('/')} : ${lines.length} menu(s)`, 'low');
}

/** Exemple fourni dans le cahier des charges (prix connus repris ; les autres sont à compléter). */
export const SAMPLE_MENUS: { type: string; items: [string, number][] }[] = [
  { type: 'Vary sy laoka', items: [['Henakisoa', 4000], ['Côtelettes', 5000], ['Akoho', 4000], ['Tilapia', 0], ['Ravitoto', 0], ['Autres', 0]] },
  { type: 'Snack', items: [['Nem', 500], ['Sambos', 500], ['Catless', 0], ['Croquettes', 0], ['Pomme frite', 0], ['Autres', 0]] },
  { type: 'Boissons', items: [['Jus naturel', 2000], ['Eau', 0], ['Autres', 0]] },
];
export async function loadSample() {
  need(perm('menus', 'add'), 'ajouter des menus');
  if (types().length) throw new Error('Des menus existent déjà.');
  let o = 1;
  for (const g of SAMPLE_MENUS) {
    const typeId = newId();
    await save('menuTypes', { id: typeId, name: g.type, order: o++, active: true });
    await save('menuItems', g.items.map(([name, price], k) => ({ id: newId(), typeId, name, price, order: k + 1, active: true })));
  }
  await audit('menu.sample', 'Menus d’exemple chargés (Vary sy laoka, Snack, Boissons)', 'low');
}

export const today = () => ymd();
