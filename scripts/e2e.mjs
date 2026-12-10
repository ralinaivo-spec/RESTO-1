// Tests de bout en bout : pilote RESTO-1 dans un vrai navigateur (Chromium) comme le ferait un utilisateur.
// Prérequis : npm run build. Lancer : npm run test:e2e   (captures d'écran : SHOTS=dossier npm run test:e2e)
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const CHROME = process.env.CHROME || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const root = new URL('..', import.meta.url).pathname;
const dist = join(root, 'dist');
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// Petit serveur local pour dist/ (localhost : le service worker y est autorisé).
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  try { const body = readFileSync(join(dist, p)); res.writeHead(200, { 'content-type': types[p.slice(p.lastIndexOf('.'))] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end('404'); }
});
await new Promise((r) => server.listen(5174, r));
const URL_ = 'http://localhost:5174/';

let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const N = (t) => t.replace(/[  ]/g, ' ');
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, name + '.png'), timeout: 15000 }).catch((e) => console.log('(capture ' + name + ' impossible : ' + e.message.split('\n')[0] + ')')); };
const profile = mkdtempSync(join(tmpdir(), 'resto1-e2e-'));
const open = async (viewport = { width: 1280, height: 860 }) => {
  const ctx = await chromium.launchPersistentContext(profile, { executablePath: CHROME, viewport, timezoneId: 'Indian/Antananarivo', locale: 'fr-FR' });
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  p.on('pageerror', (e) => { console.log('ERREUR PAGE', e.message); fail++; });
  if (process.env.DEBUG) p.on('console', (m) => console.log('console', m.type(), m.text().slice(0, 300)));
  return { ctx, p };
};
const text = async (p) => N(await p.locator('body').innerText());

