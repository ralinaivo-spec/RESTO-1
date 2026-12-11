// Notifications du restaurant et nouveautés des versions (sans navigateur).
declare const process: { exit(code?: number): never };
import { computeNotifications } from '../src/lib/notify';
import { newer, newsSince } from '../src/lib/changelog';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

const base = { today: '2026-12-11', hour: 9, allowed: () => true, sales: [] as any[], expenses: [] as any[], closings: [] as any[], payouts: [] as any[], dayMenus: [] as any[], conflicts: [] as any[], lastFile: '2026-12-10T10:00:00Z', lastCloud: null, now: Date.parse('2026-12-11T09:00:00Z') };
const sale = (date: string, total = 5000): any => ({ id: 's' + date, date, total, kind: 'sale', lines: [] });
const ids = (l: { id: string }[]) => l.map((n) => n.id.split(':')[0]);

let n = computeNotifications({ ...base, dayMenus: [{ id: 'dm', date: '2026-12-11', lines: [{ itemId: 'a', price: 1 }] }] as any });
ok(n.length === 0, 'rien à signaler : aucune notification');
n = computeNotifications(base);
ok(ids(n).join() === 'menu', 'menu du jour absent : notification « Menu du jour »');
n = computeNotifications({ ...base, sales: [sale('2026-12-10'), sale('2026-12-09')], closings: [{ id: 'c', date: '2026-12-09', status: 'closed' }] as any });
const cl = n.find((x) => x.id.startsWith('cloture'));
ok(!!cl && cl.level === 'urgent' && cl.title.startsWith('1 journée'), 'journée d’hier avec ventes non clôturée : urgente ; journée clôturée ignorée');
ok(n[0].id.startsWith('cloture'), 'les urgentes passent en premier');
n = computeNotifications({ ...base, sales: [sale('2026-12-02', 20000)], closings: [{ id: 'c', date: '2026-12-02', status: 'closed' }] as any, payouts: [{ id: 'p', date: '2026-12-06', amount: 15000 }] as any });
const v = n.find((x) => x.id.startsWith('versement'));
ok(!!v && /reste 5\s000 Ar/.test(v.text ?? ''), `semaine terminée versée en partie : reste 5 000 Ar (${v?.text})`);
n = computeNotifications({ ...base, sales: [sale('2026-12-02', 20000)], closings: [{ id: 'c', date: '2026-12-02', status: 'closed' }] as any, payouts: [{ id: 'p', date: '2026-12-06', amount: 20000 }] as any });
ok(!n.some((x) => x.id.startsWith('versement')), 'semaine entièrement versée : pas de notification');
n = computeNotifications({ ...base, lastFile: '2026-11-01T10:00:00Z' });
ok(n.some((x) => x.id === 'sauvegarde'), 'pas de sauvegarde depuis plus de 7 jours : information');
n = computeNotifications({ ...base, allowed: () => false, sales: [sale('2026-12-10')], lastFile: null });
ok(n.length === 0, 'sans les droits correspondants : aucune notification');
n = computeNotifications({ ...base, conflicts: [{ resolved: false }, { resolved: true }] });
ok(n.some((x) => x.title.startsWith('1 conflit')), 'conflits de synchronisation non vérifiés comptés');

n = computeNotifications({ ...base, audits: [{ id: 'a1', at: '2026-12-10T10:00:00Z', action: 'sale.cancel', userName: 'Soa', review: 'todo' }, { id: 'a2', at: '2026-12-10T11:00:00Z', action: 'backup.restore', review: 'ok' }] });
ok(n.some((x) => x.title === '1 action(s) importante(s) à vérifier' && x.level === 'urgent' && (x.text ?? '').includes('Annulation de vente')), 'actions importantes non vérifiées : notification urgente');

ok(newer('1.3.0', '1.2.6') && !newer('1.2.6', '1.3.0') && !newer('1.3.0', '1.3.0') && newer('1.10.0', '1.9.9'), 'comparaison des versions');
ok(newsSince('1.2.6', '1.3.0').length >= 3 && newsSince('1.3.0', '1.3.0').length === 0, 'nouveautés depuis la version précédente seulement');

n = computeNotifications({ ...base, dayMenus: [{ id: 'dm', date: '2026-12-11', lines: [{ itemId: 'a', price: 1 }] }] as any, closings: [{ id: 'cl', date: '2026-12-09', status: 'closed', gap: -2000 }, { id: 'c2', date: '2026-12-08', status: 'closed', gap: 0 }] as any });
ok(n.some((x) => x.id.startsWith('ecart:') && x.text!.replace(/[\s\u202f\u00a0]/g, '').includes('2000') && x.title.startsWith('1 écart')), 'écart de caisse à la clôture : signalé (une seule journée, montant)');

process.exit(fail ? 1 : 0);
