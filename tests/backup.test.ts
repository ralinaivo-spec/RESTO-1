// Sauvegardes : comptage, phrase de confirmation, vérification du fichier (sans navigateur).
declare const process: { exit(code?: number): never };
import { APP_ID, countsOf, phraseOk, PHRASES, readBackup } from '../src/lib/backup';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

const r = (id: string, extra = {}) => ({ id, createdAt: '', updatedAt: '', ...extra });
const data = { sales: [r('s1'), r('s2'), r('s3', { deleted: true })], expenses: [r('e1')], users: [r('u1')], audit: [r('a1')], inconnue: [r('x')] } as any;
const c = countsOf(data);
ok(c.sales === 2 && c.expenses === 1 && c.users === 1, 'comptage : les fiches effacées ne comptent pas');
ok(c.total === 5, 'comptage : total des tables du logiciel seulement (' + c.total + ')');

ok(phraseOk('tout effacer', PHRASES.all) && phraseOk('  TOUT   EFFACER ', PHRASES.all), 'phrase : majuscules et espaces tolérés');
ok(phraseOk('effacer les operations', PHRASES.operations), 'phrase : accents tolérés');
ok(!phraseOk('TOUT', PHRASES.all) && !phraseOk('', PHRASES.restore) && !phraseOk('EFFACER LES OPÉRATIONS', PHRASES.all), 'phrase incomplète ou autre phrase refusée');

const sha = async (t: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const payload = { sales: [r('s1', { total: 5000 })], users: [r('u1')] };
const file = { app: APP_ID, format: 1, createdAt: '2026-12-10T10:00:00Z', createdBy: 'Rado', company: 'Chez Fara', counts: countsOf(payload), sha256: await sha(JSON.stringify(payload)), payload };
ok((await readBackup(JSON.stringify(file))).payload.sales[0].id === 's1', 'fichier intact : accepté');
const err = async (txt: string) => { try { await readBackup(txt); return ''; } catch (e: any) { return e.message; } };
const bad = JSON.parse(JSON.stringify(file)); bad.payload.sales[0].total = 1;
ok((await err(JSON.stringify(bad))).includes('abîmé ou a été modifié'), 'fichier modifié (montant changé) : refusé');
ok((await err(JSON.stringify(file).slice(0, 200))).includes('illisible'), 'fichier coupé : refusé');
ok((await err(JSON.stringify({ ...file, app: 'TSENA' }))).includes('pas une sauvegarde RESTO-1'), 'sauvegarde d’un autre logiciel : refusée');

console.log(fail ? `✗ ${fail} échec(s)` : '✓ sauvegardes');
process.exit(fail ? 1 : 0);
