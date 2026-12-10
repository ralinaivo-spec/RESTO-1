// Montants, quantités et saisie des nombres.
declare const process: { exit(code?: number): never };
import { groupDigits, lineTotal, money, parseNumber, ymd } from '../src/lib/format';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const N = (s: string) => s.replace(/[  ]/g, ' ');

ok(N(groupDigits(1250000)) === '1 250 000', 'milliers séparés : 1 250 000');
ok(N(groupDigits(500)) === '500', 'petit nombre sans séparateur');
ok(N(groupDigits(-20000)) === '−20 000', 'nombre négatif');
ok(N(money(100000)) === '100 000 Ar', 'montant avec Ar');
ok(lineTotal(5, 20000) === 100000, 'Henakisoa : 5 kg × 20 000 Ar = 100 000 Ar');
ok(lineTotal(5.5, 20000) === 110000, '5,5 kg × 20 000 Ar = 110 000 Ar');
ok(lineTotal(0.1, 3) === 0 && lineTotal(0.3, 10) === 3, 'pas d’erreur de virgule flottante');
ok(lineTotal(3, 1333) === 3999, 'entiers exacts');
ok(parseNumber('20 000') === 20000, 'saisie « 20 000 »');
ok(parseNumber('20.000') === 20000, 'saisie « 20.000 » (séparateur de milliers)');
ok(parseNumber('5,5') === 5.5, 'saisie « 5,5 »');
ok(parseNumber('abc') === null && parseNumber('') === null, 'saisie invalide refusée');
ok(ymd(new Date(2026, 11, 10, 1, 30)) === '2026-12-10', 'date locale (pas UTC) à 1 h 30 du matin');
process.exit(fail ? 1 : 0);
