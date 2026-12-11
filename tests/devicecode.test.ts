// Lettre de l'appareil devant les numéros de ticket (1.6.2) : T-245 tablette, P-245 téléphone, jamais deux tickets identiques.
declare const process: { exit(code?: number): never };
import { checkDeviceCode, findByNumber, guessDeviceLetter, nextTicketNumber, prefixOf, proposeDeviceCode, shortNumber, usedDeviceCodes, type Sale } from '../src/lib/sales';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const S = (id: string, number: string, device: string, at = '2026-12-11T09:00:00Z', x: Partial<Sale> = {}): Sale =>
  ({ id, kind: 'sale', number, date: at.slice(0, 10), at, total: 1000, lines: [], createdAt: '', updatedAt: '', device, ...x } as Sale);

// Lettre proposée
ok(guessDeviceLetter('Tablette salle') === 'T' && guessDeviceLetter('Téléphone serveur') === 'P' && guessDeviceLetter('Caisse comptoir') === 'C', 'lettre devinée par le nom : Tablette T, Téléphone P, Caisse C');
ok(guessDeviceLetter('', 'Mozilla/5.0 (Linux; Android 14; SM-X200) Safari') === 'T' && guessDeviceLetter('', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', 390) === 'P' && guessDeviceLetter('', 'Mozilla/5.0 (Windows NT 10.0)') === 'C', 'sans nom : tablette T, téléphone P, ordinateur C');
ok(proposeDeviceCode('Tablette', new Set()) === 'T', 'proposée : T si libre');
ok(proposeDeviceCode('Tablette 2', new Set(['T'])) === 'A', 'T déjà pris : une autre lettre libre (A)');
const full = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''));
ok(proposeDeviceCode('Tablette', full) === 'T2', 'toutes les lettres prises : T2');
ok([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'T2', 'C9'].every((c) => checkDeviceCode(c) === null), 'toutes les propositions sont valides');

// Lettres prises par les autres appareils (cloud + tickets déjà synchronisés)
const devices = [{ id: 'tab', name: 'Tablette', code: 'T' }, { id: 'tel', name: 'Téléphone' }, { id: 'moi', name: 'Moi', code: 'C' }];
const sales = [S('1', 'P-000003', 'tel'), S('2', 'C-000001', 'moi'), S('3', 'CK7-000010', 'moi')];
const used = usedDeviceCodes('moi', devices, sales);
ok(used.get('T') === 'Tablette' && used.get('P') === 'Téléphone' && !used.has('C') && !used.has('CK7'), 'lettres des autres : T (cloud), P (vue sur ses tickets) ; les miennes ne comptent pas');
ok(proposeDeviceCode('Téléphone 2', used) === 'A' && proposeDeviceCode('Tablette 2', used) === 'A', 'nouvel appareil : jamais T ni P déjà pris');

// Numérotation : préfixe par lettre, les anciens tickets ne sont pas renumérotés
const old = S('9', 'CK7-000041', 'moi');
const n1 = nextTicketNumber('T', 0, [old]);
ok(n1.number === 'T-000001', 'nouvelle lettre : T-000001 (l’ancien CK7-000041 reste tel quel)');
ok(nextTicketNumber('T', 0, [old, S('8', 'T-000244', 'tab')]).number === 'T-000245', 'jamais réutilisé : suit le plus grand T connu');
ok(nextTicketNumber('P', 12, [S('8', 'T-000244', 'tab')]).number === 'P-000013', 'chaque lettre a son compteur');

// Numéro court imprimé
ok(shortNumber('T-000245') === 'T-245' && shortNumber('C2-000007') === 'C2-7' && shortNumber('CK7-000041') === 'CK7-41', 'numéro court : T-245, C2-7, CK7-41');
ok(prefixOf('T-000245') === 'T' && prefixOf('245') === '', 'préfixe du numéro');

// Recherche
const t245 = S('t', 'T-000245', 'tab', '2026-12-11T10:00:00Z', { payState: 'unpaid' });
const p245 = S('p', 'P-000245', 'tel', '2026-12-11T10:05:00Z', { payState: 'unpaid' });
const c245 = S('c', 'C2-000245', 'pc', '2026-12-11T08:00:00Z');
const c1245 = S('d', 'C-001245', 'pc2', '2026-12-11T08:00:00Z');
const pool = [t245, p245, c245, c1245, S('q', 'T-000024', 'tab')];
const one = (q: string, id: string) => { const f = findByNumber(pool, q); return f.length === 1 && f[0].id === id; };
ok(['T245', 't-245', 'T 245', 'T-245', 't245', 'T-000245', ' t - 245 ', 'T0245'].every((q) => one(q, 't')), 'T245, t-245, T 245, T-245, T-000245 : la vente de la tablette, directement');
ok(one('P245', 'p') && one('p-245', 'p'), 'P245 : la vente du téléphone');
ok(one('C2-245', 'c') && one('C-1245', 'd'), 'tiret tapé : préfixe exact (C2-245 ≠ C-1245)');
const both = findByNumber(pool, 'C2245').map((x) => x.id).sort().join(',');
ok(both === 'c', 'C2245 sans tiret : C2-245 (C-2245 n’existe pas)');
const all245 = findByNumber(pool, '245');
ok(all245.length === 3 && all245[0].id === 'p', '« 245 » seul : les 3 ventes n° 245 (plus récente d’abord) pour choisir');
ok(findByNumber(pool, 'X245').length === 0 && findByNumber(pool, 'T-24-5').length === 0 && findByNumber(pool, 'T').length === 0, 'lettre inconnue ou texte invalide : rien');
ok(one('T24', 'q') && findByNumber(pool, 'T2').length === 0, 'T24 ≠ T245');
process.exit(fail ? 1 : 0);
