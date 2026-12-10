// Menus et menu du jour : règles pures (sans navigateur).
declare const process: { exit(code?: number): never };
import { checkDayMenu, previousDayMenu, sellable, type DayMenu, type MenuItem, type MenuType } from '../src/lib/menus';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

const base = { createdAt: '', updatedAt: '' };
const T: MenuType[] = [
  { ...base, id: 't1', name: 'Vary sy laoka', order: 1, active: true },
  { ...base, id: 't2', name: 'Snack', order: 2, active: true },
  { ...base, id: 't3', name: 'Ancien', order: 3, active: false },
];
const I: MenuItem[] = [
  { ...base, id: 'a', typeId: 't1', name: 'Henakisoa', price: 4000, order: 2, active: true },
  { ...base, id: 'b', typeId: 't1', name: 'Akoho', price: 4000, order: 1, active: true },
  { ...base, id: 'c', typeId: 't2', name: 'Nem', price: 500, order: 1, active: true },
  { ...base, id: 'd', typeId: 't2', name: 'Sambos', price: 500, order: 2, active: false },
  { ...base, id: 'e', typeId: 't3', name: 'Vieux plat', price: 1000, order: 1, active: true },
];
const dm = (date: string, lines: [string, number][]): DayMenu => ({ ...base, id: 'dm-' + date, date, lines: lines.map(([itemId, price]) => ({ itemId, price })) });

// checkDayMenu
ok(checkDayMenu([], I) !== null, 'menu du jour vide refusé');
ok(checkDayMenu([{ itemId: 'a', price: 0 }], I)?.includes('Henakisoa') === true, 'prix à 0 refusé, avec le nom du menu');
ok(checkDayMenu([{ itemId: 'a', price: 4500.5 }], I) !== null, 'prix à virgule refusé (Ariary entiers)');
ok(checkDayMenu([{ itemId: 'zz', price: 100 }], I) !== null, 'menu inexistant refusé');
ok(checkDayMenu([{ itemId: 'a', price: 4000 }, { itemId: 'a', price: 4500 }], I) !== null, 'doublon refusé');
ok(checkDayMenu([{ itemId: 'a', price: 4500 }, { itemId: 'c', price: 500 }], I) === null, 'menu du jour correct accepté');

// sellable
const d = dm('2026-12-10', [['a', 4500], ['b', 4000], ['c', 500], ['d', 500], ['e', 1000]]);
const s = sellable('2026-12-10', d, I, T);
ok(s.length === 2 && s[0].type.id === 't1' && s[1].type.id === 't2', 'groupé par type actif, dans l’ordre des types');
ok(s[0].items.map((x) => x.item.id).join() === 'b,a', 'menus triés dans l’ordre choisi');
ok(s[0].items.find((x) => x.item.id === 'a')!.price === 4500, 'le prix du jour remplace le prix habituel');
ok(!s[1].items.some((x) => x.item.id === 'd'), 'menu désactivé non vendable');
ok(!s.some((g) => g.type.id === 't3'), 'type désactivé non vendable');
ok(sellable('2026-12-10', undefined, I, T).length === 0, 'pas de menu du jour : rien à vendre');

// previousDayMenu
const all = [dm('2026-12-01', [['a', 4000]]), dm('2026-12-08', [['b', 4000]]), dm('2026-12-09', []), dm('2026-12-12', [['c', 500]])];
ok(previousDayMenu('2026-12-10', all)?.date === '2026-12-08', 'reprend le dernier menu non vide avant la date');
ok(previousDayMenu('2026-12-01', all) === undefined, 'rien avant le premier menu');

console.log(fail ? `\n${fail} échec(s)` : '\nMenus : tout est OK');
process.exit(fail ? 1 : 0); // la base locale garde des écouteurs ouverts : on sort explicitement
