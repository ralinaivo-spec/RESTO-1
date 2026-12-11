// Vérification des données (sans navigateur).
declare const process: { exit(code?: number): never };
import { findIssues } from '../src/lib/dataCheck';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const line = (qty: number, unitPrice: number) => ({ itemId: 'i', typeId: 't', name: 'Henakisoa', typeName: 'Plat', qty, unitPrice, total: qty * unitPrice });
const sale = (id: string, number: string, lines: any[], total: number, extra: any = {}): any => ({ id, number, kind: 'sale', date: '2026-12-11', at: '', lines, total, ...extra });

ok(findIssues({ sales: [sale('a', 'C1-1', [line(2, 4000)], 8000)], expenses: [], payouts: [] }).length === 0, 'vente cohérente : aucun point');
let r = findIssues({ sales: [sale('a', 'C1-1', [line(2, 4000)], 9000)], expenses: [], payouts: [] });
ok(r.length === 1 && r[0].level === 'error' && r[0].detail.includes('somme des lignes'), 'total différent de la somme des lignes : signalé');
r = findIssues({ sales: [sale('a', 'C1-1', [line(1, 500)], 500), sale('b', 'C1-1', [line(1, 500)], 500)], expenses: [], payouts: [] });
ok(r.some((x) => x.detail.includes('utilisé 2 fois')), 'numéro de vente en double : signalé');
r = findIssues({ sales: [sale('c', 'C1-2', [line(-1, 500)], -500, { kind: 'cancel', cancelOf: 'absente' })], expenses: [], payouts: [] });
ok(r.some((x) => x.detail.includes('introuvable')), 'annulation sans sa vente : signalée');
r = findIssues({ sales: [], expenses: [{ id: 'e', date: '2026-12-11', description: 'Riz', categoryName: 'Riz', qty: 2, unitPrice: 1000, total: 3000 } as any], payouts: [{ id: 'p', date: '2026-12-11', amount: 0 } as any] });
ok(r.some((x) => x.detail.includes('2 × 1') ) && r.some((x) => x.what.startsWith('Versement')), 'dépense mal calculée et versement à 0 : signalés');
process.exit(fail ? 1 : 0);