try {
  // ---------- 1. Premier lancement ----------
  let { ctx, p } = await open();
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bienvenue dans RESTO-1' }).waitFor();
  ok(true, 'premier lancement : l’assistant s’affiche (aucun compte par défaut)');
  await shot(p, '01-bienvenue');
  await p.getByRole('button', { name: 'Commencer' }).click();
  await p.getByLabel('Nom du restaurant').fill('Chez Fara');
  await p.getByRole('button', { name: 'Continuer' }).click();
  await p.getByLabel('Votre nom').fill('Rado Rakoto');
  await p.getByLabel("Nom d'utilisateur").fill('patron');
  await p.getByLabel('Mot de passe', { exact: true }).fill('abc');
  ok((await text(p)).includes('Au moins 8 caractères'), 'mot de passe trop court refusé');
  await p.getByLabel('Mot de passe', { exact: true }).fill('Fara2026!');
  await p.getByLabel('Confirmez le mot de passe').fill('Fara2026!');
  await shot(p, '02-super-admin');
  await p.getByRole('button', { name: 'Créer le compte' }).click();
  const codeEl = p.getByTestId('recovery-code');
  await codeEl.waitFor();
  const code1 = (await codeEl.innerText()).trim();
  ok(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code1), 'code de récupération affiché (16 caractères)');
  ok(await p.getByRole('button', { name: 'Terminer' }).isDisabled(), '« Terminer » bloqué tant que le code n’est pas noté');
  await shot(p, '03-code-recuperation');
  await p.getByLabel("J'ai noté ce code en lieu sûr").check();
  await p.getByRole('button', { name: 'Terminer' }).click();
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok((await text(p)).includes('Super Administrateur'), 'connecté en Super Administrateur');
  const users = await p.evaluate(() => window.__resto1.all('users'));
  ok(users.length === 1 && !JSON.stringify(users).includes('Fara2026!') && !JSON.stringify(users).includes(code1.replace(/-/g, '')), 'mot de passe et code jamais stockés en clair');
  await shot(p, '04-accueil');

  // ---------- 2. Paramètres de l'entreprise ----------
  await p.goto(URL_ + '#/parametres');
  await p.getByLabel('Adresse').fill('Analakely, Antananarivo');
  await p.getByLabel('Téléphone').fill('034 12 345 67');
  await p.getByLabel('NIF (facultatif)').fill('1234567');
  await p.locator('input[type=file]').setInputFiles(join(root, 'public/icons/icon-192.png'));
  await p.locator('.logo-thumb[src^="data:image"]').waitFor();
  ok(true, 'logo chargé et réduit');
  await p.getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Tout est enregistré').waitFor();
  await shot(p, '05-parametres-entreprise');
  await p.getByRole('tab', { name: 'Apparence' }).click();
  await p.getByRole('radio', { name: 'Océan' }).click();
  await p.getByRole('radio', { name: 'Sombre' }).click();
  ok(await p.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 3000 }).then(() => true, () => false), 'thème sombre appliqué tout de suite');
  await p.getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Tout est enregistré').waitFor();
  ok(await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand').trim().length > 0), 'couleur principale appliquée');
  await shot(p, '06-apparence-sombre');
  await p.getByRole('radio', { name: 'Clair' }).click();
  await p.getByRole('tab', { name: 'Ticket et impression' }).click();
  await p.getByRole('radio', { name: '80 mm' }).click();
  await p.getByLabel('Message de remerciement').fill('Misaotra betsaka !');
  await p.getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Tout est enregistré').waitFor();
  const tk = N(await p.locator('.tk').innerText());
  ok(tk.includes('Chez Fara') && tk.includes('ESPÈCES') && tk.includes('Misaotra betsaka !') && tk.includes('Analakely'), 'aperçu du ticket : nom, adresse, paiement en espèces, remerciement');
  ok(tk.includes('TOTAL') && tk.includes('12 000 Ar'), 'aperçu du ticket : total calculé (2×4 000 + 4×500 + 2 000 = 12 000 Ar)');
  ok(await p.locator('.tk-80').count() === 1, 'largeur 80 mm appliquée');
  await shot(p, '07-ticket');
  await p.getByRole('tab', { name: 'Sécurité' }).click();
  await p.getByRole('radio', { name: '5 min', exact: true }).click();
  await p.getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Tout est enregistré').waitFor();

  // ---------- 3. Arrêt brutal puis redémarrage : tout est conservé ----------
  await ctx.close();
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  const comp = await p.evaluate(() => window.__resto1.get('settings', 'company'));
  ok(comp.name === 'Chez Fara' && comp.phone === '034 12 345 67' && comp.brandColor === '#1D5FA8' && comp.ticket.paper === 80 && comp.autoLockMinutes === 5 && comp.logo?.startsWith('data:image'), 'après fermeture du navigateur : paramètres et session conservés');
  ok(await p.evaluate(() => window.__resto1.outboxCount()) > 0, 'modifications notées pour la future synchronisation');

  // ---------- 4. Hors connexion ----------
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload(); await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await ctx.setOffline(true);
  await p.reload();
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok((await text(p)).includes('Hors ligne'), 'sans Internet : l’application s’ouvre et l’indique');
  await shot(p, '08-hors-ligne');
  await ctx.setOffline(false);

  // ---------- 5. Verrouillage après inactivité ----------
  await p.evaluate(() => window.__resto1.setMeta('lastActivity', Date.now() - 6 * 60000));
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await p.getByText('Écran verrouillé après inactivité').waitFor();
  ok(true, 'écran verrouillé après 5 min d’inactivité');
  await shot(p, '09-verrouille');
  await p.getByLabel('Mot de passe', { exact: true }).fill('Fara2026!');
  await p.getByRole('button', { name: 'Déverrouiller' }).click();
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok(true, 'déverrouillage avec le mot de passe');

  // ---------- 6. Connexion, erreurs et blocage ----------
  await p.goto(URL_ + '#/compte');
  await p.getByRole('button', { name: 'Se déconnecter' }).click();
  await p.getByRole('button', { name: 'Se connecter' }).waitFor();
  await shot(p, '10-connexion');
  await p.getByLabel("Nom d'utilisateur").fill('patron');
  await p.getByLabel('Mot de passe', { exact: true }).fill('mauvais1');
  await p.getByRole('button', { name: 'Se connecter' }).click();
  await p.getByText('4 essais restants').waitFor();
  ok(true, 'mauvais mot de passe : refusé, essais restants affichés');
  for (let i = 0; i < 4; i++) { await p.getByRole('button', { name: 'Se connecter' }).click(); await p.waitForTimeout(400); }
  await p.getByLabel('Mot de passe', { exact: true }).fill('Fara2026!');
  await p.getByRole('button', { name: 'Se connecter' }).click();
  await p.getByText("Trop d'essais").first().waitFor();
  ok(true, 'après 5 essais : bloqué même avec le bon mot de passe');
  const logs = await p.evaluate(() => window.__resto1.all('logins'));
  ok(logs.filter((l) => !l.ok).length >= 5 && logs.some((l) => l.ok), 'journal des connexions : réussites et échecs notés');
  await p.evaluate(() => window.__resto1.setMeta('fails:patron', null)); // fin du blocage pour la suite du test

  // ---------- 7. Mot de passe oublié avec le code de récupération ----------
  await p.getByRole('button', { name: 'Mot de passe oublié ?' }).click();
  await p.getByLabel("Nom d'utilisateur").fill('patron');
  await p.getByLabel('Code de récupération').fill('AAAA-BBBB-CCCC-DDDD');
  await p.getByLabel('Nouveau mot de passe', { exact: true }).fill('Nouveau2026');
  await p.getByLabel('Confirmez le nouveau mot de passe').fill('Nouveau2026');
  await p.getByRole('button', { name: 'Remplacer le mot de passe' }).click();
  await p.getByText('code de récupération incorrect').waitFor();
  ok(true, 'mauvais code de récupération refusé');
  await p.getByLabel('Code de récupération').fill(code1.toLowerCase());
  await p.getByRole('button', { name: 'Remplacer le mot de passe' }).click();
  await p.getByTestId('recovery-code').waitFor();
  const code2 = (await p.getByTestId('recovery-code').innerText()).trim();
  ok(code2 !== code1, 'un nouveau code remplace l’ancien après usage');
  await p.getByLabel("J'ai noté ce code en lieu sûr").check();
  await p.getByRole('button', { name: 'Terminer' }).click();
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok(true, 'mot de passe remplacé, connecté');

  // ---------- 8. Vendeuse : pas d'accès aux paramètres, mot de passe provisoire à changer ----------
  await p.evaluate(async () => {
    const t = window.__resto1;
    await t.save('users', { id: 'u-vendeuse', username: 'soa', fullName: 'Soa Vendeuse', roleId: 'role-vendeur', active: true, passwordHash: await t.hashSecret('Provisoire1'), mustChangePassword: true });
  });
  await p.goto(URL_ + '#/compte');
  await p.getByRole('button', { name: 'Se déconnecter' }).click();
  await p.getByLabel("Nom d'utilisateur").fill('soa');
  await p.getByLabel('Mot de passe', { exact: true }).fill('Provisoire1');
  await p.getByRole('button', { name: 'Se connecter' }).click();
  await p.getByText('Nouveau mot de passe obligatoire').waitFor();
  ok(true, 'mot de passe provisoire : changement imposé à la connexion');
  await p.getByLabel('Mot de passe actuel').fill('Provisoire1');
  await p.getByLabel('Nouveau mot de passe', { exact: true }).fill('Vary-2026x');
  await p.getByLabel('Confirmez le nouveau mot de passe').fill('Vary-2026x');
  await p.getByRole('button', { name: 'Enregistrer mon mot de passe' }).click();
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  ok(!(await text(p)).includes('Paramètres'), 'vendeuse : le menu « Paramètres » n’apparaît pas');
  await p.goto(URL_ + '#/parametres');
  ok(!(await text(p)).includes('Ticket et impression'), 'vendeuse : l’adresse des paramètres ne les ouvre pas');
  await ctx.close();

  // ---------- 9. Téléphone (écran étroit) ----------
  ({ ctx, p } = await open({ width: 390, height: 844 }));
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  ok(await p.locator('.bottomnav').isVisible(), 'téléphone : menu en bas de l’écran');
  await shot(p, '11-telephone-accueil');
  await ctx.close();
} catch (e) {
  console.log('FAIL ' + (e?.message ?? e)); fail++;
} finally {
  server.close();
}
console.log(fail ? `\n✗ ${fail} échec(s)` : '\n✓ Tous les tests de bout en bout passent');
process.exit(fail ? 1 : 0);
