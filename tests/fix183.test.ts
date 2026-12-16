// 1.8.3 : clôture du 15/12 faite avant la 1.7.9 avec le fonds de caisse repris de la veille (327 900 Ar).
declare const process: { exit(code?: number): never };
import { carriedOpenings, daySummary, weekDays, weekReconcile, weekSummary } from '../src/lib/cash';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const b = { createdAt: '', updatedAt: '' };
const S = (id: string, date: string, total: number) => ({ ...b, id, kind: 'sale', number: 'T-' + id, date, at: date + 'T09:00:00Z', lines: [{ itemId: 'h', typeId: 't', name: 'Henakisoa ritra', typeName: 'Plats', qty: 1, unitPrice: total, total }], total, payState: 'paid', paidDate: date, paidAt: date + 'T09:05:00Z' });
const E = (id: string, date: string, total: number) => ({ ...b, id, flow: 'expense', date, time: '08:00', at: date + 'T05:00:00Z', categoryId: 'c', categoryName: 'Viande', description: '', qty: 1, unit: '', unitPrice: total, total, imputation: 'day', paidBy: 'cash', byId: 'ger' });
const cl14 = { ...b, id: 'cl-2026-12-14', date: '2026-12-14', status: 'closed', opening: 0, counted: 327900, theoretical: 327900, gap: 0, note: '', closedAt: '2026-12-14T19:12:00Z', closedByName: 'Rojo Caroline', history: [] };
const cl15 = { ...b, id: 'cl-2026-12-15', date: '2026-12-15', status: 'closed', opening: 327900, counted: 170800, theoretical: 498700, gap: -327900, note: 'Écart t@ vente le 14/12/26', closedAt: '2026-12-15T17:18:00Z', closedByName: 'Rojo Caroline', history: [{ at: '', action: 'close', detail: '' }] };
const base: any = { sales: [S('a', '2026-12-14', 454200), S('b', '2026-12-15', 376900), S('c', '2026-12-16', 292900)], expenses: [E('e1', '2026-12-14', 126300), E('e2', '2026-12-15', 206100)], payouts: [], contributions: [], closings: [cl14, cl15] };
// Avant correction
const before = weekDays('2026-12-14', base, '2026-12-16');
ok(daySummary('2026-12-15', base).theoretical === 498700 && before[1].gap === -327900, 'avant : 15/12 solde théorique 498 700 Ar, écart −327 900 Ar (fonds de la veille repris)');
ok(before[1].handed === 170800 && before[0].handed === 327900, 'règle 1.8.3 : « Remis à l’Administrateur » = argent compté (327 900 le 14/12, 170 800 le 15/12), jamais négatif');
// Détection
const found = carriedOpenings(base.closings);
ok(found.length === 1 && found[0].closing.date === '2026-12-15' && found[0].prev.date === '2026-12-14', 'détection : seule la clôture du 15/12 a un fonds repris de la veille');
ok(carriedOpenings([cl14, { ...cl15, history: [{ at: '', action: 'opening', detail: 'saisi' }] } as any]).length === 0, 'fonds saisi à la main (« monnaie laissée ») : pas touché');
ok(carriedOpenings([cl14, { ...cl15, opening: 10000 } as any]).length === 0, 'fonds différent de l’argent compté la veille : pas touché');
// Après correction (fonds 0 ; argent compté et remarque inchangés)
const fixed: any = { ...base, closings: [cl14, { ...cl15, opening: 0 }] };
const days = weekDays('2026-12-14', fixed, '2026-12-16');
const w = weekSummary('2026-12-14', fixed);
ok(days[1].theoretical === 170800 && days[1].counted === 170800 && days[1].gap === 0 && days[1].handed === 170800 && days[1].note === 'Écart t@ vente le 14/12/26', 'après : 15/12 solde théorique 170 800, compté 170 800, écart 0, remis 170 800 ; remarque gardée');
ok(w.handed === 498700 && days.reduce((t, x) => t + (x.handed ?? 0), 0) === w.handed && w.gaps === 0 && w.handedAdjust === 0, 'semaine : remis = 327 900 + 170 800 = 498 700 Ar (somme des jours), écart semaine 0');
ok(w.due === 498700 + 292900 && w.pending === 292900, 'À verser recalculé : 498 700 remis + 292 900 du mercredi pas encore clôturé');
const reco = weekReconcile('2026-12-14', fixed, w);
ok(!reco.lines.some((l) => l.key === 'gaps'), 'rapprochement : plus de ligne « écarts de caisse »');
ok(carriedOpenings(fixed.closings).length === 0, 'une fois corrigée, la clôture n’est plus détectée (correction faite une seule fois)');
console.log(fail ? `\n${fail} échec(s)` : '\nCorrection 1.8.3 : tout est OK');
process.exit(fail ? 1 : 0);
