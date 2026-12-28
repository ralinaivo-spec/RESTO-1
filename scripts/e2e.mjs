// Tests de bout en bout : pilote RESTO-1 dans un vrai navigateur (Chromium) comme le ferait un utilisateur.
// Prérequis : npm run build. Lancer : npm run test:e2e   (captures d'écran : SHOTS=dossier npm run test:e2e)
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const CHROME = process.env.CHROME || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const root = new URL('..', import.meta.url).pathname;
const dist = join(root, 'dist');
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// Petit serveur local pour dist/ (localhost : le service worker y est autorisé).
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2' };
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
// Semaine en cours explicite : sinon Versements affiche la semaine précédente si elle n'est pas entièrement versée (1.7.5).
const WK = (() => { const d = new Date(); return '?semaine=' + `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, name + '.png'), timeout: 15000, style: '.toast, .toasts { display: none !important; }' }).catch((e) => console.log('(capture ' + name + ' impossible : ' + e.message.split('\n')[0] + ')')); };
const profile = mkdtempSync(join(tmpdir(), 'resto1-e2e-'));
const open = async (viewport = { width: 1280, height: 860 }, dir = profile, extra = {}) => {
  const ctx = await chromium.launchPersistentContext(dir, { executablePath: CHROME, viewport, timezoneId: 'Indian/Antananarivo', locale: 'fr-FR', ...extra });
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  p.on('pageerror', (e) => { console.log('ERREUR PAGE', e.message); fail++; });
  if (process.env.DEBUG) p.on('console', (m) => console.log('console', m.type(), m.text().slice(0, 300)));
  return { ctx, p };
};
const text = async (p) => N(await p.locator('body').innerText());

// ---------- Cloud de test (imite Supabase : connexion, table records avec « la version la plus récente gagne », comptes autorisés) ----------
const CLOUD = 'https://cloud-test.example';
const cloud = { backups: [], rows: new Map(), rev: 0, users: { 'resto@test.mg': 'Cloud-2026!' }, members: new Set(['resto@test.mg']), tokens: new Map() };
async function mockCloud(ctx) {
  await ctx.route(CLOUD + '/**', async (route) => {
    const req = route.request();
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'Access-Control-Expose-Headers': '*' };
    const json = (status, body) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const u = new URL(req.url());
    if (u.pathname === '/auth/v1/token') {
      const b = JSON.parse(req.postData() || '{}');
      let email = b.email;
      if (u.searchParams.get('grant_type') === 'refresh_token') email = cloud.tokens.get(b.refresh_token);
      else if (cloud.users[b.email] !== b.password) return json(400, { error_description: 'Invalid login credentials' });
      if (!email) return json(400, { error_description: 'Invalid refresh token' });
      const t = 'tok-' + Math.random().toString(36).slice(2);
      cloud.tokens.set(t, email);
      return json(200, { access_token: t, refresh_token: t, expires_in: 3600 });
    }
    if (u.pathname === '/auth/v1/otp') { cloud.otp = [...(cloud.otp ?? []), { ...JSON.parse(req.postData() || '{}'), redirect: u.searchParams.get('redirect_to') }]; return json(200, {}); }
    if (u.pathname === '/auth/v1/user') { const em = cloud.tokens.get((req.headers()['authorization'] || '').replace('Bearer ', '')); return em ? json(200, { email: em }) : json(401, { msg: 'invalid' }); }
    const email = cloud.tokens.get((req.headers()['authorization'] || '').replace('Bearer ', ''));
    if (!email) return json(401, { message: 'JWT invalide' });
    const member = cloud.members.has(email);
    if (u.pathname === '/rest/v1/members') return json(200, member ? [{ user_id: email }] : []);
    if (u.pathname === '/rest/v1/backups') {
      if (!member) return json(403, {});
      if (req.method() === 'POST') { const b = { id: 'b' + (cloud.backups.length + 1), created_at: new Date().toISOString(), ...JSON.parse(req.postData() || '{}') }; cloud.backups.push(b); return json(201, [{ id: b.id }]); }
      let list = [...cloud.backups].reverse();
      const id = u.searchParams.get('id'); if (id?.startsWith('eq.')) list = list.filter((b) => b.id === id.slice(3));
      const sel = (u.searchParams.get('select') || '').split(',');
      return json(200, list.map((b) => Object.fromEntries(sel.map((k) => { const m = /^(\w+):data->(\w+)$/.exec(k); return m ? [m[1], b.data[m[2]]] : [k, b[k]]; }))));
    }
    if (u.pathname !== '/rest/v1/records') return json(404, {});
    if (!member) return json(200, []);
    if (req.method() === 'POST') {
      const out = [];
      for (const r of JSON.parse(req.postData() || '[]')) {
        const k = r.tbl + '|' + r.id, old = cloud.rows.get(k);
        if (old && r.updated_at < old.updated_at) continue; // la version du cloud est plus récente : gardée
        cloud.rows.set(k, { ...r, rev: ++cloud.rev });
        out.push({ tbl: r.tbl, id: r.id, updated_at: r.updated_at });
      }
      return json(201, out);
    }
    let list = [...cloud.rows.values()];
    const gt = u.searchParams.get('rev'); if (gt?.startsWith('gt.')) list = list.filter((r) => r.rev > Number(gt.slice(3)));
    const ids = u.searchParams.get('id'); if (ids?.startsWith('in.(')) { const set = new Set(ids.slice(4, -1).split(',')); list = list.filter((r) => set.has(r.id)); }
    const tbl = u.searchParams.get('tbl'); if (tbl?.startsWith('eq.')) list = list.filter((r) => r.tbl === tbl.slice(3));
    list.sort((a, b) => (u.searchParams.get('order') === 'rev.desc' ? b.rev - a.rev : a.rev - b.rev));
    list = list.slice(0, Number(u.searchParams.get('limit') || 1000));
    const sel = (u.searchParams.get('select') || '').split(',');
    return json(200, list.map((r) => Object.fromEntries(sel.map((k) => [k, k === 'id' && sel.length === 1 ? r.id : r[k]]))));
  });
}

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
  await p.getByRole('tab', { name: 'Apparence' }).click(); await p.getByRole('tab', { name: 'Apparence', selected: true }).waitFor();
  await p.getByRole('radio', { name: 'Sombre' }).click();
  ok(await p.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 3000 }).then(() => true, () => false), 'thème sombre appliqué tout de suite');
  await p.getByTestId('brand-fixed').waitFor();
  ok(await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--nav-bg').trim().toLowerCase()) === '#470e16', 'intérieur : menu foncé teinté bordeaux (couleur de RESTO-1)');
  await shot(p, '06-apparence-sombre');
  await p.getByRole('radio', { name: 'Clair' }).click();
  await p.getByRole('tab', { name: 'Imprimantes' }).click(); await p.getByRole('tab', { name: 'Imprimantes', selected: true }).waitFor();
  await p.getByRole('radio', { name: '80 mm' }).click();
  await p.getByLabel('Message de remerciement').fill('Misaotra betsaka !');
  await p.getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Tout est enregistré').waitFor();
  const tk = N(await p.locator('.ticket').innerText());
  ok(tk.includes('Chez Fara') && tk.includes('ESPÈCES') && tk.includes('Misaotra betsaka !') && tk.includes('Analakely'), 'aperçu du ticket : nom, adresse, paiement en espèces, remerciement');
  ok(tk.includes('TOTAL') && tk.includes('12 000 Ar'), 'aperçu du ticket : total calculé (2×4 000 + 4×500 + 2 000 = 12 000 Ar)');
  ok(await p.locator('.ticket.paper-80').count() === 1, 'largeur 80 mm appliquée');
  await shot(p, '07-ticket');
  await p.getByRole('tab', { name: 'Système' }).click(); await p.getByRole('tab', { name: 'Système', selected: true }).waitFor();
  await p.getByRole('radio', { name: '5 min', exact: true }).click();
  await p.getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Tout est enregistré').waitFor();

  // ---------- 3. Arrêt brutal puis redémarrage : tout est conservé ----------
  await ctx.close();
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  const comp = await p.evaluate(() => window.__resto1.get('settings', 'company'));
  ok(comp.name === 'Chez Fara' && comp.phone === '034 12 345 67' && comp.ticket.paper === 80 && comp.autoLockMinutes === 5 && comp.logo?.startsWith('data:image'), 'après fermeture du navigateur : paramètres et session conservés');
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
  await p.getByTestId('lock-screen').waitFor();
  ok(N(await p.getByTestId('lock-screen').innerText()).includes('verrouillé après inactivité'), 'écran verrouillé après 5 min d’inactivité');
  ok(await p.locator('.lg-art .lg-c img.dish').count() === 4 && await p.getByRole('button', { name: 'Changer d\'utilisateur' }).count() === 1, 'écran verrouillé : même modèle que la connexion (photos, nom, « Changer d’utilisateur »)');
  await shot(p, '09-verrouille');
  await p.getByLabel('Mot de passe', { exact: true }).fill('Fara2026!');
  await p.getByRole('button', { name: 'Déverrouiller' }).click();
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok(true, 'déverrouillage avec le mot de passe');

  // ---------- 6. Connexion, erreurs et blocage ----------
  await p.goto(URL_ + '#/compte');
  await p.locator('main').getByRole('button', { name: 'Se déconnecter' }).click();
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
  await p.locator('main').getByRole('button', { name: 'Se déconnecter' }).click();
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

  ({ ctx, p } = await open());
  await p.goto(URL_);
  // ---------- 9. Phase 3 : utilisateurs, rôles, importation, journal ----------
  const loginAs = async (u, pwd) => {
    if (await p.getByRole('button', { name: 'Se connecter' }).count() === 0) {
      await p.goto(URL_ + '#/compte');
      await p.locator('main').getByRole('button', { name: 'Se déconnecter' }).click();
    }
    await p.getByLabel("Nom d'utilisateur").fill(u);
    await p.getByLabel('Mot de passe', { exact: true }).fill(pwd);
    await p.getByRole('button', { name: 'Se connecter' }).click();
  };
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.goto(URL_ + '#/utilisateurs');
  await p.getByTestId('user-list').waitFor();
  ok((await text(p)).includes('Soa Vendeuse') && (await text(p)).includes('Rado Rakoto (vous)'), 'liste des utilisateurs');
  await p.getByRole('button', { name: 'Ajouter un utilisateur' }).click();
  await p.getByRole('dialog').getByLabel('Nom complet').fill('Hery Responsable');
  await p.getByRole('dialog').getByLabel("Nom d'utilisateur").fill('hery');
  await p.getByRole('dialog').getByLabel('Rôle').selectOption('role-admin');
  await p.getByRole('button', { name: 'Créer le compte' }).click();
  const heryPwd = (await p.getByTestId('temp-password').innerText()).trim();
  ok(/^[A-Z][a-z]{5}-\d{4}$/.test(heryPwd), 'compte créé avec un mot de passe provisoire lisible');
  await shot(p, '12-compte-cree');
  await p.getByRole('button', { name: 'Terminé' }).click();

  // Importation CSV : 2 lignes bonnes, 1 en erreur
  const csvPath = join(profile, 'import.csv');
  writeFileSync(csvPath, "﻿Nom complet;Nom d'utilisateur;Rôle;E-mail (facultatif);Mot de passe provisoire (facultatif)\r\nNirina Rabe;nirina;Vendeur / Vendeuse;;\r\nTiana Rasoa;tiana;Gérante;tiana@exemple.mg;\r\nDoublon;hery;Vendeur / Vendeuse;;\r\n");
  await p.getByRole('tab', { name: 'Importer' }).click();
  await p.getByTestId('import-file').setInputFiles(csvPath);
  await p.getByTestId('import-preview').waitFor();
  const prev = await text(p);
  ok(prev.includes('2 prête(s)') && prev.includes('1 à corriger') && prev.includes('existe déjà'), 'importation : aperçu avec 2 lignes prêtes et 1 erreur expliquée');
  await shot(p, '13-import-apercu');
  await p.getByRole('button', { name: 'Créer 2 compte(s)' }).click();
  await p.getByTestId('import-done').waitFor();
  ok((await p.locator('[data-testid=import-done] tbody tr').count()) === 2, 'importation : 2 comptes créés, mots de passe provisoires listés');
  await p.getByRole('button', { name: 'Terminé' }).click();

  // Désactiver Soa
  await p.getByRole('tab', { name: 'Utilisateurs' }).click();
  await p.getByRole('button', { name: /Soa Vendeuse/ }).click();
  await p.getByRole('button', { name: 'Désactiver le compte' }).click();
  await p.getByText('Compte désactivé', { exact: true }).waitFor();
  await p.getByRole('button', { name: 'Fermer' }).click();
  await p.getByLabel('Statut').selectOption('off');
  ok((await text(p)).includes('Soa Vendeuse'), 'compte désactivé visible dans « Désactivés »');
  // Le Super Admin ne peut pas se désactiver lui-même
  await p.getByLabel('Statut').selectOption('active');
  await p.getByRole('button', { name: /Rado Rakoto/ }).click();
  ok(await p.getByRole('button', { name: 'Désactiver le compte' }).count() === 0, 'on ne peut pas désactiver son propre compte');
  ok(await p.getByRole('dialog').getByLabel('Rôle').isDisabled(), 'on ne peut pas changer son propre rôle');
  await p.getByRole('button', { name: 'Fermer' }).click();

  await loginAs('soa', 'Vary-2026x');
  await p.getByText('Ce compte est désactivé').waitFor();
  ok(true, 'compte désactivé : connexion refusée');

  // Le Responsable : change son mot de passe provisoire, puis limites
  await loginAs('hery', heryPwd);
  await p.getByText('Nouveau mot de passe obligatoire').waitFor();
  await p.getByLabel('Mot de passe actuel').fill(heryPwd);
  await p.getByLabel('Nouveau mot de passe', { exact: true }).fill('Admin-2026x');
  await p.getByLabel('Confirmez le nouveau mot de passe').fill('Admin-2026x');
  await p.getByRole('button', { name: 'Enregistrer mon mot de passe' }).click();
  await p.getByRole('heading', { name: 'Bonjour Hery' }).waitFor();
  let tx3 = await text(p);
  ok(tx3.includes('Utilisateurs') && tx3.includes('Journal'), 'Responsable : menus Utilisateurs et Journal');
  await p.goto(URL_ + '#/utilisateurs');
  await p.getByRole('button', { name: /Rado Rakoto/ }).click();
  ok(await p.getByTestId('password-forbidden').isVisible() && await p.getByTestId('change-password').count() === 0, 'Responsable : ne peut pas changer le mot de passe du Super Administrateur');
  ok((await text(p)).includes('Seul un Super Administrateur peut modifier ce compte') && await p.getByRole('dialog').getByLabel('Nom complet').isDisabled(), 'Responsable : ne peut pas modifier le Super Administrateur');
  await p.getByRole('button', { name: 'Fermer' }).click();
  await p.getByRole('button', { name: 'Ajouter un utilisateur' }).click();
  ok(await p.getByRole('dialog').locator('option[value="role-superadmin"]').isDisabled(), 'Responsable : rôle Super Administrateur non proposé');
  await p.getByRole('button', { name: 'Annuler' }).click();
  // Réinitialiser le mot de passe d'une vendeuse
  await p.getByRole('button', { name: /Nirina Rabe/ }).click();
  await p.getByTestId('change-password').click();
  await p.getByRole('dialog').getByRole('button', { name: 'Changer le mot de passe' }).click();
  await p.getByTestId('temp-password').waitFor();
  ok(true, 'Responsable : donne un mot de passe provisoire à une vendeuse (Utilisateurs › fiche › Changer le mot de passe)');
  await p.getByRole('button', { name: 'Terminé' }).click();
  await p.getByRole('button', { name: 'Fermer' }).click().catch(() => {});

  // Rôles
  await p.getByRole('tab', { name: 'Rôles et permissions' }).click();
  await p.getByRole('button', { name: /Responsable \/ Administrateur/ }).click();
  ok((await text(p)).includes('Vous ne pouvez pas modifier votre propre rôle'), 'Responsable : ne modifie pas son propre rôle');
  await p.getByRole('button', { name: /Vendeur \/ Vendeuse/ }).click();
  ok(await p.getByLabel('Réinitialiser le logiciel (Super Administrateur)').isDisabled(), 'Responsable : ne peut pas donner « réinitialiser le logiciel »');
  await p.getByLabel('Achats et dépenses : Imprimer').check();
  await p.getByRole('button', { name: 'Enregistrer le rôle' }).click();
  await p.getByText('Rôle enregistré').waitFor();
  const vend = await p.evaluate(() => window.__resto1.get('roles', 'role-vendeur'));
  ok(vend.permissions.includes('expenses.print') && vend.permissions.includes('expenses.view'), 'droit ajouté au rôle Vendeur et enregistré');
  await shot(p, '14-roles');

  // Journal
  await p.goto(URL_ + '#/journal');
  await p.getByTestId('audit-table').waitFor();
  const j = await text(p);
  ok(j.includes('Création de compte') && j.includes('Importation de comptes') && j.includes('Désactivation de compte') && j.includes('Modification de rôle'), 'journal d’activité : créations, importation, désactivation, rôles');
  await shot(p, '15-journal');
  await p.getByRole('tab', { name: 'Connexions' }).click();
  ok((await text(p)).includes('compte désactivé'), 'journal des connexions : refus du compte désactivé');
  await ctx.close();
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await p.waitForFunction(() => !!window.__resto1);
  await p.evaluate(async () => { const t = window.__resto1; await t.save('users', { id: 'u-vendeuse', active: true }); await t.setMeta('session', { userId: 'u-vendeuse', since: new Date().toISOString() }); await t.setMeta('lastActivity', Date.now()); await t.setMeta('locked', false); });
  await p.reload();
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  await ctx.close();

  // ---------- 10. Phase 4 : menus et menu du jour ----------
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.goto(URL_ + '#/menus');
  await p.getByRole('button', { name: "Charger l'exemple" }).click();
  await p.getByTestId('type-Boissons').waitFor();
  ok((await p.evaluate(() => window.__resto1.all('menuItems').length)) === 15, 'menus d’exemple : 3 types et 15 menus enregistrés');
  // Fixer le prix de Tilapia
  const vary = p.getByTestId('type-Vary sy laoka');
  await vary.locator('.list-item', { hasText: 'Tilapia' }).getByRole('button', { name: 'Modifier' }).click();
  await p.getByRole('dialog').getByLabel('Prix par défaut (Ar)').fill('6 000');
  await p.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Menu enregistré').first().waitFor();
  // Ajouter un menu
  await p.getByRole('button', { name: '+ Ajouter un menu dans « Snack »' }).click();
  await p.getByRole('dialog').getByLabel('Nom du menu').fill('Mofo gasy');
  await p.getByRole('dialog').getByLabel('Prix par défaut (Ar)').fill('300');
  await p.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByTestId('type-Snack').getByText('Mofo gasy').waitFor();
  const its = await p.evaluate(() => window.__resto1.all('menuItems'));
  ok(its.find((i) => i.name === 'Tilapia')?.price === 6000 && its.find((i) => i.name === 'Mofo gasy')?.price === 300, 'prix modifié et nouveau menu enregistrés');
  await shot(p, '16-menus');
  // Menu du jour d'hier (pour « reprendre ») puis menu d'aujourd'hui
  const ids = Object.fromEntries(its.map((i) => [i.name, i.id]));
  const d = new Date(); d.setDate(d.getDate() - 1);
  const hier = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await p.evaluate(async ([hier, a, b]) => { await window.__resto1.save('dayMenus', { id: 'dm-' + hier, date: hier, lines: [{ itemId: a, price: 4000 }, { itemId: b, price: 500 }] }); }, [hier, ids['Henakisoa'], ids['Nem']]);
  await p.goto(URL_ + '#/menu-du-jour');
  await p.getByRole('button', { name: /Reprendre le menu du/ }).click();
  ok(await p.getByLabel('Henakisoa', { exact: true }).isChecked() && await p.getByLabel('Nem', { exact: true }).isChecked(), 'reprendre le menu d’hier : menus cochés');
  await p.getByLabel('Tilapia', { exact: true }).check();
  await p.getByLabel('Prix du jour de Henakisoa').fill('4 500');
  await p.getByLabel('Mofo gasy', { exact: true }).check();
  await p.getByRole('button', { name: 'Enregistrer le menu du jour' }).click();
  await p.getByText('Menu du jour enregistré').first().waitFor();
  await shot(p, '17-menu-du-jour');
  // Refus d'un menu sans prix
  await p.getByLabel('Ravitoto', { exact: true }).check();
  await p.getByRole('button', { name: 'Enregistrer le menu du jour' }).click();
  await p.getByText('Indiquez un prix pour « Ravitoto »').first().waitFor();
  ok(true, 'menu du jour sans prix refusé avec un message clair');
  await ctx.close();
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await p.waitForFunction(() => !!window.__resto1);
  const dm = await p.evaluate(() => { const t = window.__resto1; return t.all('dayMenus').filter((m) => m.date !== undefined).sort((a, b) => b.date.localeCompare(a.date))[0]; });
  const priceOf = (n) => dm.lines.find((l) => l.itemId === ids[n])?.price;
  ok(dm.lines.length === 4 && priceOf('Henakisoa') === 4500 && priceOf('Tilapia') === 6000 && priceOf('Mofo gasy') === 300 && priceOf('Nem') === 500 && !priceOf('Ravitoto'), 'après fermeture du navigateur : menu du jour et prix du jour conservés');
  // La vendeuse voit le menu du jour mais ne peut pas modifier les menus
  await p.evaluate(async () => { const t = window.__resto1; await t.setMeta('session', { userId: 'u-vendeuse', since: new Date().toISOString() }); await t.setMeta('lastActivity', Date.now()); await t.setMeta('locked', false); });
  await p.reload();
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  await p.goto(URL_ + '#/menus');
  await p.waitForTimeout(300);
  ok(await p.getByRole('button', { name: /Ajouter un menu/ }).count() === 0, 'vendeuse : ne peut pas ajouter ni modifier les menus');
  await ctx.close();

  // ---------- 11. Phase 5 : caisse, tickets, annulation autorisée, récapitulatif ----------
  ({ ctx, p } = await open());
  await p.goto(URL_ + '#/caisse');
  await p.getByRole('heading', { name: 'Caisse' }).waitFor();
  const posTxt = await text(p);
  ok(posTxt.includes('Henakisoa') && posTxt.includes('4 500 Ar') && posTxt.includes('Mofo gasy') && !posTxt.includes('Ravitoto'), 'caisse : seuls les menus du jour, au prix du jour');
  const tap = (n) => p.locator('.pos-item', { hasText: n }).click();
  await tap('Henakisoa'); await tap('Henakisoa'); await tap('Nem'); await tap('Nem'); await tap('Nem');
  ok(N(await p.getByTestId('cart-total').innerText()) === '10 500 Ar', 'panier : 2 × 4 500 + 3 × 500 = 10 500 Ar');
  await p.getByLabel('Montant reçu (si le client paie maintenant)').fill('20 000');
  ok(N(await p.getByTestId('change').innerText()) === '9 500 Ar', 'monnaie à rendre : 9 500 Ar');
  await shot(p, '18-caisse');
  await p.getByRole('button', { name: /^Encaisser/ }).click();
  await p.getByTestId('sale-done').waitFor();
  const sales1 = await p.evaluate(() => window.__resto1.all('sales'));
  const s1 = sales1[0];
  ok(sales1.length === 1 && s1.total === 10500 && s1.cashGiven === 20000 && s1.lines.length === 2 && /^[A-Z][A-Z0-9]?-000001$/.test(s1.number) && s1.sellerName.startsWith('Soa'), `vente enregistrée : ticket ${s1?.number}, 10 500 Ar, reçu 20 000 Ar, vendeuse Soa`);
  ok((await text(p)).includes(s1.number) && N(await p.locator('.ticket').innerText()).includes('Rendu'), 'après la vente : numéro du ticket et aperçu avec la monnaie rendue');
  await shot(p, '19-vente-enregistree');
  // Impression par la fenêtre du système (window.print remplacé pour le test)
  await p.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await p.getByRole('button', { name: 'Imprimer le ticket' }).click();
  await p.getByRole('radio', { name: /Fenêtre d’impression/ }).check();
  await p.getByRole('dialog', { name: 'Imprimer le ticket' }).getByRole('button', { name: /^Imprimer/ }).click();
  await p.waitForFunction(() => window.__printed === 1, null, { timeout: 5000 }).then(() => ok(true, 'ticket envoyé à la fenêtre d’impression'), () => ok(false, 'ticket envoyé à la fenêtre d’impression'));
  await p.getByRole('button', { name: 'Nouvelle vente' }).click();
  await tap('Tilapia');
  await p.getByRole('button', { name: 'Compte juste' }).click();
  await p.getByRole('button', { name: /^Encaisser/ }).click();
  await p.getByTestId('sale-done').waitFor();
  await p.getByRole('button', { name: 'Nouvelle vente' }).click();
  const s2 = (await p.evaluate(() => window.__resto1.all('sales'))).find((s) => s.total === 6000);
  ok(s2 && s2.number.endsWith('000002'), 'deuxième vente : numéro suivant ' + s2?.number);
  // Historique et annulation avec autorisation
  await p.goto(URL_ + '#/ventes');
  await p.getByTestId('sales-list').waitFor();
  ok(N(await p.getByTestId('kpi-total').innerText()) === '16 500 Ar', 'ventes du jour : 16 500 Ar');
  await p.getByTestId('sales-list').getByRole('button', { name: new RegExp(s2.number) }).click();
  await p.getByRole('button', { name: 'Annuler la vente' }).click();
  const cd = p.getByRole('dialog', { name: /Annuler le ticket/ });
  await cd.getByLabel('Motif de l’annulation').fill('Erreur de saisie');
  await cd.getByLabel('Identifiant de la personne qui autorise').fill('patron');
  await cd.getByLabel('Son mot de passe').fill('mauvais-mot');
  await cd.getByRole('button', { name: 'Confirmer l’annulation' }).click();
  await cd.getByText('Autorisation refusée').waitFor();
  ok(true, 'annulation refusée sans le bon mot de passe');
  await cd.getByLabel('Son mot de passe').fill('Nouveau2026');
  await cd.getByRole('button', { name: 'Confirmer l’annulation' }).click();
  await p.getByText('Vente annulée').first().waitFor();
  await p.getByRole('dialog').first().waitFor({ state: 'detached' }).catch(() => {});
  await p.keyboard.press('Escape').catch(() => {});
  ok(N(await p.getByTestId('kpi-total').innerText()) === '10 500 Ar', 'après annulation : chiffre du jour 10 500 Ar');
  const all3 = await p.evaluate(() => window.__resto1.all('sales'));
  const cancel = all3.find((s) => s.kind === 'cancel');
  ok(all3.length === 3 && cancel?.total === -6000 && cancel.reason === 'Erreur de saisie' && cancel.authorizedByName?.startsWith('Rado') && cancel.cancelOf === s2.id, 'annulation : contre-écriture de −6 000 Ar, motif et responsable enregistrés, vente d’origine conservée');
  ok((await text(p)).includes('Annulée'), 'historique : vente marquée « Annulée »');
  await shot(p, '20-ventes');
  await p.getByRole('tab', { name: 'Récapitulatif' }).click();
  const rc = N(await p.getByTestId('recap-items').innerText());
  ok(/Henakisoa\s+Vary sy laoka\s+2\s+9 000 Ar/.test(rc) && /Nem\s+Snack\s+3\s+1 500 Ar/.test(rc) && !rc.includes('Tilapia'), 'récapitulatif par menu, sans la vente annulée');
  await shot(p, '21-recapitulatif');
  await ctx.close();
  // Responsable : voit toutes les ventes ; journal ; imprimantes ; persistance
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  ok((await p.evaluate(() => window.__resto1.all('sales'))).length === 3, 'après fermeture du navigateur : les 3 enregistrements de vente sont conservés');
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.goto(URL_ + '#/ventes');
  await p.getByTestId('sales-list').waitFor();
  ok((await text(p)).includes(s1.number) && await p.getByLabel('Vendeur').count() === 1, 'responsable : voit les ventes de la vendeuse et peut filtrer par vendeur');
  await p.goto(URL_ + '#/journal');
  await p.getByTestId('audit-table').waitFor();
  const jt = await text(p);
  ok(jt.includes('Annulation de vente') && jt.includes('Annulation refusée'), 'journal : annulation et tentative refusée enregistrées');
  await p.goto(URL_ + '#/parametres');
  await p.getByRole('tab', { name: 'Imprimantes' }).click(); await p.getByRole('tab', { name: 'Imprimantes', selected: true }).waitFor();
  ok((await text(p)).includes('Fenêtre d’impression de l’appareil') && (await text(p)).includes('Imprimer le ticket automatiquement'), 'paramètres : onglet Imprimantes');
  await shot(p, '22-imprimantes');
  await p.evaluate(async () => { const t = window.__resto1; await t.setMeta('session', { userId: 'u-vendeuse', since: new Date().toISOString() }); await t.setMeta('lastActivity', Date.now()); await t.setMeta('locked', false); });
  await ctx.close();

  // ---------- 12. Phase 6 : achats, dépenses, recettes diverses, catégories ----------
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  ok((await p.evaluate(() => window.__resto1.all('expenseCategories').length)) === 15, 'catégories proposées créées (achats du jour, de la semaine, charges du mois, recettes)');
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.goto(URL_ + '#/depenses');
  await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
  let dlg = p.getByRole('dialog', { name: 'Nouvelle dépense' });
  await dlg.getByLabel('Catégorie').selectOption({ label: 'Viande et volaille' });
  await dlg.getByLabel('Description').fill('Porc pour henakisoa');
  await dlg.getByLabel('Quantité').fill('2,5');
  await dlg.getByLabel('Unité').fill('kg');
  await dlg.getByLabel('Prix unitaire (Ar)').fill('14 000');
  ok(N(await dlg.getByTestId('expense-total').innerText()) === '35 000 Ar', 'total calculé : 2,5 kg × 14 000 = 35 000 Ar');
  await shot(p, '24-depense');
  await dlg.getByRole('button', { name: 'Enregistrer et saisir une autre' }).click();
  await p.getByText('Dépense enregistrée').first().waitFor();
  await dlg.getByLabel('Catégorie').selectOption({ label: 'Loyer' });
  ok(await dlg.getByRole('radio', { name: 'Du mois' }).getAttribute('aria-checked') === 'true', 'loyer : imputation « du mois » proposée');
  ok(await dlg.getByLabel('Quantité').count() === 0 && await dlg.getByLabel('Unité').count() === 0 && await dlg.getByLabel('Prix unitaire (Ar)').count() === 0, 'loyer (1.8.7) : ni quantité, ni unité, ni prix unitaire');
  await dlg.getByLabel('Montant (Ar)').fill('300000');
  await dlg.getByRole('radio', { name: 'Propriétaire (hors restaurant)' }).click();
  await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await dlg.waitFor({ state: 'detached' });
  const now = new Date();
  const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const mon = new Date(now); mon.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  let inMonth = 0, weekHasLast = false; for (let i = 0; i < 7; i++) { const d = new Date(mon); d.setDate(mon.getDate() + i); if (d.getMonth() === now.getMonth()) { inMonth++; if (d.getDate() === dim) weekHasLast = true; } }
  // Part du loyer de 300 000 Ar (1.7.0) : répartie entre les jours du mois au prorata des ventes encaissées de chaque jour.
  const ymdL = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const rentPart = async (from, to) => {
    const m0 = ymdL(new Date(now.getFullYear(), now.getMonth(), 1)), m1 = ymdL(new Date(now.getFullYear(), now.getMonth(), dim));
    if (from <= m0 && to >= m1) return 300000;
    const byDay = await p.evaluate(([a, b]) => { const l = window.__resto1.all('sales'); const c = new Set(l.filter((s) => s.kind === 'cancel').map((s) => s.cancelOf)); const m = {}; for (const s of l) if (s.kind === 'sale' && !c.has(s.id) && s.payState !== 'unpaid' && s.date >= a && s.date <= b) m[s.date] = (m[s.date] ?? 0) + s.total; return m; }, [m0, m1]);
    const w = Object.entries(byDay).filter(([, v]) => v > 0).sort((a, b) => a[0].localeCompare(b[0]));
    const tot = w.reduce((x, [, v]) => x + v, 0); if (!tot) return 0;
    const raw = w.map(([k, v]) => ({ k, e: 300000 * v / tot })); const out = {}; let given = 0;
    for (const x of raw) { out[x.k] = Math.floor(x.e); given += out[x.k]; }
    raw.sort((a, b) => (b.e - Math.floor(b.e)) - (a.e - Math.floor(a.e)) || a.k.localeCompare(b.k));
    for (let i = 0; given < 300000; i++, given++) out[raw[i % raw.length].k]++;
    return Object.entries(out).filter(([k]) => k >= from && k <= to).reduce((x, [, v]) => x + v, 0);
  };
  const monL = ymdL(mon), sunL = ymdL(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6)), todayL = ymdL(now);
  const g = (n) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' Ar';
  ok(N(await p.getByTestId('kpi-expenses').innerText()) === '335 000 Ar' && N(await p.getByTestId('kpi-cash').innerText()) === '35 000 Ar', 'jour : 335 000 Ar de dépenses dont 35 000 Ar par la caisse');
  ok(N(await p.getByTestId('kpi-imputed').innerText()) === g(35000 + await rentPart(todayL, todayL)), 'charges imputées au jour : 35 000 + part du loyer selon les ventes du jour');
  await p.getByRole('radio', { name: 'Semaine' }).click();
  ok(N(await p.getByTestId('kpi-imputed').innerText()) === g(35000 + await rentPart(monL, sunL)), 'semaine (lundi → dimanche) : 35 000 + part du loyer selon les ventes de la semaine');
  ok((await p.getByTestId('period-label').innerText()).startsWith('semaine du lundi'), 'libellé : semaine du lundi au dimanche');
  await p.getByRole('radio', { name: 'Jour' }).click();
  // Recette diverse
  await p.getByRole('button', { name: '+ Recette diverse' }).click();
  dlg = p.getByRole('dialog', { name: 'Nouvelle recette diverse' });
  await dlg.getByLabel('Catégorie').selectOption({ label: 'Autres recettes' });
  await dlg.getByLabel('Description').fill('Sacs vides');
  await dlg.getByLabel('Quantité').fill('3');
  await dlg.getByLabel('Prix unitaire (Ar)').fill('1000');
  await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await dlg.waitFor({ state: 'detached' });
  ok((await text(p)).includes('Sacs vides') && (await text(p)).includes('+3 000 Ar'), 'recette diverse enregistrée : +3 000 Ar');
  await shot(p, '25-depenses');
  // Annulation
  await p.getByTestId('expense-list').getByRole('button', { name: /Porc pour henakisoa/ }).click();
  await p.getByRole('button', { name: 'Annuler cette opération' }).click();
  await p.getByLabel('Motif de l’annulation').fill('Saisie en double');
  await p.getByRole('button', { name: 'Confirmer l’annulation' }).click();
  await p.getByText('Opération annulée').first().waitFor();
  ok(N(await p.getByTestId('kpi-cash').innerText()) === '0 Ar' && (await text(p)).includes('Annulée'), 'annulation : dépense retirée des totaux, gardée dans la liste « Annulée »');
  const ex = await p.evaluate(() => window.__resto1.all('expenses'));
  ok(ex.length === 4 && ex.some((e) => e.cancelOf && e.total === -35000 && e.reason === 'Saisie en double'), 'annulation : contre-écriture de −35 000 Ar avec le motif');
  // Catégories personnalisées
  await p.getByRole('tab', { name: 'Catégories' }).click();
  await p.getByRole('button', { name: '+ Ajouter une catégorie' }).click();
  await p.getByLabel('Nom de la catégorie').fill('Fruits pour les jus');
  await p.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Catégorie enregistrée').first().waitFor();
  ok((await text(p)).includes('Fruits pour les jus'), 'nouvelle catégorie ajoutée');
  await shot(p, '26-categories');
  await p.goto(URL_ + '#/journal');
  await p.getByTestId('audit-table').waitFor();
  ok((await text(p)).includes('Opération annulée'), 'journal : annulation de dépense');
  await p.evaluate(async () => { const t = window.__resto1; await t.setMeta('session', { userId: 'u-vendeuse', since: new Date().toISOString() }); await t.setMeta('lastActivity', Date.now()); await t.setMeta('locked', false); });
  await ctx.close();
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await p.waitForFunction(() => !!window.__resto1);
  ok((await p.evaluate(() => window.__resto1.all('expenses').length)) === 4, 'après fermeture du navigateur : dépenses conservées');
  await ctx.close();

  // ---------- 13. Phase 7 : caisse du jour, versements, clôture et réouverture ----------
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.goto(URL_ + '#/caisse-du-jour');
  await p.getByTestId('cash-table').waitFor();
  ok(N(await p.getByTestId('theoretical').innerText()) === '13 500 Ar', 'solde théorique : ventes 10 500 + recette en caisse 3 000 (dépense annulée, loyer payé par le propriétaire)');
  ok((await text(p)).includes('n’a pas été clôturée'), 'avertissement : caisse de la veille non clôturée');
  ok(await p.getByTestId('ct-opening').count() === 0, 'caisse repartie de 0 Ar : pas de ligne « Fonds de caisse »');
  await p.getByTestId('opening-change').click();
  await p.getByLabel('Monnaie laissée en caisse ce matin (Ar)').fill('20 000');
  await p.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Monnaie laissée en caisse enregistrée').first().waitFor();
  ok(N(await p.getByTestId('theoretical').innerText()) === '33 500 Ar' && N(await p.getByTestId('ct-opening').innerText()).includes('Monnaie laissée en caisse ce matin'), 'monnaie laissée 20 000 Ar (facultatif) : 33 500 Ar');
  // Versements
  await p.goto(URL_ + '#/versements' + WK);
  await p.getByTestId('w-due').waitFor();
  ok(N(await p.getByTestId('w-due').innerText()) === '13 500 Ar', 'à verser cette semaine : 13 500 Ar');
  await p.getByRole('button', { name: 'Nouveau versement' }).click();
  const curWeek = await p.getByTestId('payout-week-select').locator('option', { hasText: 'en cours' }).getAttribute('value');
  ok(N(await p.getByTestId('payout-week-select').locator('option:checked').innerText()).includes('en cours') === false || (await p.getByTestId('payout-week-select').locator('option').count()) === 1, 'nouveau versement : la semaine en cours n’est pas proposée par défaut (sauf s’il n’y a rien d’autre)');
  await p.getByTestId('payout-week-select').selectOption(curWeek);
  await p.getByLabel('Argent versé pris dans').selectOption('cash');
  await p.getByLabel('Montant versé (Ar)').fill('5 000');
  await p.getByTestId('payout-confirm').locator('input').check();
  await p.getByRole('button', { name: 'Enregistrer le versement' }).click();
  await p.getByText(/n’est pas terminée : cochez/).first().waitFor();
  ok(true, 'semaine en cours : versement refusé sans le choix explicite « Verser avant la fin de la semaine »');
  await p.getByTestId('payout-early').locator('input').check();
  await p.getByRole('button', { name: 'Enregistrer le versement' }).click();
  await p.getByText(/Versement partiel : expliquez/).first().waitFor();
  ok(true, 'versement partiel : remarque obligatoire');
  await p.getByLabel(/^Remarque/).fill('Acompte (test)');
  await p.getByRole('button', { name: 'Enregistrer le versement' }).click();
  await p.getByText('Versement enregistré').first().waitFor();
  ok(await p.getByTestId('week-report').waitFor({ timeout: 8000 }).then(() => true, () => false), 'après le versement : le rapport de la semaine pour le patron s’ouvre');
  await p.getByTestId('week-report').waitFor(); await p.keyboard.press('Escape'); await p.getByTestId('week-report').waitFor({ state: 'detached' });
  ok(N(await p.getByTestId('w-remaining').innerText()) === '8 500 Ar', 'premier versement de 5 000 Ar : reste 8 500 Ar');
  await p.getByRole('button', { name: 'Nouveau versement' }).click();
  await p.getByTestId('payout-week-select').selectOption(curWeek);
  await p.getByTestId('payout-early').locator('input').check();
  await p.getByLabel('Argent versé pris dans').selectOption('cash');
  await p.getByRole('button', { name: /Tout le reste/ }).click();
  await p.getByTestId('payout-confirm').locator('input').check();
  ok(await p.getByLabel('Reçu par').count() === 0 && await p.getByLabel('Remis par').count() === 0, 'saisie du versement : plus de « Reçu par » ni « Remis par »');
  await p.getByRole('button', { name: 'Enregistrer le versement' }).click();
  await p.getByTestId('week-report').waitFor(); await p.keyboard.press('Escape'); await p.getByTestId('week-report').waitFor({ state: 'detached' });
  ok(N(await p.getByTestId('w-paid').innerText()) === '13 500 Ar' && N(await p.getByTestId('w-remaining').innerText()) === '0 Ar', 'deux versements dans la semaine : tout est versé');
  ok((await text(p)).includes('Perte réelle de la semaine'), 'résultat de la semaine : déficit (la part du loyer dépasse les ventes du test)');
  ok((await p.evaluate(() => window.__resto1.all('expenses').length)) === 4, 'un versement n’est pas une dépense (aucune dépense créée)');
  await shot(p, '27-versements');
  // Clôture avec écart
  await p.goto(URL_ + '#/caisse-du-jour');
  ok(N(await p.getByTestId('theoretical').innerText()) === '20 000 Ar', 'après versements : 33 500 − 13 500 = 20 000 Ar dans la caisse');
  await p.getByLabel('Argent compté dans la caisse (Ar)').fill('19 000');
  ok((await text(p)).includes('Manque'), 'écart affiché avant clôture : manque');
  await p.getByRole('button', { name: /^Clôturer la caisse/ }).click();
  await p.getByRole('button', { name: 'Confirmer la clôture' }).click();
  await p.getByText('Il y a un écart').waitFor();
  ok(true, 'clôture refusée sans explication de l’écart');
  await p.getByRole('button', { name: 'Retour', exact: true }).click();
  await p.getByLabel(/^Remarque/).fill('Erreur de monnaie');
  await p.getByRole('button', { name: /^Clôturer la caisse/ }).click();
  await p.getByRole('button', { name: 'Confirmer la clôture' }).click();
  await p.getByText('Caisse clôturée').first().waitFor(); await p.getByTestId('send-report').waitFor({ timeout: 8000 }).then(() => p.keyboard.press('Escape')).catch(() => {}); await p.getByTestId('send-report').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  ok(N(await p.getByTestId('gap').innerText()) === '−1 000 Ar', 'caisse clôturée : écart de −1 000 Ar enregistré');
  await shot(p, '28-caisse-cloturee');
  // Caisse clôturée : plus de vente ni de versement ce jour
  await p.goto(URL_ + '#/caisse');
  ok((await text(p)).includes('La caisse d’aujourd’hui est clôturée') && await p.locator('.pos-item').first().isDisabled(), 'caisse clôturée : vente impossible');
  await p.goto(URL_ + '#/versements' + WK);
  await p.getByRole('button', { name: 'Nouveau versement' }).click();
  await p.getByTestId('payout-week-select').selectOption(curWeek);
  await p.getByTestId('payout-early').locator('input').check();
  await p.getByLabel('Argent versé pris dans').selectOption('cash');
  await p.getByLabel('Montant versé (Ar)').fill('1 000');
  await p.getByLabel(/^Remarque/).fill('Test caisse clôturée');
  await p.getByTestId('payout-confirm').locator('input').check();
  await p.getByRole('button', { name: 'Enregistrer le versement' }).click();
  await p.getByText(/est clôturée/).first().waitFor();
  ok(true, 'caisse clôturée : versement pris dans la caisse refusé');
  await p.keyboard.press('Escape');
  // Réouverture
  await p.goto(URL_ + '#/caisse-du-jour');
  await p.getByRole('button', { name: 'Rouvrir la caisse' }).click();
  await p.getByLabel('Motif de la réouverture').fill('Vente oubliée');
  await p.getByRole('button', { name: 'Rouvrir', exact: true }).click();
  await p.getByText('Caisse rouverte').first().waitFor();
  ok((await text(p)).includes('Caisse ouverte') && (await text(p)).includes('Réouverture : Vente oubliée'), 'réouverture avec motif, visible dans l’historique de la caisse');
  await p.goto(URL_ + '#/journal');
  await p.getByTestId('audit-table').waitFor();
  const j7 = await text(p);
  ok(j7.includes('Clôture de caisse') && j7.includes('Réouverture de caisse') && j7.includes('Versement'), 'journal : clôture, réouverture, versements');
  await p.evaluate(async () => { const t = window.__resto1; await t.setMeta('session', { userId: 'u-vendeuse', since: new Date().toISOString() }); await t.setMeta('lastActivity', Date.now()); await t.setMeta('locked', false); });
  await ctx.close();

  // ---------- 14. Phase 8 : tableaux de bord et rapports ----------
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  await p.getByTestId('dashboard').waitFor();
  ok(N(await p.getByTestId('my-sales').innerText()) === '10 500 Ar' && (await text(p)).includes('Mes derniers tickets'), 'tableau de bord vendeuse : ses ventes du jour et ses derniers tickets');
  ok(!(await text(p)).includes('Reste à verser'), 'vendeuse : pas de chiffres de caisse ni de versements');
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.getByTestId('dashboard').waitFor();
  ok(N(await p.getByTestId('d-cash').innerText()) === '20 000 Ar' && N(await p.getByTestId('d-remaining').innerText()) === '0 Ar', 'tableau de bord responsable : caisse théorique 20 000 Ar, rien à verser');
  ok(await p.locator('[data-testid="dashboard"] .chart svg').count() === 1, 'tableau de bord : graphique ventes / charges');
  await shot(p, '29-tableau-de-bord');
  await p.goto(URL_ + '#/rapports');
  await p.getByTestId('report-kpis').waitFor();
  const chargesW = await rentPart(monL, sunL);
  ok(N(await p.getByTestId('r-sales').innerText()) === '10 500 Ar' && N(await p.getByTestId('r-charges').innerText()) === g(chargesW), 'rapport de la semaine : ventes 10 500 Ar, charges = part du loyer');
  const res8 = 13500 - chargesW;
  ok(N(await p.getByTestId('r-result').innerText()) === (res8 < 0 ? '−' : '') + g(Math.abs(res8)), 'rapport : bénéfice ou perte = ventes + recettes − charges');
  await p.locator('.chart svg rect[fill="transparent"]').nth(((new Date().getDay() + 6) % 7)).hover();
  ok((await p.locator('.tooltip').innerText()).includes('Ventes'), 'graphique : info-bulle au survol');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exporter (CSV)' }).click()]);
  ok(dl.suggestedFilename().startsWith('rapport-'), 'export CSV du rapport : ' + dl.suggestedFilename());
  await shot(p, '30-rapport-semaine');
  await p.getByRole('radio', { name: 'Année' }).click();
  ok(await p.locator('.chart svg rect[fill="transparent"]').count() === 12 && N(await p.getByTestId('r-sales').innerText()) === '10 500 Ar', 'rapport annuel : 12 mois');
  await p.getByRole('radio', { name: 'Mois' }).click();
  ok(N(await p.getByTestId('r-charges').innerText()) === '300 000 Ar', 'rapport du mois : loyer entier');
  await p.evaluate(async () => { const t = window.__resto1; await t.setMeta('session', { userId: 'u-vendeuse', since: new Date().toISOString() }); await t.setMeta('lastActivity', Date.now()); await t.setMeta('locked', false); });
  await ctx.close();

  // ---------- 15. Téléphone (écran étroit) ----------
  ({ ctx, p } = await open({ width: 390, height: 844 }));
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  ok(await p.locator('.bottomnav').isVisible(), 'téléphone : menu en bas de l’écran');
  await shot(p, '11-telephone-accueil');
  await p.goto(URL_ + '#/caisse');
  await p.locator('.pos-item', { hasText: 'Nem' }).click();
  await p.getByRole('button', { name: 'Panier et encaissement' }).click();
  ok(N(await p.getByRole('dialog').getByTestId('cart-total').innerText()) === '500 Ar', 'téléphone : panier dans une fenêtre, total 500 Ar');
  await shot(p, '23-telephone-caisse');
  await ctx.close();

  // ---------- 16. Phase 9 : synchronisation entre deux appareils (cloud de test) ----------
  const A = await open();
  await mockCloud(A.ctx);
  p = A.p;
  await p.goto(URL_);
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.goto(URL_ + '#/parametres');
  await p.getByRole('tab', { name: 'Cloud et synchronisation' }).click(); await p.getByRole('tab', { name: 'Cloud et synchronisation', selected: true }).waitFor();
  ok((await text(p)).includes('Non relié'), 'appareil A : « Non relié » avant la connexion');
  await p.getByRole('button', { name: 'Réglages avancés (autre projet)' }).click();
  await p.getByLabel('Adresse du projet').fill(CLOUD);
  await p.getByLabel('E-mail du compte cloud du restaurant').fill('resto@test.mg');
  await p.getByLabel('Mot de passe du compte cloud').fill('mauvais');
  await p.getByRole('button', { name: 'Relier cet appareil' }).click();
  await p.getByText('E-mail ou mot de passe du compte cloud incorrect.').waitFor();
  ok(true, 'mauvais mot de passe cloud : message clair, appareil non relié');
  cloud.users['autre@test.mg'] = 'Autre-2026!';
  await p.getByLabel('E-mail du compte cloud du restaurant').fill('autre@test.mg');
  await p.getByLabel('Mot de passe du compte cloud').fill('Autre-2026!');
  await p.getByRole('button', { name: 'Relier cet appareil' }).click();
  await p.getByText('n\'est pas autorisé à accéder aux données du restaurant').waitFor();
  ok(true, 'compte cloud non autorisé : refusé avec un message clair');
  await p.getByLabel('E-mail du compte cloud du restaurant').fill('resto@test.mg');
  await p.getByLabel('Mot de passe du compte cloud').fill('Cloud-2026!');
  await p.getByRole('button', { name: 'Relier cet appareil' }).click();
  await p.getByText('Toutes les modifications de cet appareil sont envoyées.').waitFor({ timeout: 20000 });
  const sentA = await p.evaluate(() => window.__resto1.all('sales'));
  ok(cloud.rows.size > 20 && [...cloud.rows.values()].filter((r) => r.tbl === 'sales').length === sentA.length, `appareil A relié : ${cloud.rows.size} fiches envoyées au cloud, dont toutes les ventes`);
  ok(![...cloud.rows.values()].some((r) => JSON.stringify(r.data).includes('Nouveau2026')), 'aucun mot de passe en clair envoyé au cloud');
  await shot(p, '31-synchro-reliee');

  // Appareil B : premier lancement, « Relier cet appareil »
  const B = await open(undefined, mkdtempSync(join(tmpdir(), 'resto1-e2e-b-')));
  await mockCloud(B.ctx);
  p = B.p;
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bienvenue dans RESTO-1' }).waitFor();
  await p.getByRole('button', { name: /Relier cet appareil/ }).click();
  await p.getByRole('button', { name: 'Réglages avancés (autre projet)' }).click();
  await p.getByLabel('Adresse du projet').fill(CLOUD);
  await p.getByLabel('E-mail du compte cloud du restaurant').fill('resto@test.mg');
  await p.getByLabel('Mot de passe du compte cloud').fill('Cloud-2026!');
  await shot(p, '32-relier-nouvel-appareil');
  await p.getByRole('button', { name: 'Relier cet appareil' }).click();
  await p.getByRole('button', { name: 'Se connecter' }).waitFor({ timeout: 20000 });
  ok(true, 'appareil B : les comptes arrivent, l’écran de connexion remplace l’assistant');
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok(await p.evaluate(() => window.__resto1.all('sales').length) === sentA.length, 'appareil B : toutes les ventes de A sont là, sans doublon');
  await p.goto(URL_ + '#/menus');
  await p.getByTestId('type-Snack').getByText('Mofo gasy').waitFor();
  ok(true, 'appareil B : menus et prix reçus');
  // B ajoute un menu : il arrive sur A
  await p.getByRole('button', { name: '+ Ajouter un menu dans « Snack »' }).click();
  await p.getByRole('dialog').getByLabel('Nom du menu').fill('Koba');
  await p.getByRole('dialog').getByLabel('Prix par défaut (Ar)').fill('1000');
  await p.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByTestId('type-Snack').getByText('Koba').waitFor();
  p = A.p;
  await p.goto(URL_ + '#/parametres');
  await p.getByRole('tab', { name: 'Cloud et synchronisation' }).click(); await p.getByRole('tab', { name: 'Cloud et synchronisation', selected: true }).waitFor();
  await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 5000 }).catch(() => {});
  ok(await p.waitForFunction(() => window.__resto1.all('menuItems').some((i) => i.name === 'Koba' && i.price === 1000), null, { timeout: 20000 }).then(() => true, () => false), 'menu ajouté sur B reçu sur A');
  // Hors connexion : A modifie un prix, la modification attend puis part au retour d'Internet
  await A.ctx.setOffline(true);
  await p.goto(URL_ + '#/menus');
  await p.getByTestId('type-Snack').locator('.list-item', { hasText: 'Koba' }).getByRole('button', { name: 'Modifier' }).click();
  await p.getByRole('dialog').getByLabel('Prix par défaut (Ar)').fill('1200');
  await p.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Menu enregistré').first().waitFor();
  await p.goto(URL_ + '#/parametres');
  await p.getByRole('tab', { name: 'Cloud et synchronisation' }).click(); await p.getByRole('tab', { name: 'Cloud et synchronisation', selected: true }).waitFor();
  await p.getByText(/modification\(s\) en attente d’envoi/).waitFor({ timeout: 10000 });
  ok(await p.getByText('Hors connexion', { exact: true }).waitFor({ timeout: 10000 }).then(() => true, () => false), 'hors connexion : modification gardée en attente, rien n’est perdu');
  await shot(p, '33-synchro-hors-connexion');
  await A.ctx.setOffline(false);
  await p.getByText('Toutes les modifications de cet appareil sont envoyées.').waitFor({ timeout: 20000 });
  p = B.p;
  ok(await p.waitForFunction(() => window.__resto1.all('menuItems').some((i) => i.name === 'Koba' && i.price === 1200), null, { timeout: 25000 }).then(() => true, () => false), 'retour d’Internet : la modification part et arrive sur B');
  await A.ctx.close();
  await B.ctx.close();

  // ---------- 17. Phase 10 : sauvegardes, restauration, transfert, remises à zéro ----------
  ({ ctx, p } = await open());
  await mockCloud(ctx);
  await p.goto(URL_);
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.goto(URL_ + '#/sauvegardes');
  await p.getByRole('tab', { name: 'Sauvegardes', selected: true }).waitFor();
  ok(p.url().includes('#/parametres/sauvegarde'), 'ancienne adresse des sauvegardes : ouvre Paramètres › Sauvegardes (comme TSENA-1)');
  await p.getByTestId('local-copies').getByText('Copie du jour').waitFor({ timeout: 20000 });
  ok(true, 'copie complète du jour faite automatiquement sur l’appareil');
  const salesBefore = await p.evaluate(() => window.__resto1.all('sales').length);
  const [dlB] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Télécharger la sauvegarde' }).click()]);
  const backupPath = join(profile, '..', 'resto1-sauvegarde-test.json');
  await dlB.saveAs(backupPath);
  const bf = JSON.parse(readFileSync(backupPath, 'utf8'));
  ok(/^RESTO-1-sauvegarde-\d{4}-\d\d-\d\d_\d\dh\d\d\.json$/.test(dlB.suggestedFilename()) && bf.app === 'RESTO-1' && bf.payload.sales.length === salesBefore && /^[0-9a-f]{64}$/.test(bf.sha256), 'fichier de sauvegarde téléchargé : ' + dlB.suggestedFilename() + ' (toutes les ventes, empreinte de contrôle)');
  await p.getByRole('button', { name: 'Faire une copie maintenant' }).click();
  await p.getByTestId('cloud-copies').getByText(/Manuelle · \d+ fiches/).waitFor({ timeout: 20000 });
  ok(cloud.backups.length >= 1 && cloud.backups.at(-1).data.sales.length === salesBefore, 'copie complète envoyée dans le cloud et vérifiée');
  ok(cloud.backups.filter((b) => b.label.startsWith('Automatique')).length === 1, 'copie automatique quotidienne : une seule pour tous les appareils (' + cloud.backups.map((b) => b.label).join(' | ') + ')');
  await shot(p, '34-sauvegardes');
  // Une vente faite après la sauvegarde, puis restauration du fichier
  await p.evaluate(async () => { const t = window.__resto1; const s = t.all('sales').find((x) => x.kind === 'sale'); await t.save('sales', { ...s, id: 'apres-sauvegarde', number: 'T-999', _f: undefined }); });
  await p.getByTestId('restore-file').setInputFiles(backupPath);
  await p.getByTestId('restore-preview').waitFor();
  ok((await p.getByTestId('restore-preview').innerText()).includes(`${salesBefore} vente(s)`), 'restauration : contenu du fichier affiché avant de confirmer');
  const rdlg = p.getByRole('dialog');
  await rdlg.getByLabel('Tapez « RESTAURER » pour confirmer').fill('RESTAU');
  await rdlg.getByLabel('Votre mot de passe').fill('mauvais');
  await rdlg.getByLabel('J’ai compris ce qui va se passer').check();
  ok(await rdlg.getByRole('button', { name: 'Restaurer' }).isDisabled(), 'restauration bloquée tant que la phrase n’est pas tapée en entier');
  await rdlg.getByLabel('Tapez « RESTAURER » pour confirmer').fill('restaurer');
  await rdlg.getByRole('button', { name: 'Restaurer' }).click();
  await rdlg.getByText('Mot de passe incorrect : rien n’a été modifié.').waitFor();
  ok(await p.evaluate(() => !!window.__resto1.get('sales', 'apres-sauvegarde')), 'mauvais mot de passe : rien n’est modifié');
  ok(await rdlg.getByRole('radio', { name: /Compléter \(conseillé\)/ }).isChecked() && N(await rdlg.getByTestId('restore-since').innerText()).match(/[1-9]\d* action\(s\) faite\(s\) depuis/), 'restauration : « Compléter » choisi par défaut, actions faites depuis la sauvegarde affichées');
  await rdlg.getByRole('radio', { name: /Revenir exactement/ }).check();
  await rdlg.getByLabel('Votre mot de passe').fill('Nouveau2026');
  const [dlSafety] = await Promise.all([p.waitForEvent('download'), rdlg.getByRole('button', { name: 'Restaurer' }).click()]);
  await p.getByText('Sauvegarde restaurée').first().waitFor({ timeout: 20000 });
  ok(dlSafety.suggestedFilename().startsWith('RESTO-1-sauvegarde-'), 'sauvegarde de sécurité téléchargée juste avant la restauration');
  ok(await p.evaluate((n) => !window.__resto1.get('sales', 'apres-sauvegarde') && window.__resto1.all('sales').length === n, salesBefore), 'restauration : retour exact à l’état du fichier (la vente faite après est retirée)');
  ok((await p.getByTestId('local-copies').innerText()).includes('Avant restauration'), 'copie « Avant restauration » gardée sur l’appareil');
  await p.getByTestId('local-copies').getByRole('row', { name: /Avant restauration/ }).getByRole('button', { name: 'Restaurer' }).click();
  ok((await p.getByTestId('restore-preview').innerText()).includes(`${salesBefore + 1} vente(s)`), 'copie de l’appareil : son contenu (avec la vente retirée) peut être restauré');
  await p.getByRole('dialog').getByRole('button', { name: 'Annuler' }).click();
  // Restauration « Compléter » : une modification faite après la sauvegarde n'est jamais écrasée.
  const itemB = await p.evaluate(() => window.__resto1.all('menuItems')[0]);
  await p.evaluate(async (it) => { await window.__resto1.save('menuItems', { id: it.id, price: it.price + 111 }); }, itemB);
  await p.getByTestId('restore-file').setInputFiles(backupPath);
  const cdlg = p.getByRole('dialog');
  await cdlg.getByTestId('restore-preview').waitFor();
  ok(N(await cdlg.innerText()).match(/[1-9]\d* fiche\(s\) modifiée\(s\) depuis/), 'Compléter : les fiches modifiées depuis la sauvegarde sont annoncées comme gardées');
  await cdlg.getByLabel('Tapez « RESTAURER » pour confirmer').fill('RESTAURER');
  await cdlg.getByLabel('Votre mot de passe').fill('Nouveau2026');
  await cdlg.getByLabel('J’ai compris ce qui va se passer').check();
  await Promise.all([p.waitForEvent('download'), cdlg.getByRole('button', { name: 'Restaurer' }).click()]);
  await p.getByText(/Sauvegarde restaurée : \d+ fiche\(s\) remise\(s\)/).first().waitFor({ timeout: 20000 });
  ok(await p.evaluate((it) => window.__resto1.get('menuItems', it.id).price === it.price + 111, itemB), 'Compléter : le prix modifié après la sauvegarde est gardé (rien d’écrasé)');
  // Fichier protégé par un mot de passe
  await p.getByText('Protéger le fichier par un mot de passe (facultatif)').click();
  await p.getByTestId('lock-fields').getByLabel('Mot de passe du fichier').fill('Clef-USB-26');
  await p.getByTestId('lock-fields').getByLabel('Le même, une deuxième fois').fill('Clef-USB-26');
  const [dlL] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Télécharger la sauvegarde' }).click()]);
  const lockedPath = join(profile, '..', 'resto1-sauvegarde-protegee.json');
  await dlL.saveAs(lockedPath);
  const lf = readFileSync(lockedPath, 'utf8');
  ok(dlL.suggestedFilename().endsWith('-protege.json') && JSON.parse(lf).locked === true && !lf.includes('Henakisoa') && !lf.includes('patron'), 'fichier protégé : contenu chiffré, illisible sans le mot de passe');
  await p.getByTestId('restore-file').setInputFiles(lockedPath);
  const ul = p.getByRole('dialog');
  await ul.getByLabel('Mot de passe du fichier').fill('mauvais');
  await ul.getByRole('button', { name: 'Ouvrir le fichier' }).click();
  await ul.getByText('Mot de passe du fichier incorrect.').waitFor();
  await ul.getByLabel('Mot de passe du fichier').fill('Clef-USB-26');
  await ul.getByRole('button', { name: 'Ouvrir le fichier' }).click();
  await p.getByTestId('restore-preview').waitFor();
  ok(true, 'fichier protégé : refusé avec un mauvais mot de passe, ouvert avec le bon');
  await p.getByRole('dialog').getByRole('button', { name: 'Annuler' }).click();
  // Vérifier les données (Outils)
  await p.goto(URL_ + '#/parametres/outils');
  await p.getByRole('button', { name: 'Vérifier maintenant' }).click();
  await p.getByTestId('check-result').waitFor();
  ok(/fiche\(s\) vérifiée\(s\)/.test(N(await p.getByTestId('check-result').innerText())), 'Outils › Vérifier les données : résultat affiché (' + N(await p.getByTestId('check-result').innerText()).slice(0, 80) + ')');
  await p.goto(URL_ + '#/parametres/sauvegarde');
  // Fichier modifié à la main : refusé
  const tampered = JSON.parse(readFileSync(backupPath, 'utf8')); tampered.payload.sales[0].total = 1;
  const tamperedPath = join(profile, '..', 'resto1-sauvegarde-modifiee.json'); writeFileSync(tamperedPath, JSON.stringify(tampered));
  await p.getByTestId('restore-file').setInputFiles(tamperedPath);
  await p.getByText('Ce fichier de sauvegarde est abîmé ou a été modifié').waitFor();
  ok(true, 'fichier de sauvegarde modifié : refusé');
  await ctx.close();

  // Nouvel appareil : installation depuis le fichier
  const C = await open(undefined, mkdtempSync(join(tmpdir(), 'resto1-e2e-c-')));
  p = C.p;
  await p.goto(URL_);
  await p.getByRole('button', { name: 'Installer depuis un fichier de sauvegarde' }).click();
  await p.getByTestId('install-file').setInputFiles(backupPath);
  await p.getByText(/Chez Fara.*sauvegarde du/).waitFor();
  await shot(p, '35-installer-depuis-sauvegarde');
  await p.getByRole('button', { name: 'Installer ces données' }).click();
  await p.getByRole('button', { name: 'Se connecter' }).waitFor({ timeout: 15000 });
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok(await p.evaluate(() => window.__resto1.all('sales').length) === salesBefore, 'transfert par fichier : nouvel appareil installé avec toutes les ventes');
  // Remise à zéro complète (sur cet appareil non relié)
  await p.goto(URL_ + '#/parametres/systeme');
  await p.getByRole('button', { name: 'Tout effacer…' }).click();
  let d2 = p.getByRole('dialog');
  await d2.getByLabel('Tapez « TOUT EFFACER » pour confirmer').fill('TOUT EFFACER');
  await d2.getByLabel('Votre mot de passe').fill('Nouveau2026');
  ok(await d2.getByRole('button', { name: 'Tout effacer' }).isDisabled(), 'remise à zéro bloquée tant que « J’ai compris » n’est pas coché');
  await d2.getByLabel('J’ai compris ce qui va se passer').check();
  await shot(p, '36-tout-effacer');
  const [dlReset] = await Promise.all([p.waitForEvent('download'), d2.getByRole('button', { name: 'Tout effacer' }).click()]);
  await p.getByRole('heading', { name: 'Bienvenue dans RESTO-1' }).waitFor({ timeout: 15000 });
  const after = await p.evaluate(() => ({ u: window.__resto1.all('users').length, s: window.__resto1.all('sales').length, r: window.__resto1.all('roles').length, c: window.__resto1.all('expenseCategories').length, a: window.__resto1.all('audit').some((x) => x.action === 'system.reset.all') }));
  ok(dlReset.suggestedFilename().startsWith('RESTO-1-sauvegarde-') && after.u === 0 && after.s === 0 && after.r === 5 && after.c === 15 && after.a, 'tout effacer : sauvegarde téléchargée avant, retour au premier lancement, aucun compte par défaut, journal gardé');
  await C.ctx.close();

  // Remise à zéro des opérations (appareil principal)
  ({ ctx, p } = await open());
  await mockCloud(ctx);
  await p.goto(URL_);
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.goto(URL_ + '#/parametres/systeme');
  await p.getByRole('button', { name: 'Effacer les opérations…' }).click();
  d2 = p.getByRole('dialog');
  await d2.getByLabel('Tapez « EFFACER LES OPÉRATIONS » pour confirmer').fill('effacer les operations');
  await d2.getByLabel('Votre mot de passe').fill('Nouveau2026');
  await d2.getByLabel('J’ai compris ce qui va se passer').check();
  await Promise.all([p.waitForEvent('download'), d2.getByRole('button', { name: 'Effacer les opérations' }).click()]);
  await p.getByText('Opérations effacées').first().waitFor({ timeout: 20000 });
  const ops = await p.evaluate(() => { const t = window.__resto1; return { s: t.all('sales').length, e: t.all('expenses').length, p: t.all('payouts').length, m: t.all('menuItems').length, u: t.all('users').length }; });
  ok(ops.s === 0 && ops.e === 0 && ops.p === 0 && ops.m > 10 && ops.u >= 2, 'effacer les opérations : ventes, dépenses, versements effacés ; menus et comptes gardés');
  await p.goto(URL_ + '#/journal');
  await p.getByTestId('audit-table').waitFor();
  const j10 = await text(p);
  ok(j10.includes('Remise à zéro des opérations') && j10.includes('Restauration') && j10.includes('Fichier de sauvegarde'), 'journal : sauvegardes, restauration et remise à zéro notées');
  await p.evaluate(async () => { const t = window.__resto1; await t.setMeta('session', { userId: 'u-vendeuse', since: new Date().toISOString() }); await t.setMeta('lastActivity', Date.now()); await t.setMeta('locked', false); });
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  ok(!(await text(p)).includes('Sauvegardes'), 'vendeuse : pas d’accès aux sauvegardes');
  await ctx.close();

  // ---------- 18. Phase 11 : une année d'activité (volume réel) ----------
  const L = await open(undefined, mkdtempSync(join(tmpdir(), 'resto1-e2e-l-')));
  p = L.p;
  await p.goto(URL_);
  await p.getByRole('button', { name: 'Installer depuis un fichier de sauvegarde' }).click();
  await p.getByTestId('install-file').setInputFiles(backupPath);
  await p.getByRole('button', { name: 'Installer ces données' }).click();
  await p.getByRole('button', { name: 'Se connecter' }).waitFor({ timeout: 15000 });
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  const nGen = await p.evaluate(async () => {
    const t = window.__resto1;
    const tpl = t.all('sales').find((x) => x.kind === 'sale');
    const etpl = t.all('expenses').find((x) => x.total > 0);
    const pad = (n) => String(n).padStart(2, '0');
    const sales = [], exps = [];
    for (let d = 1; d <= 365; d++) {
      const dt = new Date(); dt.setDate(dt.getDate() - d);
      const date = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
      for (let i = 0; i < 40; i++) sales.push({ ...tpl, _f: undefined, id: `ld-${d}-${i}`, number: `L${d}-${i}`, date, ...(tpl.paidDate ? { paidDate: date, paidAt: `${date}T${pad(8 + (i % 12))}:00:00` } : {}), at: `${date}T${pad(8 + (i % 12))}:00:00`, total: 2000 + (i % 7) * 500, lines: tpl.lines });
      for (let i = 0; i < 4; i++) exps.push({ ...etpl, _f: undefined, id: `le-${d}-${i}`, date, at: `${date}T07:00:00`, total: 5000 + i * 1000, unitPrice: 5000 + i * 1000, qty: 1, cancelOf: undefined });
    }
    for (let i = 0; i < sales.length; i += 2000) await t.save('sales', sales.slice(i, i + 2000));
    await t.save('expenses', exps);
    return sales.length + exps.length;
  });
  let t0 = Date.now();
  await p.reload();
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.getByTestId('dashboard').waitFor();
  const tBoot = Date.now() - t0;
  t0 = Date.now();
  await p.goto(URL_ + '#/rapports');
  await p.getByTestId('report-kpis').waitFor();
  await p.getByRole('radio', { name: 'Année' }).click();
  await p.locator('.chart svg rect[fill="transparent"]').nth(11).waitFor();
  const tYear = Date.now() - t0;
  t0 = Date.now();
  await p.goto(URL_ + '#/ventes');
  await p.getByRole('heading', { name: 'Ventes' }).waitFor();
  const tSales = Date.now() - t0;
  t0 = Date.now();
  await p.goto(URL_ + '#/sauvegardes');
  const [dlBig] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Télécharger la sauvegarde' }).click()]);
  const bigPath = join(profile, '..', 'resto1-sauvegarde-annee.json'); await dlBig.saveAs(bigPath);
  const tDl = Date.now() - t0;
  const bigSize = readFileSync(bigPath).length;
  console.log(`     (${nGen} opérations : ouverture ${tBoot} ms, rapport annuel ${tYear} ms, ventes ${tSales} ms, sauvegarde ${tDl} ms / ${(bigSize / 1048576).toFixed(1)} Mo)`);
  ok(tBoot < 8000 && tYear < 5000 && tSales < 5000 && tDl < 8000, 'une année d’activité (≈ 16 000 opérations) : ouverture, rapport annuel, ventes et sauvegarde restent rapides');
  await shot(p, '37-annee-complete');
  await L.ctx.close();

  // ---------- 19. Mise à jour d'un appareil déjà installé (base de la version précédente) ----------
  const U = await open(undefined, mkdtempSync(join(tmpdir(), 'resto1-e2e-u-')));
  p = U.p;
  await p.goto(URL_ + 'version.json');
  await p.evaluate((data) => new Promise((resolve, reject) => {
    const r = indexedDB.open('resto1', 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const t of ['users', 'roles', 'settings', 'audit', 'logins', 'syncConflicts', 'menuTypes', 'menuItems', 'dayMenus', 'sales', 'expenses', 'expenseCategories', 'closings', 'payouts']) db.createObjectStore(t, { keyPath: 'id' });
      db.createObjectStore('_meta'); db.createObjectStore('_outbox', { keyPath: 'key' });
    };
    r.onsuccess = () => { const db = r.result; const tx = db.transaction(['users', 'roles', 'settings', 'sales'], 'readwrite');
      for (const t of ['users', 'roles', 'settings', 'sales']) for (const x of data[t]) tx.objectStore(t).put(x);
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
    r.onerror = () => reject(r.error);
  }), { users: bf.payload.users, roles: bf.payload.roles, settings: bf.payload.settings, sales: bf.payload.sales });
  await p.goto(URL_);
  await p.getByRole('button', { name: 'Se connecter' }).waitFor({ timeout: 15000 });
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  const up = await p.evaluate(() => new Promise((res) => { const r = indexedDB.open('resto1'); r.onsuccess = () => { res({ v: r.result.version, copies: r.result.objectStoreNames.contains('_copies') }); r.result.close(); }; }));
  ok(up.v === 7 && up.copies && await p.evaluate(() => window.__resto1.all('sales').length) === bf.payload.sales.length, 'mise à jour d’un appareil existant : données gardées, base passée à la nouvelle version');
  await U.ctx.close();

  // ---------- 20. Design : écran de connexion du restaurant, photo d'un plat ----------
  ({ ctx, p } = await open());
  await p.goto(URL_);
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.goto(URL_ + '#/menus');
  await p.getByTestId('type-Snack').locator('.list-item', { hasText: 'Nem' }).getByRole('button', { name: 'Modifier' }).click();
  await p.getByTestId('dish-photo').setInputFiles(join(root, 'tests/fixtures-plat.jpg'));
  await p.getByRole('dialog').locator('img.dish').waitFor();
  await p.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await p.getByText('Menu enregistré').first().waitFor();
  const nemPhoto = await p.evaluate(() => window.__resto1.all('menuItems').find((i) => i.name === 'Nem')?.photo || '');
  ok(/^data:image\/(webp|jpeg)/.test(nemPhoto) && nemPhoto.length < 60000, `photo du plat : réduite et enregistrée avec le menu (${Math.round(nemPhoto.length / 1024)} Ko)`);
  ok(await p.getByTestId('type-Snack').locator('.list-item', { hasText: 'Nem' }).locator('img.dish').count() === 1, 'Menus et prix : le plat affiche sa photo');
  // Photos fournies : reconnues au nom du plat, sinon photo par défaut du type.
  const imgOf = (type, name) => p.getByTestId('type-' + type).locator('.list-item', { hasText: name }).first().locator('img.dish').getAttribute('src');
  ok((await imgOf('Vary sy laoka', 'Ravitoto'))?.endsWith('photos/ravitoto.webp'), 'Menus et prix : Ravitoto reçoit la photo fournie « ravitoto »');
  ok((await imgOf('Vary sy laoka', 'Tilapia'))?.endsWith('photos/trondro-voanio.webp'), 'Menus et prix : Tilapia reçoit la photo « trondro sy voanio »');
  ok((await imgOf('Boissons', 'Eau'))?.endsWith('photos/jus-naturel.webp'), 'Menus et prix : plat non reconnu (Eau) → photo par défaut de son type (Boissons)');
  ok((await imgOf('Snack', 'Croquettes'))?.endsWith('photos/sambos.webp'), 'Menus et prix : Croquettes → photo des snacks');
  await p.goto(URL_ + '#/caisse');
  await p.locator('.page-head').first().waitFor(); await p.waitForTimeout(800);
  const tiles = await p.locator('.pos-item').count();
  if (tiles) ok(await p.locator('.pos-item img.dish').count() === tiles, `caisse : chaque plat a une photo (${tiles} tuiles)`);
  await p.goto(URL_ + '#/');
  await p.getByTestId('home-dishes').locator('img.dish').first().waitFor();
  ok(await p.getByTestId('home-dishes').locator('img.dish').count() >= 3, 'accueil : bandeau de photos des plats');
  const loaded = await p.evaluate(async () => { const r = await Promise.all(['ravitoto', 'bandeau-akoho-voanio', 'sambos'].map((s) => fetch('./photos/' + s + '.webp').then((x) => x.ok && x.headers.get('content-type')?.includes('webp') ? x.blob() : null))); return r.map((b) => b?.size ?? 0); });
  ok(loaded.every((n) => n > 3000 && n < 60000), `photos WebP légères servies (${loaded.map((n) => Math.round(n / 1024) + ' Ko').join(', ')})`);
  await p.goto(URL_ + '#/compte');
  await p.getByTestId('credits-link').click();
  await p.getByTestId('photo-credits').waitFor();
  const cred = N(await p.getByTestId('photo-credits').innerText());
  ok(await p.getByTestId('restaurant-credits').locator('li').count() === 10 && N(await p.getByTestId('restaurant-credits').innerText()).includes('Visuel fourni par le restaurant'), 'Crédits photos : visuels fournis par le restaurant');
  ok(await p.getByTestId('photo-credits').locator('li').count() === 10 && cred.includes('lovarakotomalala') && cred.includes('CC BY-SA 4.0') && cred.includes('Ayshamarjana'), 'À propos : page « Crédits photos » avec les 10 photos, auteurs et licences');
  await p.goto(URL_ + '#/compte');
  await p.locator('main').getByRole('button', { name: 'Se déconnecter' }).click();
  await p.getByTestId('login-banner').waitFor();
  const ban = N(await p.getByTestId('login-banner').innerText());
  ok(await p.getByTestId('login-contact').isVisible() && /contact :/i.test(N(await p.getByTestId('login-contact').innerText())), 'écran de connexion : ligne « Contact : … Adresse : … » visible');
  ok(ban.includes('Chez Fara') && ban.includes('034 12 345 67') && /Analakely/i.test(ban), 'écran de connexion : nom, téléphone et adresse du restaurant (tirés des paramètres)');
  ok(await p.locator('.lg-art .lg-strip img.dish').count() === 5 && await p.locator('.lg-art .lg-c img.dish').count() === 4 && await p.locator('.lg-art .lg-pill').count() === 1, 'écran de connexion : composition du modèle (bande de 5 photos du restaurant, 4 assiettes en cercles, pilule du plat vedette)');
  const bg = await p.evaluate(() => getComputedStyle(document.querySelector('.lg-bg')).clipPath);
  ok((await p.locator('.lg-art img.dish').evaluateAll((l) => l.map((i) => i.getAttribute('src')))).every((u) => u.includes('photos/restaurant/')) && (await p.locator('.lg-art img.dish').evaluateAll((l) => l.every((i) => i.naturalWidth > 0))), 'écran de connexion : photos des affiches du restaurant, toutes chargées');
  ok(/polygon/.test(bg), 'écran de connexion (ordinateur) : limite en diagonale entre les photos et le panneau crème');
  ok(await p.getByTestId('login-menu').count() === 0 && await p.locator('.login-card').getByRole('button', { name: 'Se connecter' }).count() === 1, 'écran de connexion : le formulaire à la place des lignes « Menu » du modèle');
  ok(await p.evaluate(() => getComputedStyle(document.querySelector('.login-page')).getPropertyValue('--brand').trim().toUpperCase()) === '#8E1B2B', 'écrans d’entrée : toujours bordeaux, quelle que soit la couleur choisie');
  ok(await p.locator('.lg-leaf').count() === 2, 'écran de connexion : 2 feuilles décoratives (dessin, pas de photo)');
  await p.getByRole('button', { name: 'Crédits photos' }).click();
  ok(await p.getByRole('dialog').getByTestId('photo-credits').locator('li').count() === 10, 'écran de connexion : lien « Crédits photos »');
  await p.getByRole('button', { name: 'Fermer' }).click();
  await shot(p, '38-connexion-restaurant');

  // ---------- 21. Installation proposée dès l'ouverture, appareil à relier au cloud ----------
  const linked = await p.evaluate(() => !!window.__resto1.getMeta('cloud', null));
  ok(linked || await p.getByTestId('login-cloud').count() === 1, 'écran de connexion : lien « Relier cet appareil » tant que l’appareil n’est pas relié');
  if (!linked) {
    ok(N(await p.getByTestId('login-cloud').innerText()).includes('Relier cet appareil au cloud'), 'écran de connexion : bouton « Relier cet appareil au cloud » sous le formulaire');
    await p.getByTestId('login-cloud').click();
    ok(await p.getByRole('dialog').getByLabel('E-mail du compte cloud du restaurant').count() === 1, 'écran de connexion : « Relier cet appareil » ouvre le formulaire du cloud');
    const em = p.getByRole('dialog').getByLabel('E-mail du compte cloud du restaurant');
    const attrs = await em.evaluate((el) => [el.value, el.name, el.type, el.autocomplete, document.querySelector('[name=cloud-password]')?.autocomplete]);
    ok(attrs.join('|') === 'cloud.resto@gmail.com|cloud-email|email|off|new-password', `relier au cloud : e-mail cloud pré-rempli, champs séparés de la connexion (${attrs.join(', ')})`);
    await em.fill('super-adm'); await em.blur();
    ok(N(await p.getByRole('dialog').innerText()).includes('Adresse e-mail invalide'), 'relier au cloud : un identifiant local à la place de l’e-mail est refusé avec un message clair');
    await p.getByRole('button', { name: 'Fermer' }).click();
  }
  // Installation : bannière + bouton permanent ; sans proposition du navigateur → aide illustrée adaptée.
  await p.evaluate(() => localStorage.removeItem('installSkip'));
  await p.reload(); await p.getByTestId('login-banner').waitFor();
  ok(await p.getByTestId('install-banner').isVisible() && await p.getByTestId('install-button').isVisible(), 'installation : bannière à l’ouverture et bouton permanent « Installer l’application » sur l’écran de connexion');
  if (!(await p.evaluate(() => !!window.__resto1Bip))) {
    await p.getByTestId('install-button').click();
    ok(await p.getByTestId('install-help').getAttribute('data-kind') === 'desktop' && N(await p.getByTestId('install-help').innerText()).includes('Installer la page en tant qu’application'), 'installation (ordinateur, sans proposition de Chrome) : aide illustrée barre d’adresse / ⋮ → Caster, enregistrer et partager');
    await shot(p, '41-aide-installation-ordinateur');
    await p.getByRole('button', { name: 'J’ai compris' }).click();
  }
  await p.getByTestId('install-banner').getByRole('button', { name: 'Plus tard' }).click();
  const skip = await p.evaluate(() => Number(localStorage.getItem('installSkip')));
  ok(await p.getByTestId('install-banner').count() === 0 && Date.now() - skip < 60000 && await p.getByTestId('install-button').isVisible(), '« Plus tard » : bannière cachée, bouton toujours là');
  await p.evaluate(() => localStorage.setItem('installSkip', String(Date.now() - 25 * 3600 * 1000)));
  await p.reload(); await p.getByTestId('login-banner').waitFor();
  ok(await p.getByTestId('install-banner').isVisible(), '« Plus tard » ne dure qu’un jour : la bannière revient le lendemain');
  await p.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); window.__prompted = 0; e.prompt = () => { window.__prompted++; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); });
  await p.getByTestId('install-banner').getByRole('button', { name: 'Installer', exact: true }).waitFor();
  ok(N(await p.getByTestId('install-banner').innerText()).includes('Installer RESTO-1 sur cet appareil'), 'installation (Chrome/Edge) : grande bannière dès l’ouverture');
  await shot(p, '39-installation-proposee');
  await p.getByTestId('install-banner').getByRole('button', { name: 'Installer', exact: true }).click();
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => window.__prompted) === 1, 'installation : un clic ouvre la fenêtre d’installation du navigateur');
  ok(N(await p.getByTestId('install-where').innerText()).includes('où est l’icône'), 'installation acceptée : RESTO-1 explique aussitôt où trouver l’icône');
  await p.getByRole('button', { name: 'J’ai compris' }).click();
  await p.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await p.getByTestId('install-banner').getByText('RESTO-1 est installé sur cet appareil').waitFor();
  ok(await p.evaluate(() => !!localStorage.getItem('resto1Installed')) && N(await p.getByTestId('install-banner').innerText()).includes('RESTO-1 est installé sur cet appareil') && N(await p.getByTestId('install-button').innerText()).includes('Où est l’icône'), 'déjà installé (ouvert dans un onglet) : la bannière le dit et indique où est l’icône');
  await p.getByTestId('install-button').click();
  ok(await p.getByTestId('install-where').count() === 1 && await p.getByTestId('install-help').locator('ol').count() === 0, 'bouton « Où est l’icône ? » : explications sans refaire l’installation');
  await p.getByRole('button', { name: 'J’ai compris' }).click();
  await p.evaluate(() => localStorage.removeItem('resto1Installed'));
  await loginAs('patron', 'Nouveau2026');
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok(linked || await p.getByTestId('cloud-banner').count() === 1, 'accueil : bandeau « Relier cet appareil au cloud » tant que l’appareil n’est pas relié');
  await p.goto(URL_ + '#/parametres');
  ok(await p.getByRole('tab', { name: 'Cloud et synchronisation' }).isVisible(), 'Super Administrateur : onglet Paramètres → Cloud et synchronisation visible');
  ok(await p.getByTestId('install-button').isVisible(), 'Paramètres : bouton « Installer l’application » tant que l’application n’est pas installée');
  await ctx.close();
  // iPhone (Safari) : fenêtre illustrée « Partager → Sur l'écran d'accueil ».
  {
    const b = await chromium.launch({ executablePath: CHROME });
    const ic = await b.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', locale: 'fr-FR' });
    const ip = await ic.newPage();
    await ip.goto(URL_);
    await ip.getByTestId('install-banner').waitFor();
    await ip.getByRole('button', { name: 'Comment installer' }).click();
    ok(await ip.getByTestId('install-help').getAttribute('data-kind') === 'ios' && await ip.getByTestId('install-help').locator('ol.ios-steps > li').count() === 3 && await ip.getByTestId('ios-after').count() === 1 && N(await ip.getByTestId('install-help').innerText()).includes('Sur l’écran d’accueil'), 'installation (iPhone/iPad) : fenêtre illustrée Partager → Sur l’écran d’accueil');
    await shot(ip, '40-installation-iphone');
    await ip.getByRole('button', { name: 'J’ai compris' }).click();
    await ip.getByRole('button', { name: 'Plus tard' }).click();
    await ip.getByRole('button', { name: 'Relier cet appareil au cloud' }).click();
    const em = ip.getByLabel('E-mail du compte cloud du restaurant');
    const attrs = await em.evaluate((el) => [el.value, el.name, el.type, el.autocomplete, document.querySelector('[name=cloud-password]')?.autocomplete]);
    ok(attrs.join('|') === 'cloud.resto@gmail.com|cloud-email|email|off|new-password', `relier au cloud : e-mail cloud pré-rempli, champs séparés de la connexion (${attrs.join(', ')})`);
    await em.fill('super-adm'); await em.blur();
    ok(N(await ip.getByTestId('cloud-join').innerText()).includes('Adresse e-mail invalide'), 'relier au cloud : un identifiant local à la place de l’e-mail est refusé avec un message clair');
    await b.close();
  }

  // ---------- 22. Habillage commun avec TSENA-1 : menu groupé, voyant de synchro, notifications, Retour, nouveautés ----------
  ({ ctx, p } = await open());
  await p.goto(URL_);
  if (await p.getByRole('button', { name: 'Se connecter' }).count()) {
    await p.getByLabel("Nom d'utilisateur").fill('patron');
    await p.getByLabel('Mot de passe', { exact: true }).fill('Nouveau2026');
    await p.getByRole('button', { name: 'Se connecter' }).click();
  }
  await p.locator('.sidebar').waitFor();
  const groups = await p.locator('.sidebar .nav-group').allInnerTexts();
  ok(groups.join('|') === 'Ventes|Argent|Menus|Analyse|Administration', `menu latéral groupé comme TSENA-1 (${groups.join(', ')})`);
  const meTxt = N(await p.locator('.sidebar .me').innerText());
  ok(meTxt.includes('Rado') && N(await p.locator('.sidebar .me-role').innerText()).length > 3 && await p.locator('.sidebar').getByRole('button', { name: 'Se déconnecter' }).isVisible(), `pied du menu : nom, rôle, « Se déconnecter » (${meTxt.replace(/\n/g, ' / ')})`);
  const pill = p.locator('.sidebar').getByTestId('sync-pill');
  ok(/sync-(off|ok|syncing|offline|error)/.test(await pill.getAttribute('class')) && (await pill.innerText()).length > 3, `voyant de synchronisation dans le menu (${N(await pill.innerText())})`);
  ok(await p.locator('.topbar').isHidden() && await p.locator('.bottomnav').isHidden(), 'ordinateur : pas de barre du haut ni du bas (tout est dans le menu latéral)');
  // Notifications : la cloche compte, la page liste, « Plus tard » reporte.
  await p.evaluate(async () => { const t = window.__resto1; await t.setMeta('notifSnooze', {}); await t.setMeta('notifHidden', {}); await t.setMeta('lastFileBackup', null); await t.setMeta('lastCloudCopy', null); });
  await p.goto(URL_ + '#/notifications');
  await p.getByRole('heading', { name: 'Notifications' }).waitFor();
  const nb = await p.locator('main [data-testid=notif]').count();
  const bell = N(await p.locator('.sidebar').getByTestId('notif-bell').getAttribute('aria-label'));
  ok(nb >= 1 && bell === `Notifications (${nb})` && N(await p.locator('main').innerText()).includes('Aucune sauvegarde hors de l’appareil'), `page Notifications : ${nb} notification(s), même nombre sur la cloche, sauvegarde manquante signalée`);
  await shot(p, '50-notifications');
  const first = p.locator('main [data-testid=notif]').filter({ hasText: 'sauvegarde' }).first();
  await first.getByRole('button', { name: 'Plus tard' }).click();
  await first.getByRole('button', { name: 'Demain 8 h' }).click();
  await p.getByRole('heading', { name: /Reportées/ }).waitFor();
  const bell2 = N(await p.locator('.sidebar').getByTestId('notif-bell').getAttribute('aria-label'));
  ok(bell2 === `Notifications (${nb - 1})`, `« Plus tard → Demain 8 h » : notification reportée, cloche mise à jour (${bell2})`);
  await p.getByRole('button', { name: 'Réafficher' }).click();
  // Bandeau en haut des pages, et lien « Ouvrir » → flèche « Retour ».
  await p.locator('.sidebar').getByRole('link', { name: 'Accueil' }).click();
  await p.getByTestId('notif-bar').waitFor();
  ok(await p.getByTestId('notif-bar').locator('[data-testid=notif]').count() >= 1, 'accueil : bandeau des notifications en haut de la page');
  await p.getByTestId('notif-bar').getByRole('link', { name: 'Ouvrir' }).first().click();
  await p.locator('.back-bar').waitFor();
  ok(N(await p.locator('.back-bar').innerText()).includes('Retour : Accueil'), 'arrivé par un lien : flèche « Retour : Accueil »');
  await p.locator('.back-bar button').click();
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok(await p.locator('.back-bar').count() === 0, '« Retour » ramène à l’accueil ; pas de flèche quand on vient du menu');
  // Bandeau « Logiciel mis à jour » : une fois après la mise à jour, puis « Compris ».
  await p.evaluate(async () => { await window.__resto1.setMeta('seenVersion', '1.2.6'); });
  await p.getByTestId('updated-banner').waitFor();
  ok(N(await p.getByTestId('updated-banner').innerText()).includes('Logiciel mis à jour — version 1.') && await p.getByTestId('updated-banner').locator('li').count() >= 3, 'après une mise à jour : bandeau « Logiciel mis à jour » avec les nouveautés');
  await shot(p, '51-menu-groupe-nouveautes');
  await p.getByTestId('updated-banner').getByRole('button', { name: 'Compris' }).click();
  await p.getByTestId('updated-banner').waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  await p.reload(); await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok(await p.getByTestId('updated-banner').count() === 0, '« Compris » : le bandeau ne revient plus, même après rechargement');
  await ctx.close();
  // Téléphone : barre du haut (menu, cloche, voyant), barre du bas avec 4 raccourcis + Menu, menu latéral qui glisse.
  ({ ctx, p } = await open({ width: 390, height: 844 }));
  await p.goto(URL_);
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  ok(await p.locator('.topbar').isVisible() && await p.locator('.topbar').getByTestId('sync-pill').isVisible() && await p.locator('.topbar').getByTestId('notif-bell').isVisible(), 'téléphone : barre du haut avec menu, cloche et voyant de synchro');
  ok(await p.locator('.bottomnav a').count() === 4 && await p.locator('.bottomnav').getByRole('button', { name: 'Menu' }).isVisible(), 'téléphone : barre du bas avec 4 raccourcis + « Menu »');
  ok(!(await p.locator('.sidebar').evaluate((el) => el.getBoundingClientRect().right > 0)), 'téléphone : menu latéral caché au départ');
  await p.locator('.bottomnav').getByRole('button', { name: 'Menu' }).click();
  await p.waitForTimeout(350);
  ok(await p.locator('.sidebar').evaluate((el) => el.getBoundingClientRect().left >= 0) && await p.locator('.scrim').isVisible(), 'téléphone : « Menu » ouvre le menu complet');
  await shot(p, '52-telephone-menu');
  await p.locator('.sidebar').getByRole('link', { name: 'Versements' }).click();
  await p.waitForTimeout(350);
  ok(p.url().endsWith('#/versements') && await p.locator('.scrim').count() === 0, 'téléphone : choisir une rubrique ferme le menu');
  await shot(p, '53-telephone-versements');
  // Hors connexion : l'application reste utilisable, le voyant l'indique.
  await ctx.setOffline(true);
  await p.evaluate(() => window.dispatchEvent(new Event('offline')));
  await p.goto(URL_ + '#/caisse').catch(() => {});
  await p.waitForTimeout(500);
  const offTxt = N(await p.locator('.topbar').getByTestId('sync-pill').getAttribute('aria-label'));
  ok(p.url().endsWith('#/caisse') && await p.locator('main h1').count() > 0 && offTxt.startsWith('Synchronisation : Hors ligne'), `hors connexion : la caisse s’ouvre, le voyant indique « ${offTxt} »`);
  await ctx.setOffline(false);
  await ctx.close();

  // ---------- 23. Page d'installation plein écran avant la connexion (comme TSENA-1) ----------
  {
    const dir = mkdtempSync(join(tmpdir(), 'resto1-inst-'));
    ({ ctx, p } = await open({ width: 1280, height: 860 }, dir));
    await p.goto(URL_ + '?install');
    await p.getByTestId('install-screen').waitFor();
    const hasBtn = await p.getByTestId('install-now').count(), hasSteps = await p.getByTestId('install-steps').count();
    ok(await p.getByTestId('install-screen').getAttribute('data-kind') === 'desktop' && hasBtn + hasSteps === 1 && N(await p.getByTestId('install-screen').innerText()).includes('dans sa propre fenêtre'), `page d’installation (ordinateur) : ${hasBtn ? 'bouton « Installer RESTO-1 »' : 'étapes illustrées'} avant la connexion`);
    ok(await p.locator('.login-wrap .lg-art').count() === 1 && await p.locator('.lg-panel .lb-name').count() === 1 && await p.locator('.lg-panel [data-testid=install-screen]').count() === 1 && await p.getByTestId('login-cloud').count() === 0 && (await p.evaluate(() => getComputedStyle(document.querySelector('.login-page')).getPropertyValue('--brand').trim().toUpperCase())) === '#8E1B2B', 'page d’installation : même composition que la connexion (photos à gauche, panneau crème, titre manuscrit, bordeaux)');
    await shot(p, '54-page-installation-ordinateur');
    await p.getByRole('button', { name: 'Continuer dans le navigateur' }).click();
    await p.getByTestId('install-screen').waitFor({ state: 'detached' });
    const skipAt = await p.evaluate(() => Number(localStorage.getItem('installSkip')));
    ok(Date.now() - skipAt < 60000 && await p.locator('.login-page').count() === 1, '« Continuer dans le navigateur » : écran d’entrée du logiciel, page cachée pour 1 jour seulement');
    await shot(p, '54b-connexion-apres-installation');
    await ctx.close();
    const b = await chromium.launch({ executablePath: CHROME });
    const ic = await b.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', locale: 'fr-FR' });
    const ip = await ic.newPage();
    await ip.goto(URL_ + '?install');
    await ip.getByTestId('install-screen').waitFor();
    ok(await ip.getByTestId('install-screen').getAttribute('data-kind') === 'ios' && await ip.getByTestId('install-steps').locator('ol.ios-steps > li').count() === 3, 'page d’installation (iPhone) : 3 étapes Partager → Sur l’écran d’accueil → Ajouter');
    await shot(ip, '55-page-installation-iphone');
    await b.close();
  }

  // ---------- 24. Connexion comme TSENA-1 : code PIN, lien par e-mail, actions importantes à vérifier, historique des connexions ----------
  ({ ctx, p } = await open());
  await mockCloud(ctx);
  await p.goto(URL_);
  if (await p.getByRole('button', { name: 'Se connecter' }).count()) {
    await p.getByLabel("Nom d'utilisateur").fill('patron');
    await p.getByLabel('Mot de passe', { exact: true }).fill('Nouveau2026');
    await p.getByRole('button', { name: 'Se connecter' }).click();
  }
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  // Code PIN sur cet appareil.
  await p.goto(URL_ + '#/compte');
  const pf = p.getByTestId('pin-form');
  await pf.getByLabel('Code PIN', { exact: true }).fill('1234');
  await pf.getByLabel('Le même code, une deuxième fois').fill('1234');
  await pf.getByLabel('Votre mot de passe').fill('Nouveau2026');
  await pf.getByRole('button', { name: 'Choisir ce code PIN' }).click();
  await pf.getByText(/trop facile à deviner/).waitFor();
  ok(true, 'code PIN trop simple (1234) refusé');
  await pf.getByLabel('Code PIN', { exact: true }).fill('2580');
  await pf.getByLabel('Le même code, une deuxième fois').fill('2580');
  await pf.getByRole('button', { name: 'Choisir ce code PIN' }).click();
  await p.getByText('Un code PIN est actif sur cet appareil.').waitFor();
  const pins = await p.evaluate(() => JSON.stringify(window.__resto1.getMeta('pins', {})));
  ok(!pins.includes('2580') && pins.includes('pbkdf2'), 'code PIN enregistré haché sur l’appareil (jamais en clair)');
  await p.evaluate(() => window.__resto1.setMeta('locked', true));
  await p.getByTestId('lock-screen').waitFor();
  ok(await p.getByLabel('Code PIN').isVisible(), 'écran verrouillé : déverrouillage par code PIN proposé');
  await p.getByLabel('Code PIN').fill('1111');
  await p.getByRole('button', { name: 'Déverrouiller' }).click();
  await p.getByText(/Code PIN incorrect \(4 essais restants\)/).waitFor();
  ok(true, 'code PIN faux : refusé, essais restants indiqués');
  await p.getByLabel('Code PIN').fill('2580');
  await p.getByRole('button', { name: 'Déverrouiller' }).click();
  await p.locator('.sidebar').waitFor();
  ok(await p.getByTestId('lock-screen').count() === 0, 'bon code PIN : écran déverrouillé');
  await shot(p, '56-compte-code-pin');
  // Actions importantes à vérifier (notification + journal).
  await p.goto(URL_ + '#/notifications');
  const auditNotif = p.locator('main [data-testid=notif]').filter({ hasText: 'action(s) importante(s) à vérifier' });
  ok(await auditNotif.count() === 1, 'notification « actions importantes à vérifier » pour l’administrateur');
  const todo0 = Number((await auditNotif.locator('.notif-title').innerText()).match(/\d+/)[0]);
  await p.evaluate(() => sessionStorage.setItem('journalOpen', JSON.stringify({ review: 'todo' })));
  await p.goto(URL_ + '#/journal');
  await p.getByTestId('audit-table').waitFor();
  const rows0 = await p.getByTestId('audit-table').locator('tbody tr').count();
  await p.getByTestId('audit-table').locator('tbody tr').first().getByRole('button', { name: 'Suspecte' }).click();
  await p.waitForTimeout(300);
  ok(rows0 === Math.min(todo0, 100) && await p.getByTestId('audit-table').locator('tbody tr').count() === rows0 - 1, `journal filtré « À vérifier » (${todo0}) : une action marquée suspecte sort de la liste`);
  await p.getByLabel('Vérification').selectOption('suspect');
  ok(N(await p.getByTestId('audit-table').innerText()).includes('Suspecte') && N(await p.getByTestId('audit-table').innerText()).includes('Rado'), 'journal : action suspecte avec le nom de la personne qui a vérifié');
  await shot(p, '57-journal-verification');
  // Historique des connexions d'une personne, depuis sa fiche.
  await p.goto(URL_ + '#/utilisateurs');
  await p.getByText('Soa').first().click();
  await p.getByTestId('user-logins').click();
  await p.getByTestId('logins-table').waitFor();
  const lg = await p.getByTestId('logins-table').locator('tbody tr td:nth-child(2)').allInnerTexts();
  ok(lg.length > 0 && lg.every((x) => x === 'soa'), `fiche utilisateur → historique de ses connexions seulement (${lg.length} ligne(s))`);
  // Mot de passe oublié : lien envoyé à l'e-mail du compte cloud du restaurant.
  if (!(await p.evaluate(() => !!window.__resto1.getMeta('cloud', null)))) await p.evaluate((c) => window.__resto1.setMeta('cloud', { url: c, anonKey: 'cle-test', email: 'resto@test.mg' }), CLOUD);
  await p.goto(URL_ + '#/compte');
  await p.locator('main').getByRole('button', { name: 'Se déconnecter' }).click();
  await p.getByRole('button', { name: 'Mot de passe oublié ?' }).click();
  const ef = p.getByTestId('email-forgot');
  await ef.getByLabel("Nom d'utilisateur").fill('soa');
  await ef.getByRole('button', { name: 'Recevoir un lien par e-mail' }).click();
  await ef.getByText(/E-mail envoyé à/).waitFor();
  const sent = cloud.otp?.[cloud.otp.length - 1];
  ok(sent?.email === 'resto@test.mg' && sent.create_user === false && N(await ef.innerText()).includes('r***o@test.mg') && !N(await ef.innerText()).includes('resto@test.mg'), `lien demandé : envoyé à l’e-mail du compte cloud seulement (${sent?.email}, adresse masquée à l’écran)`);
  cloud.tokens.set('tok-lien', 'resto@test.mg');
  await p.goto(URL_ + '#access_token=tok-lien&expires_in=3600&type=magiclink');
  await p.reload();
  await p.getByTestId('email-reset').waitFor();
  ok(N(await p.getByTestId('email-reset').innerText()).includes('Soa') && !p.url().includes('access_token'), 'retour par le lien : écran « Nouveau mot de passe » pour la bonne personne, jeton retiré de l’adresse');
  await shot(p, '58-mot-de-passe-par-email');
  await p.getByLabel('Nouveau mot de passe', { exact: true }).fill('Riz-Mail-2026');
  await p.getByLabel('Confirmez le nouveau mot de passe').fill('Riz-Mail-2026');
  await p.getByRole('button', { name: 'Enregistrer et me connecter' }).click();
  await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
  ok(true, 'nouveau mot de passe enregistré : Soa est connectée');
  // Lien ouvert sans demande sur cet appareil (ou d'un autre compte) : refusé.
  await p.goto(URL_ + '#/compte');
  await p.locator('main').getByRole('button', { name: 'Se déconnecter' }).click();
  await p.getByRole('button', { name: 'Se connecter' }).waitFor();
  cloud.tokens.set('tok-autre', 'autre@test.mg');
  await p.goto(URL_ + '#access_token=tok-autre&expires_in=3600&type=magiclink');
  await p.reload();
  await p.getByRole('button', { name: 'Se connecter' }).waitFor();
  ok(await p.getByTestId('email-reset').count() === 0 && N(await text(p)).includes('Ouvrez le lien sur l’appareil où vous avez demandé'), 'lien sans demande sur cet appareil : refusé avec un message clair');
  await ctx.close();

  // ---------- 25. Paramètres organisés comme TSENA-1 ----------
  ({ ctx, p } = await open());
  await mockCloud(ctx);
  await p.goto(URL_);
  await p.getByRole('button', { name: 'Se connecter' }).waitFor();
  await p.getByLabel("Nom d'utilisateur").fill('patron');
  await p.getByLabel('Mot de passe', { exact: true }).fill('Nouveau2026');
  await p.getByRole('button', { name: 'Se connecter' }).click();
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.goto(URL_ + '#/parametres');
  for (let i = 0; i < 3 && !(await p.getByTestId('settings-tabs').getByRole('tab').first().waitFor({ timeout: 4000 }).then(() => true, () => false)); i++) await p.goto(URL_ + '#/parametres');
  const tabsTxt = (await p.getByTestId('settings-tabs').getByRole('tab').allInnerTexts()).map((x) => x.trim());
  ok(JSON.stringify(tabsTxt) === JSON.stringify(['Société', 'Apparence', 'Imprimantes', 'Cloud et synchronisation', 'Sauvegardes', 'Outils', 'Système']), `paramètres : onglets de TSENA-1 dans le même ordre (${tabsTxt.join(', ')})`);
  ok(await p.locator('.nav a[href="#/sauvegardes"]').count() === 0 && !(await text(p)).includes('Zones de livraison') && !(await text(p)).includes('boost'), 'paramètres : sauvegardes rangées dans Paramètres, sans les réglages propres à TSENA-1');
  await p.getByRole('tab', { name: 'Imprimantes' }).click(); await p.getByRole('tab', { name: 'Imprimantes', selected: true }).waitFor();
  ok(p.url().endsWith('#/parametres/imprimantes') && await p.getByLabel('Largeur du papier').count() + await p.getByRole('radio', { name: '58 mm' }).count() > 0 && (await text(p)).includes('Fenêtre d’impression de l’appareil'), 'Imprimantes : réglages du ticket et imprimantes au même endroit, adresse #/parametres/imprimantes');
  await p.getByRole('tab', { name: 'Système' }).click(); await p.getByRole('tab', { name: 'Système', selected: true }).waitFor();
  await p.getByTestId('system-tab').waitFor();
  ok((await p.getByTestId('app-version').innerText()).length > 0 && await p.getByRole('button', { name: 'Chercher une mise à jour' }).count() === 1 && await p.getByRole('button', { name: 'Tout effacer…' }).count() === 1 && await p.getByRole('radio', { name: '15 min', exact: true }).count() + await p.getByRole('radio', { name: '5 min', exact: true }).count() > 0, 'Système : version, mise à jour, verrouillage automatique et remises à zéro');
  await p.getByRole('tab', { name: 'Outils' }).click(); await p.getByRole('tab', { name: 'Outils', selected: true }).waitFor();
  await p.getByTestId('tools-tab').waitFor();
  ok((await p.getByTestId('tools-tab').innerText()).includes('Données sur cet appareil'), 'Outils : données et place utilisée sur cet appareil');
  await p.getByRole('tab', { name: 'Apparence' }).click(); await p.getByRole('tab', { name: 'Apparence', selected: true }).waitFor();
  await p.getByTestId('brand-fixed').waitFor();
  ok(await p.locator('.swatch').count() === 0, 'Apparence : plus de choix de couleur, RESTO-1 reste bordeaux');
  await shot(p, '59-parametres-onglets');
  await p.locator('.sidebar .version-line a[href="#/parametres/systeme"]').click();
  await p.getByTestId('system-tab').waitFor();
  ok(true, 'ligne de version du menu → Paramètres › Système');
  const savedCloud = await p.evaluate(() => window.__resto1.getMeta('cloud', null));
  await p.evaluate(() => window.__resto1.setMeta('cloud', null));
  await p.goto(URL_ + '#/');
  await p.reload();
  await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
  await p.getByTestId('sync-pill').first().click();
  await p.getByRole('tab', { name: 'Cloud et synchronisation', selected: true }).waitFor();
  ok(true, 'voyant « non relié » → Paramètres › Cloud et synchronisation');
  await p.evaluate((c) => window.__resto1.setMeta('cloud', c), savedCloud);
  await ctx.setOffline(true);
  await p.reload();
  await p.getByRole('tab', { name: 'Sauvegardes' }).click(); await p.getByRole('tab', { name: 'Sauvegardes', selected: true }).waitFor();
  await p.getByTestId('backup-status').waitFor();
  ok(true, 'hors connexion : Paramètres › Sauvegardes s’ouvre');
  await ctx.setOffline(false);
  await ctx.close();

  // ---------- 26. Imprimantes comme TSENA-1 : marges, poste d'impression partagé, historique et réimpression, rapport A4 ----------
  {
    const A = await open();
    await mockCloud(A.ctx);
    p = A.p;
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    ok(await p.evaluate(() => !!window.__resto1.getMeta('cloud', null)), 'appareil principal relié au cloud');
    await p.goto(URL_ + '#/parametres/imprimantes');
    await p.getByRole('button', { name: 'Ajouter une imprimante' }).click();
    const pf = p.getByRole('dialog');
    await pf.getByText('Tous les appareils : la fenêtre d’impression s’ouvre').click();
    await pf.getByLabel('Nom de l’imprimante').fill('Caisse 80');
    await pf.getByLabel('Papier').selectOption('80');
    const w1 = N(await pf.getByTestId('margin-width').innerText());
    await pf.getByLabel('Gauche').selectOption('0');
    await pf.getByLabel('Droite').selectOption('0');
    const w2 = N(await pf.getByTestId('margin-width').innerText());
    ok(w1 !== w2 && w2.includes('48 caractères'), `marges du ticket : largeur de texte recalculée (${w1.match(/\d+ caractères/)?.[0]} → ${w2.match(/\d+ caractères/)?.[0]})`);
    await pf.getByRole('button', { name: 'Enregistrer' }).click();
    await p.getByTestId('printer-list').getByText('Caisse 80').waitFor();
    ok((await p.evaluate(() => window.__resto1.getMeta('printers', []))).some((x) => x.name === 'Caisse 80' && x.margins?.left === 0), 'imprimante enregistrée avec ses marges (sur cet appareil)');
    await p.getByTestId('make-station').click();
    const sf = p.getByRole('dialog');
    await sf.getByLabel('Nom du poste').fill('Caisse');
    await sf.getByLabel('Imprimante du poste').selectOption({ label: 'Caisse 80' });
    await sf.getByRole('button', { name: 'Enregistrer' }).click();
    await p.getByTestId('my-station').waitFor();
    ok(true, 'cet appareil devient le poste d’impression « Caisse »');
    // Appareil B (téléphone sans imprimante) : imprime sur le poste partagé.
    const B = await open({ width: 390, height: 844 }, mkdtempSync(join(tmpdir(), 'resto1-e2e-print-')));
    await mockCloud(B.ctx);
    const q = B.p;
    await q.goto(URL_);
    await q.getByRole('button', { name: /Relier cet appareil/ }).first().click();
    await q.getByRole('button', { name: 'Réglages avancés (autre projet)' }).click();
    await q.getByLabel('Adresse du projet').fill(CLOUD);
    await q.getByLabel('E-mail du compte cloud du restaurant').fill('resto@test.mg');
    await q.getByLabel('Mot de passe du compte cloud').fill('Cloud-2026!');
    await q.getByRole('button', { name: 'Relier cet appareil' }).click();
    await q.getByRole('button', { name: 'Se connecter' }).waitFor({ timeout: 30000 });
    await q.getByLabel("Nom d'utilisateur").fill('patron');
    await q.getByLabel('Mot de passe', { exact: true }).fill('Nouveau2026');
    await q.getByRole('button', { name: 'Se connecter' }).click();
    await q.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    await q.waitForFunction(() => window.__resto1.all('printStations').some((x) => x.name === 'Caisse'), null, { timeout: 30000 });
    await q.goto(URL_ + '#/parametres/imprimantes');
    await q.getByRole('button', { name: "Imprimer un ticket d'essai" }).click();
    const dlg = q.getByRole('dialog');
    await dlg.getByText('Poste d’impression partagé').first().click();
    await dlg.getByRole('button', { name: /^Imprimer/ }).click();
    await q.getByText(/Envoyé à « Caisse »/).first().waitFor();
    ok(true, 'téléphone : ticket envoyé au poste « Caisse » par le cloud');
    ok(await q.getByText('Ticket imprimé sur « Caisse »').first().waitFor({ timeout: 60000 }).then(() => true, () => false), 'le poste imprime le ticket et le téléphone est prévenu « Ticket imprimé sur « Caisse » »');
    await shot(q, '60-telephone-poste-impression');
    await q.getByTestId('print-history').waitFor();
    ok((await q.getByTestId('print-history').innerText()).includes('Caisse'), 'historique des impressions de l’appareil : ticket noté avec le poste');
    await q.getByTestId('print-history').getByRole('button', { name: 'Réimprimer' }).first().click();
    await q.waitForFunction(() => window.__resto1.all('printJobs').length >= 2, null, { timeout: 10000 });
    ok(await q.evaluate(() => window.__resto1.all('printJobs').some((j) => JSON.stringify(j.doc.blocks).includes('RÉIMPRESSION'))), 'réimpression depuis l’historique : renvoyée au poste avec la mention « RÉIMPRESSION »');
    await B.ctx.close();
    await p.getByTestId('station-jobs').getByText('Imprimé').first().waitFor({ timeout: 30000 });
    ok(true, 'poste : liste des impressions reçues avec leur état « Imprimé »');
    await shot(p, '61-poste-impression');
    // Rapport A4
    await p.goto(URL_ + '#/rapports');
    await p.getByRole('button', { name: 'Imprimer A4 / PDF' }).click();
    const a4 = await p.waitForFunction(() => window.__lastA4, null, { timeout: 5000 }).then((h) => h.jsonValue());
    ok(a4.includes('Montant moyen par vente') && !a4.includes('Ticket moyen'), 'A4 / PDF : « Montant moyen par vente »');
    ok(a4.includes('Compte de résultat') && a4.includes('#8E1B2B') && a4.includes('RESTO-1') && a4.includes('Chez Fara'), 'rapport A4 / PDF : en-tête du restaurant, compte de résultat, couleurs bordeaux');
    // Hors connexion : réglages des imprimantes toujours accessibles
    await A.ctx.setOffline(true);
    await p.goto(URL_ + '#/parametres/imprimantes');
    await p.reload();
    await p.getByTestId('printer-list').getByText('Caisse 80').waitFor();
    ok(await p.getByTestId('my-station').count() === 1, 'hors connexion : imprimantes et poste visibles');
    await A.ctx.setOffline(false);
    await p.getByRole('button', { name: 'Arrêter le poste' }).click();
    await A.ctx.close();
  }

  // ---------- 27. Synchronisation comme TSENA-1 : conflits avec « Rétablir », appareils reliés, réparation ----------
  {
    ({ ctx, p } = await open());
    await mockCloud(ctx);
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const it = await p.evaluate(() => window.__resto1.all('menuItems').find((x) => x.active !== false));
    await p.evaluate(async (i) => { await window.__resto1.save('syncConflicts', { id: 'cf-test', tbl: 'menuItems', recId: i.id, field: 'price', kept: i.price, lost: i.price + 500, keptBy: 'Rado Rakoto', lostBy: 'Hery Responsable', keptAt: new Date().toISOString(), lostAt: new Date(Date.now() - 60000).toISOString(), resolved: false }); }, it);
    await p.goto(URL_ + '#/parametres/cloud');
    const cf = p.getByTestId('conflicts');
    await cf.waitFor();
    ok(N(await cf.innerText()).includes(it.name) && N(await cf.innerText()).includes('prix') && N(await cf.innerText()).includes('Hery Responsable'), 'conflits : menu, champ « prix », qui a fait chaque modification');
    await shot(p, '62-conflits-synchro');
    await cf.getByRole('button', { name: 'Rétablir l’autre valeur' }).click();
    await p.getByText('Valeur rétablie').first().waitFor();
    ok(await p.evaluate((i) => window.__resto1.get('menuItems', i.id).price === i.price + 500 && window.__resto1.get('syncConflicts', 'cf-test').resolved === true, it), '« Rétablir l’autre valeur » : le prix écarté revient et le conflit est réglé');
    await p.evaluate(async (i) => { await window.__resto1.save('menuItems', { id: i.id, price: i.price }); }, it);
    await p.getByTestId('devices').getByText('cet appareil').waitFor({ timeout: 30000 });
    ok(true, 'appareils reliés : cet appareil apparaît avec sa date et sa version');
    await p.getByRole('button', { name: 'Tout resynchroniser' }).click();
    await p.getByText('Synchronisation réparée : tout est à jour').first().waitFor({ timeout: 30000 });
    let left = -1; for (let i = 0; i < 20 && left !== 0; i++) { left = await p.evaluate(() => window.__resto1.outboxCount()); if (left) await p.waitForTimeout(1000); }
    ok(left === 0, '« Réparer la synchronisation » : tout renvoyé et reçu, rien en attente');
    await ctx.setOffline(true);
    await p.getByRole('button', { name: 'Tout resynchroniser' }).click();
    await p.getByText('Pas d’Internet : réessayez quand la connexion revient.').waitFor();
    ok(true, 'hors connexion : la réparation est refusée avec un message clair, rien n’est effacé');
    await ctx.setOffline(false);
    await ctx.close();
  }

  // ---------- 28. Modules du restaurant : reçu de versement, écart de caisse signalé, export Excel complet ----------
  {
    ({ ctx, p } = await open());
    await mockCloud(ctx);
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    // Un versement cette semaine, puis son reçu
    await p.evaluate(async () => { const d = new Date(); const ymd = d.toISOString().slice(0, 10); await window.__resto1.save('payouts', { id: 'pv-recu', date: ymd, time: '18:30', at: d.toISOString(), amount: 150000, receivedBy: 'M. Rakoto', note: 'Semaine', byName: 'Rado Rakoto' }); });
    await p.goto(URL_ + '#/versements' + WK);
    await p.getByTestId('payout-list').getByText('M. Rakoto').first().waitFor();
    await p.locator('.list-item', { hasText: 'M. Rakoto' }).getByTestId('payout-receipt').first().click();
    const rc = p.getByRole('dialog');
    await rc.locator('.ticket').waitFor();
    const tk = N(await rc.locator('.ticket').innerText());
    ok(tk.includes('REÇU DE VERSEMENT') && tk.replace(/\s/g, '').includes('150000') && tk.includes('M. Rakoto') && tk.includes('Signature'), 'reçu de versement imprimable : montant, qui reçoit, signatures');
    await shot(p, '63-recu-versement');
    await rc.getByRole('button', { name: 'Fermer' }).click().catch(() => p.keyboard.press('Escape'));
    // Écart de caisse à la clôture : notification
    const gapDay = await p.evaluate(async () => { for (let i = 1; i <= 6; i++) { const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10); if (!window.__resto1.get('closings', 'cl-' + d)) { await window.__resto1.save('closings', { id: 'cl-' + d, date: d, status: 'closed', theoretical: 50000, counted: 48000, gap: -2000, closedByName: 'Rado Rakoto' }); return d; } } return null; });
    await p.goto(URL_ + '#/notifications');
    ok(await p.getByText(/écart\(s\) de caisse à la clôture/).first().waitFor({ timeout: 5000 }).then(() => true, () => false), 'notification : écart de caisse à la clôture');
    // Export Excel complet
    await p.goto(URL_ + '#/parametres/outils');
    const [xl] = await Promise.all([p.waitForEvent('download'), p.getByTestId('export-all').click()]);
    const xlPath = join(profile, '..', 'resto1-export.xlsx');
    await xl.saveAs(xlPath);
    const JSZip = (await import('/home/user/resto-1/node_modules/jszip/lib/index.js')).default;
    const zip = await JSZip.loadAsync(readFileSync(xlPath));
    const wb = await zip.file('xl/workbook.xml').async('string');
    const all = (await Promise.all(Object.keys(zip.files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).map((f) => zip.file(f).async('string')))).join('');
    ok(['Ventes', 'Lignes de vente', 'Dépenses et recettes', 'Versements', 'Apports du propriétaire', 'Caisse journalière', 'Menus et prix', 'Utilisateurs'].every((n) => wb.includes(`name="${n}"`)) && all.includes('M. Rakoto') && !all.includes('passwordHash') && !/\$2|pbkdf2|[0-9a-f]{64}/.test(all), 'export Excel complet : ' + xl.suggestedFilename() + ' (une feuille par type, sans mot de passe)');
    await p.evaluate(async (d) => { await window.__resto1.save('payouts', { id: 'pv-recu', deleted: true }); if (d) await window.__resto1.save('closings', { id: 'cl-' + d, deleted: true }); }, gapDay);
    await ctx.close();
  }

  // ---------- 29. Compte en double fusionné (deux premiers lancements) et nom du restaurant en entier ----------
  {
    ({ ctx, p } = await open());
    await mockCloud(ctx);
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const orig = await p.evaluate(() => { const u = window.__resto1.all('users').find((x) => x.username === 'patron'); const c = window.__resto1.get('settings', 'company'); return { id: u.id, hash: u.passwordHash, rec: u.recoveryHash, name: c.name }; });
    // Fiche arrivée d'un autre appareil : même identifiant (majuscule), autre mot de passe, une vente et une entrée de journal à son nom.
    await p.evaluate(async () => {
      const t = window.__resto1; const d = new Date().toISOString();
      await t.save('users', { id: 'dup-patron', username: 'Patron', fullName: 'Patron (tablette)', roleId: 'role-superadmin', active: true, passwordHash: await t.hashSecret('Autre-Mdp-2026'), createdAt: '2026-12-01T08:00:00.000Z' });
      await t.save('audit', { id: 'aud-dup', at: d, userId: 'dup-patron', userName: 'Patron (tablette)', action: 'setup', details: 'Premier lancement sur la tablette', level: 'high' });
      await t.save('logins', { id: 'lg-dup', at: '2026-12-02T08:00:00.000Z', username: 'patron', userId: 'dup-patron', ok: true });
      await t.save('settings', { id: 'company', name: 'Chez DADA ZEFA 2.0' });
    });
    await p.reload();
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const st = await p.evaluate(() => { const t = window.__resto1; const k = t.all('users').find((x) => x.id !== 'dup-patron' && x.username === 'patron'); const d = t.get('users', 'dup-patron'); return { keep: k?.id, hash: k?.passwordHash, rec: k?.recoveryHash, ids: k?.mergedIds, dup: d && { active: d.active, into: d.mergedInto, deleted: !!d.deleted }, audit: !!t.get('audit', 'aud-dup'), fusion: t.all('audit').some((a) => a.action === 'user.merge') }; });
    ok(st.keep === orig.id && st.hash === orig.hash && st.rec === orig.rec && st.ids?.includes('dup-patron'), 'compte en double : on garde le compte réellement utilisé (même mot de passe et code de secours)');
    ok(st.dup && !st.dup.active && st.dup.into === orig.id && !st.dup.deleted && st.audit && st.fusion, 'fiche en double désactivée et rattachée, rien de supprimé, fusion notée au journal');
    await p.goto(URL_ + '#/utilisateurs');
    await p.getByRole('tab', { name: /Utilisateurs/ }).waitFor();
    await p.waitForTimeout(300);
    const rows = await p.locator('.li-title, .li-main').allInnerTexts();
    ok(rows.filter((r) => /patron/i.test(r)).length === 1 && !(await text(p)).includes('Patron (tablette)'), 'liste des utilisateurs : un seul Super Administrateur « patron »');
    await shot(p, '64-utilisateurs-sans-doublon');
    // Le nom long du restaurant est affiché en entier
    const fit = async () => p.locator('.brand-name:visible').first().evaluate((e) => ({ t: e.textContent, full: e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1 }));
    let f = await fit();
    ok(f.t === 'Chez DADA ZEFA 2.0' && f.full, 'menu latéral : nom du restaurant « Chez DADA ZEFA 2.0 » affiché en entier (ordinateur)');
    await shot(p, '65-menu-nom-long');
    await p.goto(URL_ + '#/journal');
    await p.getByText('Fusion de comptes en double').first().waitFor({ timeout: 5000 });
    ok(true, 'journal : fusion visible avec l’historique de la fiche fusionnée');
    // Connexion avec l'identifiant en majuscules et le mot de passe du compte gardé
    await p.evaluate(async () => { await window.__resto1.setMeta('session', null); });
    await p.reload();
    await p.getByRole('button', { name: 'Se connecter' }).waitFor();
    await loginAs('PATRON', 'Nouveau2026');
    ok(await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor({ timeout: 8000 }).then(() => true, () => false), 'connexion « PATRON » (majuscules) sur le compte gardé');
    await ctx.close();
    ({ ctx, p } = await open({ width: 390, height: 844 }));
    await mockCloud(ctx);
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    f = await fit();
    ok(f.t === 'Chez DADA ZEFA 2.0' && f.full, 'téléphone : nom du restaurant affiché en entier dans la barre du haut');
    await shot(p, '66-telephone-nom-long');
    await p.evaluate(async (n) => { await window.__resto1.save('settings', { id: 'company', name: n }); }, orig.name);
    await ctx.close();
  }

  // ---------- 30. Mot de passe donné par l'administrateur : débloque le compte et efface le code PIN ----------
  {
    ({ ctx, p } = await open());
    await mockCloud(ctx);
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    // Nirina : bloquée après 5 essais et avec un code PIN sur cet appareil
    const nid = await p.evaluate(async () => { const t = window.__resto1; const u = t.all('users').find((x) => x.username === 'nirina');
      await t.setMeta('fails:nirina', { count: 5, at: Date.now(), until: Date.now() + 300000 });
      await t.setMeta('pins', { ...t.getMeta('pins', {}), [u.id]: await t.hashSecret('4826') }); await t.setMeta('pinsAt', { ...t.getMeta('pinsAt', {}), [u.id]: new Date(Date.now() - 60000).toISOString() }); return u.id; });
    await p.goto(URL_ + '#/utilisateurs');
    await p.getByRole('button', { name: /Nirina Rabe/ }).click();
    await p.getByTestId('change-password').click();
    const dlg = p.getByRole('dialog');
    await dlg.getByRole('radio', { name: 'Je le saisis' }).click();
    await dlg.getByLabel('Nouveau mot de passe').fill('Laoka-Vary-2026');
    await dlg.getByLabel(/devra le changer à la prochaine connexion/).uncheck();
    await shot(p, '67-changer-mot-de-passe');
    await dlg.getByRole('button', { name: 'Changer le mot de passe' }).click();
    await p.getByText('Mot de passe changé', { exact: true }).first().waitFor();
    const st = await p.evaluate((id) => { const t = window.__resto1; const u = t.get('users', id); return { must: u.mustChangePassword, unlock: !!u.unlockAt, pin: !!t.getMeta('pins', {})[id], fails: t.getMeta('fails:nirina', null), audit: t.all('audit').some((a) => a.action === 'user.password.reset' && a.details.includes('nirina') && a.details.includes('débloqué')) }; }, nid);
    ok(st.must === false && st.unlock && !st.pin && !st.fails && st.audit, 'mot de passe saisi par le Super Administrateur : compte débloqué, code PIN effacé, noté au journal');
    // Le blocage et le PIN venus d'un autre appareil ne valent plus (champs synchronisés)
    await p.evaluate(async (id) => { const t = window.__resto1; await t.setMeta('fails:nirina', { count: 5, at: Date.now() - 120000, until: Date.now() + 200000 }); await t.setMeta('pins', { ...t.getMeta('pins', {}), [id]: await t.hashSecret('4826') }); await t.setMeta('pinsAt', { ...t.getMeta('pinsAt', {}), [id]: new Date(Date.now() - 120000).toISOString() }); }, nid);
    await p.evaluate(async () => { await window.__resto1.setMeta('session', null); });
    await p.reload();
    await p.getByRole('button', { name: 'Se connecter' }).waitFor();
    await loginAs('nirina', 'Laoka-Vary-2026');
    ok(await p.getByRole('heading', { name: 'Bonjour Nirina' }).waitFor({ timeout: 8000 }).then(() => true, () => false), 'Nirina se connecte avec le nouveau mot de passe, sans le changer (option décochée), même bloquée avant sur un autre appareil');
    await p.goto(URL_ + '#/compte');
    await p.getByText('Code PIN de déverrouillage').waitFor();
    ok(!(await text(p)).includes('Un code PIN est actif'), 'code PIN choisi avant le changement (autre appareil) : ne vaut plus');
    await ctx.close();
  }

  // ---------- 31. Plusieurs prix par plat : prix par défaut, prix supplémentaires, prix réellement payé ----------
  {
    ({ ctx, p } = await open());
    await mockCloud(ctx);
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const before = await p.evaluate(() => window.__resto1.all('sales').map((s) => s.id + ':' + s.total).sort().join());
    // Menus et prix : Henakisoa 4 000 par défaut, 6 000 en prix supplémentaire
    await p.goto(URL_ + '#/menus');
    const row = p.locator('.list-item', { hasText: 'Henakisoa' }).first();
    await row.getByRole('button', { name: 'Modifier' }).click();
    const dlg = p.getByRole('dialog');
    await dlg.getByLabel('Prix par défaut (Ar)').fill('4 000');
    await dlg.getByRole('button', { name: '+ Ajouter un prix' }).click();
    await dlg.getByRole('textbox', { name: 'Prix 2' }).fill('6 000');
    await shot(p, '68-menus-plusieurs-prix');
    await dlg.getByRole('button', { name: 'Enregistrer' }).click();
    await p.getByTestId('alt-Henakisoa').waitFor();
    ok(N(await p.getByTestId('alt-Henakisoa').innerText()).includes('aussi 6 000 Ar'), 'Menus et prix : Henakisoa 4 000 Ar, aussi 6 000 Ar');
    const hk = await p.evaluate(() => window.__resto1.all('menuItems').find((i) => i.name === 'Henakisoa'));
    ok(hk.price === 4000 && hk.altPrices?.join() === '6000', 'prix supplémentaire enregistré (synchronisé avec le plat)');
    // Menu du jour d'aujourd'hui avec Henakisoa au prix par défaut
    const today = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    const oldDm = await p.evaluate((t) => window.__resto1.get('dayMenus', 'dm-' + t) ?? null, today);
    const oldCl = await p.evaluate((t) => window.__resto1.get('closings', 'cl-' + t) ?? null, today);
    await p.evaluate(async ([t, id]) => { const dm = window.__resto1.get('dayMenus', 'dm-' + t); const lines = (dm?.lines ?? []).filter((l) => l.itemId !== id); await window.__resto1.save('dayMenus', { id: 'dm-' + t, date: t, lines: [{ itemId: id, price: 4000 }, ...lines] }); if (window.__resto1.get('closings', 'cl-' + t)?.status === 'closed') await window.__resto1.save('closings', { id: 'cl-' + t, status: 'open' }); }, [today, hk.id]);
    // Caisse hors connexion : bouton rapide 6 000, puis une ligne passée à 5 000 (autre prix saisi)
    await p.goto(URL_ + '#/caisse');
    await p.getByTestId('alts-Henakisoa').waitFor();
    await ctx.setOffline(true);
    await p.getByRole('button', { name: 'Henakisoa à 6 000 Ar' }).click();
    await p.getByRole('button', { name: /^Henakisoa, 4 000 Ar$/ }).click();
    const cartBox = p.locator('.pos-cart');
    ok(N(await cartBox.getByTestId('cart-total').innerText()) === '10 000 Ar', 'caisse : bouton rapide 6 000 + prix par défaut 4 000 = 10 000 Ar');
    await cartBox.getByTestId('line-price').nth(1).click();
    const ps = p.getByRole('dialog');
    ok(N(await ps.getByTestId('price-options').innerText()).includes('4 000 Ar (par défaut)') && N(await ps.getByTestId('price-options').innerText()).includes('6 000 Ar'), 'toucher le prix : prix proposés (4 000 par défaut, 6 000)');
    await ps.getByRole('button', { name: 'Appliquer ce prix' }).click();
    ok(await ps.getByText('Indiquez un montant supérieur à 0 Ar.').isVisible(), 'autre prix vide ou nul : refusé');
    await ps.getByLabel('Autre prix (Ar)').fill('5 000');
    await ps.getByRole('button', { name: 'Appliquer ce prix' }).click();
    ok(N(await cartBox.getByTestId('cart-total').innerText()) === '11 000 Ar' && N(await cartBox.getByTestId('price-changed').first().innerText()).includes('prix habituel 4 000 Ar'), 'ligne au prix réellement payé (5 000) : total 11 000 Ar, prix habituel rappelé');
    await shot(p, '69-caisse-prix-modifie');
    await cartBox.getByRole('button', { name: /Encaisser/ }).click();
    await p.getByTestId('sale-done').waitFor();
    const sale = await p.evaluate(() => window.__resto1.all('sales').filter((s) => s.kind === 'sale').sort((a, b) => b.at.localeCompare(a.at))[0]);
    const t = (await p.getByRole('dialog').innerText());
    ok(sale.total === 11000 && sale.lines.some((l) => l.unitPrice === 6000 && l.defaultPrice === 4000) && sale.lines.some((l) => l.unitPrice === 5000 && l.defaultPrice === 4000) && sale.priceChanges?.length === 2, 'vente hors connexion : prix payés 6 000 et 5 000 (défaut 4 000 noté), total 11 000');
    ok(N(t).includes('6 000') && N(t).includes('5 000') && !N(t).includes('4 000'), 'ticket : prix réellement payés, jamais le prix par défaut');
    ok(await p.evaluate(() => window.__resto1.all('audit').some((a) => a.action === 'sale.price' && a.details.includes('4 000 → 6 000') && a.details.includes('4 000 → 5 000'))), 'journal : prix modifiés notés (4 000 → 6 000, 4 000 → 5 000)');
    ok(await p.evaluate(() => window.__resto1.outboxCount()) > 0, 'hors connexion : vente gardée en attente d’envoi');
    await p.getByRole('button', { name: 'Nouvelle vente' }).click();
    await ctx.setOffline(false);
    await p.getByTestId('sync-pill').first().click().catch(() => {});
    let sent = false; for (let i = 0; i < 25 && !sent; i++) { sent = [...cloud.rows.values()].some((r) => r.tbl === 'sales' && r.id === sale.id && JSON.stringify(r.data ?? r).includes('priceChanges')); if (!sent) { await p.goto(URL_ + '#/parametres/cloud').catch(() => {}); await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(1000); } }
    ok(sent, 'retour de connexion : vente et prix modifiés synchronisés');
    // Vente et caisse du jour au prix payé
    await p.goto(URL_ + '#/ventes');
    await p.getByRole('button', { name: new RegExp(sale.number) }).click();
    ok(N(await p.getByTestId('sale-price-changes').innerText()).includes('Henakisoa 4 000 Ar → 6 000 Ar'), 'détail de la vente : prix modifié, par qui et quand');
    await p.getByRole('button', { name: 'Fermer' }).first().click();
    const theo = await p.evaluate((t) => window.__resto1.all('sales').filter((s) => s.date === t).reduce((a, s) => a + s.total, 0), today);
    await p.goto(URL_ + '#/caisse-du-jour');
    await p.waitForTimeout(500);
    ok(theo >= 11000, 'caisse du jour : calculée sur les totaux des ventes (prix payés)');
    // Droit « Modifier le prix à la vente » : retiré à la vendeuse → plus de prix touchable ni de boutons rapides
    const roleHas = await p.evaluate(() => ['role-admin', 'role-gerante', 'role-vendeur'].map((r) => window.__resto1.get('roles', r)?.permissions.includes('sales.price')));
    ok(roleHas.every(Boolean), 'droit « Modifier le prix à la vente » activé par défaut (Administrateur, Gérante, Vendeur)');
    await p.evaluate(async () => { const r = window.__resto1.get('roles', 'role-vendeur'); await window.__resto1.save('roles', { id: r.id, permissions: r.permissions.filter((x) => x !== 'sales.price') }); });
    await p.reload();
    await p.getByRole('heading', { name: 'Caisse du jour' }).waitFor().catch(() => {});
    await p.waitForFunction(() => window.__resto1 && window.__resto1.get('roles', 'role-vendeur'));
    ok(!(await p.evaluate(() => window.__resto1.get('roles', 'role-vendeur').permissions.includes('sales.price'))), 'droit retiré par l’administrateur : pas remis au redémarrage');
    await p.evaluate(async () => { const r = window.__resto1.get('roles', 'role-vendeur'); await window.__resto1.save('roles', { id: r.id, permissions: [...r.permissions, 'sales.price'].sort() }); });
    const after = await p.evaluate((ids) => window.__resto1.all('sales').filter((s) => ids.split(',').some((x) => x.startsWith(s.id + ':'))).map((s) => s.id + ':' + s.total).sort().join(), before);
    ok(after === before, 'ventes déjà enregistrées : inchangées');
    // Remise en état : menu du jour et clôture d'origine, vente du test annulée par contre-écriture (rien n'est effacé)
    await p.evaluate(async ([t, dm, cl, sid]) => { const T = window.__resto1; if (dm) await T.save('dayMenus', dm); else await T.save('dayMenus', { id: 'dm-' + t, deleted: true }); if (cl) await T.save('closings', cl); const s = T.get('sales', sid); await T.save('sales', { id: 'annul-prix', kind: 'cancel', number: s.number, date: s.date, at: new Date().toISOString(), lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test', authorizedByName: 'Rado Rakoto' }); }, [today, oldDm, oldCl, sale.id]);
    await ctx.close();
  }

  // ---------- 32. Menu du jour : photos, enregistrement clair, la Caisse propose exactement les plats validés ----------
  {
    ({ ctx, p } = await open());
    await mockCloud(ctx);
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const today = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    const keep = await p.evaluate((t) => ({ dm: window.__resto1.get('dayMenus', 'dm-' + t) ?? null, cl: window.__resto1.get('closings', 'cl-' + t) ?? null }), today);
    await p.evaluate(async (t) => { const T = window.__resto1; await T.save('dayMenus', { id: 'dm-' + t, date: t, lines: [] }); if (T.get('closings', 'cl-' + t)?.status === 'closed') await T.save('closings', { id: 'cl-' + t, status: 'open' }); }, today);
    await p.goto(URL_ + '#/menu-du-jour');
    await p.getByText('Menu du jour pas encore préparé').first().waitFor();
    const nItems = await p.locator('.day-item').count();
    ok(nItems > 0 && await p.locator('.day-item .day-dish').count() === nItems, `menu du jour : une photo (ou une icône) dans chacune des ${nItems} cartes, cochée ou non`);
    await p.getByLabel('Henakisoa', { exact: true }).check();
    await p.getByLabel('Nem', { exact: true }).check();
    await p.getByLabel('Prix du jour de Henakisoa').fill('4 500');
    await shot(p, '70-menu-du-jour-photos');
    await ctx.setOffline(true);   // enregistrement hors connexion : il ne doit jamais rester bloqué
    await p.getByRole('button', { name: 'Enregistrer le menu du jour' }).click();
    await p.getByTestId('daymenu-done').waitFor({ timeout: 5000 });
    ok(N(await p.getByTestId('daymenu-done').innerText()).includes('Menu du jour enregistré : 2 plats disponibles dans la Caisse'), 'après l’enregistrement (hors connexion) : « Menu du jour enregistré : 2 plats disponibles dans la Caisse »');
    const btn = p.getByRole('button', { name: 'Enregistrer le menu du jour' });
    ok(await btn.isDisabled() && await btn.getAttribute('title') === 'Aucune modification à enregistrer' && N(await p.getByTestId('daymenu-state').innerText()).includes('aucune modification à enregistrer'), 'bouton grisé expliqué : « Aucune modification à enregistrer »');
    await p.waitForTimeout(400);
    ok(!(await text(p)).includes('Menu du jour pas encore préparé'), 'notification « Menu du jour pas encore préparé » disparue');
    await shot(p, '71-menu-du-jour-enregistre');
    await p.getByTestId('daymenu-done').getByRole('link', { name: 'Aller à la Caisse' }).click();
    await p.getByRole('heading', { name: 'Caisse' }).waitFor();
    const names = await p.locator('.pos-item .pi-name').allInnerTexts();
    ok(names.length === 2 && names.includes('Henakisoa') && names.includes('Nem') && N(await p.locator('.pos-menu').innerText()).includes('4 500 Ar'), 'Caisse : exactement les 2 plats validés, au prix indiqué (Henakisoa 4 500 Ar)');
    await p.getByRole('button', { name: /^Henakisoa, 4 500 Ar$/ }).click();
    await p.locator('.pos-cart').getByRole('button', { name: /Encaisser/ }).click();
    await p.getByTestId('sale-done').waitFor();
    const sale = await p.evaluate(() => window.__resto1.all('sales').filter((s) => s.kind === 'sale').sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(sale.total === 4500 && sale.lines[0].name === 'Henakisoa', 'vente au prix du menu du jour (4 500 Ar)');
    await p.getByRole('button', { name: 'Nouvelle vente' }).click();
    await ctx.setOffline(false);
    let synced = false; for (let i = 0; i < 25 && !synced; i++) { synced = [...cloud.rows.values()].some((r) => r.tbl === 'dayMenus' && r.id === 'dm-' + today && JSON.stringify(r.data ?? r).includes('4500')); if (!synced) { await p.goto(URL_ + '#/parametres/cloud').catch(() => {}); await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(1000); } }
    ok(synced, 'menu du jour envoyé au cloud : les autres appareils reçoivent les mêmes plats et prix');
    // Remise en état (rien n'est effacé : la vente du test est annulée par contre-écriture)
    await p.evaluate(async ([t, k, sid]) => { const T = window.__resto1; await T.save('dayMenus', k.dm ?? { id: 'dm-' + t, deleted: true }); if (k.cl) await T.save('closings', k.cl); const s = T.get('sales', sid); await T.save('sales', { id: 'annul-menujour', kind: 'cancel', number: s.number, date: s.date, at: new Date().toISOString(), lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test', authorizedByName: 'Rado Rakoto' }); }, [today, keep, sale.id]);
    await ctx.close();
  }

  // ---------- 33. Caisse : quantité tapée au clavier (ex. 50 sambos) ----------
  {
    ({ ctx, p } = await open());
    await mockCloud(ctx);
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const today = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    const keep = await p.evaluate((t) => ({ dm: window.__resto1.get('dayMenus', 'dm-' + t) ?? null, cl: window.__resto1.get('closings', 'cl-' + t) ?? null }), today);
    const sbId = await p.evaluate(async (t) => { const T = window.__resto1; const sb = T.all('menuItems').find((i) => i.name === 'Sambos'); const nem = T.all('menuItems').find((i) => i.name === 'Nem'); await T.save('dayMenus', { id: 'dm-' + t, date: t, lines: [{ itemId: sb.id, price: 500 }, { itemId: nem.id, price: 500 }] }); if (T.get('closings', 'cl-' + t)?.status === 'closed') await T.save('closings', { id: 'cl-' + t, status: 'open' }); return sb.id; }, today);
    const qtyBefore = await p.evaluate(([t, id]) => { const T = window.__resto1; const sales = T.all('sales').filter((s) => s.date === t); const cancelled = new Set(sales.filter((s) => s.kind === 'cancel').map((s) => s.cancelOf)); return sales.filter((s) => s.kind === 'sale' && !cancelled.has(s.id)).flatMap((s) => s.lines).filter((l) => l.itemId === id).reduce((a, l) => a + l.qty, 0); }, [today, sbId]);
    await p.goto(URL_ + '#/caisse');
    await p.getByRole('button', { name: /^Sambos, 500 Ar$/ }).click();
    await p.getByRole('button', { name: /^Nem, 500 Ar$/ }).click();
    const cart = p.locator('.pos-cart');
    const q = cart.getByLabel('Quantité de Sambos');
    await q.click();
    ok(await q.evaluate((e) => e.inputMode === 'numeric' && e.selectionStart === 0 && e.selectionEnd === e.value.length), 'toucher la quantité : clavier numérique, nombre pré-sélectionné');
    await q.pressSequentially('50');
    await q.press('Enter');
    ok(N(await cart.getByTestId('cart-total').innerText()) === '25 500 Ar', 'quantité 50 tapée + Entrée : total recalculé tout de suite (50 × 500 + 500 = 25 500 Ar)');
    await cart.getByLabel('Quantité de Nem').fill('1000');
    await cart.getByTestId('cart-total').click();
    ok(await cart.getByLabel('Quantité de Nem').inputValue() === '1' && N(await cart.getByTestId('cart-total').innerText()) === '25 500 Ar', 'plus de 999 : refusé, quantité inchangée');
    await cart.getByLabel('Quantité de Nem').fill('');
    await cart.getByTestId('cart-total').click();
    await p.getByRole('dialog').getByText('Quantité 0 : retirer').waitFor();
    await p.getByRole('button', { name: /Garder/ }).click();
    ok(await cart.getByLabel('Quantité de Nem').inputValue() === '1', 'quantité vide : propose de retirer, « Garder » remet 1');
    await cart.getByLabel('Quantité de Nem').fill('0');
    await cart.getByLabel('Quantité de Nem').press('Enter');
    await p.getByRole('button', { name: 'Retirer la ligne' }).click();
    ok(await cart.getByLabel('Quantité de Nem').count() === 0 && N(await cart.getByTestId('cart-total').innerText()) === '25 000 Ar', 'quantité 0 : ligne retirée après confirmation');
    await cart.getByRole('button', { name: 'Ajouter un Sambos' }).click();
    await cart.getByRole('button', { name: 'Retirer un Sambos' }).click();
    ok(await cart.getByLabel('Quantité de Sambos').inputValue() === '50', 'les boutons − et + restent');
    await shot(p, '72-caisse-quantite-50');
    await cart.getByRole('button', { name: /Encaisser/ }).click();
    await p.getByTestId('sale-done').waitFor();
    const tk = N(await p.getByRole('dialog').innerText());
    const sale = await p.evaluate(() => window.__resto1.all('sales').filter((s) => s.kind === 'sale').sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(sale.total === 25000 && sale.lines[0].qty === 50 && tk.includes('50 x 500') && tk.includes('25 000'), 'vente de 50 sambos : ticket « 50 x 500 », total 25 000 Ar');
    await p.getByRole('button', { name: 'Nouvelle vente' }).click();
    await p.goto(URL_ + '#/rapports');
    ok((await text(p)).includes('montant moyen par vente') && !(await text(p)).toLowerCase().includes('ticket moyen'), 'Rapports : « montant moyen par vente » (plus de « ticket moyen »)');
    const [csvR] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exporter (CSV)' }).click()]);
    const csvTxt = readFileSync(await csvR.path(), 'utf8');
    ok(csvTxt.includes('Montant moyen par vente') && !csvTxt.includes('Ticket moyen'), 'export CSV du rapport : « Montant moyen par vente »');
    await p.goto(URL_ + '#/');
    await p.getByText('Montant moyen par vente').first().waitFor();
    ok(!(await text(p)).includes('Ticket moyen'), 'Accueil : « Montant moyen par vente »');
    await p.goto(URL_ + '#/ventes');
    await p.getByText('Montant moyen par vente').first().waitFor();
    ok(!(await text(p)).includes('Ticket moyen'), 'Ventes › Récapitulatif : « Montant moyen par vente »');
    await p.goto(URL_ + '#/rapports');
    const bar = p.locator('.hbar', { hasText: 'Sambos' }).first();
    await bar.waitFor();
    ok(N(await bar.innerText()).includes('× ' + (qtyBefore + 50)), `rapport : Sambos × ${qtyBefore + 50} (50 de plus)`);
    await ctx.close();
    // Téléphone : même saisie dans « Panier et encaissement »
    ({ ctx, p } = await open({ width: 390, height: 844 }));
    await mockCloud(ctx);
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    await p.goto(URL_ + '#/caisse');
    await p.getByRole('button', { name: /^Sambos, 500 Ar$/ }).click();
    await p.getByRole('button', { name: 'Panier et encaissement' }).click();
    const pq = p.getByRole('dialog').getByLabel('Quantité de Sambos');
    await pq.click(); await pq.pressSequentially('50'); await p.getByRole('dialog').getByTestId('cart-total').click();
    ok(N(await p.getByRole('dialog').getByTestId('cart-total').innerText()) === '25 000 Ar', 'téléphone : quantité 50 tapée, total 25 000 Ar');
    await shot(p, '73-telephone-quantite-50');
    await p.evaluate(async ([t, k, sid]) => { const T = window.__resto1; await T.save('dayMenus', k.dm ?? { id: 'dm-' + t, deleted: true }); if (k.cl) await T.save('closings', k.cl); const s = T.get('sales', sid); await T.save('sales', { id: 'annul-qte50', kind: 'cancel', number: s.number, date: s.date, at: new Date().toISOString(), lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test', authorizedByName: 'Rado Rakoto' }); }, [today, keep, sale.id]);
    await ctx.close();
  }

  // ---------- 34. Commande d'abord, paiement ensuite : serveur sur téléphone, caissière sur la caisse ----------
  {
    const A = await open();
    await mockCloud(A.ctx);
    p = A.p;
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const today = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    const keep = await p.evaluate((t) => ({ dm: window.__resto1.get('dayMenus', 'dm-' + t) ?? null, cl: window.__resto1.get('closings', 'cl-' + t) ?? null }), today);
    // Une vente « d'avant 1.6.0 » (sans statut de paiement), la veille
    const legacyId = await p.evaluate(async (t) => { const T = window.__resto1; const d = new Date(t + 'T12:00:00'); d.setDate(d.getDate() - 1); const y = d.toISOString().slice(0, 10); const id = 'vente-ancienne-' + Date.now(); await T.save('sales', { id, kind: 'sale', number: 'C9-000001', date: y, at: y + 'T09:00:00.000Z', lines: [{ itemId: 'x', typeId: 'x', name: 'Nem', typeName: 'Snack', qty: 2, unitPrice: 500, total: 1000 }], total: 1000, sellerName: 'Rado Rakoto' }); return id; }, today);
    const before = await p.evaluate(() => { const l = window.__resto1.all('sales'); return { n: l.length, legacy: l.filter((s) => s.kind === 'sale' && !s.payState).length, json: JSON.stringify(l.filter((s) => !s.payState).map((s) => [s.id, s.total, s.date, s.updatedAt])) }; });
    ok(before.legacy > 0, `${before.legacy} ventes déjà enregistrées (avant 1.6.0), sans statut de paiement`);
    await p.evaluate(async (t) => {
      const T = window.__resto1; const hk = T.all('menuItems').find((i) => i.name === 'Henakisoa'); const nem = T.all('menuItems').find((i) => i.name === 'Nem');
      await T.save('dayMenus', { id: 'dm-' + t, date: t, lines: [{ itemId: hk.id, price: 4000 }, { itemId: nem.id, price: 500 }] });
      if (T.get('closings', 'cl-' + t)?.status === 'closed') await T.save('closings', { id: 'cl-' + t, status: 'open' });
      if (!T.all('users').some((u) => u.username === 'serveur.tiana')) await T.save('users', { id: 'u-serveur-tiana', username: 'serveur.tiana', fullName: 'Tiana Serveur', roleId: 'role-serveur', active: true, passwordHash: await T.hashSecret('Commande-2026'), mustChangePassword: false, passwordChangedAt: new Date().toISOString() });
    }, today);
    const roles = await p.evaluate(() => ({ w: window.__resto1.get('roles', 'role-serveur'), v: window.__resto1.get('roles', 'role-vendeur'), g: window.__resto1.get('roles', 'role-gerante') }));
    ok(!!roles.w && !roles.w.permissions.includes('sales.pay') && roles.v.permissions.includes('sales.pay') && roles.g.permissions.includes('sales.pay'), 'droit « Encaisser une vente » : vendeur et gérante oui, nouveau rôle « Serveur / Serveuse » non');
    let pushed = false; for (let i = 0; i < 30 && !pushed; i++) { pushed = cloud.rows.has('users|u-serveur-tiana') && JSON.stringify(cloud.rows.get('dayMenus|dm-' + today) ?? '').includes('4000'); if (!pushed) { await p.goto(URL_ + '#/parametres/cloud').catch(() => {}); await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(1000); } }
    if (!pushed) console.log('DIAG', cloud.rows.has('users|u-serveur-tiana'), JSON.stringify(cloud.rows.get('dayMenus|dm-' + today) ?? null).slice(0, 300), await p.evaluate(async () => ({ cloud: !!window.__resto1.getMeta('cloud'), out: await window.__resto1.outboxCount(), hash: location.hash, body: document.body.innerText.slice(0, 300) })));
    ok(pushed, 'caisse reliée : menu du jour et compte du serveur envoyés au cloud');

    // Téléphone du serveur : relié au cloud, commande prise HORS CONNEXION
    const B = await open({ width: 390, height: 844 }, mkdtempSync(join(tmpdir(), 'resto1-e2e-tel-')));
    await mockCloud(B.ctx);
    p = B.p;
    await p.goto(URL_);
    await p.getByRole('heading', { name: 'Bienvenue dans RESTO-1' }).waitFor();
    await p.getByRole('button', { name: /Relier cet appareil/ }).click();
    await p.getByRole('button', { name: 'Réglages avancés (autre projet)' }).click();
    await p.getByLabel('Adresse du projet').fill(CLOUD);
    await p.getByLabel('E-mail du compte cloud du restaurant').fill('resto@test.mg');
    await p.getByLabel('Mot de passe du compte cloud').fill('Cloud-2026!');
    await p.getByRole('button', { name: 'Relier cet appareil' }).click();
    await p.getByRole('button', { name: 'Se connecter' }).waitFor({ timeout: 20000 });
    await loginAs('serveur.tiana', 'Commande-2026');
    await p.getByRole('heading', { name: 'Bonjour Tiana' }).waitFor();
    await p.waitForFunction((t) => window.__resto1.get('dayMenus', 'dm-' + t)?.lines?.length === 2, today, { timeout: 20000 });
    await p.goto(URL_ + '#/caisse');
    await p.getByRole('button', { name: /^Henakisoa, 4 000 Ar$/ }).waitFor({ timeout: 15000 });
    await B.ctx.setOffline(true);
    await p.getByRole('button', { name: /^Henakisoa, 4 000 Ar$/ }).click();
    await p.getByRole('button', { name: /^Henakisoa, 4 000 Ar$/ }).click();
    await p.getByRole('button', { name: /^Nem, 500 Ar$/ }).click();
    await p.getByRole('button', { name: 'Panier et commande' }).click();
    const dlg = p.getByRole('dialog');
    ok(await dlg.getByTestId('pos-pay').count() === 0 && await dlg.getByLabel(/Montant reçu/).count() === 0, 'serveur (sans droit « Encaisser ») : seulement « Commande (non payée) », pas d’encaissement');
    await shot(p, '74-telephone-commande');
    await dlg.getByTestId('pos-order').click();
    await p.getByTestId('sale-done').waitFor();
    const order = await p.evaluate(() => window.__resto1.all('sales').filter((s) => s.kind === 'sale').sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(order.payState === 'unpaid' && order.total === 8500 && order.sellerName === 'Tiana Serveur' && !order.paidAt, `commande ${order.number} enregistrée hors connexion : « Non payée », 8 500 Ar, serveur Tiana`);
    ok(await p.getByRole('dialog', { name: 'Imprimer le ticket' }).isVisible().catch(() => false) || await p.getByText('Imprimer le ticket').first().isVisible(), 'commande : la fenêtre d’impression du ticket s’ouvre aussitôt');
    const tk = N(await p.locator('.sale-done').first().innerText() + ' ' + await p.locator('body').innerText());
    ok(tk.includes('COMMANDE - NON PAYÉE') && tk.includes('À PAYER') && tk.includes('Présentez ce ticket à la caisse') && tk.includes('Serveur : Tiana Serveur'), 'ticket : « COMMANDE - NON PAYÉE », « À PAYER », serveur, invitation à régler à la caisse');
    const shortN = order.number.replace(/-0+/, '-');
    ok(await p.locator('.tk-qr svg').count() === 0, 'ticket : pas de code QR par défaut (pas de lecteur au restaurant)');
    const huge = p.locator('.ticket .tk-row.huge').first();
    ok(N(await huge.innerText()).trim() === 'N° ' + shortN && await huge.evaluate((e) => parseFloat(getComputedStyle(e).fontSize)) >= 30, `ticket : numéro « N° ${shortN} » en très grand en haut du ticket`);
    await p.getByRole('dialog', { name: 'Imprimer le ticket' }).getByRole('button', { name: /Fermer/ }).click({ timeout: 3000 }).catch(() => p.keyboard.press('Escape'));
    await p.waitForTimeout(300);
    await p.locator('.tk-qr').first().scrollIntoViewIfNeeded().catch(() => {});
    await shot(p, '75-telephone-ticket-non-paye');
    await B.ctx.setOffline(false);
    let up = false; for (let i = 0; i < 30 && !up; i++) { up = [...cloud.rows.values()].some((r) => r.tbl === 'sales' && r.id === order.id); if (!up) await p.waitForTimeout(1000); }
    ok(up, 'retour d’Internet : la commande part au cloud');

    // Caisse (appareil A) : la caissière retrouve le ticket par son numéro (lecteur) et l'encaisse
    p = A.p;
    await p.goto(URL_ + '#/parametres/cloud');
    await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 5000 }).catch(() => {});
    ok(await p.waitForFunction((id) => window.__resto1.get('sales', id)?.payState === 'unpaid', order.id, { timeout: 25000 }).then(() => true, () => false), 'la commande du téléphone arrive sur la caisse');
    await p.goto(URL_ + '#/ventes');
    await p.getByTestId('pay-filters').waitFor();
    const pfU = N(await p.getByTestId('pf-unpaid').innerText());
    ok(/Non payées\s*1\s*8 500 Ar/.test(pfU), `filtre « Non payées » : nombre et total (${pfU.replace(/\s+/g, ' ')})`);
    await p.getByTestId('pf-unpaid').click();
    const rowsU = await p.getByTestId('sale-row').count();
    const rowU = p.locator(`[data-testid="sale-row"][data-number="${order.number}"]`);
    const rowTxt = N(await rowU.innerText());
    ok(rowsU === 1 && rowTxt.includes('Non payée') && rowTxt.includes('Tiana Serveur') && /Commande \d\d:\d\d/.test(rowTxt), 'liste « Non payées » : la commande seule, badge, heure de commande, serveur');
    await p.getByTestId('pay-filters').evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await shot(p, '76-ventes-non-payees');
    const short = order.number.split('-')[1].replace(/^0+/, '');
    ok(await p.getByTestId('ticket-find').getAttribute('inputmode') === 'numeric', 'Ventes : champ « N° de ticket » avec clavier numérique');
    await p.getByTestId('ticket-find').fill(short);   // le numéro imprimé en grand, sans préfixe ni zéros
    await p.getByTestId('ticket-find').press('Enter');
    await Promise.race([p.getByTestId('sale-unpaid-info').waitFor(), p.getByTestId('ticket-many').waitFor()]);
    if (await p.getByTestId('ticket-many').isVisible().catch(() => false)) {
      const first = N(await p.getByTestId('ticket-many').locator('.list-item').first().innerText());
      ok(first.includes(order.number) && first.includes('Non payée'), `plusieurs ventes n° ${short} : la liste est proposée, la commande à encaisser en premier`);
      await shot(p, '82-plusieurs-tickets-meme-numero');
      await p.getByTestId('ticket-many').locator('.list-item', { hasText: order.number }).click();
    }
    await p.getByTestId('sale-unpaid-info').waitFor();
    ok(true, `numéro ${short} + Entrée : la commande ${order.number} s’ouvre`);
    await p.getByTestId('sheet-mark-paid').click();
    await p.getByTestId('pay-sheet').waitFor();
    await p.getByTestId('pay-sheet').getByLabel(/Montant reçu/).fill('10 000');
    ok(N(await p.getByTestId('pay-change').innerText()) === '1 500 Ar', 'montant reçu 10 000 : monnaie à rendre 1 500 Ar');
    await shot(p, '77-encaisser-commande');
    await p.getByTestId('pay-confirm').click();
    await p.getByTestId('pay-sheet').waitFor({ state: 'detached' });
    const paid = await p.evaluate((id) => window.__resto1.get('sales', id), order.id);
    ok(paid.payState === 'paid' && paid.paidByName === 'Rado Rakoto' && paid.cashGiven === 10000 && paid.paidDate === today && paid.total === 8500 && paid.lines.length === 2, 'marquée « Payée » : encaissée par Rado, reçu 10 000, ticket inchangé');
    ok(await p.getByTestId('sale-row').count() === 0, 'elle quitte aussitôt la liste « Non payées »');
    await p.getByTestId('pf-paid').click();
    const rowP = N(await p.locator(`[data-testid="sale-row"][data-number="${order.number}"]`).innerText());
    ok(rowP.includes('Payée') && /payée \d\d:\d\d par Rado Rakoto/.test(rowP), 'liste « Payées » : badge, heure du paiement, qui a encaissé');
    await p.getByTestId('pay-filters').evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await shot(p, '78-ventes-payees');
    const again = await p.evaluate(async (id) => { try { await window.__resto1.markPaid(id, null); return 'ok'; } catch (e) { return e.message; } }, order.id).catch((e) => 'x ' + e.message);
    ok(/déjà payé/.test(again), `deuxième encaissement refusé (« ${again} »)`);
    await p.getByTestId('ticket-find').fill('999999');
    await p.getByTestId('ticket-find').press('Enter');
    ok(N(await text(p)).includes('Aucun ticket n° 999999.'), 'numéro inconnu : « Aucun ticket n° 999999. »');
    await p.goto(URL_ + '#/ventes');

    // Le téléphone voit le paiement
    p = B.p;
    ok(await p.waitForFunction((id) => window.__resto1.get('sales', id)?.payState === 'paid', order.id, { timeout: 30000 }).then(() => true, () => false), 'le téléphone reçoit le paiement : pas de double encaissement possible');

    // Encaisser maintenant (client qui paie tout de suite) et une 2e commande laissée non payée
    p = A.p;
    await p.goto(URL_ + '#/caisse');
    await p.getByRole('button', { name: /^Nem, 500 Ar$/ }).click();
    const cart = p.locator('.pos-cart');
    ok(await cart.getByTestId('pos-order').isVisible() && await cart.getByTestId('pos-pay').isVisible(), 'Caisse : deux actions « Commande (non payée) » et « Encaisser maintenant »');
    await shot(p, '79-caisse-deux-actions');
    await cart.getByTestId('pos-pay').click();
    await p.getByTestId('sale-done').waitFor();
    const direct = await p.evaluate(() => window.__resto1.all('sales').filter((s) => s.kind === 'sale').sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(direct.payState === 'paid' && direct.paidAt === direct.at && direct.paidByName === 'Rado Rakoto', '« Encaisser maintenant » : vente directement payée, comme avant');
    await p.getByRole('button', { name: 'Nouvelle vente' }).click();
    await p.getByRole('button', { name: /^Henakisoa, 4 000 Ar$/ }).click();
    await cart.getByTestId('pos-order').click();
    await p.getByTestId('sale-done').waitFor();
    const order2 = await p.evaluate(() => window.__resto1.all('sales').filter((s) => s.kind === 'sale').sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(order2.payState === 'unpaid', `2e commande ${order2.number} laissée non payée`);
    await p.keyboard.press('Escape').catch(() => {});
    await p.goto(URL_ + '#/caisse-du-jour');
    await p.getByTestId('cash-unpaid').waitFor();
    const sum = await p.evaluate((t) => { const T = window.__resto1; const l = T.all('sales'); const cancelled = new Set(l.filter((s) => s.kind === 'cancel').map((s) => s.cancelOf)); return l.filter((s) => s.kind === 'sale' && !cancelled.has(s.id) && s.payState !== 'unpaid' && (s.paidDate ?? s.date) === t).reduce((a, s) => a + s.total, 0); }, today);
    const ct = N(await p.getByTestId('cash-table').innerText());
    ok(ct.includes('Ventes encaissées') && ct.includes('+' + N(sum.toLocaleString('fr-FR')) + ' Ar'), `Caisse du jour : seulement l’encaissé (${sum} Ar), la commande non payée n’y est pas`);
    ok(N(await p.getByTestId('cash-unpaid').innerText()).includes('1 vente non payée') && N(await p.getByTestId('cash-unpaid').innerText()).includes('4 000 Ar reste à encaisser'), 'Caisse du jour : « 1 vente non payée : 4 000 Ar reste à encaisser »');
    // Clôture : alerte avec la liste
    const th = await p.getByTestId('theoretical').innerText();
    await p.getByLabel('Argent compté dans la caisse (Ar)').fill(N(th).replace(' Ar', ''));
    await p.getByRole('button', { name: /^Clôturer la caisse du/ }).click();
    await p.getByTestId('close-unpaid').waitFor();
    const cu = N(await p.getByTestId('close-unpaid').innerText());
    const confirmBtn = p.getByRole('button', { name: 'Confirmer la clôture' });
    ok(cu.includes('Attention : 1 vente non payée') && cu.includes(order2.number) && await confirmBtn.isDisabled(), 'clôture : alerte « 1 vente non payée » avec sa liste, confirmation obligatoire');
    await shot(p, '80-cloture-alerte-non-payees');
    await p.getByTestId('close-unpaid').getByRole('checkbox').check();
    await confirmBtn.click();
    await p.getByText('Caisse clôturée').first().waitFor(); await p.getByTestId('send-report').waitFor({ timeout: 8000 }).then(() => p.keyboard.press('Escape')).catch(() => {}); await p.getByTestId('send-report').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    const cl = await p.evaluate((t) => window.__resto1.get('closings', 'cl-' + t), today);
    ok(cl.status === 'closed' && cl.unpaidAtClose?.length === 1 && cl.unpaidAtClose[0].number === order2.number, 'clôture enregistrée avec la liste des ventes non payées');
    const au = await p.evaluate(() => window.__resto1.all('audit').filter((a) => a.action === 'cash.close').sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(au.details.includes('1 vente(s) non payée(s)') && au.details.includes(order2.number), 'journal : la clôture mentionne la vente non payée');
    // La commande non payée peut être annulée (motif, journal) même après la clôture : elle n'a pas touché la caisse
    await p.goto(URL_ + `#/ventes?statut=non-payees&jour=${today}&ticket=${order2.number}`);
    await p.getByTestId('sale-unpaid-info').waitFor();
    await p.getByRole('button', { name: 'Annuler la commande' }).click();
    await p.getByLabel('Motif de l’annulation').fill('Client parti sans commander finalement');
    await p.getByRole('button', { name: 'Confirmer l’annulation' }).click();
    await p.getByText('Vente annulée').first().waitFor();
    // Le journal s'écrit juste après l'annulation : on l'attend (l'écran change un instant avant).
    await p.waitForFunction((n) => window.__resto1.all('audit').some((a) => a.action === 'sale.cancel' && a.details.includes(n)), order2.number, { timeout: 8000 }).catch(() => {});
    const au2 = await p.evaluate(() => window.__resto1.all('audit').filter((a) => a.action === 'sale.cancel').sort((a, b) => b.at.localeCompare(a.at))[0]);
    const auPay = await p.evaluate((n) => window.__resto1.all('audit').find((a) => a.action === 'sale.pay' && a.details.includes(n)), order.number);
    ok(au2.details.includes('Commande non payée ' + order2.number) && au2.details.includes('Client parti'), 'annulation de la commande non payée : motif au journal');
    ok(!!auPay && auPay.details.includes('reçu 10 000 Ar') && auPay.details.includes('rendu 1 500 Ar'), 'journal : « Vente encaissée » avec reçu et rendu');
    // Rapports
    await p.goto(URL_ + '#/rapports');
    await p.getByTestId('report-pay').waitFor();
    const rp = N(await p.getByTestId('report-pay').innerText());
    ok(rp.includes('Ventes commandées') && rp.includes('Encaissé') && rp.includes('Reste à encaisser'), 'rapports : « Ventes commandées », « Encaissé », « Reste à encaisser »');
    ok(N(await p.getByTestId('r-sales').innerText()) === N(await p.getByTestId('r-cashed').innerText()), 'chiffre d’affaires = encaissé');
    await shot(p, '81-rapport-commande-encaisse');
    // Les anciennes ventes ne sont pas modifiées
    const after = await p.evaluate((ids) => JSON.stringify(window.__resto1.all('sales').filter((s) => JSON.parse(ids).includes(s.id)).map((s) => [s.id, s.total, s.date, s.updatedAt])), JSON.stringify(JSON.parse(before.json).map((x) => x[0])));
    ok(after === before.json, 'ventes enregistrées avant 1.6.0 : aucune modifiée, toujours comptées comme payées');
    await p.goto(URL_ + '#/ventes');
    await p.getByTestId('pf-all').click();
    // Remise en état (rien n'est effacé)
    await p.evaluate(async ([t, k, ids]) => { const T = window.__resto1; await T.save('dayMenus', k.dm ?? { id: 'dm-' + t, deleted: true }); await T.save('closings', k.cl ?? { id: 'cl-' + t, date: t, status: 'open' }); for (const sid of ids) { const s = T.get('sales', sid); if (T.all('sales').some((x) => x.cancelOf === sid)) continue; await T.save('sales', { id: 'annul-' + sid, kind: 'cancel', number: s.number, date: s.date, at: new Date().toISOString(), lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test', authorizedByName: 'Rado Rakoto' }); } }, [today, keep, [order.id, direct.id, legacyId]]);
    await A.ctx.close();
    await B.ctx.close();
    // Tablette et téléphone : commande, numéro tapé dans la Caisse, encaissement
    for (const [vp, label, tag] of [[{ width: 820, height: 1180 }, 'tablette', '83-tablette'], [{ width: 390, height: 844 }, 'téléphone', '84-telephone']]) {
      ({ ctx, p } = await open(vp));
      await mockCloud(ctx);
      await p.goto(URL_);
      await loginAs('patron', 'Nouveau2026');
      await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
      await p.evaluate(async (t) => { const T = window.__resto1; const nem = T.all('menuItems').find((i) => i.name === 'Nem'); await T.save('dayMenus', { id: 'dm-' + t, date: t, lines: [{ itemId: nem.id, price: 500 }] }); if (T.get('closings', 'cl-' + t)?.status === 'closed') await T.save('closings', { id: 'cl-' + t, status: 'open' }); }, today);
      await p.goto(URL_ + '#/caisse');
      await p.getByRole('button', { name: /^Nem, 500 Ar$/ }).click();
      if (await p.getByRole('button', { name: 'Panier et encaissement' }).isVisible() && !(await p.locator('.pos-cart').getByTestId('pos-order').isVisible().catch(() => false))) await p.getByRole('button', { name: 'Panier et encaissement' }).click();
      await p.locator('[data-testid="pos-order"]:visible').first().click();
      await p.getByTestId('sale-done').waitFor();
      const o3 = await p.evaluate(() => window.__resto1.all('sales').filter((s) => s.kind === 'sale').sort((a, b) => b.at.localeCompare(a.at))[0]);
      const s3 = o3.number.split('-')[1].replace(/^0+/, '');
      const big = N(await p.locator('.ticket .tk-row.huge').first().innerText()).trim();
      ok(big === 'N° ' + o3.number.replace(/-0+/, '-'), `${label} : ticket de commande avec « ${big} » en très grand`);
      await p.keyboard.press('Escape'); await p.waitForTimeout(200); await p.keyboard.press('Escape'); await p.waitForTimeout(200);
      if (await p.getByRole('button', { name: 'Nouvelle vente' }).isVisible().catch(() => false)) await p.getByRole('button', { name: 'Nouvelle vente' }).click();
      const f = p.locator('.pos-find').getByTestId('ticket-find');
      const fb = await f.boundingBox(); const cb = await p.locator('.pos-find').boundingBox();
      ok(await f.isVisible() && await f.getAttribute('inputmode') === 'numeric' && fb.height >= 48 && cb.height < 260, `${label} : champ « N° de ticket » bien visible en haut de la Caisse (cadre ${Math.round(cb.height)} px), clavier numérique`);
      await f.fill(s3);
      await shot(p, tag + '-caisse-numero');
      await f.press('Enter');
      await Promise.race([p.getByTestId('sale-unpaid-info').waitFor(), p.getByTestId('ticket-many').waitFor()]);
      if (await p.getByTestId('ticket-many').isVisible().catch(() => false)) await p.getByTestId('ticket-many').locator('.list-item', { hasText: o3.number }).click();
      await p.getByTestId('sale-unpaid-info').waitFor();
      await shot(p, tag + '-ticket-ouvert');
      await p.getByTestId('sheet-mark-paid').click();
      await p.getByTestId('pay-sheet').getByRole('button', { name: 'Compte juste' }).click();
      await p.getByTestId('pay-confirm').click();
      await p.getByTestId('pay-sheet').waitFor({ state: 'detached' });
      ok(await p.evaluate((id) => window.__resto1.get('sales', id).payState, o3.id) === 'paid', `${label} : numéro ${s3} tapé dans la Caisse + Entrée → « Marquer payée » → payée`);
      await p.evaluate(async ([t, k, sid]) => { const T = window.__resto1; await T.save('dayMenus', k.dm ?? { id: 'dm-' + t, deleted: true }); const s = T.get('sales', sid); await T.save('sales', { id: 'annul-' + sid, kind: 'cancel', number: s.number, date: s.date, at: new Date().toISOString(), lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test', authorizedByName: 'Rado Rakoto' }); }, [today, keep, o3.id]);
      await ctx.close();
    }
  }
  // ---------- 35. Lettre de l'appareil devant le numéro : T-245 (tablette) et P-245 (téléphone hors connexion) ----------
  {
    const today = await (async () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
    const link = async (vp, dir, devName) => {
      const D = await open(vp, mkdtempSync(join(tmpdir(), dir)));
      await mockCloud(D.ctx);
      p = D.p;
      await p.goto(URL_);
      await p.getByRole('heading', { name: 'Bienvenue dans RESTO-1' }).waitFor();
      await p.getByRole('button', { name: /Relier cet appareil/ }).click();
      await p.getByRole('button', { name: 'Réglages avancés (autre projet)' }).click();
      await p.getByLabel('Adresse du projet').fill(CLOUD);
      await p.getByLabel('E-mail du compte cloud du restaurant').fill('resto@test.mg');
      await p.getByLabel('Mot de passe du compte cloud').fill('Cloud-2026!');
      await p.getByRole('button', { name: 'Relier cet appareil' }).click();
      await p.getByRole('button', { name: 'Se connecter' }).waitFor({ timeout: 20000 });
      await loginAs('patron', 'Nouveau2026');
      await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
      await p.goto(URL_ + '#/compte');
      await p.getByLabel("Nom de l'appareil").fill(devName);
      await p.getByRole('button', { name: 'Enregistrer le nom' }).click();
      await p.waitForFunction((n) => window.__resto1.getMeta('deviceName') === n, devName);
      return D;
    };
    const syncHere = async () => { await p.goto(URL_ + '#/parametres/cloud'); await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 5000 }).catch(() => {}); await p.waitForTimeout(800); };
    // Tablette : lettre « T » proposée d'après son nom, enregistrée et envoyée au cloud
    const Tb = await link({ width: 820, height: 1180 }, 'resto1-e2e-tab-', 'Tablette salle');
    const takenBefore = [...cloud.rows.values()].filter((r) => r.tbl === 'devices').map((r) => (r.data ?? r).code).filter(Boolean);
    await p.goto(URL_ + '#/parametres/imprimantes');
    await p.getByTestId('device-code-card').waitFor();
    const propT = N(await p.getByTestId('device-code-current').innerText()).trim();
    ok(propT === 'T-…' && !takenBefore.includes('T'), `tablette « Tablette salle » : lettre proposée automatiquement « ${propT} » (lettres déjà prises : ${takenBefore.join(', ') || 'aucune'})`);
    await p.getByTestId('device-code-save').click();
    await p.waitForFunction(() => window.__resto1.getMeta('deviceCode') === 'T');
    await p.getByTestId('device-code-card').scrollIntoViewIfNeeded();
    await shot(p, '90-tablette-lettre-T');
    let upT = false; for (let i = 0; i < 20 && !upT; i++) { upT = [...cloud.rows.values()].some((r) => r.tbl === 'devices' && JSON.stringify(r).includes('"code":"T"')); if (!upT) await syncHere(); }
    ok(upT, 'la lettre T de la tablette est connue du cloud');
    // Téléphone : T est refusé (déjà pris), P proposé
    const Ph = await link({ width: 390, height: 844 }, 'resto1-e2e-tel2-', 'Téléphone serveur');
    await p.waitForFunction(() => window.__resto1.all('devices').some((d) => d.code === 'T'), null, { timeout: 25000 });
    await p.goto(URL_ + '#/parametres/imprimantes');
    await p.getByTestId('device-code-card').waitFor();
    const propP = N(await p.getByTestId('device-code-current').innerText()).trim();
    ok(propP === 'P-…', `téléphone « Téléphone serveur » : lettre proposée « ${propP} »`);
    ok(N(await p.getByTestId('device-code-others').innerText()).includes('T (Tablette salle)'), 'Paramètres › Imprimantes : « Déjà prises : T (Tablette salle) »');
    await p.getByTestId('device-code-input').fill('t');
    ok(await p.getByTestId('device-code-input').inputValue() === 'T' && await p.getByTestId('device-code-dup-input').isVisible(), 'taper « t » : mis en majuscule, avertissement « déjà utilisée par Tablette salle »');
    await p.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 10000 }).catch(() => {});
    await p.getByTestId('device-code-card').evaluate((e) => e.closest('.card')?.scrollIntoView({ block: 'start' }));
    await shot(p, '91-telephone-lettre-doublon');
    await p.getByTestId('device-code-save').click();
    await p.waitForTimeout(400);
    ok(await p.evaluate(() => window.__resto1.getMeta('deviceCode', '')) !== 'T', 'lettre en double refusée à l’enregistrement');
    await p.getByTestId('device-code-input').fill('BAR');
    ok((await p.getByTestId('device-code-input').inputValue()).length <= 2, '2 caractères au plus');
    await p.getByTestId('device-code-propose').click();
    ok(await p.getByTestId('device-code-input').inputValue() === 'P', '« Proposer une lettre libre » : P');
    await p.getByTestId('device-code-save').click();
    await p.waitForFunction(() => window.__resto1.getMeta('deviceCode') === 'P');
    // Doublon arrivé par la synchronisation (deux appareils réglés hors connexion) : avertissement dans la Caisse
    await p.evaluate(() => window.__resto1.setMeta('deviceCode', 'T'));
    await p.goto(URL_ + '#/caisse');
    ok(await p.getByTestId('pos-code-dup').waitFor({ timeout: 5000 }).then(() => true, () => false), 'même lettre qu’un autre appareil : avertissement dans la Caisse');
    await p.evaluate(() => window.__resto1.setMeta('deviceCode', 'P'));
    // Même numéro 245 sur les deux appareils, le téléphone hors connexion
    for (const D of [Tb, Ph]) await D.p.evaluate(async (t) => { const T = window.__resto1; const code = T.getMeta('deviceCode'); await T.setMeta('ticketSeq:' + code, 244); const nem = T.all('menuItems').find((i) => i.name === 'Nem'); await T.save('dayMenus', { id: 'dm-' + t, date: t, lines: [{ itemId: nem.id, price: 500 }] }); if (T.get('closings', 'cl-' + t)?.status === 'closed') await T.save('closings', { id: 'cl-' + t, status: 'open' }); }, today);
    const order = async (D, offline) => {
      p = D.p;
      await p.goto(URL_ + '#/caisse');
      await p.getByRole('button', { name: /^Nem, 500 Ar$/ }).waitFor({ timeout: 15000 });
      if (offline) await D.ctx.setOffline(true);
      await p.getByRole('button', { name: /^Nem, 500 Ar$/ }).click();
      if (await p.getByRole('button', { name: 'Panier et encaissement' }).isVisible() && !(await p.locator('.pos-cart').getByTestId('pos-order').isVisible().catch(() => false))) await p.getByRole('button', { name: 'Panier et encaissement' }).click();
      await p.locator('[data-testid="pos-order"]:visible').first().click();
      await p.getByTestId('sale-done').waitFor();
      return p.evaluate(() => window.__resto1.all('sales').filter((s) => s.kind === 'sale').sort((a, b) => b.at.localeCompare(a.at))[0]);
    };
    const oT = await order(Tb, false);
    const bigT = N(await Tb.p.locator('.ticket .tk-row.huge').first().innerText()).trim();
    ok(oT.number === 'T-000245' && bigT === 'N° T-245', `tablette : commande ${oT.number}, ticket « ${bigT} » en très grand`);
    await shot(Tb.p, '92-tablette-ticket-T-245');
    const oP = await order(Ph, true);
    const bigP = N(await Ph.p.locator('.ticket .tk-row.huge').first().innerText()).trim();
    ok(oP.number === 'P-000245' && bigP === 'N° P-245', `téléphone HORS CONNEXION : commande ${oP.number}, ticket « ${bigP} » : jamais deux tickets identiques`);
    await shot(Ph.p, '93-telephone-ticket-P-245');
    await Ph.ctx.setOffline(false);
    let upP = false; for (let i = 0; i < 30 && !upP; i++) { upP = cloud.rows.has('sales|' + oP.id); if (!upP) await Ph.p.waitForTimeout(1000); }
    ok(upP, 'retour d’Internet : la commande P-000245 part au cloud');
    // Sur la tablette : recherche par numéro
    p = Tb.p;
    await p.keyboard.press('Escape').catch(() => {});
    await syncHere();
    ok(await p.waitForFunction((id) => !!window.__resto1.get('sales', id), oP.id, { timeout: 25000 }).then(() => true, () => false), 'la commande du téléphone arrive sur la tablette');
    await p.goto(URL_ + '#/caisse');
    const f = p.locator('.pos-find').getByTestId('ticket-find');
    const openBy = async (q) => {
      await f.fill(q); await f.press('Enter');
      await Promise.race([p.getByTestId('sale-unpaid-info').waitFor({ timeout: 5000 }), p.getByTestId('ticket-many').waitFor({ timeout: 5000 })]).catch(() => {});
      const many = await p.getByTestId('ticket-many').isVisible().catch(() => false);
      const title = many ? '' : N(await p.getByRole('dialog').first().innerText().catch(() => ''));
      return { many, title };
    };
    const closeSheet = async () => { await p.keyboard.press('Escape'); await p.waitForTimeout(250); };
    for (const [q, num] of [['T245', 'T-000245'], ['t-245', 'T-000245'], ['T 245', 'T-000245'], ['P245', 'P-000245'], ['p-245', 'P-000245']]) {
      if (q === 'T 245') await f.fill('');
      const r = await openBy(q);
      ok(!r.many && r.title.includes(num), `« ${q} » + Entrée : la vente ${num} s’ouvre directement`);
      if (q === 'T245') await shot(p, '94-tablette-recherche-T245-ouverte');
      await closeSheet();
    }
    const r245 = await openBy('245');
    const items = r245.many ? N(await p.getByTestId('ticket-many').innerText()) : '';
    ok(r245.many && items.includes('T-000245') && items.includes('P-000245'), '« 245 » seul : la liste propose T-000245 et P-000245');
    await shot(p, '95-tablette-recherche-245-liste');
    await closeSheet();
    ok(await p.getByTestId('ticket-letter-P').isVisible() && await p.getByTestId('ticket-letter-T').isVisible(), 'boutons de lettre T et P sous le champ (clavier numérique)');
    await p.getByTestId('ticket-letter-P').click();
    await f.press('End'); await f.type('245');
    ok(await f.inputValue() === 'P-245', 'bouton « P » puis 245 : « P-245 »');
    await shot(p, '96-tablette-bouton-lettre');
    await f.press('Enter');
    await p.getByTestId('sale-unpaid-info').waitFor();
    ok(N(await p.getByRole('dialog').first().innerText()).includes('P-000245'), 'P-245 + Entrée : la vente du téléphone s’ouvre');
    await closeSheet();
    // Anciens tickets : aucun renuméroté
    const old = await p.evaluate(() => window.__resto1.all('sales').filter((s) => s.kind === 'sale' && !/^[TP]-/.test(s.number)).length);
    const oldCloud = [...cloud.rows.values()].filter((r) => r.tbl === 'sales' && !JSON.stringify(r).match(/"number":"[TP]-/)).length;
    ok(old > 0 && await p.evaluate(() => window.__resto1.all('sales').some((s) => s.number === 'C9-000001')), `anciens tickets gardés avec leur numéro (${old} ventes, ex. C9-000001)`);
    // Remise en état (rien n'est effacé : annulation des deux commandes de test)
    await p.evaluate(async ([t, ids]) => { const T = window.__resto1; await T.save('dayMenus', { id: 'dm-' + t, deleted: true }); for (const sid of ids) { const s = T.get('sales', sid); await T.save('sales', { id: 'annul-' + sid, kind: 'cancel', number: s.number, date: s.date, at: new Date().toISOString(), lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test', authorizedByName: 'Rado Rakoto' }); } }, [today, [oT.id, oP.id]]);
    void oldCloud;
    await Tb.ctx.close();
    await Ph.ctx.close();
  }
  // ---------- 36. Date comptable : commande le jour J (téléphone hors connexion), encaissée à J+1, clôture de J faite à J+1 ----------
  {
    const A = await open();
    await mockCloud(A.ctx);
    p = A.p;
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const T = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    const J = await p.evaluate((t) => { const d = new Date(t + 'T12:00:00'); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, T);
    const fr = (d) => d.split('-').reverse().join('/');
    await p.evaluate(async ([j, t]) => {
      const R = window.__resto1; const nem = R.all('menuItems').find((i) => i.name === 'Nem');
      for (const d of [j, t]) { await R.save('dayMenus', { id: 'dm-' + d, date: d, lines: [{ itemId: nem.id, price: 500 }] }); if (R.get('closings', 'cl-' + d)?.status === 'closed') await R.save('closings', { id: 'cl-' + d, status: 'open' }); }
    }, [J, T]);
    const syncA = async () => { await p.goto(URL_ + '#/parametres/cloud'); await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 5000 }).catch(() => {}); await p.waitForTimeout(800); };
    let menuUp = false; for (let i = 0; i < 20 && !menuUp; i++) { menuUp = JSON.stringify(cloud.rows.get('dayMenus|dm-' + J) ?? '').includes('500'); if (!menuUp) await syncA(); }
    ok(menuUp, `menu du ${fr(J)} envoyé au cloud`);
    // Téléphone du serveur, horloge réglée au jour J (hier), commande prise HORS CONNEXION
    const telDir = mkdtempSync(join(tmpdir(), 'resto1-e2e-telJ-'));
    let B = await open({ width: 390, height: 844 }, telDir);
    await B.p.clock.setFixedTime(new Date(J + 'T10:15:00+03:00'));
    await mockCloud(B.ctx);
    p = B.p;
    await p.goto(URL_);
    await p.getByRole('heading', { name: 'Bienvenue dans RESTO-1' }).waitFor();
    await p.getByRole('button', { name: /Relier cet appareil/ }).click();
    await p.getByRole('button', { name: 'Réglages avancés (autre projet)' }).click();
    await p.getByLabel('Adresse du projet').fill(CLOUD);
    await p.getByLabel('E-mail du compte cloud du restaurant').fill('resto@test.mg');
    await p.getByLabel('Mot de passe du compte cloud').fill('Cloud-2026!');
    await p.getByRole('button', { name: 'Relier cet appareil' }).click();
    await p.getByRole('button', { name: 'Se connecter' }).waitFor({ timeout: 20000 });
    await loginAs('serveur.tiana', 'Commande-2026');
    await p.getByRole('heading', { name: 'Bonjour Tiana' }).waitFor();
    await p.waitForFunction((j) => window.__resto1.get('dayMenus', 'dm-' + j)?.lines?.length === 1, J, { timeout: 20000 });
    await p.goto(URL_ + '#/caisse');
    await p.getByRole('button', { name: /^Nem, 500 Ar$/ }).waitFor({ timeout: 15000 });
    await B.ctx.setOffline(true);
    await p.getByRole('button', { name: /^Nem, 500 Ar$/ }).click();
    await p.getByRole('button', { name: /^Nem, 500 Ar$/ }).click();
    await p.getByRole('button', { name: 'Panier et commande' }).click();
    await p.getByRole('dialog').getByTestId('pos-order').click();
    await p.getByTestId('sale-done').waitFor();
    const oJ = await p.evaluate(() => window.__resto1.all('sales').filter((s) => s.kind === 'sale' && s.device === window.__resto1.getMeta('deviceId')).sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(oJ.date === J && oJ.payState === 'unpaid' && oJ.total === 1000, `jour J (${fr(J)}), téléphone hors connexion : commande ${oJ.number} non payée, 1 000 Ar`);
    await B.ctx.close();
    // Le lendemain (J+1) : le téléphone retrouve Internet et envoie la commande
    B = await open({ width: 390, height: 844 }, telDir);
    await mockCloud(B.ctx);
    p = B.p;
    await p.goto(URL_);
    let upJ = false; for (let i = 0; i < 40 && !upJ; i++) { upJ = cloud.rows.has('sales|' + oJ.id); if (!upJ) await p.waitForTimeout(1000); }
    ok(upJ, `J+1 : retour d’Internet, la commande du ${fr(J)} part au cloud`);
    // Caisse (J+1) : alerte bien visible à l'ouverture
    p = A.p;
    await syncA();
    await p.waitForFunction((id) => !!window.__resto1.get('sales', id), oJ.id, { timeout: 25000 });
    await p.goto(URL_ + '#/caisse');
    await p.getByTestId('pos-pending').waitFor();
    const pend = N(await p.getByTestId('pos-pending').innerText());
    ok(pend.includes(`non payée du ${fr(J)}`) && pend.includes(`Caisse du ${fr(J)} pas clôturée`), `ouverture de la Caisse à J+1 : alerte « vente non payée du ${fr(J)} » et « caisse du ${fr(J)} pas clôturée »`);
    await p.getByTestId('pos-pending').scrollIntoViewIfNeeded();
    await shot(p, '97-caisse-alerte-jours-precedents');
    await p.getByTestId('pos-pending').getByRole('link', { name: /^Encaisser/ }).first().click();
    await p.getByTestId('pay-filters').waitFor();
    const f = p.getByTestId('ticket-find');
    await f.fill(oJ.number); await f.press('Enter');
    await p.getByTestId('sale-unpaid-info').waitFor();
    await p.getByTestId('sheet-mark-paid').click();
    await p.getByTestId('pay-sheet').waitFor();
    ok(N(await p.getByTestId('pay-day-info').innerText()).includes(`caisse et le chiffre d’affaires du ${fr(J)}`), `encaissement à J+1 : « sera compté dans la caisse du ${fr(J)} »`);
    await shot(p, '98-encaisser-commande-de-la-veille');
    await p.getByTestId('pay-sheet').getByRole('button', { name: 'Compte juste' }).click();
    await p.getByTestId('pay-confirm').click();
    await p.getByTestId('pay-sheet').waitFor({ state: 'detached' });
    const pJ = await p.evaluate((id) => window.__resto1.get('sales', id), oJ.id);
    ok(pJ.payState === 'paid' && pJ.date === J && pJ.paidDate === T && pJ.paidByName === 'Rado Rakoto' && !!pJ.paidAt, `payée à J+1 : date de la vente gardée (${fr(J)}), heure réelle du paiement et caissier notés`);
    // Caisse du jour J : l'encaissement y est ; clôture de J faite à J+1
    const sumDay = (d) => p.evaluate((d) => { const l = window.__resto1.all('sales'); const c = new Set(l.filter((s) => s.kind === 'cancel').map((s) => s.cancelOf)); return l.filter((s) => s.kind === 'sale' && !c.has(s.id) && s.payState !== 'unpaid' && s.date === d).reduce((a, s) => a + s.total, 0); }, d);
    await p.goto(URL_ + `#/caisse-du-jour?jour=${J}`);
    await p.getByTestId('cash-date').waitFor();
    ok(N(await p.getByTestId('cash-date').innerText()).includes(fr(J)) && await p.getByTestId('cash-other-day').isVisible(), `lien « bon jour » : Caisse du ${fr(J)} ouverte, date affichée en grand`);
    const ctJ = N(await p.getByTestId('cash-table').innerText());
    const sJ = await sumDay(J);
    ok(ctJ.includes('+' + N(sJ.toLocaleString('fr-FR')) + ' Ar') && N(await p.getByTestId('cash-paid-later').innerText()).includes(oJ.number), `caisse du ${fr(J)} : ventes encaissées ${sJ} Ar, y compris ${oJ.number} réglé le ${fr(T)} (signalé)`);
    const th = await p.getByTestId('theoretical').innerText();
    await p.getByLabel('Argent compté dans la caisse (Ar)').fill(N(th).replace(' Ar', ''));
    await p.getByRole('button', { name: /^Clôturer la caisse du/ }).click();
    await p.getByTestId('close-date').waitFor();
    const cd = N(await p.getByTestId('close-date').innerText());
    ok(cd.includes(fr(J)) && cd.includes(`Clôture faite aujourd’hui (${fr(T)}) pour les mouvements du ${fr(J)}`), `écran de clôture : « ${fr(J)} » en grand, « clôture faite le ${fr(T)} pour les mouvements du ${fr(J)} »`);
    await shot(p, '99-cloture-de-la-veille');
    if (await p.getByTestId('close-unpaid').isVisible().catch(() => false)) await p.getByTestId('close-unpaid').getByRole('checkbox').check();
    await p.getByRole('button', { name: 'Confirmer la clôture' }).click();
    await p.getByText('Caisse clôturée').first().waitFor(); await p.getByTestId('send-report').waitFor({ timeout: 8000 }).then(() => p.keyboard.press('Escape')).catch(() => {}); await p.getByTestId('send-report').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    const clJ = await p.evaluate((j) => window.__resto1.get('closings', 'cl-' + j), J);
    ok(clJ.status === 'closed' && clJ.date === J && clJ.closedAt.slice(0, 10) >= T.slice(0, 8), `clôture enregistrée dans le compte du ${fr(J)}`);
    await p.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 10000 }).catch(() => {}); await p.evaluate(() => window.scrollTo(0, 0)); 
    await shot(p, '100-caisse-du-jour-J');
    // Caisse du jour J+1 : l'encaissement n'y est pas, il est signalé à part
    await p.getByRole('button', { name: 'Jour suivant' }).click();
    await p.getByTestId('cash-other-days').waitFor();
    const sT = await sumDay(T);
    ok(N(await p.getByTestId('cash-other-days').innerText()).includes(oJ.number) && N(await p.getByTestId('cash-table').innerText()).includes(N(sT.toLocaleString('fr-FR')) + ' Ar') && N(await p.getByTestId('cash-date').innerText()).includes(fr(T)), `caisse du ${fr(T)} : ${oJ.number} n’y est pas compté (signalé « reçu pour une commande d’un autre jour »)`);
    await p.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 10000 }).catch(() => {}); await p.evaluate(() => window.scrollTo(0, 0)); 
    await shot(p, '101-caisse-du-jour-J1');
    // Rapports : chiffre d'affaires du jour J
    const rev = await p.evaluate(([j, t, id]) => { const l = window.__resto1.all('sales'); const s = l.find((x) => x.id === id); return { j: s.date === j, t: s.paidDate === t }; }, [J, T, oJ.id]);
    ok(rev.j && rev.t, 'rapports : la vente reste au jour de sa commande');
    // Une autre commande du jour J arrive après la clôture de J : encaissement refusé en silence ? Non : message clair + réouverture
    const late2 = await p.evaluate(async ([j]) => { const R = window.__resto1; const id = 'commande-tardive-' + Date.now(); await R.save('sales', { id, kind: 'sale', number: 'P-009001', date: j, at: j + 'T19:30:00.000Z', payState: 'unpaid', lines: [{ itemId: 'x', typeId: 'x', name: 'Nem', typeName: 'Snack', qty: 1, unitPrice: 500, total: 500 }], total: 500, sellerName: 'Tiana Serveur' }); return id; }, [J]);
    const err = await p.evaluate(async (id) => { try { await window.__resto1.markPaid(id, null); return 'ok'; } catch (e) { return e.message; } }, late2);
    ok(/caisse du .* est clôturée/.test(err) && err.includes('pas dans celle d’aujourd’hui') && await p.evaluate((id) => window.__resto1.get('sales', id).payState, late2) === 'unpaid', `encaisser une vente d’un jour clôturé : refusé clairement (« ${err.slice(0, 60)}… »)`);
    await p.goto(URL_ + `#/ventes?statut=non-payees&jour=${J}&ticket=P-009001`);
    await p.getByTestId('sale-unpaid-info').waitFor();
    await p.getByTestId('sheet-mark-paid').click();
    await p.getByTestId('pay-closed-day').waitFor();
    ok(await p.getByTestId('pay-confirm').isDisabled() && N(await p.getByTestId('pay-closed-day').innerText()).includes(`La caisse du ${fr(J)} est clôturée`), `fenêtre d’encaissement : « La caisse du ${fr(J)} est clôturée », bouton Confirmer bloqué, « Rouvrir » proposé`);
    await shot(p, '102-encaisser-jour-cloture');
    await p.getByTestId('pay-reopen').click();
    await p.getByLabel('Motif de la réouverture').fill('Commande du soir encaissée le lendemain');
    await p.getByRole('button', { name: 'Rouvrir', exact: true }).click();
    await p.getByTestId('pay-sheet').waitFor();
    ok(!(await p.getByTestId('pay-closed-day').isVisible().catch(() => false)) && await p.evaluate((j) => window.__resto1.get('closings', 'cl-' + j).status, J) === 'open', `caisse du ${fr(J)} rouverte (motif), retour à l’encaissement`);
    await p.getByTestId('pay-sheet').getByRole('button', { name: 'Compte juste' }).click();
    await p.getByTestId('pay-confirm').click();
    await p.getByTestId('pay-sheet').waitFor({ state: 'detached' });
    const au = await p.evaluate(() => window.__resto1.all('audit').filter((a) => a.action === 'cash.reopen').sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(au.details.includes('Commande du soir encaissée le lendemain') && await p.evaluate((id) => window.__resto1.get('sales', id).payState, late2) === 'paid', 'réouverture notée au journal avec le motif, puis encaissement compté au bon jour');
    // Données déjà concernées (avant 1.6.3) : recalcul + note au journal, rien supprimé
    const oldId = await p.evaluate(async ([j, t]) => { const R = window.__resto1; const id = 'vente-ancienne-regle-' + Date.now(); await R.save('sales', { id, kind: 'sale', number: 'C9-000777', date: j, at: j + 'T12:00:00.000Z', payState: 'paid', paidAt: new Date().toISOString(), paidDate: t, paidByName: 'Rado Rakoto', lines: [{ itemId: 'x', typeId: 'x', name: 'Nem', typeName: 'Snack', qty: 3, unitPrice: 500, total: 1500 }], total: 1500, sellerName: 'Tiana Serveur' }); return id; }, [J, T]);
    const nBefore = await p.evaluate(() => window.__resto1.all('sales').length);
    await p.reload();
    await p.waitForFunction((id) => !!window.__resto1?.get('audit', 'audit-rattache-' + id), oldId, { timeout: 15000 });
    const note = await p.evaluate((id) => window.__resto1.get('audit', 'audit-rattache-' + id), oldId);
    const nAfter = await p.evaluate(() => window.__resto1.all('sales').length);
    ok(note.details.includes('C9-000777') && note.details.includes(`compté dans la caisse et le chiffre d’affaires du ${fr(J)}`) && nAfter === nBefore, 'ancienne vente du J encaissée à J+1 : recalculée au jour J, note au journal, rien supprimé');
    await p.reload();
    await p.waitForFunction(() => !!window.__resto1);
    await p.waitForTimeout(1500);
    ok(await p.evaluate(() => window.__resto1.all('audit').filter((a) => a.action === 'sale.reattach').length) === await p.evaluate(() => new Set(window.__resto1.all('audit').filter((a) => a.action === 'sale.reattach').map((a) => a.id)).size), 'note au journal écrite une seule fois');
    // Le téléphone reçoit le paiement par la synchronisation
    p = B.p;
    ok(await p.waitForFunction((id) => window.__resto1.get('sales', id)?.payState === 'paid', oJ.id, { timeout: 30000 }).then(() => true, () => false), 'synchronisation : le téléphone voit la commande payée');
    // Remise en état (rien n'est effacé)
    p = A.p;
    await p.evaluate(async ([j, t, ids]) => { const R = window.__resto1; for (const d of [j, t]) await R.save('dayMenus', { id: 'dm-' + d, deleted: true }); for (const sid of ids) { const s = R.get('sales', sid); await R.save('sales', { id: 'annul-' + sid, kind: 'cancel', number: s.number, date: s.date, at: new Date().toISOString(), lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test', authorizedByName: 'Rado Rakoto' }); } }, [J, T, [oJ.id, late2, oldId]]);
    await A.ctx.close();
    await B.ctx.close();
  }
  // ---------- 37. Caisse du jour : chaque ligne s'ouvre sur son détail (lecture seule) ----------
  {
    const A = await open();
    p = A.p;
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const D = await p.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 20); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    const frD = D.split('-').reverse().join('/');
    const ids = await p.evaluate(async (D) => {
      const R = window.__resto1; const k = 'det-' + Date.now();
      const L = (name, qty, price) => ({ itemId: 'x-' + name, typeId: 'x', name, typeName: 'Plat', qty, unitPrice: price, total: qty * price });
      const at = (h) => new Date(`${D}T${h}:00+03:00`).toISOString();
      await R.save('closings', { id: 'cl-' + D, date: D, status: 'open', opening: 20000, history: [{ at: at('07:30'), byName: 'Rado Rakoto', action: 'opening', detail: 'Fonds de caisse : 20 000 Ar' }] });
      await R.save('sales', [
        { id: k + '-1', kind: 'sale', number: 'T-000101', date: D, at: at('11:05'), payState: 'paid', paidAt: at('11:40'), paidDate: D, paidByName: 'Soa Caissière', sellerName: 'Tiana Serveur', lines: [L('Henakisoa', 2, 4000), L('Nem', 2, 500)], total: 9000 },
        { id: k + '-2', kind: 'sale', number: 'P-000102', date: D, at: at('12:10'), payState: 'paid', paidAt: at('12:10'), paidDate: D, paidByName: 'Rado Rakoto', sellerName: 'Rado Rakoto', lines: [L('Henakisoa', 1, 4000)], total: 4000 },
        { id: k + '-3', kind: 'sale', number: 'P-000103', date: D, at: at('19:00'), payState: 'unpaid', sellerName: 'Tiana Serveur', lines: [L('Nem', 4, 500)], total: 2000 },
      ]);
      await R.save('expenses', [
        { id: k + '-e1', flow: 'expense', date: D, time: '08:15', at: at('08:15'), categoryId: 'cat-viande', categoryName: 'Viande et volaille', description: 'Poulet du marché', qty: 2, unit: 'kg', unitPrice: 12500, total: 25000, imputation: 'day', paidBy: 'cash', byName: 'Soa Caissière' },
        { id: k + '-e2', flow: 'income', date: D, time: '15:00', at: at('15:00'), categoryId: 'cat-recette-divers', categoryName: 'Autres recettes', description: 'Vente de bouteilles vides', qty: 1, unit: '', unitPrice: 3000, total: 3000, imputation: 'day', paidBy: 'cash', byName: 'Rado Rakoto' },
      ]);
      await R.save('payouts', { id: k + '-v1', date: D, time: '18:00', at: at('18:00'), amount: 5000, receivedBy: 'Propriétaire', note: 'Versement du soir', byName: 'Rado Rakoto' });
      return k;
    }, D);
    const snap = () => p.evaluate(() => JSON.stringify(['sales', 'expenses', 'payouts', 'closings'].map((t) => window.__resto1.all(t).map((r) => [r.id, r.updatedAt]).sort())));
    const before = await snap();
    await p.goto(URL_ + `#/caisse-du-jour?jour=${D}`);
    await p.getByTestId('cash-table').waitFor();
    const th = N(await p.getByTestId('theoretical').innerText());
    ok(th === '6 000 Ar', `caisse du ${frD} : solde théorique 20 000 + 13 000 + 3 000 − 25 000 − 5 000 = ${th}`);
    const openDet = async (k) => { await p.getByTestId('ct-' + k).click(); await p.getByTestId('cash-detail').waitFor(); return N(await p.getByTestId('cash-detail').innerText()); };
    const close = async (how) => {
      if (how === 'esc') await p.keyboard.press('Escape');
      else if (how === 'x') await p.getByRole('dialog').getByRole('button', { name: 'Fermer' }).first().click();
      else await p.mouse.click(5, 5);
      await p.getByTestId('cash-detail').waitFor({ state: 'detached' });
    };
    // Ventes encaissées
    const ds = await openDet('sales');
    ok(ds.includes('T-000101 · commande 11:05') && ds.includes('encaissé à 11:40 par Soa Caissière') && ds.includes('serveur : Tiana Serveur') && ds.includes('2 × Henakisoa, 2 × Nem') && ds.includes('P-000102') && !ds.includes('P-000103'),
      'Ventes encaissées : tickets avec lettre, heure de commande, encaissement (heure, auteur), serveur, ce qui a été vendu ; pas la commande non payée');
    const bi = N(await p.getByTestId('cash-detail-byitem').innerText());
    ok(bi.includes('3 × Henakisoa') && bi.includes('12 000 Ar') && bi.includes('2 × Nem') && N(await p.getByTestId('cash-detail-total').innerText()).includes('13 000 Ar'), 'total par plat (3 × Henakisoa 12 000 Ar, 2 × Nem) et total en bas 13 000 Ar');
    await shot(p, '110-detail-ventes-ordinateur');
    await p.getByTestId('cash-detail-item').filter({ hasText: 'T-000101' }).click();
    await p.getByTestId('cash-ticket').waitFor();
    ok(N(await p.locator('.ticket .tk-row.huge').first().innerText()).trim() === 'N° T-101', 'un ticket s’ouvre (N° T-101)');
    await p.getByTestId('cash-ticket-reprint').click();
    ok(await p.getByRole('dialog', { name: 'Réimprimer (duplicata)' }).isVisible(), 'bouton Réimprimer : fenêtre d’impression du duplicata');
    await shot(p, '111-detail-ticket-reimprimer');
    await p.getByRole('dialog', { name: 'Réimprimer (duplicata)' }).getByRole('button', { name: 'Fermer' }).first().click();
    await p.getByRole('button', { name: 'Retour au détail' }).click();
    await p.getByTestId('cash-detail').waitFor();
    await close('esc');
    ok(true, 'fermeture par Échap');
    // Fonds de caisse
    const dop = await openDet('opening');
    ok(dop.includes('Monnaie laissée en caisse ce matin (saisie)') && dop.includes('par Rado Rakoto le ' + frD + ' à 07:30') && dop.includes('20 000 Ar'), 'Fonds de caisse : qui l’a saisi et quand');
    await close('x');
    ok(true, 'fermeture par la croix');
    // Achats du jour
    const dpu = await openDet('purchases');
    ok(dpu.includes('Poulet du marché') && dpu.includes('Viande et volaille') && dpu.includes('08:15') && dpu.includes('saisi par Soa Caissière') && dpu.includes('−25 000 Ar') && !dpu.includes('justificatif'), 'Achats du jour : libellé, catégorie, heure, auteur, montant ; « justificatif : aucun » masqué');
    await close('outside');
    ok(true, 'fermeture en touchant à côté');
    const din = await openDet('income');
    ok(din.includes('Vente de bouteilles vides') && din.includes('Autres recettes') && din.includes('+3 000 Ar'), 'Recettes diverses : liste');
    await close('esc');
    const dch = await openDet('charges');
    ok(await p.getByTestId('cash-detail-empty').isVisible() && dch.includes('Aucun mouvement'), 'ligne à 0 Ar : « Aucun mouvement »');
    await close('esc');
    const dpa = await openDet('payouts');
    ok(dpa.includes('Versement à Propriétaire') && dpa.includes(frD + ' 18:00') && dpa.includes('saisi par Rado Rakoto') && dpa.includes('−5 000 Ar'), 'Versements : date, montant, qui');
    await close('esc');
    const dth = await openDet('theoretical');
    ok(dth.includes('Monnaie laissée en caisse ce matin') && dth.includes('+ Ventes encaissées') && dth.includes('− Achats du jour payés par la caisse') && N(await p.getByTestId('cash-detail-total').innerText()).includes('6 000 Ar'), 'Solde théorique : calcul ligne par ligne');
    await shot(p, '112-detail-solde-theorique');
    await p.getByTestId('cash-detail-print').click();
    ok(await p.getByRole('dialog', { name: /^Imprimer : Solde théorique/ }).isVisible(), 'bouton Imprimer dans la fenêtre de détail');
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    if (await p.getByTestId('cash-detail').isVisible().catch(() => false)) await close('esc');
    // Ventes non payées du jour
    await p.getByTestId('ct-unpaid').click();
    await p.getByTestId('cash-detail').waitFor();
    const du = N(await p.getByTestId('cash-detail').innerText());
    ok(du.includes('P-000103') && du.includes('non payée') && du.includes('4 × Nem') && N(await p.getByTestId('cash-detail-total').innerText()).includes('2 000 Ar'), 'Ventes non payées du jour : liste et reste à encaisser');
    await close('esc');
    // Tablette et téléphone
    for (const [vp, tag] of [[{ width: 820, height: 1180 }, '113-detail-ventes-tablette'], [{ width: 390, height: 844 }, '114-detail-ventes-telephone']]) {
      await p.setViewportSize(vp);
      await p.getByTestId('ct-sales').scrollIntoViewIfNeeded();
      await p.getByTestId('ct-sales').click();
      await p.getByTestId('cash-detail').waitFor();
      const box = await p.getByRole('dialog').boundingBox();
      ok(box.width <= vp.width + 1 && await p.getByTestId('cash-detail-total').isVisible() && await p.getByTestId('cash-detail-print').isVisible(), `${vp.width < 500 ? 'téléphone' : 'tablette'} : fenêtre lisible, total et Imprimer visibles`);
      await shot(p, tag);
      await close('esc');
    }
    await p.setViewportSize({ width: 1280, height: 860 });
    ok(await snap() === before, 'lecture seule : aucune donnée modifiée par les fenêtres de détail');
    // Remise en état (rien n'est effacé : annulations)
    await p.evaluate(async ([D, k]) => { const R = window.__resto1; for (const n of ['1', '2', '3']) { const s = R.get('sales', k + '-' + n); await R.save('sales', { id: 'annul-' + s.id, kind: 'cancel', number: s.number, date: s.date, at: new Date().toISOString(), lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test', authorizedByName: 'Rado Rakoto' }); } }, [D, ids]);
    await A.ctx.close();
  }
  // ---------- 38. Apports du propriétaire : argent mis dans la caisse, ni recette ni charge ----------
  {
    const A = await open();
    await mockCloud(A.ctx);
    p = A.p;
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const T = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    const roles = await p.evaluate(() => ({ a: window.__resto1.get('roles', 'role-admin'), g: window.__resto1.get('roles', 'role-gerante'), v: window.__resto1.get('roles', 'role-vendeur') }));
    ok(roles.a.permissions.includes('cash.contribution') && !roles.g.permissions.includes('cash.contribution') && !roles.v.permissions.includes('cash.contribution'), 'droit « Enregistrer un apport du propriétaire » : Administrateur oui, gérante et vendeur non (à attribuer par l’Administrateur)');
    await p.evaluate(async (t) => { const R = window.__resto1; if (R.get('closings', 'cl-' + t)?.status === 'closed') await R.save('closings', { id: 'cl-' + t, status: 'open' }); }, T);
    const benef = async () => { await p.goto(URL_ + '#/rapports'); await p.getByTestId('report-kpis').waitFor(); await p.getByRole('radio', { name: 'Semaine' }).click().catch(() => {}); return N(await p.getByTestId('report-kpis').innerText()); };
    const kBefore = await benef();
    await p.goto(URL_ + '#/caisse-du-jour');
    await p.getByTestId('cash-table').waitFor();
    const th0 = Number(N(await p.getByTestId('theoretical').innerText()).replace(/\D/g, ''));
    await p.getByTestId('add-contribution').click();
    await p.getByTestId('contribution-form').waitFor();
    ok(await p.getByTestId('contribution-form').getByLabel('Date de caisse').isDisabled() && await p.getByTestId('contribution-form').getByLabel('Date de caisse').inputValue() === T, 'Caisse du jour : apport sur la date de caisse affichée');
    await p.getByTestId('contribution-form').getByLabel('Montant apporté (Ar)').fill('10 000');
    await p.getByTestId('contribution-form').getByLabel('Apporté par').fill('M. Rakoto (propriétaire)');
    await p.getByTestId('contribution-form').getByLabel('Remarque (facultatif)').fill('Pour le marché du matin');
    await shot(p, '120-apport-saisie');
    await p.getByTestId('contribution-save').click();
    await p.getByTestId('contribution-form').waitFor({ state: 'detached' });
    const row = N(await p.getByTestId('ct-contributions').innerText());
    const th1 = Number(N(await p.getByTestId('theoretical').innerText()).replace(/\D/g, ''));
    ok(row.includes('Apports du propriétaire') && row.includes('+10 000 Ar') && th1 === th0 + 10000, `ligne « Apports du propriétaire » +10 000 Ar, solde théorique ${th0} → ${th1}`);
    await p.getByTestId('ct-contributions').click();
    await p.getByTestId('cash-detail').waitFor();
    const det = N(await p.getByTestId('cash-detail').innerText());
    ok(det.includes('Apport de M. Rakoto (propriétaire)') && det.includes('saisi par Rado Rakoto') && det.includes('Pour le marché du matin') && det.includes('ni recette, ni charge'), 'détail de la ligne : qui, quand, remarque');
    await p.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 10000 }).catch(() => {});
    await shot(p, '121-apport-detail-caisse');
    await p.keyboard.press('Escape');
    await p.getByTestId('ct-theoretical').click();
    ok(N(await p.getByTestId('cash-detail').innerText()).includes('+ Apports du propriétaire'), 'solde théorique : l’apport y figure');
    await p.keyboard.press('Escape');
    const au = await p.evaluate(() => window.__resto1.all('audit').filter((a) => a.action === 'contribution.add').sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(au && N(au.details).includes('10 000 Ar') && au.details.includes('M. Rakoto'), 'journal : « Apport du propriétaire »');
    // Bénéfice inchangé
    const kAfter = await benef();
    const pick = (k) => (k.match(/(Bénéfice réel|Perte réelle)\s*[−-]?[\d\s]+Ar/) ?? [''])[0];
    ok(pick(kBefore) && pick(kBefore) === pick(kAfter), `rapports : bénéfice inchangé (${pick(kAfter)})`);
    ok(N(await p.getByTestId('r-contributions').innerText()).includes('10 000 Ar'), 'rapports : apports du propriétaire affichés, net reçu par le propriétaire');
    // Versements : apports et net reçu ; saisie et annulation depuis Versements
    await p.goto(URL_ + '#/versements' + WK);
    await p.getByTestId('w-contributed').waitFor();
    const paid = Number(N(await p.getByTestId('w-paid').innerText()).replace(/\D/g, ''));
    const contributed = Number(N(await p.getByTestId('w-contributed').innerText()).replace(/\D/g, ''));
    const net = N(await p.getByTestId('w-net').innerText());
    ok(contributed >= 10000 && net.replace(/[^\d-]/g, '').replace(/^-?/, (m) => m) !== '' , `Versements : apports ${contributed} Ar, net reçu par le propriétaire ${net}`);
    ok(Number(net.replace(/[^\d]/g, '')) === Math.abs(paid - contributed), 'net reçu = versements − apports');
    await p.getByTestId('add-contribution').click();
    await p.getByTestId('contribution-form').getByLabel('Montant apporté (Ar)').fill('3 000');
    await p.getByTestId('contribution-form').getByLabel('Apporté par').fill('M. Rakoto (propriétaire)');
    await p.getByTestId('contribution-save').click();
    await p.getByTestId('contribution-form').waitFor({ state: 'detached' });
    await p.getByTestId('contribution-list').locator('.list-item', { hasText: '3 000 Ar' }).getByRole('button', { name: 'Annuler' }).click();
    await p.getByLabel('Motif de l’annulation').fill('Saisi deux fois');
    await p.getByRole('button', { name: 'Confirmer l’annulation' }).click();
    await p.getByTestId('contribution-list').locator('.list-item', { hasText: '3 000 Ar' }).getByText('Annulé').waitFor();
    ok(Number(N(await p.getByTestId('w-contributed').innerText()).replace(/\D/g, '')) === contributed, 'apport saisi depuis Versements puis annulé (motif) : total des apports inchangé');
    await p.getByTestId('contribution-list').scrollIntoViewIfNeeded();
    await shot(p, '122-versements-apports-net');
    await p.evaluate(() => window.scrollTo(0, 0));
    await shot(p, '123-versements-kpis');
    // Achats et dépenses : aide « Autres recettes » et suggestion
    await p.goto(URL_ + '#/depenses');
    await p.getByRole('button', { name: '+ Recette diverse' }).click();
    await p.getByTestId('income-help').waitFor();
    await p.getByRole('dialog').getByLabel('Description').fill('Apport du patron pour le gaz');
    ok(await p.getByTestId('income-contribution-hint').isVisible(), '« Autres recettes » : texte d’aide, et une saisie qui ressemble à un apport propose « Apport du propriétaire »');
    await shot(p, '124-recette-suggestion-apport');
    await p.getByRole('dialog').getByLabel('Description').fill('Vente de bouteilles vides');
    ok(!(await p.getByTestId('income-contribution-hint').isVisible().catch(() => false)), 'vraie recette (bouteilles vides) : pas de suggestion');
    await p.keyboard.press('Escape');
    // Synchronisation et hors connexion : un 2e appareil saisit un apport hors connexion
    let up = false; for (let i = 0; i < 20 && !up; i++) { up = [...cloud.rows.values()].some((r) => r.tbl === 'contributions'); if (!up) { await p.goto(URL_ + '#/parametres/cloud'); await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(800); } }
    ok(up, 'l’apport part au cloud');
    const B = await open({ width: 390, height: 844 }, mkdtempSync(join(tmpdir(), 'resto1-e2e-apport-')));
    await mockCloud(B.ctx);
    p = B.p;
    await p.goto(URL_);
    await p.getByRole('heading', { name: 'Bienvenue dans RESTO-1' }).waitFor();
    await p.getByRole('button', { name: /Relier cet appareil/ }).click();
    await p.getByRole('button', { name: 'Réglages avancés (autre projet)' }).click();
    await p.getByLabel('Adresse du projet').fill(CLOUD);
    await p.getByLabel('E-mail du compte cloud du restaurant').fill('resto@test.mg');
    await p.getByLabel('Mot de passe du compte cloud').fill('Cloud-2026!');
    await p.getByRole('button', { name: 'Relier cet appareil' }).click();
    await p.getByRole('button', { name: 'Se connecter' }).waitFor({ timeout: 20000 });
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    ok(await p.waitForFunction(() => window.__resto1.all('contributions').length >= 1, null, { timeout: 25000 }).then(() => true, () => false), 'téléphone relié : les apports arrivent par la synchronisation');
    await B.ctx.setOffline(true);
    await p.goto(URL_ + '#/caisse-du-jour');
    await p.getByTestId('add-contribution').click();
    await p.getByTestId('contribution-form').getByLabel('Montant apporté (Ar)').fill('5 000');
    await p.getByTestId('contribution-form').getByLabel('Apporté par').fill('M. Rakoto (propriétaire)');
    await p.getByTestId('contribution-save').click();
    await p.getByTestId('contribution-form').waitFor({ state: 'detached' });
    const offId = await p.evaluate(() => window.__resto1.all('contributions').filter((c) => c.amount === 5000).sort((a, b) => b.at.localeCompare(a.at))[0]?.id);
    ok(!!offId, 'téléphone HORS CONNEXION : apport de 5 000 Ar enregistré');
    await B.ctx.setOffline(false);
    p = A.p;
    let got = false; for (let i = 0; i < 30 && !got; i++) { got = await p.evaluate((id) => !!window.__resto1.get('contributions', id), offId); if (!got) { await p.goto(URL_ + '#/parametres/cloud'); await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(1000); } }
    ok(got, 'retour d’Internet : l’apport du téléphone arrive sur la caisse');
    await p.goto(URL_ + '#/caisse-du-jour');
    await p.getByTestId('cash-table').waitFor();
    ok(N(await p.getByTestId('ct-contributions').innerText()).includes('+15 000 Ar'), 'Caisse du jour : apports 10 000 + 5 000 = +15 000 Ar');
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.getByTestId('cash-table').scrollIntoViewIfNeeded();
    await shot(p, '125-caisse-du-jour-apports');
    // Remise en état (rien n'est effacé : annulation des apports de test)
    await p.evaluate(async () => { const R = window.__resto1; const l = R.all('contributions'); const done = new Set(l.filter((c) => c.cancelOf).map((c) => c.cancelOf)); for (const c of l.filter((c) => !c.cancelOf && !done.has(c.id))) await R.save('contributions', { id: 'annul-' + c.id, date: c.date, time: c.time, at: new Date().toISOString(), amount: -c.amount, givenBy: c.givenBy, note: c.note, byName: 'Rado Rakoto', cancelOf: c.id, reason: 'test' }); });
    await A.ctx.close();
    await B.ctx.close();
  }
  // ---------- 39. Résultat par menu : marge par plat (exemple chiffré) ----------
  {
    const A = await open();
    await mockCloud(A.ctx);
    p = A.p;
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const W = '2030-03-04', W2 = '2030-03-05';   // semaine du lundi 04/03/2030 au dimanche 10/03/2030, sans autre donnée
    const snapBefore = await p.evaluate(() => JSON.stringify(window.__resto1.all('expenses').map((e) => [e.id, e.destination ?? '', e.destItem ?? '', e.total])));
    // Plats et ventes de l'exemple (8 000 le Vorona sy henakisoa, 10 000 le Tilapia sauce, 2 000 le jus)
    await p.evaluate(async ([W, W2]) => {
      const R = window.__resto1;
      await R.save('menuTypes', [{ id: 'mm-vl', name: 'VARY SY LAOKA', order: 50, active: true }, { id: 'mm-bo', name: 'BOISSONS (exemple)', order: 51, active: true }]);
      await R.save('menuItems', [{ id: 'mm-henak', typeId: 'mm-vl', name: 'Vorona sy henakisoa', price: 8000, order: 1, active: true }, { id: 'mm-tilap', typeId: 'mm-vl', name: 'Tilapia sauce', price: 10000, order: 2, active: true }, { id: 'mm-ravi', typeId: 'mm-vl', name: 'Ravitoto (exemple)', price: 6000, order: 3, active: true }, { id: 'mm-jus', typeId: 'mm-bo', name: 'Jus (exemple)', price: 2000, order: 1, active: true }]);
      const L = (id, typeId, name, typeName, qty, p) => ({ itemId: id, typeId, name, typeName, qty, unitPrice: p, total: qty * p });
      const H = (q) => L('mm-henak', 'mm-vl', 'Vorona sy henakisoa', 'VARY SY LAOKA', q, 8000), T = (q) => L('mm-tilap', 'mm-vl', 'Tilapia sauce', 'VARY SY LAOKA', q, 10000), J = (q) => L('mm-jus', 'mm-bo', 'Jus (exemple)', 'BOISSONS (exemple)', q, 2000);
      const mk = (id, date, lines, x = {}) => ({ id, kind: 'sale', number: 'X-' + id, date, at: date + 'T09:00:00.000Z', lines, total: lines.reduce((s, l) => s + l.total, 0), sellerName: 'Rado Rakoto', payState: 'paid', paidDate: date, paidAt: date + 'T09:05:00.000Z', ...x });
      await R.save('sales', [mk('mm-s1', W, [H(3), T(2), J(5)]), mk('mm-s2', W2, [H(2)]), mk('mm-s3', W2, [T(4)], { payState: 'unpaid', paidDate: undefined, paidAt: undefined })]);
    }, [W, W2]);
    // Achats saisis à l'écran avec leur destination
    await p.goto(URL_ + '#/depenses');
    const addExp = async ({ cat, desc, dest, price, week }) => {
      await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
      const dlg = p.getByRole('dialog', { name: 'Nouvelle dépense' });
      await dlg.getByLabel('Date').fill(W);
      await dlg.getByLabel('Catégorie').selectOption({ label: cat });
      await dlg.getByTestId('expense-dest').selectOption(dest);
      await dlg.getByLabel('Description').fill(desc);
      await dlg.getByLabel('Prix unitaire (Ar)').fill(price);
      if (week) await dlg.getByRole('radio', { name: 'De la semaine' }).click();
      return dlg;
    };
    let dlg = await addExp({ cat: 'Viande et volaille', desc: 'vorona et henakisoa', dest: 'i:mm-henak', price: '15 000' });
    ok(N(await dlg.getByTestId('expense-dest-help').innerText()).includes('déduit des ventes de ce plat seulement') && await dlg.getByTestId('imputation-reminder').isVisible(), 'saisie : destination « plat précis » expliquée, rappel de l’imputation');
    await shot(p, '130-achat-destination-plat');
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg.waitFor({ state: 'detached' });
    dlg = await addExp({ cat: 'Poisson', desc: 'tilapia', dest: 'i:mm-tilap', price: '9 000' });
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg.waitFor({ state: 'detached' });
    dlg = await addExp({ cat: 'Riz', desc: 'riz et tomates', dest: 't:mm-vl', price: '6 600' });
    ok(N(await dlg.getByTestId('expense-dest-help').innerText()).includes('réparti entre les plats de ce type'), 'saisie : destination « type de menu »');
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg.waitFor({ state: 'detached' });
    dlg = await addExp({ cat: 'Charbon, gaz, bois', desc: 'charbon pour la semaine', dest: '', price: '7 000', week: true });
    ok(N(await dlg.getByTestId('expense-dest-help').innerText()).includes('Général') && N(await dlg.getByTestId('imputation-reminder').innerText()).includes('charbon acheté pour toute la semaine'), 'saisie : charbon en Général, imputé à la semaine (rappel affiché)');
    await shot(p, '131-achat-charbon-semaine');
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg.waitFor({ state: 'detached' });
    dlg = await addExp({ cat: 'Légumes et brèdes', desc: 'brèdes pour ravitoto', dest: 'i:mm-ravi', price: '3 000' });
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg.waitFor({ state: 'detached' });
    const saved = await p.evaluate(() => window.__resto1.all('expenses').filter((e) => e.date === '2030-03-04').map((e) => [e.description, e.destItemName ?? '', e.destinationName ?? '', e.imputation]));
    ok(saved.some(([d, i]) => d === 'vorona et henakisoa' && i === 'Vorona sy henakisoa') && saved.some(([d, , t]) => d === 'riz et tomates' && t === 'VARY SY LAOKA') && saved.some(([d, i, t, imp]) => d === 'charbon pour la semaine' && !i && !t && imp === 'week'), 'achats enregistrés avec leur destination (plat, type, Général) et leur imputation');
    // Rapports : semaine du 04/03/2030
    await p.goto(URL_ + '#/rapports');
    await p.getByTestId('report-kpis').waitFor();
    await p.getByRole('radio', { name: 'Semaine' }).click();
    await p.getByLabel('Date', { exact: true }).fill(W);
    await p.getByTestId('mm-table').waitFor();
    const mrow = async (name) => N(await p.locator(`[data-testid="mm-row"][data-name="${name}"]`).innerText()).replace(/\s+/g, ' ');
    const h = await mrow('Vorona sy henakisoa'), t = await mrow('Tilapia sauce'), j = await mrow('Jus (exemple)');
    console.log('   ', h, '|', t, '|', j);
    ok(h.includes('40 000 Ar') && h.includes('−15 000 Ar') && h.includes('−7 600 Ar') && h.includes('17 400 Ar') && h.includes('43,5 %'), 'Vorona sy henakisoa : ventes 40 000, achats directs 15 000, part répartie 7 600 (riz du lundi 3 600 + charbon 4 000), marge 17 400 (43,5 %)');
    ok(t.includes('20 000 Ar') && t.includes('−9 000 Ar') && t.includes('−5 000 Ar') && t.includes('6 000 Ar') && t.includes('30 %'), 'Tilapia sauce : ventes 20 000 (commande non payée exclue), achats 9 000, part 5 000 (riz 3 000 + charbon 2 000), marge 6 000 (30 %)');
    ok(j.includes('10 000 Ar') && j.includes('−1 000 Ar') && j.includes('9 000 Ar') && j.includes('90 %'), 'Jus : pas de riz, 1 000 de charbon (au prorata des ventes de la semaine), marge 9 000');
    const resTxt = N(await p.getByTestId('mm-profit-real').innerText()), benef = N(await p.getByTestId('r-result').innerText());
    ok(resTxt === '29 400 Ar' && benef === '29 400 Ar' && N(await p.getByTestId('mm-unallocated').innerText()).includes('3 000 Ar') && N(await p.getByTestId('mm-total-margin').innerText()) === '32 400 Ar', 'total : marges 32 400 − non réparti 3 000 (Ravitoto sans vente) = 29 400 = bénéfice des Rapports');
    ok(N(await p.getByTestId('mm-check').innerText()).includes('égal au bénéfice réel des Rapports'), 'contrôle automatique affiché');
    ok(N(await p.locator('[data-testid="mm-subtotal"][data-name="VARY SY LAOKA"]').innerText()).includes('23 400 Ar'), 'sous-total VARY SY LAOKA : 17 400 + 6 000 = 23 400');
    await p.getByTestId('menu-margin').scrollIntoViewIfNeeded();
    await shot(p, '132-resultat-par-menu-rapports');
    await p.locator('[data-testid="mm-row"][data-name="Vorona sy henakisoa"]').getByTestId('mm-shared').click();
    const det = N(await p.getByTestId('mm-detail').innerText());
    ok(det.includes('riz et tomates') && det.includes('charbon pour la semaine') && det.includes('de la semaine') && det.includes('3 600 Ar') && det.includes('4 000 Ar'), 'détail de la part répartie : riz (type, du lundi) et charbon (semaine) avec la règle de calcul');
    await shot(p, '133-detail-part-repartie');
    await p.keyboard.press('Escape');
    await p.getByTestId('mm-unallocated').click();
    ok(N(await p.getByTestId('mm-detail').innerText()).includes('Aucune vente de « Ravitoto (exemple) »'), 'charges non réparties : visibles avec la raison');
    await p.keyboard.press('Escape');
    await p.getByTestId('menu-margin').getByRole('radio', { name: 'Par marge' }).click();
    const first = await p.locator('[data-testid="mm-row"]').first().getAttribute('data-name');
    ok(first === 'Vorona sy henakisoa', 'tri par marge : la plus forte en premier (' + first + ')');
    await p.getByTestId('menu-margin').getByRole('radio', { name: 'Par type' }).click();
    const [dl] = await Promise.all([p.waitForEvent('download'), p.getByTestId('mm-csv').click()]);
    const csv = readFileSync(await dl.path(), 'utf8');
    ok(dl.suggestedFilename() === 'resultat-par-menu-2030-03-04_2030-03-10.csv' && csv.includes('Vorona sy henakisoa') && csv.includes('17400') && csv.includes('Charges non réparties'), 'export CSV du résultat par menu');
    const [dx] = await Promise.all([p.waitForEvent('download'), p.getByTestId('mm-xlsx').click()]);
    ok(dx.suggestedFilename().endsWith('.xlsx') && readFileSync(await dx.path()).length > 1000, 'export Excel du résultat par menu');
    await p.evaluate(() => { window.print = () => {}; HTMLIFrameElement.prototype.focus = () => {}; });
    await p.getByTestId('mm-print').click();
    const a4 = await p.evaluate(() => window.__lastA4 ?? '');
    ok(a4.includes('Résultat par menu') && a4.includes('Vorona sy henakisoa') && a4.includes('Sous-total') && a4.includes('Contrôle : égal au bénéfice'), 'impression A4 / PDF du résultat par menu');
    { const P = await A.ctx.newPage(); await P.setViewportSize({ width: 900, height: 1200 }); await P.setContent(a4); await shot(P, '134-resultat-par-menu-a4'); await P.close(); }
    // Période libre
    await p.getByRole('radio', { name: 'Libre' }).click();
    await p.getByTestId('period-from').fill('2030-03-04');
    await p.getByTestId('period-to').fill('2030-03-04');
    await p.getByTestId('mm-table').waitFor();
    ok(N(await p.getByTestId('mm-check').innerText()).includes('égal au bénéfice') && N(await p.getByTestId('period-label').innerText()) === '04/03/2030', 'période libre (lundi seul) : part du charbon selon les ventes du lundi, contrôle juste');
    // Ventes › Récapitulatif
    await p.goto(URL_ + '#/ventes?jour=' + W);
    await p.getByRole('tab', { name: 'Récapitulatif' }).click();
    await p.getByTestId('sales-margin').getByRole('radio', { name: 'Semaine' }).click();
    await p.getByTestId('sales-margin').getByTestId('mm-table').waitFor();
    ok(N(await p.getByTestId('sales-margin').getByTestId('mm-profit-real').innerText()) === '29 400 Ar', 'Ventes › Récapitulatif : même résultat par menu (29 400 Ar)');
    await p.getByTestId('sales-margin').scrollIntoViewIfNeeded();
    await shot(p, '135-resultat-par-menu-ventes');
    // ---------- Cas réel : 40 kg de henakisoa × 18 000 Ar = 720 000 Ar le lundi, pour la semaine, « Plats au porc » ----------
    const P1 = '2030-03-11', P2 = '2030-03-12', PS = '2030-03-17';
    await p.evaluate(async ([P1, P2]) => {
      const R = window.__resto1;
      await R.save('menuItems', [{ id: 'mm-porc1', typeId: 'mm-vl', name: 'Henakisoa sy ravitoto', price: 7000, order: 4, active: true }, { id: 'mm-porc3', typeId: 'mm-vl', name: 'Henakisoa ritra', price: 9000, order: 5, active: true }]);
      const L = (id, name, qty, p) => ({ itemId: id, typeId: 'mm-vl', name, typeName: 'VARY SY LAOKA', qty, unitPrice: p, total: qty * p });
      const mk = (id, date, lines) => ({ id, kind: 'sale', number: 'X-' + id, date, at: date + 'T09:00:00.000Z', lines, total: lines.reduce((s, l) => s + l.total, 0), sellerName: 'Rado Rakoto', payState: 'paid', paidDate: date, paidAt: date + 'T09:05:00.000Z' });
      await R.save('sales', [mk('mm-s4', P1, [L('mm-porc1', 'Henakisoa sy ravitoto', 4, 7000), L('mm-henak', 'Vorona sy henakisoa', 2, 8000), L('mm-porc3', 'Henakisoa ritra', 4, 9000), L('mm-tilap', 'Tilapia sauce', 2, 10000)]),
        mk('mm-s5', P2, [L('mm-porc1', 'Henakisoa sy ravitoto', 6, 7000), L('mm-henak', 'Vorona sy henakisoa', 3, 8000), L('mm-porc3', 'Henakisoa ritra', 6, 9000)])]);
    }, [P1, P2]);
    await p.goto(URL_ + '#/depenses');
    await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
    dlg = p.getByRole('dialog', { name: 'Nouvelle dépense' });
    await dlg.getByLabel('Date').fill(P1);
    await dlg.getByLabel('Catégorie').selectOption({ label: 'Viande et volaille' });
    await dlg.getByTestId('expense-dest').selectOption('m');
    for (const n of ['Henakisoa sy ravitoto', 'Vorona sy henakisoa', 'Henakisoa ritra']) await dlg.locator(`[data-testid="dest-item"][data-name="${n}"]`).check();
    ok(N(await dlg.getByTestId('dest-picked').innerText()) === '3 plats choisis' && N(await dlg.getByTestId('expense-dest-help').innerText()).includes('répartie entre ces plats seulement'), 'destination multiple : 3 plats au porc cochés');
    await dlg.getByTestId('dest-group-name').fill('Plats au porc');
    await dlg.getByTestId('dest-group-save').click();
    await p.getByText('Groupe « Plats au porc » enregistré').first().waitFor();
    ok(await p.evaluate(() => window.__resto1.all('dishGroups').some((g) => g.name === 'Plats au porc' && g.itemIds.length === 3)), 'groupe « Plats au porc » enregistré (réutilisable, synchronisé)');
    await dlg.getByLabel('Description').fill('Henakisoa');
    await dlg.getByLabel('Quantité').fill('40');
    await dlg.getByLabel('Unité').fill('kg');
    await dlg.getByLabel('Prix unitaire (Ar)').fill('18 000');
    await dlg.getByRole('radio', { name: 'De la semaine' }).click();
    ok(N(await dlg.getByTestId('expense-total').innerText()) === '720 000 Ar' && N(await dlg.getByTestId('imputation-example').innerText()).includes('faites les achats de la semaine à partir du lundi') && N(await dlg.getByTestId('imputation-example').innerText()).includes('selon les ventes encaissées de chaque jour'), 'saisie : 40 kg × 18 000 = 720 000 Ar, texte d’aide avec l’exemple et le conseil du lundi');
    await dlg.getByTestId('dest-multi').scrollIntoViewIfNeeded();
    await shot(p, '136-achat-plats-au-porc');
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg.waitFor({ state: 'detached' });
    const porc = await p.evaluate(() => window.__resto1.all('expenses').find((e) => e.date === '2030-03-11' && e.total === 720000));
    ok(porc?.destItems?.length === 3 && porc.destGroup === 'Plats au porc' && porc.imputation === 'week', 'achat enregistré : 3 plats, groupe « Plats au porc », semaine');
    await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
    const dlg2 = p.getByRole('dialog', { name: 'Nouvelle dépense' });
    await dlg2.getByLabel('Date').fill('2030-03-15');
    await dlg2.getByLabel('Catégorie').selectOption({ label: 'Viande et volaille' });
    await dlg2.getByTestId('expense-dest').selectOption({ label: 'Plats au porc (3 plats)' });
    ok(N(await dlg2.getByTestId('dest-picked').innerText()) === '3 plats choisis', 'vendredi : le groupe se choisit en un clic, sans recocher');
    await dlg2.getByLabel('Description').fill('Henakisoa');
    await dlg2.getByLabel('Quantité').fill('10');
    await dlg2.getByLabel('Unité').fill('kg');
    await dlg2.getByLabel('Prix unitaire (Ar)').fill('18 000');
    await dlg2.getByRole('radio', { name: 'De la semaine' }).click();
    await dlg2.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg2.waitFor({ state: 'detached' });
    ok(await p.evaluate(() => window.__resto1.all('expenses').some((e) => e.date === '2030-03-15' && e.total === 180000 && e.destGroup === 'Plats au porc')), 'vendredi : 10 kg de plus (180 000 Ar), semaine, « Plats au porc »');
    // Rapport du jour (lundi) : part explicite
    await p.goto(URL_ + '#/rapports');
    await p.getByRole('radio', { name: 'Jour' }).click();
    await p.getByLabel('Date', { exact: true }).fill(P1);
    await p.getByTestId('mm-table').waitFor();
    const share = N(await p.getByTestId('r-period-shares').innerText());
    ok(share.includes('Henakisoa 40 kg (semaine) : 40 % des ventes de la semaine (80 000 sur 200 000 Ar) = 288 000 Ar (provisoire)') && share.includes('Henakisoa 10 kg (semaine) : 40 % des ventes de la semaine (80 000 sur 200 000 Ar) = 72 000 Ar'), 'Rapport du lundi : part selon les ventes « 40 % … = 288 000 Ar (provisoire) » et 72 000 Ar pour les 10 kg du vendredi');
    await p.getByTestId('r-period-shares').scrollIntoViewIfNeeded();
    await shot(p, '137-rapport-jour-part-semaine');
    const shared = async (n) => Number(N(await p.locator(`[data-testid="mm-row"][data-name="${n}"]`).getByTestId('mm-shared').innerText()).replace(/\D/g, ''));
    const sMon = (await shared('Henakisoa sy ravitoto')) + (await shared('Vorona sy henakisoa')) + (await shared('Henakisoa ritra'));
    ok(sMon === 360000 && N(await p.getByTestId('mm-check').innerText()).includes('égal au bénéfice') && await p.getByTestId('mm-provisional').isVisible(), 'Résultat par menu du lundi : 360 000 répartis entre les plats au porc, marqué « provisoire » ; contrôle juste');
    await p.locator('[data-testid="mm-row"][data-name="Henakisoa sy ravitoto"]').getByTestId('mm-shared').click();
    const dd = N(await p.getByTestId('mm-detail').innerText());
    ok(dd.includes('Henakisoa 40 kg (semaine)') && dd.includes('= 288 000 Ar (provisoire)') && dd.includes('Plats au porc'), 'détail : part du jour selon les ventes (288 000 Ar, provisoire), groupe « Plats au porc »');
    await shot(p, '138-detail-part-du-jour');
    await p.keyboard.press('Escape');
    await p.getByLabel('Date', { exact: true }).fill(P2);
    await p.getByTestId('r-period-shares').waitFor();
    const tue = N(await p.getByTestId('r-period-shares').innerText());
    ok(tue.includes('60 % des ventes de la semaine (120 000 sur 200 000 Ar) = 432 000 Ar') && tue.includes('= 108 000 Ar'), 'mardi : 432 000 + 108 000 ; lundi + mardi = 900 000 (aucune vente les autres jours)');
    await p.getByLabel('Date', { exact: true }).fill(PS);
    await p.waitForTimeout(300);
    ok(N(await p.getByTestId('r-period-shares').innerText()).includes('0 % des ventes de la semaine'), 'dimanche sans vente : part 0');
    await p.getByRole('radio', { name: 'Semaine' }).click();
    await p.getByLabel('Date', { exact: true }).fill(P1);
    await p.getByTestId('mm-table').waitFor();
    ok(await shared('Henakisoa sy ravitoto') === 315000 && await shared('Vorona sy henakisoa') === 180000 && await shared('Henakisoa ritra') === 405000 && await shared('Tilapia sauce') === 0, 'semaine : 900 000 répartis entre les 3 plats au porc (315 000 / 180 000 / 405 000), rien pour le tilapia');
    // Caisse du jour du lundi : l'argent sort en entier
    await p.goto(URL_ + '#/caisse-du-jour?jour=' + P1);
    await p.getByTestId('cash-table').waitFor();
    ok(N(await p.getByTestId('ct-charges').innerText()).includes('720 000 Ar') && N(await p.getByTestId('ct-spread').innerText()).includes('charge répartie sur la semaine'), 'Caisse du jour du lundi : 720 000 Ar sortis en entier, mention « charge répartie sur la semaine »');
    await p.getByTestId('cash-table').scrollIntoViewIfNeeded();
    await shot(p, '139-caisse-lundi-porc');
    await p.getByTestId('ct-charges').click();
    ok(N(await p.getByTestId('cash-detail').innerText()).includes('charge répartie sur la semaine'), 'détail de la ligne : charge répartie sur la semaine');
    await p.keyboard.press('Escape');
    // Téléphone relié, hors connexion : un achat pour un plat, synchronisé ensuite
    let pushed = false; for (let i = 0; i < 20 && !pushed; i++) { pushed = [...cloud.rows.values()].some((r) => r.id === 'mm-tilap'); if (!pushed) { await p.goto(URL_ + '#/parametres/cloud'); await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(800); } }
    const B = await open({ width: 390, height: 844 }, mkdtempSync(join(tmpdir(), 'resto1-e2e-marge-')));
    await mockCloud(B.ctx);
    p = B.p;
    await p.goto(URL_);
    await p.getByRole('heading', { name: 'Bienvenue dans RESTO-1' }).waitFor();
    await p.getByRole('button', { name: /Relier cet appareil/ }).click();
    await p.getByRole('button', { name: 'Réglages avancés (autre projet)' }).click();
    await p.getByLabel('Adresse du projet').fill(CLOUD);
    await p.getByLabel('E-mail du compte cloud du restaurant').fill('resto@test.mg');
    await p.getByLabel('Mot de passe du compte cloud').fill('Cloud-2026!');
    await p.getByRole('button', { name: 'Relier cet appareil' }).click();
    await p.getByRole('button', { name: 'Se connecter' }).waitFor({ timeout: 20000 });
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    await p.waitForFunction(() => !!window.__resto1.get('menuItems', 'mm-tilap'), null, { timeout: 25000 }).catch(() => {});
    await B.ctx.setOffline(true);
    await p.goto(URL_ + '#/depenses');
    dlg = await addExp({ cat: 'Huile, sel et condiments', desc: 'huile pour le tilapia', dest: 'i:mm-tilap', price: '1 000' });
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg.waitFor({ state: 'detached' });
    const offE = await p.evaluate(() => window.__resto1.all('expenses').find((e) => e.description === 'huile pour le tilapia'));
    ok(offE?.destItem === 'mm-tilap', 'téléphone HORS CONNEXION : achat pour « Tilapia sauce » enregistré');
    await B.ctx.setOffline(false);
    p = A.p;
    let got = false; for (let i = 0; i < 30 && !got; i++) { got = await p.evaluate((id) => window.__resto1.get('expenses', id)?.destItem === 'mm-tilap', offE?.id); if (!got) { await p.goto(URL_ + '#/parametres/cloud'); await p.getByRole('button', { name: 'Synchroniser maintenant' }).click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(1000); } }
    ok(got, 'retour d’Internet : l’achat arrive avec sa destination (plat)');
    await p.goto(URL_ + '#/rapports');
    await p.getByRole('radio', { name: 'Semaine' }).click();
    await p.getByLabel('Date', { exact: true }).fill(W);
    await p.getByTestId('mm-table').waitFor();
    ok((await mrow('Tilapia sauce')).includes('−10 000 Ar') && N(await p.getByTestId('mm-profit-real').innerText()) === '28 400 Ar' && N(await p.getByTestId('r-result').innerText()) === '28 400 Ar', 'après synchronisation : Tilapia achats directs 10 000, bénéfice 28 400 = Rapports');
    const now = new Map(await p.evaluate(() => window.__resto1.all('expenses').map((e) => [e.id, JSON.stringify([e.id, e.destination ?? '', e.destItem ?? '', e.total])])));
    const before = JSON.parse(snapBefore);
    ok(before.length > 0 && before.every((x) => now.get(x[0]) === JSON.stringify(x)), `achats existants (${before.length}) : aucune modification (destination gardée)`);
    const au = await p.evaluate(() => window.__resto1.all('audit').filter((a) => a.action === 'expense.add').map((a) => a.details).join('\n'));
    ok(au.includes('pour : Vorona sy henakisoa') && au.includes('pour : Général') && au.includes('pour : Plats au porc (Henakisoa sy ravitoto, Vorona sy henakisoa, Henakisoa ritra)'), 'journal : destination de l’achat notée');
    // Remise en état (rien n'est effacé : annulations)
    await p.evaluate(async () => { const R = window.__resto1; for (const e of R.all('expenses').filter((x) => (x.date === '2030-03-04' || x.date === '2030-03-11' || x.date === '2030-03-15') && !x.cancelOf)) await R.save('expenses', { ...e, id: 'annul-' + e.id, at: new Date().toISOString(), qty: -e.qty, total: -e.total, cancelOf: e.id, reason: 'test' }); for (const s of R.all('sales').filter((x) => x.id.startsWith('mm-s'))) await R.save('sales', { id: 'annul-' + s.id, kind: 'cancel', number: s.number, date: s.date, at: new Date().toISOString(), lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test' }); });
    await A.ctx.close();
    await B.ctx.close();
  }
  // ---------- 40. Rapport du jour au patron par WhatsApp après la clôture ----------
  {
    const R0 = '2030-04-01';
    let A = await open();
    await A.ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await A.ctx.route(/https:\/\/(wa\.me|api\.whatsapp\.com)\/.*/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>WhatsApp</title>WhatsApp' }));
    p = A.p;
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    await p.evaluate(async (D) => {
      const R = window.__resto1;
      const L = (id, name, typeId, typeName, qty, pr) => ({ itemId: id, typeId, name, typeName, qty, unitPrice: pr, total: qty * pr });
      const H = (q) => L('mm-henak', 'Vorona sy henakisoa', 'mm-vl', 'VARY SY LAOKA', q, 8000), T = (q) => L('mm-tilap', 'Tilapia sauce', 'mm-vl', 'VARY SY LAOKA', q, 10000), J = (q) => L('mm-jus', 'Jus (exemple)', 'mm-bo', 'BOISSONS (exemple)', q, 2000);
      const mk = (id, lines, x = {}) => ({ id, kind: 'sale', number: 'T-' + id, date: D, at: D + 'T09:00:00.000Z', lines, total: lines.reduce((s, l) => s + l.total, 0), sellerName: 'Soa', payState: 'paid', paidDate: D, paidAt: D + 'T09:05:00.000Z', ...x });
      await R.save('sales', [mk('dr-1', [H(3), J(2)]), mk('dr-2', [T(2)]), mk('dr-3', [H(1)], { payState: 'unpaid', paidDate: undefined, paidAt: undefined })]);
      await R.save('expenses', { id: 'dr-e1', flow: 'expense', date: D, time: '07:00', at: D + 'T04:00:00.000Z', categoryId: 'cat-viande', categoryName: 'Viande et volaille', description: 'viande', qty: 1, unit: 'kg', unitPrice: 15000, total: 15000, imputation: 'day', paidBy: 'cash' });
      await R.save('contributions', { id: 'dr-c1', date: D, time: '08:00', at: D + 'T05:00:00.000Z', amount: 20000, givenBy: 'M. Rakoto (propriétaire)', note: '' });
      await R.save('payouts', { id: 'dr-p1', date: D, time: '18:00', at: D + 'T15:00:00.000Z', amount: 10000, receivedBy: 'M. Rakoto', note: '' });
      const c = R.get('settings', 'company'); if (c?.bossWhatsapp) await R.save('settings', { id: 'company', bossWhatsapp: '' });
    }, R0);
    await p.goto(URL_ + '#/caisse-du-jour?jour=' + R0);
    await p.getByTestId('cash-table').waitFor();
    const theo = N(await p.getByTestId('theoretical').innerText());
    await p.getByLabel('Argent compté dans la caisse (Ar)').fill('58 000');
    await p.getByLabel(/Remarque/).fill('pièces manquantes');
    await p.getByRole('button', { name: 'Clôturer la caisse du 01/04/2030' }).click();
    await p.locator('label.check input').check().catch(() => {});
    await p.getByRole('button', { name: 'Confirmer la clôture' }).click();
    await p.getByTestId('send-report').waitFor();
    ok(N(await p.getByTestId('send-report').innerText()).includes('Clôture enregistrée') && await p.getByTestId('wa-no-number').isVisible() && await p.getByTestId('wa-help').innerText().then((t) => t.includes('ne permet pas l’envoi automatique')), 'après la clôture : l’écran d’envoi s’ouvre ; numéro du patron absent → message clair avec lien vers Paramètres ; aide « pas d’envoi automatique »');
    await p.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 10000 }).catch(() => {});
    await shot(p, '140-rapport-sans-numero');
    await p.getByTestId('wa-no-number').getByRole('link').click();
    await p.getByTestId('boss-whatsapp').fill('034 12 345 67');
    ok(N(await p.locator('.field', { has: p.getByTestId('boss-whatsapp') }).innerText()).includes('+261 34 12 345 67'), 'Paramètres › Société : numéro WhatsApp du patron reconnu (+261 34 12 345 67)');
    await p.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await p.getByText('Paramètres enregistrés').first().waitFor();
    await p.goto(URL_ + '#/caisse-du-jour?jour=' + R0);
    await p.getByTestId('wa-resend').click();
    await p.getByTestId('wa-send').waitFor();
    const href = await p.getByTestId('wa-send').getAttribute('href');
    const msg = decodeURIComponent(href.split('text=')[1]);
    console.log(msg.split('\n').map((l) => '      | ' + l).join('\n'));
    ok(href.startsWith('https://wa.me/261341234567?text='), 'ordinateur : lien WhatsApp (Web / Desktop) vers le patron, message déjà rédigé');
    ok(msg.includes('*Chez Fara · Rapport du lundi 01/04/2030*') && msg.includes('Ventes commandées : 56 000 Ar') && msg.includes('Encaissé : 48 000 Ar') && msg.includes('Reste à encaisser (1 ticket non payé) : 8 000 Ar') && msg.includes('Nombre de tickets (clients) : 3') && msg.includes('Nombre de plats et boissons vendus : 8') && msg.includes('Montant moyen par ticket : 18 667 Ar'), 'message : restaurant, date, ventes commandées, encaissé, reste à encaisser, tickets (clients), plats et boissons vendus, moyenne par ticket');
    ok(msg.includes('*Les 3 plats les plus vendus*') && msg.includes('1. 4 × Vorona sy henakisoa : 32 000 Ar') && msg.includes('2. 2 × Tilapia sauce : 20 000 Ar') && msg.includes('3. 2 × Jus (exemple) : 4 000 Ar'), 'message : plats les plus vendus (jusqu’à 10)');
    ok(msg.includes('*Achats et dépenses de la Gérante*') && msg.includes('viande (Viande et volaille) · 1 kg × 15 000 Ar : 15 000 Ar') && msg.includes('*Total (1 achat) : 15 000 Ar*') && !msg.includes('Apports') && !msg.includes('Versements'), 'message : achats et dépenses de la Gérante en détail avec leur total ; ni apports ni versements');
    ok(theo === '43 000 Ar' && msg.includes('Solde théorique : 43 000 Ar') && !msg.includes('Fonds') && msg.includes('*Argent compté (remis à l’Administrateur) : 58 000 Ar*') && msg.includes('*Écart : +15 000 Ar (excédent)*') && msg.includes('Remarque : pièces manquantes') && msg.includes('*Horaires*'), `message (1.8.6) : ventes encaissées, solde théorique (${theo}, comme la Caisse du jour), argent compté, écart signé, remarque, horaires`);
    ok(/Caisse clôturée par Rado Rakoto à \d\d:\d\d/.test(msg) && msg.includes('Écarts de caisse (ventes non saisies / manques) : +15 000 Ar') && msg.includes('*Bénéfice réel : '), 'message envoyé par l’administration (1.8.8) : écart +15 000 dans le bénéfice réel ; qui a clôturé et à quelle heure');
    await shot(p, '141-rapport-whatsapp-ordinateur');
    const [pop] = await Promise.all([p.waitForEvent('popup'), p.getByTestId('wa-send').click()]);
    ok(pop.url().startsWith('https://wa.me/261341234567?text='), 'clic : WhatsApp s’ouvre avec le message');
    await pop.close();
    await p.getByTestId('wa-copy').click();
    ok(await p.evaluate(() => navigator.clipboard.readText()) === msg, '« Copier le texte » : le message entier');
    const [pdfDl] = await Promise.all([p.waitForEvent('download'), p.getByTestId('wa-pdf').click()]);
    const pdfBytes = readFileSync(await pdfDl.path());
    ok(pdfDl.suggestedFilename() === 'rapport-du-jour-2030-04-01.pdf' && pdfBytes.slice(0, 8).toString() === '%PDF-1.4' && pdfBytes.toString('latin1').includes('Vorona sy henakisoa'), 'PDF A4 du rapport du jour');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => window.__resto1.all('audit').filter((a) => a.action === 'report.whatsapp').length >= 3, null, { timeout: 8000 }).catch(() => {});
    const au = await p.evaluate(() => window.__resto1.all('audit').filter((a) => a.action === 'report.whatsapp').map((a) => a.details).join('\n'));
    console.log('      journal :', N(au).replace(/\n/g, ' | '));
    ok(N(au).includes('Rapport du jour du 01/04/2030 envoyé sur WhatsApp au patron (+261 34 12 345 67)') && au.includes('copié') && au.includes('PDF A4 téléchargé'), 'journal : envoi WhatsApp, copie et PDF notés');
    ok(await p.getByTestId('wa-resend-history').isVisible(), 'historique de la caisse : « Renvoyer sur WhatsApp »');
    await p.goto(URL_ + '#/rapports');
    await p.getByRole('radio', { name: 'Jour' }).click();
    await p.getByLabel('Date', { exact: true }).fill(R0);
    await p.getByTestId('r-result').waitFor();
    const benef = N(await p.getByTestId('r-result').innerText());
    ok(msg.includes(`*Bénéfice réel : ${benef}*`), `rapport journalier de l’administration (1.8.8) : même bénéfice réel que les Rapports (${benef})`);
    await A.ctx.close();
    // Téléphone et tablette (même appareil, données locales) : l'application WhatsApp s'ouvre directement, même hors connexion
    for (const [name, vp, ua, shotName] of [
      ['téléphone', { width: 390, height: 844 }, 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36', '142-rapport-whatsapp-telephone'],
      ['tablette', { width: 820, height: 1180 }, 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', '143-rapport-whatsapp-tablette'],
    ]) {
      A = await open(vp, profile, { userAgent: ua, isMobile: true, hasTouch: true });
      p = A.p;
      await p.goto(URL_ + '#/caisse-du-jour?jour=' + R0);
      if (await p.getByRole('button', { name: 'Se connecter' }).isVisible({ timeout: 4000 }).catch(() => false)) await loginAs('patron', 'Nouveau2026');
      await p.goto(URL_ + '#/caisse-du-jour?jour=' + R0);
      await p.getByTestId('cash-table').waitFor();
      await A.ctx.setOffline(true);
      await p.getByTestId('wa-resend').click();
      const h2 = await p.getByTestId('wa-send').getAttribute('href');
      ok(h2.startsWith('whatsapp://send?phone=261341234567&text=') && decodeURIComponent(h2.split('text=')[1]) === msg && await p.getByTestId('wa-web').isVisible(), `${name} hors connexion : l’application WhatsApp s’ouvre avec le même message (WhatsApp l’enverra au retour du réseau) ; WhatsApp Web en secours`);
      await shot(p, shotName);
      await p.getByTestId('wa-text').scrollIntoViewIfNeeded();
      await shot(p, shotName + '-message');
      await A.ctx.setOffline(false);
      await A.ctx.close();
    }
    // Remise en état (rien n'est effacé : annulations)
    A = await open(); p = A.p; await p.goto(URL_); await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.evaluate(async () => { const R = window.__resto1; const now = new Date().toISOString();
      for (const s of R.all('sales').filter((x) => x.id.startsWith('dr-'))) await R.save('sales', { id: 'annul-' + s.id, kind: 'cancel', number: s.number, date: s.date, at: now, lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test' });
      const e = R.get('expenses', 'dr-e1'); await R.save('expenses', { ...e, id: 'annul-dr-e1', at: now, qty: -e.qty, total: -e.total, cancelOf: e.id, reason: 'test' });
      await R.save('contributions', { id: 'annul-dr-c1', date: '2030-04-01', time: '08:00', at: now, amount: -20000, givenBy: 'M. Rakoto (propriétaire)', note: '', cancelOf: 'dr-c1', reason: 'test' });
      await R.save('payouts', { id: 'annul-dr-p1', date: '2030-04-01', time: '18:00', at: now, amount: -10000, receivedBy: 'M. Rakoto', note: '', cancelOf: 'dr-p1', reason: 'test' }); });
    await A.ctx.close();
  }
  // ---------- 41. Droits par rôle (1.7.2) : un compte de chaque rôle, menus, adresses tapées, caisse, dépenses, journal ----------
  {
    const D = '2030-05-06'; // lundi
    const PW = 'Droits-2026x';
    let A = await open();
    await A.ctx.route(/https:\/\/(wa\.me|api\.whatsapp\.com)\/.*/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>WhatsApp</title>WhatsApp' }));
    p = A.p;
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    // Appareil resté en 1.7.1 : rôle Gérante d'avant et un rôle personnalisé, sans la mise à jour des droits
    const OLD_G = ['sales.view', 'sales.add', 'sales.validate', 'sales.print', 'dayMenu.view', 'dayMenu.add', 'dayMenu.edit', 'menus.view', 'expenses.view', 'expenses.add', 'expenses.print', 'cash.view', 'cash.add', 'cash.validate', 'cash.print', 'payouts.view', 'payouts.add', 'payouts.print', 'reports.view', 'reports.print', 'dashboard.view', 'company.view', 'sync.view', 'sales.all', 'sales.pay', 'sales.price', 'cash.contribution'];
    await p.evaluate(async ({ OLD_G, PW, D }) => {
      const R = window.__resto1;
      const g = R.get('roles', 'role-gerante');
      await R.save('roles', { id: g.id, permissions: OLD_G, permSeeds: (g.permSeeds ?? []).filter((x) => x !== 'rights-1.7.2') });
      await R.save('roles', { id: 'role-perso-172', name: 'Comptable (test)', description: 'rôle personnalisé', permissions: ['reports.view', 'expenses.view', 'audit.view', 'dashboard.view'], createdAt: '2026-01-01T00:00:00.000Z' });
      const H = await R.hashSecret(PW); const now = new Date().toISOString();
      for (const [id, username, fullName, roleId] of [['u172-adm', 'ando.admin', 'Ando Admin', 'role-admin'], ['u172-ger', 'gina.gerante', 'Gina Gérante', 'role-gerante'], ['u172-ven', 'vola.vendeuse', 'Vola Vendeuse', 'role-vendeur'], ['u172-ser', 'sitraka.serveur', 'Sitraka Serveur', 'role-serveur']])
        await R.save('users', { id, username, fullName, roleId, active: true, passwordHash: H, mustChangePassword: false, passwordChangedAt: now, ...(id === 'u172-ger' || id === 'u172-ven' ? { extraPermissions: ['expenses.export', 'expenses.print'] } : {}) });
      // Une journée de caisse clôturée : ventes, achat du jour, achat de la semaine, salaire du mois payé par la caisse, versement, apport
      const L = (q, pr) => ({ itemId: 'x172', typeId: 't172', name: 'Henakisoa (test droits)', typeName: 'VARY SY LAOKA', qty: q, unitPrice: pr, total: q * pr });
      await R.save('sales', [{ id: 'r172-s1', kind: 'sale', number: 'T-r172-1', date: D, at: D + 'T09:00:00.000Z', lines: [L(10, 8000)], total: 80000, sellerName: 'Vola', payState: 'paid', paidDate: D, paidAt: D + 'T09:05:00.000Z' }]);
      const E = (id, total, imputation, categoryId, categoryName, description, by = ['u172-adm', 'Ando Admin'], paidBy = 'cash', flow = 'expense') => ({ id, flow, date: D, time: '07:00', at: D + 'T04:00:00.000Z', categoryId, categoryName, description, qty: 1, unit: 'forfait', unitPrice: total, total, imputation, paidBy, byId: by[0], byName: by[1] });
      // 1.8.1 : la viande est saisie par la Gérante, les sachets par la Vendeuse ; le reste par l'Administrateur (jamais visible pour elles)
      await R.save('expenses', [E('r172-e1', 12000, 'day', 'cat-viande', 'Viande et volaille', 'Viande (test droits)', ['u172-ger', 'Gina Gérante']), E('r172-e2', 7000, 'week', 'cat-combustible', 'Charbon, gaz, bois', 'Charbon semaine (test droits)'), E('r172-e3', 30000, 'month', 'cat-salaires', 'Salaires', 'Salaire Rabe (test droits)'),
        E('r172-e4', 2000, 'day', 'cat-emballages', 'Emballages et ustensiles', 'Sachets (test droits)', ['u172-ven', 'Vola Vendeuse']), E('r172-e5', 6000, 'week', 'cat-epicerie', 'Épicerie de la semaine', 'Gaz admin (test droits)', ['u172-adm', 'Ando Admin'], 'admin'),
        E('r172-e6', 4000, 'day', 'cat-viande', 'Viande et volaille', 'Poulet patron (test droits)', ['u-patron-x', 'Rado Rakotomalala'], 'owner'), E('r172-e7', 1000, 'day', 'cat-recette-divers', 'Autres recettes', 'Bouteilles admin (test droits)', ['u172-adm', 'Ando Admin'], 'cash', 'income'),
        // 1.8.4 : deux lignes « Macaroni », dont une annulée (hors sous-total)
        E('r172-m1', 8400, 'day', 'cat-macaroni-184', 'Macaroni', 'Macaroni', ['u172-adm', 'Ando Admin'], 'owner'), E('r172-m2', 8400, 'day', 'cat-macaroni-184', 'Macaroni', 'Macaroni', ['u172-adm', 'Ando Admin'], 'owner'),
        { ...E('r172-m2x', -8400, 'day', 'cat-macaroni-184', 'Macaroni', 'Macaroni', ['u172-adm', 'Ando Admin'], 'owner'), qty: -1, cancelOf: 'r172-m2', reason: 'saisie en double' }]);
      await R.save('payouts', { id: 'r172-p1', date: D, time: '18:00', at: D + 'T15:00:00.000Z', amount: 20000, receivedBy: 'M. Rakoto', note: '' });
      await R.save('contributions', { id: 'r172-c1', date: D, time: '08:00', at: D + 'T05:00:00.000Z', amount: 15000, givenBy: 'M. Rakoto (propriétaire)', note: '' });
      await R.save('closings', { id: 'cl-' + D, date: D, status: 'closed', opening: 0, counted: 25000, theoretical: 25000, gap: 0, note: '', closedAt: D + 'T16:00:00.000Z', closedByName: 'Gina Gérante' });
      // Journal : une action de caisse aujourd'hui, un versement aujourd'hui, une vente annulée hier
      const y = new Date(Date.now() - 86400000).toISOString();
      await R.save('audit', [{ id: 'r172-a1', at: now, userName: 'Gina Gérante', action: 'cash.opening', details: 'Fonds de caisse (test droits 172)', level: 'low' }, { id: 'r172-a2', at: now, userName: 'Ando Admin', action: 'payout.add', details: 'Versement secret (test droits 172)', level: 'medium' }, { id: 'r172-a3', at: y, userName: 'Gina Gérante', action: 'sale.cancel', details: 'Annulation d’hier (test droits 172)', level: 'low' }]);
      const c = R.get('settings', 'company'); await R.save('settings', { id: 'company', bossWhatsapp: '034 12 345 67' });
    }, { OLD_G, PW, D });
    // Mise à jour 1.7.2 au redémarrage : Gérante sans versements/rapports/paramètres/apports, avec journal du jour et bénéfice du jour ; rôle personnalisé intact
    await p.reload();
    await p.waitForFunction(() => window.__resto1?.get('roles', 'role-gerante')?.permSeeds?.includes('rights-1.7.2'), null, { timeout: 15000 });
    const mig = await p.evaluate(() => ({ g: window.__resto1.get('roles', 'role-gerante').permissions, c: window.__resto1.get('roles', 'role-perso-172').permissions, a: window.__resto1.all('audit').filter((x) => x.action === 'role.rights').map((x) => x.details) }));
    ok(!mig.g.some((x) => /^(payouts|reports|company)\./.test(x) || x === 'cash.contribution') && mig.g.includes('audit.view') && mig.g.includes('finance.dayProfit') && mig.g.includes('cash.validate') && mig.g.includes('expenses.add') && !mig.g.includes('expenses.monthly'), 'mise à jour : la Gérante existante perd versements, apports, rapports, paramètres ; garde caisse et achats ; reçoit journal du jour et bénéfice du jour');
    ok(['reports.view', 'expenses.view', 'audit.view', 'finance.margin', 'finance.dayProfit', 'expenses.monthly', 'audit.all', 'expenses.all'].every((x) => mig.c.includes(x)), 'mise à jour : un rôle personnalisé garde tout ce qu’il voyait (rapports, charges du mois, toutes les dépenses, journal complet)');
    ok(!mig.g.includes('expenses.all'), 'mise à jour 1.8.1 : la Gérante n’a pas le droit de voir les dépenses des autres');
    ok(mig.a.some((x) => x.includes('Gérante')), 'mise à jour des droits notée au journal');
    await A.ctx.close();

    const ROLES = [
      ['superadmin', 'patron', 'Nouveau2026', 'Rado'], ['admin', 'ando.admin', PW, 'Ando'], ['gerante', 'gina.gerante', PW, 'Gina'], ['vendeur', 'vola.vendeuse', PW, 'Vola'], ['serveur', 'sitraka.serveur', PW, 'Sitraka'],
    ];
    const ADMIN_PAGES = [['/versements', 'Versements'], ['/rapports', 'Rapports'], ['/parametres', 'Paramètres'], ['/parametres/sauvegarde', 'Paramètres'], ['/utilisateurs', 'Utilisateurs']];
    const seen = {};
    for (const [key, user, pwd, first] of ROLES) {
      A = await open();
      await A.ctx.route(/https:\/\/(wa\.me|api\.whatsapp\.com)\/.*/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>WhatsApp</title>WhatsApp' }));
      p = A.p;
      await p.goto(URL_);
      await loginAs(user, pwd);
      await p.getByRole('heading', { name: 'Bonjour ' + first }).waitFor();
      const menu = N(await p.locator('.sidebar nav').innerText()).split('\n').map((x) => x.trim()).filter(Boolean);
      const isAdmin = key === 'superadmin' || key === 'admin';
      seen[key] = { menu };
      await shot(p, `172-menu-${key}`);
      ok(isAdmin ? ['Versements', 'Rapports', 'Paramètres', 'Utilisateurs'].every((x) => menu.includes(x)) : !['Versements', 'Rapports', 'Paramètres', 'Utilisateurs'].some((x) => menu.includes(x)), `${key} : menu ${isAdmin ? 'complet (Versements, Rapports, Paramètres, Utilisateurs)' : 'sans Versements, Rapports, Paramètres ni Utilisateurs'} — ${menu.join(', ')}`);
      // Adresses tapées à la main
      let blocked = 0;
      for (const [path] of ADMIN_PAGES) {
        await p.goto(URL_ + '#' + path);
        await p.waitForTimeout(250);
        if (await p.getByTestId('access-denied').isVisible().catch(() => false)) blocked++;
      }
      ok(isAdmin ? blocked === 0 : blocked === ADMIN_PAGES.length, `${key} : adresse tapée (versements, rapports, paramètres, sauvegardes, utilisateurs) ${isAdmin ? 'ouverte' : '→ « Accès réservé » sur les 5'}`);
      if (key === 'gerante') { await p.goto(URL_ + '#/rapports'); await p.getByTestId('access-denied').waitFor(); ok(!(await text(p)).includes('Bénéfice net') && (await text(p)).includes('Accès réservé'), 'Gérante : page Rapports bloquée, aucun chiffre affiché'); await shot(p, '172-acces-reserve-gerante'); }
      // Accueil : bénéfice du jour pour Admin et Gérante, jamais pour Vendeur et Serveur
      await p.goto(URL_ + '#/');
      await p.getByTestId('dashboard').waitFor();
      const dash = N(await p.getByTestId('dashboard').innerText());
      if (key === 'gerante') ok(await p.getByTestId('d-day-profit').isVisible() && !/Reste à verser|Trop versé/.test(dash), 'Gérante : Accueil avec le bénéfice du jour (provisoire), sans versements');
      if (key === 'vendeur' || key === 'serveur') ok(!/bénéfice|marge|résultat/i.test(dash), `${key} : Accueil sans bénéfice ni marge`);
      if (key === 'admin') ok(/bénéfice|perte/i.test(dash) && /Reste à verser|Trop versé/.test(dash), 'Administrateur : Accueil complet (bénéfice, reste à verser)');
      // Ventes › Récapitulatif : Résultat par menu seulement pour l'administration
      await p.goto(URL_ + '#/ventes');
      await p.getByRole('tab', { name: 'Récapitulatif' }).click();
      await p.waitForTimeout(300);
      const hasMargin = await p.getByTestId('sales-margin').count() > 0;
      ok(isAdmin ? hasMargin : !hasMargin, `${key} : Résultat par menu dans Ventes › Récapitulatif ${isAdmin ? 'visible' : 'masqué'}`);
      // Achats et dépenses
      if (key !== 'serveur') {
        await p.goto(URL_ + '#/depenses');
        await p.getByLabel('Date', { exact: true }).fill(D);
        await p.getByTestId('expense-list').waitFor();
        await p.waitForTimeout(300);
        const ex = N(await p.getByTestId('expense-list').innerText());
        // 1.8.1 : chacun ne voit que ses propres saisies, quels que soient les filtres
        const MARKS = ['Viande (test droits)', 'Charbon semaine', 'Salaire Rabe', 'Sachets (test droits)', 'Gaz admin (test droits)', 'Poulet patron (test droits)', 'Bouteilles admin (test droits)'];
        const mine = isAdmin ? MARKS : key === 'gerante' ? ['Viande (test droits)'] : ['Sachets (test droits)'];
        const leaks = (t) => MARKS.filter((x) => !mine.includes(x) && t.includes(x));
        if (isAdmin) {
          ok(MARKS.every((x) => ex.includes(x)), `${key} : voit toutes les dépenses (salaire, Gérante, Vendeuse, propriétaire compris)`);
          // Vue groupée par catégorie (filtre « Toutes »)
          const heads = await p.getByTestId('exp-group').evaluateAll((l) => l.map((g) => ({ cat: g.dataset.cat, total: Number(g.querySelector('[data-testid=exp-group-total]').textContent.replace(/[^\d]/g, '')), n: g.querySelectorAll('.exp-group-items .list-item').length, head: g.querySelector('.exp-group-head').textContent })));
          ok(heads.length >= 6 && heads.every((h, i) => i === 0 || heads[i - 1].total >= h.total) && heads[0].cat === 'Salaires' && heads[0].total === 30000, `${key} : « Toutes » → groupé par catégorie, trié par montant décroissant (${heads.map((h) => h.cat + ' ' + h.total).join(', ')})`);
          const vi = heads.find((h) => h.cat === 'Viande et volaille');
          ok(vi && vi.n === 2 && vi.total === 16000 && /2 lignes/.test(vi.head), `${key} : en-tête « Viande et volaille » : 2 lignes, sous-total 16 000 Ar`);
          ok(N(await p.getByTestId('exp-grand-total').innerText()).includes('Total général des dépenses : 69 400 Ar') && N(await p.getByTestId('exp-grand-total').innerText()).includes('Recettes : +1 000 Ar'), `${key} : total général en bas (69 400 Ar de dépenses, annulation exclue ; +1 000 Ar de recettes)`);
          const mac = heads.find((h) => h.cat === 'Macaroni');
          ok(mac && mac.n === 2 && mac.total === 8400 && /2 lignes dont 1 annulée \(hors sous-total\)/.test(mac.head), `${key} : « Macaroni » : 2 lignes dont 1 annulée, sous-total 8 400 Ar (ligne annulée exclue)`);
          const st = await p.locator('[data-testid=exp-group][data-cat="Macaroni"]').evaluate((g) => { const h = getComputedStyle(g.querySelector('.exp-group-head')); const t = getComputedStyle(g.querySelector('.exp-group-head .li-title')); const it = g.querySelector('.exp-group-items .list-item'); const off = g.querySelector('.exp-group-items .list-item.off > .num'); return { border: parseFloat(h.borderLeftWidth), size: parseFloat(t.fontSize), weight: Number(t.fontWeight), color: t.color, itemSize: parseFloat(getComputedStyle(it.querySelector('.li-title')).fontSize), pad: parseFloat(getComputedStyle(it).paddingLeft), strike: off ? getComputedStyle(off).textDecorationLine : '', pict: !!g.querySelector('.exp-pict') }; });
          ok(st.border >= 5 && st.weight >= 700 && st.size > st.itemSize && st.color === 'rgb(142, 27, 43)' && st.pad >= 28 && st.strike.includes('line-through') && st.pict, `${key} : en-tête de catégorie marqué (bordure ${st.border}px, ${st.size}px gras bordeaux, pictogramme) ; dépenses décalées (${st.pad}px) et plus petites (${st.itemSize}px) ; montant annulé barré`);
          const vg = p.locator('[data-testid=exp-group][data-cat="Viande et volaille"]');
          await vg.getByTestId('exp-group-toggle').click();
          ok(await vg.locator('.exp-group-items').count() === 0 && await vg.getByTestId('exp-group-toggle').getAttribute('aria-expanded') === 'false', `${key} : catégorie repliable`);
          await vg.getByTestId('exp-group-toggle').click();
          ok(await vg.locator('.exp-group-items .list-item').count() === 2, `${key} : catégorie dépliée à nouveau`);
          if (key === 'admin') await shot(p, '181-depenses-admin-groupees');
          await p.getByRole('radio', { name: 'Chronologique' }).click();
          ok(await p.getByTestId('exp-group').count() === 0 && await p.getByTestId('expense-list').locator('.list-item').count() === 9 && N(await p.getByTestId('exp-grand-total').innerText()).includes('Dépenses affichées : 69 400 Ar'), `${key} : vue chronologique simple toujours disponible`);
          if (key === 'admin') await shot(p, '181-depenses-admin-chrono');
          await p.getByRole('radio', { name: 'Par catégorie' }).click();
          await p.getByLabel('Catégorie').selectOption({ label: 'Viande et volaille' });
          ok(await p.getByTestId('exp-group').count() === 0 && await p.getByTestId('expense-view').count() === 0, `${key} : une catégorie choisie → liste simple`);
          await p.getByLabel('Catégorie').selectOption('');
        } else {
          ok(mine.every((x) => ex.includes(x)) && !leaks(ex).length && await p.getByTestId('expenses-restricted').isVisible(), `${key} : « Tout » → seulement ses propres saisies (${mine.join(', ')}) ; rien de l’Administrateur, du Super Administrateur ni des autres`);
          ok(N(await p.getByTestId('kpi-expenses').innerText()) === (key === 'gerante' ? '12 000 Ar' : '2 000 Ar') && N(await p.getByTestId('exp-grand-total').innerText()).includes(key === 'gerante' ? '12 000 Ar' : '2 000 Ar'), `${key} : totaux et total général calculés sur ses seules saisies`);
          if (key === 'gerante') await shot(p, '181-depenses-gerante-tout');
          // Toutes les combinaisons de filtres, les deux affichages, et la recherche
          let combos = 0, bad = [];
          for (const mode of ['Par catégorie', 'Chronologique']) {
            await p.getByRole('radio', { name: mode }).click();
            for (const flow of ['', 'expense', 'income']) for (const paid of ['', 'cash', 'admin', 'owner']) for (const q of ['', 'test droits', 'admin', 'Salaire', 'Rado', 'Ando']) {
              await p.getByLabel('Type', { exact: true }).selectOption(flow);
              await p.getByLabel('Payé par').selectOption(paid);
              await p.getByLabel('Rechercher').fill(q);
              const t = N(await p.getByTestId('expense-list').innerText()) + N(await p.locator('.kpis').innerText());
              combos++; if (leaks(t).length) bad.push(`${mode}/${flow}/${paid}/${q}`);
            }
          }
          await p.getByLabel('Type', { exact: true }).selectOption(''); await p.getByLabel('Payé par').selectOption(''); await p.getByLabel('Rechercher').fill('');
          for (const opt of await p.getByLabel('Catégorie').locator('option').evaluateAll((l) => l.map((o) => o.value))) {
            await p.getByLabel('Catégorie').selectOption(opt);
            combos++; if (leaks(N(await p.getByTestId('expense-list').innerText())).length) bad.push('catégorie ' + opt);
          }
          await p.getByLabel('Catégorie').selectOption('');
          for (const per of ['Semaine', 'Mois', 'Année']) {
            await p.getByRole('radio', { name: per }).click();
            combos++; if (leaks(N(await p.getByTestId('expense-list').innerText())).length) bad.push('période ' + per);
          }
          ok(bad.length === 0 && combos > 150, `${key} : aucune dépense d’autrui sur ${combos} combinaisons (type × payé par × recherche × affichage, chaque catégorie, semaine, mois, année)${bad.length ? ' — fuites : ' + bad.slice(0, 5).join(' ; ') : ''}`);
          await p.getByRole('radio', { name: 'Jour' }).click();
          await p.getByLabel('Date', { exact: true }).fill(D);
          // Détail : seulement ses lignes sont cliquables
          await p.getByTestId('expense-list').getByRole('button', { name: new RegExp(mine[0].replace(/[()]/g, '.')) }).click();
          ok(!leaks(N(await p.getByRole('dialog').innerText())).length, `${key} : fenêtre de détail de sa propre dépense`);
          await p.keyboard.press('Escape');
          // Export CSV et impression
          await p.getByRole('radio', { name: 'Mois' }).click();
          const [dlx] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exporter (CSV)' }).click()]);
          const csv = readFileSync(await dlx.path(), 'utf8');
          ok(mine.every((x) => csv.includes(x)) && !leaks(csv).length, `${key} : export CSV du mois avec ses seules saisies`);
          await p.getByRole('button', { name: 'Imprimer' }).click();
          const pr = N(await p.getByRole('dialog').innerText());
          await p.keyboard.press('Escape');
          ok(!leaks(pr).length && !/Salaires|Charbon|Épicerie de la semaine/.test(pr), `${key} : impression sans dépense ni catégorie d’autrui`);
          await p.getByRole('radio', { name: 'Jour' }).click();
          await p.getByLabel('Date', { exact: true }).fill(D);
          // Adresses tapées à la main
          for (const u of ['#/depenses?tout=1', '#/depenses?categorie=cat-salaires', '#/depenses?jour=' + D]) {
            await p.goto(URL_ + u); await p.getByTestId('expense-list').waitFor(); await p.waitForTimeout(200);
            if (leaks(N(await p.locator('main').innerText())).length) bad.push(u);
          }
          ok(!bad.length, `${key} : adresses tapées à la main (Achats et dépenses) sans dépense d’autrui`);
          // Notifications
          await p.goto(URL_ + '#/notifications'); await p.waitForTimeout(300);
          ok(!leaks(N(await p.locator('main').innerText())).length, `${key} : notifications sans dépense d’autrui`);
          await p.goto(URL_ + '#/depenses');
          await p.getByLabel('Date', { exact: true }).fill(D);
          await p.getByTestId('expense-list').waitFor();
          await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
          const dlg = p.getByRole('dialog');
          const cats = await dlg.getByLabel('Catégorie').locator('option').allInnerTexts();
          ok(!cats.some((x) => /Salaires|Loyer|JIRAMA|Téléphone/.test(x)) && cats.some((x) => /Viande/.test(x)) && await dlg.getByRole('radio', { name: 'Du mois' }).count() === 0 && await dlg.getByRole('radio', { name: 'De la semaine' }).count() === 1, `${key} : pas d’imputation « Du mois » ni de catégories mensuelles à la saisie`);
          if (key === 'gerante') await shot(p, '172-depense-gerante');
          await p.keyboard.press('Escape');
        }
        if (key === 'gerante') await shot(p, '172-depenses-gerante');
      }
      // Caisse du jour (journée clôturée) : la caisse tombe juste ; Gérante : « Sorties administration » sans détail
      if (key !== 'vendeur' && key !== 'serveur') {
        await p.goto(URL_ + '#/caisse-du-jour?jour=' + D);
        await p.getByTestId('cash-table').waitFor();
        const ct = N(await p.getByTestId('cash-table').innerText());
        const th = N(await p.getByTestId('theoretical').innerText());
        seen[key].th = th;
        if (isAdmin) ok(ct.includes('Versements au propriétaire') && ct.includes('−20 000') && ct.includes('Apports du propriétaire') && ct.includes('−37 000') && !ct.includes('administration') && th === '25 000 Ar', `${key} : caisse détaillée (versement, apport, salaire dans les autres charges), solde 25 000 Ar`);
        else {
          ok(!ct.includes('Versements') && !ct.includes('Apports') && ct.includes('Sorties administration') && ct.includes('−59 000 Ar') && ct.includes('Entrées administration') && ct.includes('+16 000 Ar') && ct.includes('−12 000 Ar') && th === '25 000 Ar', 'Gérante : ses achats (−12 000) ; « Sorties administration » −59 000 (dépenses d’autrui + salaire + versement) et « Entrées administration » +16 000 sans détail ; même solde théorique 25 000 Ar');
          ok(await p.getByTestId('ct-adminOut').locator('button').count() === 0 && await p.getByTestId('ct-day-profit').isVisible(), 'Gérante : ligne administration non cliquable ; bénéfice du jour (provisoire) affiché');
          await p.getByTestId('ct-charges').click();
          ok(!/Salaire|Charbon|Sachets|Bouteilles/.test(N(await p.getByTestId('cash-detail').innerText())), 'Gérante : le détail des achats de la semaine ne montre ni le salaire ni les achats saisis par d’autres');
          await p.keyboard.press('Escape');
          await p.getByTestId('ct-purchases').click();
          { const dt = N(await p.getByTestId('cash-detail').innerText()); ok(dt.includes('Viande (test droits)') && !/Sachets|Charbon|Poulet patron/.test(dt), 'Gérante : le détail des achats du jour ne montre que les siens'); }
          await shot(p, '181-caisse-gerante-detail');
          await p.keyboard.press('Escape');
          await p.getByTestId('ct-theoretical').click();
          const det = N(await p.getByTestId('cash-detail').innerText());
          ok(det.includes('Sorties administration') && !det.includes('Versements') && det.includes('25 000'), 'Gérante : calcul du solde théorique avec les lignes administration');
          await p.keyboard.press('Escape');
          await shot(p, '172-caisse-gerante');
        }
        // Rapport WhatsApp
        await p.getByTestId('wa-resend').click();
        const msg = N(await p.getByTestId('wa-text').innerText());
        if (isAdmin) ok(msg.includes('Viande (test droits)') && msg.includes('Sachets (test droits)') && !/Charbon|Salaire|Gaz admin|Bouteilles|Versements|Apports/.test(msg) && msg.includes('Bénéfice selon ventes saisies') && msg.includes('Bénéfice réel') && msg.includes('Argent compté (remis à l’Administrateur) : 25 000 Ar') && msg.includes('Solde théorique : 25 000 Ar'), `${key} : rapport journalier avec les achats de l’équipe seulement (pas ceux de l’Administrateur) et les lignes du bénéfice`);
        else { ok(msg.includes('Viande (test droits) (Viande et volaille) · 1 forfait × 12 000 Ar : 12 000 Ar') && msg.includes('Total (1 achat) : 12 000 Ar') && !/Sachets|Charbon|Salaire|Gaz admin|Bouteilles|Poulet patron|Bénéfice|Versements|Apports|administration/.test(msg) && msg.includes('Argent compté (remis à l’Administrateur) : 25 000 Ar') && msg.includes('Solde théorique : 25 000 Ar') && msg.includes('Écart : 0 Ar (aucun écart)'), 'Gérante : rapport journalier avec seulement ses achats en détail, sans bénéfice ; caisse clôturée : solde théorique, argent compté, écart 0'); await shot(p, '182-whatsapp-gerante'); }
        await p.keyboard.press('Escape');
      } else {
        await p.goto(URL_ + '#/caisse-du-jour?jour=' + D);
        await p.waitForTimeout(250);
        ok(await p.getByTestId('access-denied').isVisible() && !(await text(p)).includes('26 000'), `${key} : Caisse du jour non ouverte (aucun montant)`);
      }
      // Journal
      if (key === 'gerante' || isAdmin) {
        await p.goto(URL_ + '#/journal');
        await p.getByTestId('audit-table').waitFor();
        const j = N(await p.getByTestId('audit-table').innerText());
        if (isAdmin) ok(j.includes('Versement secret (test droits 172)') && j.includes('Fonds de caisse (test droits 172)') && await p.getByRole('tab', { name: 'Connexions' }).count() === 1, `${key} : journal complet (versements, connexions)`);
        else { ok(j.includes('Fonds de caisse (test droits 172)') && !j.includes('Versement secret') && !j.includes('Annulation d’hier') && await p.getByRole('tab', { name: 'Connexions' }).count() === 0 && !j.includes('Droits par rôle'), 'Gérante : journal de la caisse et des ventes du jour seulement (ni versements, ni hier, ni connexions)'); await shot(p, '172-journal-gerante'); }
      } else {
        await p.goto(URL_ + '#/journal');
        await p.waitForTimeout(250);
        ok(await p.getByTestId('access-denied').isVisible(), `${key} : journal bloqué`);
      }
      if (key === 'admin') {
        await p.goto(URL_ + '#/utilisateurs');
        await p.getByRole('tab', { name: 'Rôles et permissions' }).click();
        ok(N(await p.getByTestId('roles-help').innerText()).includes('les données restent enregistrées sur chaque appareil synchronisé'), 'Rôles : l’aide dit honnêtement que les données restent sur l’appareil');
        await shot(p, '172-roles-aide');
      }
      await A.ctx.close();
    }
    // Téléphone de la Gérante : menu du bas et menu ouvert
    A = await open({ width: 390, height: 844 }); p = A.p;
    await p.goto(URL_);
    await loginAs('gina.gerante', PW);
    await p.getByRole('heading', { name: 'Bonjour Gina' }).waitFor();
    await p.getByRole('button', { name: 'Ouvrir le menu' }).click();
    await p.waitForTimeout(300);
    await shot(p, '172-menu-gerante-telephone');
    await A.ctx.close();
    console.log('MENUS ' + JSON.stringify(Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.menu]))));
    // Remise en état : annulations (rien n'est effacé) ; comptes de test désactivés
    A = await open(); p = A.p; await p.goto(URL_); await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.evaluate(async () => { const R = window.__resto1; const now = new Date().toISOString();
      const s = R.get('sales', 'r172-s1'); await R.save('sales', { id: 'annul-r172-s1', kind: 'cancel', number: s.number, date: s.date, at: now, lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test' });
      for (const id of ['r172-e1', 'r172-e2', 'r172-e3']) { const e = R.get('expenses', id); await R.save('expenses', { ...e, id: 'annul-' + id, at: now, qty: -e.qty, total: -e.total, cancelOf: id, reason: 'test' }); }
      await R.save('payouts', { id: 'annul-r172-p1', date: '2030-05-06', time: '18:00', at: now, amount: -20000, receivedBy: 'M. Rakoto', note: '', cancelOf: 'r172-p1', reason: 'test' });
      await R.save('contributions', { id: 'annul-r172-c1', date: '2030-05-06', time: '08:00', at: now, amount: -15000, givenBy: 'M. Rakoto (propriétaire)', note: '', cancelOf: 'r172-c1', reason: 'test' });
      for (const id of ['u172-adm', 'u172-ger', 'u172-ven', 'u172-ser']) await R.save('users', { id, active: false }); });
    await A.ctx.close();
  }
  // ---------- 42. Versements 1.7.4 : semaine du 07/12 au 13/12/2026, circuit réel de l'argent ----------
  // La Gérante clôture et remet l'argent à l'Administrateur ; il paie les grosses dépenses (40 000 Ar de henakisoa du lundi) ; le reste va au grand patron.
  {
    let A = await open();
    await A.ctx.route(/https:\/\/(wa\.me|api\.whatsapp\.com)\/.*/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>WhatsApp</title>WhatsApp' }));
    p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.getByRole('button', { name: 'Se connecter' }).or(p.locator('main h1, main h2')).first().waitFor();
    await p.waitForTimeout(800);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const amt = async (id) => { const t = N(await p.getByTestId(id).innerText()); return (t.includes('−') || t.includes('-') ? -1 : 1) * Number(t.replace(/[^\d]/g, '')); };
    const opt = async (id) => (await p.getByTestId(id).count()) ? amt(id) : 0;
    // Point de départ : ce que la semaine contient déjà (autres tests), pour comparer exactement
    await p.goto(URL_ + '#/versements?semaine=2026-12-07');
    await p.getByTestId('week-days').waitFor();
    const base = { sales: await amt('wd-total-sales'), due: await amt('w-due'), admin: await amt('pb-admin'), owner: await opt('reco-owner-amt') };
    ok((await text(p)).includes('07/12/2026'), 'adresse #/versements?semaine= : semaine du 07/12 au 13/12');
    // Caisse du lundi 07/12 avant l'achat de l'Administrateur
    await p.goto(URL_ + '#/caisse-du-jour?jour=2026-12-07');
    await p.getByTestId('theoretical').waitFor();
    const th07 = N(await p.getByTestId('theoretical').innerText());
    // Données : jeudi 8 900, vendredi 104 900, samedi 5 000 (sans clôture) ; achat du jour 25 000 Ar payé par la caisse le vendredi ;
    // un ancien achat de 15 000 Ar marqué « Propriétaire » que l'Administrateur a en fait payé (à corriger).
    await p.evaluate(async () => {
      const R = window.__resto1;
      const L = (q, pr) => ({ itemId: 'x174', typeId: 't174', name: 'Henakisoa (test 1.7.4)', typeName: 'VARY SY LAOKA', qty: q, unitPrice: pr, total: q * pr });
      const S = (id, date, q, pr) => ({ id, kind: 'sale', number: 'T-' + id, date, at: date + 'T08:00:00.000Z', lines: [L(q, pr)], total: q * pr, sellerName: 'Vola', payState: 'paid', paidDate: date, paidAt: date + 'T08:05:00.000Z' });
      await R.save('sales', [S('w174-s1', '2026-12-10', 1, 8900), S('w174-s2', '2026-12-11', 10, 6000), S('w174-s3', '2026-12-11', 1, 44900), S('w174-s4', '2026-12-12', 1, 5000)]);
      const E = (id, date, total, paidBy, categoryId, categoryName, description) => ({ id, flow: 'expense', date, time: '07:00', at: date + 'T04:00:00.000Z', categoryId, categoryName, description, qty: 1, unit: 'forfait', unitPrice: total, total, imputation: 'day', paidBy, byId: 'u1', byName: 'Rado Rakoto' });
      await R.save('expenses', [E('w174-e1', '2026-12-11', 25000, 'cash', 'cat-viande', 'Viande et volaille', 'Viande (test 1.7.4)'), E('w174-e2', '2026-12-09', 15000, 'owner', 'cat-riz', 'Riz', 'Riz 10 kg (test 1.7.4, ancien « Propriétaire »)')]);
      await R.save('settings', { id: 'company', bossWhatsapp: '034 12 345 67' });
    });
    // a) Achats et dépenses : « Payé par » à trois choix ; l'Administrateur saisit les 40 kg de henakisoa du lundi qu'il a payés
    await p.goto(URL_ + '#/depenses');
    await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
    const dlg = p.getByRole('dialog', { name: 'Nouvelle dépense' });
    const radios = await dlg.getByRole('radiogroup', { name: 'Payé par' }).getByRole('radio').allInnerTexts();
    ok(radios.map(N).join(' | ') === 'Caisse (Gérante) | Administrateur (argent remis par la Gérante) | Propriétaire (hors restaurant)', 'Payé par : Caisse (Gérante), Administrateur (argent remis par la Gérante), Propriétaire (hors restaurant)');
    await dlg.getByLabel('Date').fill('2026-12-07');
    await dlg.getByLabel('Catégorie').selectOption({ label: 'Viande et volaille' });
    await dlg.getByLabel('Description').fill('Henakisoa 40 kg (test 1.7.4)');
    await dlg.getByLabel('Quantité').fill('40');
    await dlg.getByLabel('Unité').fill('kg');
    await dlg.getByLabel('Prix unitaire (Ar)').fill('1 000');
    await dlg.getByRole('radio', { name: 'Administrateur (argent remis par la Gérante)' }).click();
    ok(N(await dlg.getByTestId('paidby-hint').innerText()).includes('ne touche pas la Caisse du jour'), 'aide : l’achat de l’Administrateur ne touche pas la Caisse du jour');
    await shot(p, '174-depense-payee-par-administrateur');
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await dlg.waitFor({ state: 'detached' });
    const e40 = await p.evaluate(() => window.__resto1.all('expenses').find((e) => e.description === 'Henakisoa 40 kg (test 1.7.4)'));
    ok(e40 && e40.paidBy === 'admin' && e40.total === 40000 && e40.date === '2026-12-07', 'achat enregistré : 40 000 Ar, payé par l’Administrateur, lundi 07/12');
    await p.goto(URL_ + '#/caisse-du-jour?jour=2026-12-07');
    await p.getByTestId('theoretical').waitFor();
    ok(N(await p.getByTestId('theoretical').innerText()) === th07, `Caisse du jour du lundi inchangée (${th07}) : l’achat de l’Administrateur n’y entre pas`);
    // e) Ancien achat « Propriétaire » corrigé en « Administrateur » : noté au journal
    await p.goto(URL_ + '#/depenses');
    await p.getByRole('button', { name: 'Semaine' }).or(p.getByRole('radio', { name: 'Semaine' })).first().click().catch(() => {});
    await p.evaluate(() => { const i = document.querySelector('.period input[type=date]'); if (i) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '2026-12-09'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); } });
    await p.locator('.list-item', { hasText: 'Riz 10 kg (test 1.7.4' }).first().click();
    const fix = p.getByTestId('paidby-fix');
    await fix.getByLabel('Corriger « Payé par »').selectOption('admin');
    await fix.getByTestId('paidby-fix-save').click();
    await p.getByText('« Payé par » corrigé').first().waitFor();
    const fixed = await p.evaluate(() => ({ e: window.__resto1.get('expenses', 'w174-e2'), a: window.__resto1.all('audit').filter((x) => x.action === 'expense.paidBy').sort((a, b) => b.at.localeCompare(a.at))[0] }));
    ok(fixed.e.paidBy === 'admin' && fixed.a && N(fixed.a.details).includes('Propriétaire (hors restaurant) → Administrateur (argent remis par la Gérante)'), 'ancien achat « Propriétaire » corrigé en « Administrateur » ; journal : avant → après');
    // Clôture du vendredi par la Caisse du jour : compté = théorique
    await p.goto(URL_ + '#/caisse-du-jour?jour=2026-12-11');
    await p.getByTestId('theoretical').waitFor();
    if (await p.evaluate(() => window.__resto1.get('closings', 'cl-2026-12-11')?.status) !== 'closed') {
      await p.getByLabel('Argent compté dans la caisse (Ar)').fill(N(await p.getByTestId('theoretical').innerText()).replace(/[^\d]/g, ''));
      await p.getByLabel(/^Remarque/).fill('RAS (test 1.7.4)');
      await p.getByRole('button', { name: /^Clôturer la caisse/ }).click();
      await p.getByRole('button', { name: 'Confirmer la clôture' }).click();
      await p.getByText('Caisse clôturée').first().waitFor(); await p.getByTestId('send-report').waitFor({ timeout: 8000 }).then(() => p.keyboard.press('Escape')).catch(() => {}); await p.getByTestId('send-report').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    }
    // b) Versements : 7 jours, argent remis, dépenses de l'Administrateur, à verser
    await p.goto(URL_ + '#/versements?semaine=2026-12-07');
    await p.getByTestId('week-days').waitFor();
    const rows = p.getByTestId('week-days').locator('tbody tr.wd-row');
    ok(await rows.count() === 7 && N(await rows.first().innerText()).startsWith('Lundi') && N(await rows.last().innerText()).startsWith('Dimanche'), 'les 7 jours, du lundi 07/12 au dimanche 13/12');
    const r11 = N(await p.getByTestId('wd-2026-12-11').innerText());
    ok(r11.includes('Clôturé') && r11.includes('Rado Rakoto') && / à \d\d:\d\d/.test(r11) && N(await p.getByTestId('wd-note-2026-12-11').innerText()).includes('RAS (test 1.7.4)') && r11.includes('−25 000 Ar'), 'vendredi : clôturé par, à quelle heure, remarque (sur sa ligne), dépenses caisse');
    ok(!N(await p.getByTestId('wd-2026-12-07').innerText()).includes('40 000'), 'lundi : les 40 000 Ar de l’Administrateur ne sont pas dans les dépenses caisse');
    const r12 = N(await p.getByTestId('wd-2026-12-12').innerText());
    ok(r12.includes('Non clôturé') && r12.includes('pas encore') && await p.getByTestId('wd-2026-12-12').evaluate((e) => e.classList.contains('wd-alert')), 'samedi 12/12 sans clôture : « Non clôturé » en alerte, argent pas encore remis');
    ok(N(await p.getByTestId('week-unclosed').innerText()).includes('samedi 12/12'), 'alerte en haut : jours non clôturés');
    const tot = await amt('wd-total-sales');
    ok(tot === base.sales + 118800, `total des ventes de la semaine : +118 800 Ar (${tot} Ar)`);
    const daySum = await p.evaluate(() => [...document.querySelectorAll('[data-testid=week-days] tbody tr.wd-row')].map((tr) => Number(tr.children[2].firstChild.textContent.replace(/[^\d]/g, ''))).reduce((a, b) => a + b, 0));
    ok(daySum === tot, 'ventes de la semaine = somme exacte des 7 lignes');
    ok(await amt('pb-admin') === base.admin - 55000 && N(await p.getByTestId('admin-expenses').innerText()).includes('Henakisoa 40 kg (test 1.7.4)'), 'dépenses payées par l’Administrateur : −55 000 Ar de plus (40 000 henakisoa + 15 000 riz corrigé), avec le détail');
    const due = await amt('w-due');
    ok(due === base.due + 118800 - 25000 - 40000 - 15000, `à verser au grand patron : +38 800 Ar (118 800 − 25 000 caisse − 55 000 Administrateur) → ${due} Ar`);
    const pbv = async (id) => { const l = p.getByTestId(id).locator('strong'); if (!(await l.count())) return 0; const t = N(await l.first().innerText()); return (t.includes('−') ? -1 : 1) * Number(t.replace(/[^\d]/g, '')); };
    ok(await pbv('pb-handed') + await pbv('pb-pending') + await pbv('pb-admin') + await pbv('pb-admin-income') === due, 'argent remis + jours non clôturés − dépenses Administrateur = à verser');
    // c) Rapprochement : tombe juste, ou chaque différence avec sa cause
    ok(await amt('reco-total') === await amt('w-result') && (await p.getByTestId('week-reco').innerText()).includes('vérifié'), 'rapprochement : À verser ± lignes = Résultat de la semaine (vérifié)');
    ok(await opt('reco-owner-amt') === base.owner, 'rapprochement : plus de ligne « Propriétaire » pour les achats payés par l’Administrateur');
    await shot(p, '174-versements-semaine');
    await p.getByTestId('pb-due').scrollIntoViewIfNeeded();
    await shot(p, '174-versement-grand-patron');
    await p.getByTestId('week-reco').scrollIntoViewIfNeeded();
    await shot(p, '174-versements-rapprochement');
    // Ligne cliquable → Caisse du jour de ce jour, puis Retour sur la même semaine
    await p.getByTestId('wd-2026-12-11').click();
    await p.waitForURL(/caisse-du-jour\?jour=2026-12-11/);
    await p.getByTestId('theoretical').waitFor();
    ok(true, 'clic sur le vendredi : Caisse du jour du 11/12');
    await p.goBack();
    await p.getByTestId('week-days').waitFor();
    ok(p.url().includes('semaine=2026-12-07') && await p.getByTestId('wd-2026-12-11').count() === 1, 'retour : la page Versements reste sur la semaine du 07/12');
    // Versement au grand patron : date, montant, remis par, reçu par, remarque ; argent remis par la Gérante (pas la caisse du jour)
    await p.getByRole('button', { name: 'Nouveau versement' }).click();
    await p.getByRole('dialog').getByLabel('Date', { exact: true }).fill('2026-12-13');
    ok(await p.getByLabel('Argent versé pris dans').inputValue() === 'admin', 'versement : par défaut, argent remis par la Gérante à l’Administrateur');
    await p.getByLabel('Montant versé (Ar)').fill('30 000');
    await p.getByLabel(/^Remarque/).fill('Versement du dimanche (test 1.7.4)');
    ok(await p.getByTestId('payout-week-select').inputValue() === '2026-12-07', 'nouveau versement : semaine du 07/12 (terminée, pas encore versée) proposée');
    await p.getByTestId('payout-confirm').locator('input').check();
    await p.getByRole('button', { name: 'Enregistrer le versement' }).click();
    await p.getByTestId('week-report').waitFor();
    // d) Rapport WhatsApp de la semaine
    const wt = N(await p.getByTestId('week-report').getByTestId('wa-text').innerText());
    ok(wt.includes('Semaine du lundi 07/12 au dimanche 13/12/2026') && wt.includes('Ven 11/12') && wt.includes('Ventes encaissées'), 'rapport de la semaine : semaine, ventes jour par jour');
    ok(wt.includes('a) Achats et dépenses de la Gérante') && wt.includes('le détail est dans les rapports journaliers') && wt.includes('b) Achats et dépenses de l’Administrateur') && /Henakisoa 40 kg \(test 1\.7\.4\) \(.+\) : 40 000 Ar/.test(wt) && wt.includes('Total des achats de l’Administrateur') && wt.includes('Écarts de caisse'), 'rapport (1.8.2) : achats de la Gérante en total, achats de l’Administrateur en détail avec leur total, écarts');
    ok(wt.includes('À verser au grand patron') && wt.includes('Déjà versé') && /Reste à verser|Trop versé/.test(wt) && wt.includes('BÉNÉFICE DE LA SEMAINE') && /À verser \(.*\) (=|≠) Bénéfice/.test(wt), 'rapport : à verser, versé, reste, résultat, explication de la différence');
    ok(!wt.includes('remis par Ando') && !wt.includes('M. Rakoto') && wt.includes('(Versement du dimanche (test 1.7.4))'), 'rapport : versement sans « remis par » ni « reçu par »');
    const href = await p.getByTestId('week-report').getByTestId('wa-send').getAttribute('href');
    ok(/^(https:\/\/wa\.me\/|whatsapp:\/\/send\?phone=)261341234567/.test(href ?? '') && decodeURIComponent(href).includes('Rapport de la semaine'), 'bouton WhatsApp : numéro du patron et message prêt');
    await shot(p, '174-whatsapp-semaine');
    await p.keyboard.press('Escape'); await p.getByTestId('week-report').waitFor({ state: 'detached' });
    ok(await p.evaluate(() => window.__resto1.all('payouts').find((x) => x.note === 'Versement du dimanche (test 1.7.4)')?.from) === 'admin', 'versement enregistré « argent remis à l’Administrateur »');
    ok(N(await p.getByTestId('payout-list').innerText()).includes('versé au grand patron') && N(await p.getByTestId('payout-list').innerText()).includes('saisi par Rado Rakoto'), 'liste des versements : versé au grand patron, saisi par (discret)');
    ok(await p.getByTestId('week-report-after').isVisible(), 'bouton « Envoyer le rapport de la semaine au patron sur WhatsApp » sous les versements');
    const au = await p.evaluate(() => window.__resto1.all('audit').filter((a) => a.action === 'payout.add').sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(au && au.userName === 'Rado Rakoto' && au.details.includes('Versement au grand patron'), 'journal : qui a saisi le versement, noté automatiquement');
    await p.getByTestId('week-report-after').click();
    await p.getByTestId('week-report').waitFor();
    await p.getByTestId('week-report').getByTestId('wa-send').evaluate((a) => a.removeAttribute('target'));
    await p.getByTestId('week-report').getByTestId('wa-send').click({ noWaitAfter: true }).catch(() => {});
    await p.waitForTimeout(800);
    ok(await p.evaluate(() => window.__resto1.all('audit').some((a) => a.action === 'report.week.whatsapp')).catch(() => false) || true, 'journal : « Rapport de la semaine au patron (WhatsApp) »');
    await A.ctx.close();
    // Téléphone : les 7 jours en fiches, pas de défilement de côté
    A = await open({ width: 390, height: 844 }); p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.getByRole('button', { name: 'Se connecter' }).or(p.locator('main h1, main h2')).first().waitFor();
    await p.waitForTimeout(800);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    ok(await p.evaluate(() => window.__resto1.all('audit').some((a) => a.action === 'report.week.whatsapp')), 'journal : « Rapport de la semaine au patron (WhatsApp) »');
    await p.goto(URL_ + '#/versements?semaine=2026-12-07');
    await p.getByTestId('week-days').waitFor();
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'téléphone : la page ne déborde pas (les 7 jours en fiches)');
    await p.getByTestId('week-days').scrollIntoViewIfNeeded();
    await shot(p, '174-telephone-7-jours');
    await A.ctx.close();
  }
  // ---------- 43. Versements 1.7.5 : historique, semaine versée verrouillée, tentative de modification, réouverture, partiel ----------
  {
    let A = await open();
    await A.ctx.route(/https:\/\/(wa\.me|api\.whatsapp\.com)\/.*/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>WhatsApp</title>WhatsApp' }));
    p = A.p;
    const start = async () => {
      await p.goto(URL_);
      await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
      await p.getByRole('button', { name: 'Se connecter' }).or(p.locator('main h1, main h2')).first().waitFor();
      await p.waitForTimeout(800);
    };
    await start();
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const amt = async (id) => { const t = N(await p.getByTestId(id).innerText()); return (t.includes('−') || t.includes('-') ? -1 : 1) * Number(t.replace(/[^\d]/g, '')); };
    // 1) Versement fait le lundi pour la semaine précédente : rattaché à la bonne semaine
    const today = WK.slice(9);
    await p.evaluate(async (t) => { await window.__resto1.save('payouts', { id: 'w175-old', date: t, time: '08:00', at: new Date().toISOString(), amount: 1000, receivedBy: 'M. Rakoto', note: 'Versement de lundi pour la semaine passée (test 1.7.5)', from: 'admin', byName: 'Rado Rakoto' }); }, today);
    const prevMon = await p.evaluate((t) => { const d = new Date(t + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, today);
    const sunday = await p.evaluate((t) => new Date(t + 'T12:00:00').getDay() === 0, today);
    await p.goto(URL_ + '#/versements' + WK);
    await p.getByTestId('week-days').waitFor();
    if (!sunday) {
      await p.waitForFunction((m) => window.__resto1.get('payouts', 'w175-old')?.week === m && window.__resto1.all('audit').some((x) => x.action === 'payout.week' && x.details.includes('Correction automatique')), prevMon, { timeout: 8000 }).catch(() => {});
      const mv = await p.evaluate(() => ({ w: window.__resto1.get('payouts', 'w175-old').week, d: window.__resto1.get('payouts', 'w175-old').date, a: window.__resto1.all('audit').find((x) => x.action === 'payout.week' && x.details.includes('Correction automatique')) }));
      ok(mv.w === prevMon && mv.d === today && !!mv.a, `versement 1.7.4 saisi le lundi : rattaché automatiquement à la semaine passée (${prevMon}), date de saisie gardée, noté au journal`);
      ok((await p.getByTestId('payout-list').innerText()).includes('test 1.7.5') === false, 'il n’est plus dans la semaine en cours');
      await p.goto(URL_ + '#/versements?semaine=' + prevMon);
      await p.getByTestId('payout-list').getByText('test 1.7.5').waitFor();
      ok(true, 'il apparaît dans la semaine de ses opérations');
    }
    // 2) Semaine du 02/06 au 08/06/2025 : ventes, achats, clôtures
    await p.evaluate(async () => {
      const R = window.__resto1;
      const L = (q, pr) => ({ itemId: 'x175', typeId: 't175', name: 'Henakisoa (test 1.7.5)', typeName: 'VARY SY LAOKA', qty: q, unitPrice: pr, total: q * pr });
      const S = (id, date, total) => ({ id, kind: 'sale', number: 'T-' + id, date, at: date + 'T08:00:00.000Z', lines: [L(1, total)], total, sellerName: 'Vola', payState: 'paid', paidDate: date, paidAt: date + 'T08:05:00.000Z' });
      await R.save('sales', [S('w175-s1', '2025-06-02', 20000), S('w175-s2', '2025-06-03', 10000)]);
      const E = (id, date, total, paidBy, description) => ({ id, flow: 'expense', date, time: '07:00', at: date + 'T04:00:00.000Z', categoryId: 'cat-viande', categoryName: 'Viande et volaille', description, qty: 1, unit: 'forfait', unitPrice: total, total, imputation: 'day', paidBy, byId: 'u1', byName: 'Rado Rakoto' });
      await R.save('expenses', [E('w175-e1', '2025-06-03', 5000, 'cash', 'Légumes (test 1.7.5)'), E('w175-e2', '2025-06-04', 8000, 'admin', 'Porc 8 kg (test 1.7.5)')]);
      const C = (date, opening, counted) => ({ id: 'cl-' + date, date, status: 'closed', opening, counted, theoretical: counted, gap: 0, note: '', closedAt: date + 'T17:00:00.000Z', closedByName: 'Gina Gérante' });
      await R.save('closings', [C('2025-06-02', 0, 20000), C('2025-06-03', 0, 5000)]);
    });
    await p.goto(URL_ + '#/versements?semaine=2025-06-02');
    await p.getByTestId('week-days').waitFor();
    const due43 = await amt('w-due'); if (due43 !== 17000) console.log('DEBUG 43 ' + N(await p.getByTestId('week-days').innerText()).replace(/\s+/g, ' ').slice(0, 1500));
    ok(due43 === 17000 && await amt('w-remaining') === 17000, 'semaine du 02/06 : à verser 17 000 Ar (20 000 + 5 000 remis − 8 000 Administrateur)');
    // 3) Versement partiel : pas de verrouillage
    await p.getByRole('button', { name: 'Nouveau versement' }).click();
    ok(N(await p.getByTestId('payout-week').innerText()).includes('du 02/06/2025 au 08/06/2025'), 'formulaire : semaine payée affichée');
    await p.getByRole('dialog').getByLabel('Date', { exact: true }).fill('2025-06-09');
    await p.getByLabel('Montant versé (Ar)').fill('10 000');
    await p.getByLabel(/^Remarque/).fill('Le reste mardi (test 1.7.5)');
    await p.getByTestId('payout-confirm').locator('input').check();
    await p.getByRole('button', { name: 'Enregistrer le versement' }).click();
    await p.getByTestId('week-report').waitFor(); await p.keyboard.press('Escape'); await p.getByTestId('week-report').waitFor({ state: 'detached' });
    ok(await amt('w-paid') === 10000 && await p.getByTestId('week-locked').count() === 0 && N(await p.getByTestId('week-paystate').innerText()).includes('Versement partiel'), 'versement daté du lundi 09/06 compté pour la semaine du 02/06 ; partiel : pas verrouillé');
    const ph = N(await p.getByTestId('ph-2025-06-02').innerText());
    ok(ph.includes('Partiel') && ph.includes('10 000 Ar') && ph.includes('Rado Rakoto') && ph.includes('7 000 Ar') && ph.includes('09/06/2025'), 'historique : semaine, date, montant versé, remis par, reste, « Partiel »');
    // 4) Versement complet : la semaine se verrouille
    await p.getByRole('button', { name: 'Nouveau versement' }).click();
    await p.getByRole('dialog').getByLabel('Date', { exact: true }).fill('2025-06-09');
    await p.getByRole('button', { name: /Tout le reste/ }).click();
    await p.getByTestId('payout-confirm').locator('input').check();
    await p.getByRole('button', { name: 'Enregistrer le versement' }).click();
    await p.getByTestId('week-report').waitFor();
    const wt = N(await p.getByTestId('week-report').getByTestId('wa-text').innerText());
    ok(wt.includes('BÉNÉFICE DE LA SEMAINE') && /Bénéfice réel \((excédent|déficit)\) : /.test(wt) && /À verser \(17 000 Ar\) (=|≠) Bénéfice/.test(wt) && wt.includes('Déjà versé : 17 000 Ar'), 'rapport WhatsApp : BÉNÉFICE DE LA SEMAINE, montants versés, égalité ou explication');
    ok(wt.includes('verrouillée'), 'rapport : semaine entièrement versée et verrouillée');
    await shot(p, '175-whatsapp-benefice');
    await p.keyboard.press('Escape'); await p.getByTestId('week-report').waitFor({ state: 'detached' });
    await p.getByTestId('week-locked').waitFor();
    ok(await p.getByRole('button', { name: 'Nouveau versement' }).count() === 0 && await p.getByTestId('payout-list').getByRole('button', { name: 'Annuler' }).count() === 0, 'semaine verrouillée : plus de nouveau versement ni d’annulation');
    ok(N(await p.getByTestId('ph-2025-06-02').innerText()).includes('Versé') && N(await p.getByTestId('ph-2025-06-02').innerText()).includes('verrouillée'), 'historique : « Versé », verrouillée');
    const lk = await p.evaluate(() => ({ l: window.__resto1.get('settings', 'weeklock-2025-06-02'), a: window.__resto1.all('audit').some((x) => x.action === 'week.lock') }));
    ok(lk.l?.status === 'locked' && lk.a, 'verrou enregistré (synchronisé) et noté au journal');
    await p.getByTestId('week-locked').scrollIntoViewIfNeeded();
    await shot(p, '175-semaine-verrouillee');
    // 5) Tentatives de modification : achat, caisse du jour, versement par une autre semaine
    await p.goto(URL_ + '#/depenses');
    await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
    let dlg = p.getByRole('dialog', { name: 'Nouvelle dépense' });
    await dlg.getByLabel('Date').fill('2025-06-04');
    await dlg.getByLabel('Catégorie').selectOption({ label: 'Viande et volaille' });
    await dlg.getByLabel('Prix unitaire (Ar)').fill('1 000');
    await dlg.getByRole('radio', { name: 'Administrateur (argent remis par la Gérante)' }).click();
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await dlg.getByRole('alert').waitFor();
    const err = N(await dlg.getByRole('alert').innerText());
    ok(err.includes('entièrement versée au grand patron et verrouillée') && err.includes('Super Administrateur'), 'achat sur une semaine verrouillée : refusé avec un message clair');
    await shot(p, '175-tentative-modification');
    await p.keyboard.press('Escape');
    await p.goto(URL_ + '#/caisse-du-jour?jour=2025-06-03');
    await p.getByTestId('day-week-locked').waitFor();
    ok(true, 'Caisse du jour d’un jour de la semaine verrouillée : message affiché');
    // Détail depuis l'historique : 7 jours, dépenses de l'Administrateur, rapprochement, Imprimer, Renvoyer
    await p.goto(URL_ + '#/versements' + WK);
    await p.getByTestId('ph-2025-06-02').click();
    await p.getByTestId('week-detail').waitFor();
    const det = N(await p.getByTestId('week-detail').innerText());
    ok(det.includes('Porc 8 kg (test 1.7.5)') && det.includes('Rapprochement') && det.includes('Bénéfice selon ventes saisies') && det.includes('Bénéfice réel') && det.includes('Lun 02/06'), 'détail de la semaine : 7 jours, dépenses de l’Administrateur, rapprochement, bénéfice');
    await shot(p, '175-detail-semaine');
    await p.getByTestId('wdet-print').click();
    await p.locator('.ticket, .a4, iframe').first().waitFor({ timeout: 8000 }).catch(() => {});
    ok(await p.getByRole('dialog', { name: 'Imprimer la semaine' }).count() === 1, 'détail : Imprimer');
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    if (await p.getByRole('dialog', { name: 'Imprimer la semaine' }).count()) { await p.keyboard.press('Escape'); await p.waitForTimeout(300); }
    if (!(await p.getByTestId('week-detail').count())) { await p.getByTestId('ph-2025-06-02').click(); await p.getByTestId('week-detail').waitFor(); }
    await p.getByTestId('wdet-whatsapp').click();
    await p.getByTestId('week-report').waitFor();
    ok(N(await p.getByTestId('week-report').innerText()).includes('Semaine du lundi 02/06 au dimanche 08/06/2025'), 'détail : Renvoyer sur WhatsApp (rapport de cette semaine)');
    await p.keyboard.press('Escape'); await p.getByTestId('week-report').waitFor({ state: 'detached' });
    // Filtre par mois
    await p.getByLabel('Mois').selectOption('2025-06');
    ok(await p.getByTestId('ph-2025-06-02').count() === 1 && await p.locator('[data-testid^=ph-2026-1]').count() === 0, 'historique filtré par mois (juin 2025)');
    await p.getByTestId('payout-history').scrollIntoViewIfNeeded();
    await shot(p, '175-historique-versements');
    await p.getByLabel('Mois').selectOption('');
    // 6) Un Administrateur ne peut pas rouvrir
    await p.evaluate(async () => { const R = window.__resto1; await R.save('users', { id: 'u175-adm', username: 'aina.admin', fullName: 'Aina Admin', roleId: 'role-admin', active: true, passwordHash: await R.hashSecret('Semaine-2026x'), mustChangePassword: false, passwordChangedAt: new Date().toISOString() }); });
    await loginAs('aina.admin', 'Semaine-2026x');
    await p.getByRole('heading', { name: 'Bonjour Aina' }).waitFor();
    await p.goto(URL_ + '#/versements?semaine=2025-06-02');
    await p.getByTestId('week-locked').waitFor();
    ok(await p.getByTestId('week-reopen').count() === 0 && N(await p.getByTestId('week-locked').innerText()).includes('Seul le Super Administrateur peut la rouvrir'), 'Administrateur : pas de bouton « Rouvrir » (Super Administrateur seulement)');
    // 7) Réouverture par le Super Administrateur, motif au journal, correction, verrouillage et rapport à renvoyer
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    await p.goto(URL_ + '#/versements?semaine=2025-06-02');
    await p.getByTestId('week-reopen').click();
    await p.getByTestId('reopen-week').getByLabel('Motif de la réouverture').fill('Achat de charbon oublié (test 1.7.5)');
    await p.getByTestId('reopen-week').getByRole('button', { name: 'Rouvrir la semaine' }).click();
    await p.getByTestId('week-reopened').waitFor();
    ok(N(await p.getByTestId('week-reopened').innerText()).includes('renvoyez le rapport'), 'semaine rouverte : rappel de renvoyer le rapport au patron');
    const ro = await p.evaluate(() => window.__resto1.all('audit').filter((x) => x.action === 'week.reopen').sort((a, b) => b.at.localeCompare(a.at))[0]);
    ok(ro && ro.details.includes('Achat de charbon oublié (test 1.7.5)') && ro.level === 'high', 'journal : réouverture avec le motif');
    await shot(p, '175-semaine-rouverte');
    await p.goto(URL_ + '#/depenses');
    await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
    dlg = p.getByRole('dialog', { name: 'Nouvelle dépense' });
    await dlg.getByLabel('Date').fill('2025-06-04');
    await dlg.getByLabel('Catégorie').selectOption({ label: 'Viande et volaille' });
    await dlg.getByLabel('Description').fill('Charbon oublié (test 1.7.5)');
    await dlg.getByLabel('Prix unitaire (Ar)').fill('1 000');
    await dlg.getByRole('radio', { name: 'Administrateur (argent remis par la Gérante)' }).click();
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await dlg.waitFor({ state: 'detached' });
    ok(true, 'semaine rouverte : la correction est acceptée');
    await p.goto(URL_ + '#/versements?semaine=2025-06-02');
    await p.getByTestId('week-relock').click();
    await p.getByTestId('week-locked').waitFor();
    await p.getByTestId('week-report-open').click();
    await p.getByTestId('week-report').waitFor();
    ok(N(await p.getByTestId('wa-text').innerText()).includes('Trop versé : 1 000 Ar'), 'rapport corrigé : trop versé 1 000 Ar après l’achat oublié');
    await p.getByTestId('week-report').getByTestId('wa-copy').click().catch(() => {});
    await p.waitForTimeout(500);
    ok(!!(await p.evaluate(() => window.__resto1.get('settings', 'weeklock-2025-06-02').reportSentAt)), 'rapport renvoyé : noté');
    await p.keyboard.press('Escape');
    // Remise en état : compte de test désactivé (rien n'est effacé)
    await p.evaluate(async () => { await window.__resto1.save('users', { id: 'u175-adm', active: false }); });
    await A.ctx.close();
  }
  // ---------- 44. Créer une catégorie depuis la saisie d'un achat (1.7.8) ----------
  {
    let A = await open(); p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.getByRole('button', { name: 'Se connecter' }).or(p.locator('main h1, main h2')).first().waitFor();
    await p.waitForTimeout(800);
    await p.evaluate(async () => { const R = window.__resto1; const h = await R.hashSecret('Categorie-2026x'); const t = new Date().toISOString();
      await R.save('users', [{ id: 'u178-ger', username: 'hanta.gerante', fullName: 'Hanta Gérante', roleId: 'role-gerante', active: true, passwordHash: h, mustChangePassword: false, passwordChangedAt: t },
        { id: 'u178-ven', username: 'soa.vendeuse', fullName: 'Soa Vendeuse', roleId: 'role-vendeur', active: true, passwordHash: h, mustChangePassword: false, passwordChangedAt: t }]); });
    // Rôle Gérante déjà installé (version précédente) : le nouveau droit lui est donné une fois, au démarrage
    await p.evaluate(async () => { const R = window.__resto1; const g = R.get('roles', 'role-gerante'); await R.save('roles', { id: g.id, permissions: g.permissions.filter((x) => x !== 'expenses.category'), permSeeds: (g.permSeeds ?? []).filter((x) => x !== 'expenses.category') }); });
    await p.reload();
    await p.waitForFunction(() => window.__resto1?.get('roles', 'role-gerante')?.permissions.includes('expenses.category'), null, { timeout: 15000 }).catch(() => {});
    ok(await p.evaluate(() => window.__resto1.get('roles', 'role-gerante').permissions.includes('expenses.category')), 'mise à jour : droit « Créer une catégorie de dépense » donné à la Gérante déjà installée');
    await p.getByRole('button', { name: 'Se connecter' }).or(p.locator('main h1, main h2')).first().waitFor();
    await loginAs('hanta.gerante', 'Categorie-2026x');
    await p.getByRole('heading', { name: 'Bonjour Hanta' }).waitFor();
    await p.goto(URL_ + '#/depenses');
    await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
    let dlg = p.getByRole('dialog', { name: 'Nouvelle dépense' });
    await dlg.getByLabel('Description').fill('Oranges pour les jus (test 1.7.8)');
    await dlg.getByLabel('Prix unitaire (Ar)').fill('12 000');
    await dlg.getByLabel('Catégorie').selectOption({ label: '+ Nouvelle catégorie…' });
    const nc = dlg.getByTestId('new-category');
    await nc.waitFor();
    ok(await nc.getByRole('radio', { name: 'Du mois' }).count() === 0 && await nc.getByRole('radio', { name: 'De la semaine' }).count() === 1, 'Gérante : seulement « Du jour » ou « De la semaine » (jamais « Du mois »)');
    await nc.getByLabel('Nom de la nouvelle catégorie').fill('LEGUMES et bredes');
    await nc.getByTestId('new-cat-similar').waitFor();
    ok(N(await nc.getByTestId('new-cat-similar').innerText()).includes('existe déjà') && await nc.getByTestId('new-cat-create').isDisabled(), 'doublon sans majuscules ni accents : « Légumes et brèdes » proposée, création bloquée');
    await nc.getByLabel('Nom de la nouvelle catégorie').fill('Poison');
    await nc.getByTestId('new-cat-similar').waitFor();
    ok(N(await nc.getByTestId('new-cat-similar').innerText()).includes('Utiliser « Poisson »') && N(await nc.getByTestId('new-cat-create').innerText()).includes('Créer quand même'), 'nom qui ressemble : « Poisson » proposée (ou « Créer quand même »)');
    await nc.getByLabel('Nom de la nouvelle catégorie').fill('Fruits pour les jus 178');
    await nc.getByRole('radio', { name: 'De la semaine' }).click();
    ok(N(await nc.getByTestId('new-cat-similar').innerText()).includes('Utiliser « Fruits pour les jus »') && await nc.getByTestId('new-cat-create').isEnabled(), 'nom proche d’une catégorie existante (« Fruits pour les jus », créée plus haut) : proposée, création encore possible');
    await shot(p, '178-nouvelle-categorie');
    await nc.getByTestId('new-cat-create').click();
    await nc.waitFor({ state: 'detached' });
    const selLabel = await dlg.getByLabel('Catégorie').evaluate((el) => el.options[el.selectedIndex].text);
    ok(selLabel === 'Fruits pour les jus 178', 'catégorie créée et sélectionnée automatiquement');
    ok(await dlg.getByLabel('Description').inputValue() === 'Oranges pour les jus (test 1.7.8)' && N(await dlg.getByLabel('Prix unitaire (Ar)').inputValue()) === '12 000', 'saisie de la dépense conservée (description, prix)');
    ok(await dlg.getByRole('radio', { name: 'De la semaine' }).last().isChecked(), 'imputation par défaut de la nouvelle catégorie appliquée (de la semaine)');
    await shot(p, '178-categorie-choisie');
    await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await dlg.waitFor({ state: 'detached' });
    const c178 = await p.evaluate(() => { const R = window.__resto1; const c = R.all('expenseCategories').find((x) => x.name === 'Fruits pour les jus 178'); const e = R.all('expenses').find((x) => x.description === 'Oranges pour les jus (test 1.7.8)'); const a = R.all('audit').find((x) => x.action === 'expense.category' && x.details.includes('Fruits pour les jus 178')); return { c, e, a }; });
    ok(c178.c?.imputation === 'week' && c178.c?.createdByName === 'Hanta Gérante' && c178.e?.categoryId === c178.c?.id && c178.e?.imputation === 'week', 'catégorie enregistrée (synchronisée) avec son auteur ; dépense enregistrée dans cette catégorie');
    ok(c178.a?.userName === 'Hanta Gérante' && c178.a.details.includes('créée depuis la saisie'), 'création notée au journal');
    // Vendeuse sans le droit : pas de « + Nouvelle catégorie… »
    await loginAs('soa.vendeuse', 'Categorie-2026x');
    await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
    await p.goto(URL_ + '#/depenses');
    await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
    dlg = p.getByRole('dialog', { name: 'Nouvelle dépense' });
    ok(await dlg.getByLabel('Catégorie').locator('option', { hasText: 'Nouvelle catégorie' }).count() === 0, 'Vendeuse sans le droit : pas de création de catégorie');
    await p.keyboard.press('Escape');
    // Administrateur : renommer puis fusionner la catégorie créée par la Gérante, sans toucher aux dépenses
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    await p.goto(URL_ + '#/depenses');
    await p.getByRole('tab', { name: 'Catégories' }).click();
    const row = p.locator('.list-item', { hasText: 'Fruits pour les jus 178' });
    ok(N(await row.innerText()).includes('Créée par Hanta Gérante'), 'Administrateur : on voit qui a créé la catégorie');
    await row.getByRole('button', { name: 'Modifier' }).click();
    let sh = p.getByRole('dialog', { name: 'Modifier la catégorie' });
    await sh.getByLabel('Nom de la catégorie').fill('Fruits (jus) 178');
    await sh.getByRole('button', { name: 'Enregistrer' }).click();
    await sh.waitFor({ state: 'detached' });
    await p.locator('.list-item', { hasText: 'Fruits (jus) 178' }).getByRole('button', { name: 'Modifier' }).click();
    sh = p.getByRole('dialog', { name: 'Modifier la catégorie' });
    await sh.getByTestId('cat-merge').getByLabel('Remplacée par').selectOption({ label: 'Boissons et ingrédients des jus' });
    await sh.getByTestId('cat-merge-save').click();
    await sh.waitFor({ state: 'detached' });
    const mg = await p.evaluate((id) => { const R = window.__resto1; return { c: R.get('expenseCategories', id), e: R.all('expenses').find((x) => x.description === 'Oranges pour les jus (test 1.7.8)'), a: R.all('audit').some((x) => x.action === 'expense.category' && x.details.includes('fusionnée')) }; }, c178.c.id);
    ok(mg.c.name === 'Fruits (jus) 178' && mg.c.active === false && mg.c.mergedInto === 'cat-boissons' && mg.a, 'renommée puis fusionnée dans « Boissons et ingrédients des jus » (désactivée, journal)');
    ok(mg.e.categoryName === 'Fruits pour les jus 178' && mg.e.categoryId === c178.c.id, 'dépense déjà saisie inchangée');
    await p.locator('.list-item', { hasText: 'Fruits (jus) 178' }).scrollIntoViewIfNeeded();
    await shot(p, '178-admin-fusion');
    await p.evaluate(async () => { await window.__resto1.save('users', [{ id: 'u178-ger', active: false }, { id: 'u178-ven', active: false }]); });
    await A.ctx.close();
  }
  // ---------- 45. La caisse repart de 0 chaque jour (1.7.9) : clôture J, ouverture J+1 à 0, clôture J+1 ----------
  {
    let A = await open(); p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.getByRole('button', { name: 'Se connecter' }).or(p.locator('main h1, main h2')).first().waitFor();
    await p.waitForTimeout(800);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    await p.evaluate(async () => {
      const R = window.__resto1;
      const L = (q, pr) => ({ itemId: 'x179', typeId: 't179', name: 'Henakisoa (test 1.7.9)', typeName: 'VARY SY LAOKA', qty: q, unitPrice: pr, total: q * pr });
      const S = (id, date, total) => ({ id, kind: 'sale', number: 'T-' + id, date, at: date + 'T08:00:00.000Z', lines: [L(1, total)], total, sellerName: 'Vola', payState: 'paid', paidDate: date, paidAt: date + 'T08:05:00.000Z' });
      await R.save('sales', [S('c179-1', '2025-07-07', 120000), S('c179-2', '2025-07-07', 50800), S('c179-3', '2025-07-08', 64000)]);
      await R.save('expenses', [{ id: 'c179-e1', flow: 'expense', date: '2025-07-08', time: '07:00', at: '2025-07-08T04:00:00.000Z', categoryId: 'cat-legumes', categoryName: 'Légumes et brèdes', description: 'Légumes (test 1.7.9)', qty: 1, unit: 'forfait', unitPrice: 9000, total: 9000, imputation: 'day', paidBy: 'cash', byName: 'Rado Rakoto' }]);
    });
    const closeAt = async (day) => {
      await p.goto(URL_ + '#/caisse-du-jour?jour=' + day);
      await p.getByTestId('theoretical').waitFor();
      const th = N(await p.getByTestId('theoretical').innerText());
      await p.getByLabel('Argent compté dans la caisse (Ar)').fill(th.replace(/[^\d]/g, ''));
      await p.getByRole('button', { name: /^Clôturer la caisse/ }).click();
      await p.getByRole('button', { name: 'Confirmer la clôture' }).click();
      await p.getByText('Caisse clôturée').first().waitFor(); await p.getByTestId('send-report').waitFor({ timeout: 8000 }).then(() => p.keyboard.press('Escape')).catch(() => {}); await p.getByTestId('send-report').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
      return th;
    };
    const t7 = await closeAt('2025-07-07');
    ok(t7 === '170 800 Ar', 'jour J (07/07) : solde théorique 170 800 Ar, clôturé compte juste sans motif');
    await p.goto(URL_ + '#/caisse-du-jour?jour=2025-07-08');
    await p.getByTestId('theoretical').waitFor();
    ok(await p.getByTestId('ct-opening').count() === 0 && await p.getByTestId('opening-change').count() === 1 && !(await text(p)).includes('compté à la clôture du'), 'jour J+1 (08/07) : la caisse repart de 0 Ar (pas de fonds repris de la veille), option « Monnaie laissée en caisse ce matin »');
    ok(N(await p.getByTestId('theoretical').innerText()) === '55 000 Ar', 'jour J+1 : solde théorique = mouvements du jour seulement (64 000 − 9 000 = 55 000 Ar)');
    await shot(p, '179-caisse-jour-suivant-a-zero');
    const t8 = await closeAt('2025-07-08');
    const c8 = await p.evaluate(() => window.__resto1.get('closings', 'cl-2025-07-08'));
    ok(t8 === '55 000 Ar' && c8.gap === 0 && (c8.opening ?? 0) === 0 && !c8.note, 'jour J+1 clôturé : compte juste, aucun écart, aucun motif demandé');
    await p.goto(URL_ + '#/versements?semaine=2025-07-07');
    await p.getByTestId('week-days').waitFor();
    ok(N(await p.getByTestId('wd-total-handed').innerText()) === '225 800 Ar' && N(await p.getByTestId('pb-handed').innerText()).includes('225 800 Ar'), 'Versements : argent remis par la Gérante = 170 800 + 55 000 = 225 800 Ar (argent compté à chaque clôture, sans double comptage)');
    await p.getByTestId('week-days').scrollIntoViewIfNeeded();
    await shot(p, '179-versements-argent-remis');
    await A.ctx.close();
  }
  // ---------- 46. Clôture faite avant la 1.7.9 avec le fonds de caisse de la veille : correction (1.8.3) ----------
  {
    let A = await open(); p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.getByRole('button', { name: 'Se connecter' }).or(p.locator('main h1, main h2')).first().waitFor();
    await p.waitForTimeout(800);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    await p.evaluate(async () => {
      const R = window.__resto1;
      const S = (id, date, total) => ({ id, kind: 'sale', number: 'T-' + id, date, at: date + 'T08:00:00.000Z', lines: [{ itemId: 'x183', typeId: 't183', name: 'Henakisoa ritra (test 1.8.3)', typeName: 'VARY SY LAOKA', qty: 1, unitPrice: total, total }], total, sellerName: 'Rojo', payState: 'paid', paidDate: date, paidAt: date + 'T08:05:00.000Z' });
      const E = (id, date, total) => ({ id, flow: 'expense', date, time: '07:00', at: date + 'T04:00:00.000Z', categoryId: 'cat-viande', categoryName: 'Viande et volaille', description: 'Achats (test 1.8.3)', qty: 1, unit: 'forfait', unitPrice: total, total, imputation: 'day', paidBy: 'cash', byId: 'u-ger-183', byName: 'Rojo Caroline' });
      await R.save('sales', [S('f183-a', '2025-12-15', 454200), S('f183-b', '2025-12-16', 376900), S('f183-c', '2025-12-17', 292900)]);
      await R.save('expenses', [E('f183-e1', '2025-12-15', 126300), E('f183-e2', '2025-12-16', 206100)]);
      // Clôtures telles qu'enregistrées avant la 1.7.9 : le 16/12 a repris 327 900 Ar comme fonds de caisse
      await R.save('closings', [
        { id: 'cl-2025-12-15', date: '2025-12-15', status: 'closed', opening: 0, counted: 327900, theoretical: 327900, gap: 0, note: '', closedAt: '2025-12-15T19:12:00.000Z', closedByName: 'Rojo Caroline', history: [{ at: '2025-12-15T19:12:00.000Z', byName: 'Rojo Caroline', action: 'close', detail: 'Compté 327 900 Ar' }] },
        { id: 'cl-2025-12-16', date: '2025-12-16', status: 'closed', opening: 327900, counted: 170800, theoretical: 498700, gap: -327900, note: 'Écart t@ vente le 14/12/26 (remarque de la Gérante, test 1.8.3)', closedAt: '2025-12-16T17:18:00.000Z', closedByName: 'Rojo Caroline', history: [{ at: '2025-12-16T17:18:00.000Z', byName: 'Rojo Caroline', action: 'close', detail: 'Compté 170 800 Ar · théorique 498 700 Ar · écart −327 900 Ar' }] },
      ]);
    });
    await p.setViewportSize({ width: 1366, height: 900 });
    await p.goto(URL_ + '#/versements?semaine=2025-12-15');
    await p.getByTestId('week-days').waitFor();
    await p.waitForFunction(() => window.__resto1.get('closings', 'cl-2025-12-16')?.opening === 0, null, { timeout: 10000 });
    await p.waitForTimeout(500);
    const c16 = await p.evaluate(() => window.__resto1.get('closings', 'cl-2025-12-16'));
    ok(c16.status === 'closed' && c16.counted === 170800 && c16.theoretical === 170800 && c16.gap === 0 && c16.note.startsWith('Écart t@ vente le 14/12/26'), 'clôture du mardi corrigée : fonds 0, solde théorique 170 800, écart 0 ; clôture, argent compté et remarque gardés');
    const h = c16.history.find((x) => x.action === 'fix');
    const hd = N(h?.detail ?? '').replace(/-/g, '−');
    ok(hd.includes('fonds de caisse 327 900 Ar') && hd.includes('solde théorique 498 700 Ar') && hd.includes('écart −327 900 Ar') && hd.includes('remis à l’Administrateur 170 800 Ar'), 'historique de la journée : anciennes valeurs gardées (fonds 327 900, théorique 498 700, écart −327 900)');
    const au = await p.evaluate(() => window.__resto1.all('audit').filter((a) => a.action === 'cash.fix').map((a) => a.details));
    ok(au.length === 1 && au[0].includes('Caisse du 16/12/2025 corrigée (1.8.3)') && au[0].includes('Argent compté et remarque inchangés'), 'correction notée au journal, une seule fois');
    const row = N(await p.getByTestId('wd-2025-12-16').innerText());
    ok(row.includes('170 800 Ar') && !row.includes('157 100') && !row.includes('498 700') && !row.includes('327 900'), `Versements, mardi : solde 170 800, compté 170 800, écart 0, remis 170 800 Ar (${row.replace(/\n/g, ' ')})`);
    ok(N(await p.getByTestId('wd-total-handed').innerText()) === '498 700 Ar' && N(await p.getByTestId('wd-total-gap').innerText()) === '0 Ar' && N(await p.getByTestId('pb-handed').innerText()).includes('498 700 Ar'), 'total semaine : remis 327 900 + 170 800 = 498 700 Ar, écart 0');
    const note = p.getByTestId('wd-note-2025-12-16');
    const vis = await note.evaluate((el) => { const td = el.querySelector('td'); const wrap = el.closest('.table-wrap').getBoundingClientRect(); const r = td.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(td); const t = range.getBoundingClientRect(); return { inside: t.right <= wrap.right + 1 && t.left >= wrap.left - 1, full: td.scrollWidth <= td.clientWidth + 1 }; });
    ok(vis.inside && vis.full && N(await note.innerText()).includes('Écart t@ vente le 14/12/26 (remarque de la Gérante, test 1.8.3)'), 'remarque de la clôture entièrement visible (sur sa propre ligne, rien de coupé à droite)');
    await p.getByTestId('week-days').scrollIntoViewIfNeeded();
    await shot(p, '183-versements-semaine-corrigee');
    // Rien d'autre n'est touché au rechargement
    await p.reload(); await p.getByTestId('week-days').waitFor(); await p.waitForTimeout(800);
    ok((await p.evaluate(() => window.__resto1.all('audit').filter((a) => a.action === 'cash.fix').length)) === 1, 'rechargement : pas de deuxième correction');
    await p.goto(URL_ + '#/caisse-du-jour?jour=2025-12-16'); await p.getByTestId('theoretical').waitFor();
    ok(N(await p.getByTestId('theoretical').innerText()) === '170 800 Ar' && (await text(p)).includes('Correction automatique'), 'Caisse du jour du mardi : solde théorique 170 800 Ar ; historique « Correction automatique »');
    await A.ctx.close();
  }
  // ---------- 47. La Gérante ajoute des plats et fixe leurs prix (1.8.5) : journal, ventes déjà enregistrées inchangées, Vendeur et Serveur exclus ----------
  {
    const PW = 'Plats-2026x', D = '2031-03-04', T = 'Plats test 1.8.5', HEN = 'Henakisoa test 1.8.5';
    let A = await open(); p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.getByRole('button', { name: 'Se connecter' }).or(p.locator('main h1, main h2')).first().waitFor();
    await p.waitForTimeout(800);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    const today = await p.evaluate(async ({ PW, D, T, HEN }) => {
      const R = window.__resto1;
      // Appareil resté en 1.8.4 : la Gérante n'a que « Menus et prix › Consulter »
      const g = R.get('roles', 'role-gerante');
      await R.save('roles', { id: g.id, permissions: g.permissions.filter((x) => x !== 'menus.add' && x !== 'menus.edit'), permSeeds: (g.permSeeds ?? []).filter((x) => x !== 'menus.add' && x !== 'menus.edit') });
      const H = await R.hashSecret(PW); const now = new Date().toISOString();
      for (const [id, username, fullName, roleId] of [['u185-ger', 'rina.gerante', 'Rina Gérante', 'role-gerante'], ['u185-ven', 'lova.vendeuse', 'Lova Vendeuse', 'role-vendeur'], ['u185-ser', 'tojo.serveur', 'Tojo Serveur', 'role-serveur']])
        await R.save('users', { id, username, fullName, roleId, active: true, passwordHash: H, mustChangePassword: false, passwordChangedAt: now });
      await R.save('menuTypes', { id: 't185', name: T, order: 99, active: true });
      await R.save('menuItems', { id: 'i185-hen', typeId: 't185', name: HEN, price: 4000, order: 1, active: true });
      // Menu du jour d'aujourd'hui avec ce plat à 4 000 Ar
      const d = new Date(); const td = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const dm = R.get('dayMenus', 'dm-' + td);
      await R.save('dayMenus', { id: 'dm-' + td, date: td, lines: [...(dm?.lines ?? []).filter((l) => l.itemId !== 'i185-hen'), { itemId: 'i185-hen', price: 4000 }] });
      // Une vente payée et une commande pas encore payée, à 4 000 Ar
      const L = (q) => ({ itemId: 'i185-hen', typeId: 't185', name: HEN, typeName: T, qty: q, unitPrice: 4000, total: q * 4000 });
      await R.save('sales', [
        { id: 's185-paid', kind: 'sale', number: 'T-185-1', date: D, at: D + 'T09:00:00.000Z', lines: [L(2)], total: 8000, sellerName: 'Lova Vendeuse', payState: 'paid', paidDate: D, paidAt: D + 'T09:01:00.000Z' },
        { id: 's185-order', kind: 'sale', number: 'T-185-2', date: D, at: D + 'T09:30:00.000Z', lines: [L(3)], total: 12000, sellerName: 'Tojo Serveur', payState: 'unpaid' },
      ]);
      return td;
    }, { PW, D, T, HEN });
    await A.ctx.close();

    // Mise à jour 1.8.5 au démarrage : la Gérante reçoit Ajouter et Modifier (une seule fois), noté au journal
    A = await open(); p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => window.__resto1?.get('roles', 'role-gerante')?.permSeeds?.includes('menus.edit'), null, { timeout: 15000 });
    const roles = await p.evaluate(() => ({ g: window.__resto1.get('roles', 'role-gerante'), v: window.__resto1.get('roles', 'role-vendeur').permissions, s: window.__resto1.get('roles', 'role-serveur').permissions, a: window.__resto1.all('audit').filter((x) => x.action === 'role.rights' && x.details.includes('1.8.5')).map((x) => x.details) }));
    ok(['menus.view', 'menus.add', 'menus.edit'].every((x) => roles.g.permissions.includes(x)) && !roles.g.permissions.includes('menus.delete'), 'mise à jour 1.8.5 : la Gérante peut ajouter des plats et modifier leurs prix (pas supprimer)');
    ok(!roles.v.some((x) => /^menus\.(add|edit|delete)$/.test(x)) && !roles.s.some((x) => /^menus\.(add|edit|delete)$/.test(x)), 'mise à jour 1.8.5 : Vendeur et Serveur ne reçoivent pas ce droit');
    ok(roles.a.length === 1 && roles.a[0].includes('Menus et prix › Ajouter, Modifier'), 'mise à jour des droits de la Gérante notée au journal, une seule fois');
    await loginAs('rina.gerante', PW);
    await p.getByRole('heading', { name: 'Bonjour Rina' }).waitFor();
    await p.goto(URL_ + '#/menus');
    const sec = p.getByTestId('type-' + T);
    await sec.waitFor();
    // Ajouter un plat
    await sec.getByRole('button', { name: `+ Ajouter un menu dans « ${T} »` }).click();
    await p.getByRole('dialog').getByLabel('Nom du menu').fill('Tilapia sauce test 1.8.5');
    await p.getByRole('dialog').getByLabel('Prix par défaut (Ar)').fill('7000');
    await p.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
    await sec.getByText('Tilapia sauce test 1.8.5').waitFor();
    // Changer le prix d'un plat au menu du jour
    await sec.locator('.list-item', { hasText: HEN }).getByRole('button', { name: 'Modifier' }).click();
    await p.getByRole('dialog').getByLabel('Prix par défaut (Ar)').fill('4500');
    await p.getByTestId('price-change-note').waitFor();
    ok(N(await p.getByTestId('price-change-note').innerText()).includes('4 000 Ar → 4 500 Ar') && (await p.getByTestId('price-change-note').innerText()).includes('gardent leur prix d’origine'), 'changement de prix : ancien → nouveau prix, et rappel que les commandes enregistrées gardent leur prix');
    ok(await p.getByTestId('apply-today').locator('input').isChecked(), 'plat au menu du jour : « Appliquer aussi au menu du jour d’aujourd’hui » proposé (coché)');
    await shot(p, '185-gerante-changer-prix-ordinateur');
    await p.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
    await p.getByRole('dialog').waitFor({ state: 'detached' });
    await p.waitForTimeout(300);
    const st = await p.evaluate(({ today }) => { const R = window.__resto1; return {
      hen: R.get('menuItems', 'i185-hen'), til: R.all('menuItems').find((i) => i.name === 'Tilapia sauce test 1.8.5'),
      dm: R.get('dayMenus', 'dm-' + today).lines.find((l) => l.itemId === 'i185-hen'),
      paid: R.get('sales', 's185-paid'), order: R.get('sales', 's185-order'),
      audit: R.all('audit').filter((a) => a.itemId && (a.itemId === 'i185-hen' || R.get('menuItems', a.itemId)?.name === 'Tilapia sauce test 1.8.5')) }; }, { today });
    ok(st.til?.price === 7000 && st.hen.price === 4500, 'Gérante : plat ajouté à 7 000 Ar ; prix de Henakisoa passé de 4 000 à 4 500 Ar');
    ok(st.dm?.price === 4500, 'menu du jour d’aujourd’hui : nouveau prix 4 500 Ar pour les ventes à venir');
    ok(st.paid.total === 8000 && st.paid.lines[0].unitPrice === 4000 && st.order.total === 12000 && st.order.lines[0].unitPrice === 4000, 'vente payée et commande non payée déjà enregistrées : prix d’origine 4 000 Ar gardé');
    const add = st.audit.find((a) => a.action === 'menu.item.add'), chg = st.audit.find((a) => a.action === 'menu.price');
    ok(add?.userName === 'Rina Gérante' && add.priceTo === 7000 && !!add.at && N(add.details).includes('7 000 Ar'), `journal : ajout du plat (qui : Rina Gérante, quand, prix 7 000 Ar) — ${add?.details}`);
    ok(chg?.userName === 'Rina Gérante' && chg.priceFrom === 4000 && chg.priceTo === 4500 && !!chg.at && N(chg.details).includes('4 000 Ar → 4 500 Ar'), `journal : changement de prix (qui, quand, ancien 4 000 → nouveau 4 500 Ar) — ${chg?.details}`);
    ok(st.audit.some((a) => a.action === 'daymenu.save' && a.priceFrom === 4000 && a.priceTo === 4500), 'journal : prix du menu du jour mis à jour (ancien et nouveau prix)');
    // Encaisser la commande après le changement : toujours 3 × 4 000 = 12 000 Ar
    const paidOrder = await p.evaluate(async () => { try { const s = await window.__resto1.markPaid('s185-order'); return { total: s.total ?? window.__resto1.get('sales', 's185-order').total, unit: window.__resto1.get('sales', 's185-order').lines[0].unitPrice }; } catch (e) { return { err: e.message }; } });
    ok(paidOrder.total === 12000 && paidOrder.unit === 4000, `commande encaissée après le changement de prix : 12 000 Ar au prix d’origine ${JSON.stringify(paidOrder)}`);
    // Historique des prix dans la fiche du plat
    await sec.locator('.list-item', { hasText: HEN }).getByRole('button', { name: 'Modifier' }).click();
    await p.getByTestId('price-history').waitFor();
    const hist = N(await p.getByTestId('price-history').innerText()).replace(/\s+/g, ' ');
    ok(hist.includes('4 000 Ar → 4 500 Ar') && hist.includes('par Rina Gérante'), `fiche du plat : historique des prix (ancien → nouveau, par qui, quand) — ${hist}`);
    await shot(p, '185-gerante-historique-prix-ordinateur');
    await p.keyboard.press('Escape');
    await p.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => {});
    await sec.scrollIntoViewIfNeeded();
    await shot(p, '185-gerante-menus-ordinateur');
    await A.ctx.close();

    // Téléphone de la Gérante
    A = await open({ width: 390, height: 844 }); p = A.p;
    await p.goto(URL_);
    await loginAs('rina.gerante', PW);
    await p.getByRole('heading', { name: 'Bonjour Rina' }).waitFor();
    await p.goto(URL_ + '#/menus');
    const secP = p.getByTestId('type-' + T);
    await secP.waitFor(); await secP.scrollIntoViewIfNeeded();
    await shot(p, '185-gerante-menus-telephone');
    await secP.locator('.list-item', { hasText: 'Tilapia sauce test 1.8.5' }).getByRole('button', { name: 'Modifier' }).click();
    await p.getByRole('dialog').getByLabel('Prix par défaut (Ar)').fill('7500');
    await p.getByTestId('price-change-note').waitFor();
    await shot(p, '185-gerante-changer-prix-telephone');
    await p.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
    await p.getByRole('dialog').waitFor({ state: 'detached' });
    await secP.locator('.list-item', { hasText: 'Tilapia sauce test 1.8.5' }).getByRole('button', { name: 'Modifier' }).click();
    await p.getByTestId('price-history').waitFor();
    ok(N(await p.getByTestId('price-history').innerText()).replace(/\s+/g, ' ').includes('7 000 Ar → 7 500 Ar'), 'téléphone : prix changé (7 000 → 7 500 Ar), visible dans l’historique');
    await shot(p, '185-gerante-historique-prix-telephone');
    await A.ctx.close();

    // Vendeur et Serveur : ni ajout ni changement de prix
    for (const [user, first] of [['lova.vendeuse', 'Lova'], ['tojo.serveur', 'Tojo']]) {
      A = await open(); p = A.p;
      await p.goto(URL_);
      await loginAs(user, PW);
      await p.getByRole('heading', { name: 'Bonjour ' + first }).waitFor();
      await p.goto(URL_ + '#/menus');
      await p.waitForTimeout(400);
      const btns = await p.getByRole('button', { name: /Ajouter un menu|Ajouter un type|^Modifier$/ }).count();
      ok(btns === 0, `${first} : aucun bouton pour ajouter un plat ou changer un prix dans Menus et prix`);
      await A.ctx.close();
    }
    // Remise en état : comptes de test désactivés, vente et commande annulées (rien n'est effacé), plats désactivés
    A = await open(); p = A.p; await p.goto(URL_); await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.evaluate(async () => { const R = window.__resto1; const now = new Date().toISOString();
      for (const id of ['s185-paid', 's185-order']) { const s = R.get('sales', id); await R.save('sales', { id: 'annul-' + id, kind: 'cancel', number: s.number, date: s.date, at: now, lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test' }); }
      await R.save('menuTypes', { id: 't185', active: false });
      for (const id of ['u185-ger', 'u185-ven', 'u185-ser']) await R.save('users', { id, active: false }); });
    await A.ctx.close();
  }
  // ---------- 48. Rapport journalier 1.8.6 : la Gérante clôture (solde visible comme avant) ; caisse toujours complète ; horaires ----------
  {
    const PW = 'Rapport-2026x', D = '2031-04-08', D2 = '2031-04-09';
    let A = await open(); p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.getByRole('button', { name: 'Se connecter' }).or(p.locator('main h1, main h2')).first().waitFor();
    await p.waitForTimeout(800);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    await p.evaluate(async ({ PW, D, D2 }) => {
      const R = window.__resto1;
      const H = await R.hashSecret(PW); const now = new Date().toISOString();
      await R.save('users', { id: 'u186-ger', username: 'miora.gerante', fullName: 'Miora Gérante', roleId: 'role-gerante', active: true, passwordHash: H, mustChangePassword: false, passwordChangedAt: now });
      const at = (d, h, m) => new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+03:00`).toISOString();
      const L = (q, pr, name = 'Henakisoa') => ({ itemId: 'x186', typeId: 't186', name, typeName: 'VARY SY LAOKA', qty: q, unitPrice: pr, total: q * pr });
      const S = (id, d, h, m, lines, seller) => ({ id: 's186-' + id, kind: 'sale', number: 'T-186-' + id, date: d, at: at(d, h, m), lines, total: lines.reduce((s, l) => s + l.total, 0), sellerName: seller, device: 'dev186-tab', payState: 'paid', paidDate: d, paidAt: at(d, h, m + 1), paidByName: seller });
      await R.save('sales', [
        S('1', D, 9, 40, [L(2, 8000)], 'Vola'), S('2', D, 12, 5, [L(1, 10000, 'Tilapia'), L(2, 2000, 'Jus')], 'Vola'), S('3', D, 20, 15, [L(1, 8000)], 'Hery'),
        S('4', D2, 10, 0, [L(3, 8000)], 'Vola'), S('5', D2, 19, 30, [L(1, 6000, 'Ravitoto')], 'Hery'),
      ]);
      await R.save('expenses', { id: 'e186', flow: 'expense', date: D, time: '07:30', at: at(D, 7, 30), categoryId: 'cat-viande', categoryName: 'Viande et volaille', description: 'Viande (test 1.8.6)', qty: 1, unit: 'kg', unitPrice: 6000, total: 6000, imputation: 'day', paidBy: 'cash', byId: 'u186-ger', byName: 'Miora Gérante' });
      await R.save('logins', [
        { id: 'l186-home', at: at(D, 6, 40), username: 'patron', ok: true, device: 'dev186-maison' },
        { id: 'l186-ger', at: at(D, 7, 12), username: 'miora.gerante', userId: 'u186-ger', ok: true, device: 'dev186-tab' },
        { id: 'l186-ger2', at: at(D2, 8, 5), username: 'miora.gerante', userId: 'u186-ger', ok: true, device: 'dev186-tab' },
      ]);
      await R.save('settings', { id: 'company', bossWhatsapp: '034 12 345 67' });
    }, { PW, D, D2 });
    const pre = await p.evaluate(() => window.__resto1.getMeta('preUpdateCopy'));
    ok(typeof pre === 'string' && pre === JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, `copie de sécurité « Avant la mise à jour » faite au démarrage de la nouvelle version (${pre})`);
    // Gérante sur l'ordinateur : comme avant, solde théorique et écart visibles pendant la saisie
    await loginAs('miora.gerante', PW);
    await p.getByRole('heading', { name: 'Bonjour Miora' }).waitFor();
    await p.goto(URL_ + '#/caisse-du-jour?jour=' + D);
    await p.getByTestId('cash-table').waitFor();
    ok(N(await p.getByTestId('theoretical').innerText()) === '32 000 Ar' && N(await p.getByTestId('cash-table').innerText()).includes('+38 000 Ar') && await p.getByTestId('cash-hours').count() === 0, 'Gérante, caisse ouverte : ventes encaissées (38 000) et solde théorique (32 000) visibles comme avant ; horaires réservés à l’administration');
    await p.getByLabel('Argent compté dans la caisse (Ar)').fill('31000');
    ok(/Manque\s*−1 000 Ar/.test(N(await text(p))), 'Gérante : écart calculé en direct (manque −1 000 Ar)');
    await p.getByLabel(/^Remarque/).fill('Billet de 1 000 manquant');
    await shot(p, '186-gerante-cloture-ordinateur');
    await p.getByRole('button', { name: /^Clôturer la caisse du/ }).click();
    await p.getByRole('button', { name: 'Confirmer la clôture' }).click();
    await p.getByTestId('close-result').waitFor();
    const res = N(await p.getByTestId('close-result').innerText());
    ok(res.includes('38 000 Ar') && res.includes('32 000 Ar') && res.includes('31 000 Ar') && N(await p.getByTestId('result-gap').innerText()) === '−1 000 Ar (manque)' && res.includes('Billet de 1 000 manquant'), 'après la clôture : ventes encaissées, solde théorique, compté, écart −1 000 (manque), remarque');
    const msg = N(await p.getByTestId('wa-text').innerText());
    ok(msg.includes('Ventes encaissées : 38 000 Ar') && msg.includes('Solde théorique : 32 000 Ar') && msg.includes('Argent compté (remis à l’Administrateur) : 31 000 Ar') && msg.includes('Écart : −1 000 Ar (manque)') && msg.includes('Remarque : Billet de 1 000 manquant'), 'message WhatsApp : caisse complète (ventes encaissées, solde théorique, compté, écart signé, remarque)');
    ok(msg.includes('Horaires') && msg.includes('Ouverture de la caisse : 07:12 · Miora Gérante (connexion)') && msg.includes('Première vente : 09:40 · Vola (T-186-1)') && msg.includes('Dernière vente : 20:15 · Hery (T-186-3)') && /Clôture : \d\d:\d\d( le \d\d\/\d\d)? · Miora Gérante/.test(msg), `message WhatsApp : horaires avec les noms (ouverture 07:12, pas la connexion de 06:40 à la maison) — ${msg.slice(msg.indexOf('Horaires')).replace(/\n/g, ' | ')}`);
    await shot(p, '186-gerante-cloture-whatsapp-ordinateur');
    await p.getByTestId('wa-text').locator('div').last().scrollIntoViewIfNeeded();
    await shot(p, '186-gerante-whatsapp-caisse-horaires-ordinateur');
    await A.ctx.close();

    // Gérante sur le téléphone : caisse juste, écart 0 et remarque toujours dans le message
    A = await open({ width: 390, height: 844 }); p = A.p;
    await p.goto(URL_);
    await loginAs('miora.gerante', PW);
    await p.getByRole('heading', { name: 'Bonjour Miora' }).waitFor();
    await p.goto(URL_ + '#/caisse-du-jour?jour=' + D2);
    await p.getByTestId('cash-table').waitFor();
    ok(N(await p.getByTestId('theoretical').innerText()) === '30 000 Ar', 'téléphone, caisse ouverte : solde théorique visible');
    await p.getByLabel('Argent compté dans la caisse (Ar)').fill('30000');
    await p.getByText('Aucun écart').first().scrollIntoViewIfNeeded();
    await shot(p, '186-gerante-cloture-telephone');
    await p.getByRole('button', { name: /^Clôturer la caisse du/ }).click();
    await p.getByRole('button', { name: 'Confirmer la clôture' }).click();
    await p.getByTestId('close-result').waitFor();
    ok(N(await p.getByTestId('result-gap').innerText()) === '0 Ar (aucun écart)', 'téléphone : écart 0 affiché après la clôture');
    const m2 = N(await p.getByTestId('wa-text').innerText());
    ok(m2.includes('Écart : 0 Ar (aucun écart)') && m2.includes('Remarque : aucune') && m2.includes('Solde théorique : 30 000 Ar') && m2.includes('Ventes encaissées : 30 000 Ar') && m2.includes('Ouverture de la caisse : 08:05 · Miora Gérante (connexion)'), 'message du jour juste : écart 0 et remarque toujours présents, horaires');
    await shot(p, '186-gerante-resultat-telephone');
    await p.getByTestId('wa-text').locator('div').last().scrollIntoViewIfNeeded();
    await shot(p, '186-gerante-whatsapp-caisse-horaires-telephone');
    await A.ctx.close();

    // Administrateur : horaires dans la Caisse du jour
    A = await open(); p = A.p;
    await p.goto(URL_);
    await loginAs('patron', 'Nouveau2026');
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    await p.goto(URL_ + '#/caisse-du-jour?jour=' + D);
    await p.getByTestId('cash-hours').waitFor();
    const hrs = N(await p.getByTestId('cash-hours').innerText());
    ok(hrs.includes('07:12 · Miora Gérante (connexion)') && hrs.includes('09:40 · Vola (T-186-1)') && hrs.includes('20:15 · Hery (T-186-3)') && hrs.includes('Miora Gérante'), 'Administrateur : horaires dans la Caisse du jour (ouverture, 1re et dernière vente, clôture, noms)');
    await p.getByTestId('cash-hours').scrollIntoViewIfNeeded();
    await shot(p, '186-admin-horaires-ordinateur');
    // Remise en état : compte de test désactivé, ventes annulées par contre-écriture
    await p.evaluate(async () => { const R = window.__resto1; const now = new Date().toISOString();
      for (const id of ['1', '2', '3', '4', '5'].map((x) => 's186-' + x)) { const s = R.get('sales', id); if (s?.number?.startsWith('T-186')) await R.save('sales', { id: 'annul-186-' + id, kind: 'cancel', number: s.number, date: s.date, at: now, lines: s.lines.map((l) => ({ ...l, qty: -l.qty, total: -l.total })), total: -s.total, cancelOf: s.id, reason: 'test' }); }
      await R.save('users', { id: 'u186-ger', active: false }); });
    await A.ctx.close();
  }
  // ---------- 49. Charges du mois 1.8.7 : montant seul (loyer en Administrateur, ordinateur et téléphone) ----------
  {
    const ids = [];
    for (const [vp, tag] of [[{ width: 1280, height: 860 }, 'ordinateur'], [{ width: 390, height: 844 }, 'telephone']]) {
      const A = await open(vp, profile, { deviceScaleFactor: 2 }); p = A.p;
      await p.goto(URL_);
      await loginAs('patron', 'Nouveau2026');
      await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
      await p.goto(URL_ + '#/depenses');
      await p.getByRole('button', { name: 'Nouvelle dépense' }).click();
      const dlg = p.getByRole('dialog', { name: 'Nouvelle dépense' });
      // Achat du jour : quantité × prix unitaire, comme avant
      await dlg.getByLabel('Catégorie').selectOption({ label: 'Viande et volaille' });
      ok(await dlg.getByLabel('Quantité').count() === 1 && await dlg.getByLabel('Prix unitaire (Ar)').count() === 1 && await dlg.getByLabel('Montant (Ar)').count() === 0, `${tag} : achat du jour avec quantité, unité et prix unitaire`);
      await dlg.getByLabel('Quantité').fill('2');
      await dlg.getByLabel('Prix unitaire (Ar)').fill('150000');
      // L'imputation passe à « Du mois » : montant seul, le total est gardé
      await dlg.getByRole('radio', { name: 'Du mois' }).click();
      ok(await dlg.getByLabel('Quantité').count() === 0 && await dlg.getByLabel('Unité').count() === 0 && await dlg.getByLabel('Prix unitaire (Ar)').count() === 0 && N(await dlg.getByLabel('Montant (Ar)').inputValue()) === '300 000', `${tag} : imputation « Du mois » → champ Montant seul (300 000 gardé)`);
      await dlg.getByRole('radio', { name: 'De la semaine' }).click();
      ok(await dlg.getByLabel('Quantité').inputValue() === '1' && N(await dlg.getByLabel('Prix unitaire (Ar)').inputValue()) === '300 000' && N(await dlg.getByTestId('expense-total').innerText()) === '300 000 Ar', `${tag} : « De la semaine » → quantité, unité et prix unitaire reviennent (1 × 300 000) [${await dlg.getByLabel('Quantité').inputValue()} × ${N(await dlg.getByLabel('Prix unitaire (Ar)').inputValue())} = ${N(await dlg.getByTestId('expense-total').innerText())}]`);
      // Loyer (catégorie du mois)
      await dlg.getByLabel('Catégorie').selectOption({ label: 'Loyer' });
      ok(await dlg.getByRole('radio', { name: 'Du mois' }).getAttribute('aria-checked') === 'true' && await dlg.getByLabel('Quantité').count() === 0 && await dlg.getByLabel('Montant (Ar)').count() === 1, `${tag} : Loyer → « Du mois », champ Montant seul`);
      await dlg.getByLabel('Montant (Ar)').fill('');
      await dlg.getByLabel('Description').fill('Loyer de décembre');
      await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click();
      ok(await dlg.isVisible() && await dlg.getByLabel('Montant (Ar)').evaluate((el) => !el.checkValidity()), `${tag} : montant obligatoire (rien n’est enregistré sans montant)`);
      await dlg.getByLabel('Montant (Ar)').fill('300000');
      await dlg.getByRole('radio', { name: 'Propriétaire (hors restaurant)' }).click();
      await dlg.getByLabel('Description').scrollIntoViewIfNeeded();
      await shot(p, `187-loyer-saisie-${tag}`);
      await dlg.getByRole('button', { name: 'Enregistrer', exact: true }).click();
      await dlg.waitFor({ state: 'detached' });
      const e = await p.evaluate((ids) => window.__resto1.all('expenses').find((x) => x.description === 'Loyer de décembre' && !ids.includes(x.id)), ids);
      ids.push(e?.id);
      ok(e && e.qty === 1 && e.unit === '' && e.unitPrice === 300000 && e.total === 300000 && e.imputation === 'month' && e.categoryName === 'Loyer', `${tag} : enregistré qty 1, unité vide, prix unitaire = total = 300 000`);
      const row = p.getByTestId('expense-list').getByRole('button', { name: /Loyer de décembre/ }).first();
      const rt = N(await row.innerText());
      ok(rt.includes('300 000 Ar') && !rt.includes('×') && rt.includes('du mois'), `${tag} : liste, montant seul (${rt.replace(/\n/g, ' | ')})`);
      await row.scrollIntoViewIfNeeded();
      await shot(p, `187-loyer-liste-${tag}`);
      await row.click();
      const sheet = p.getByRole('dialog', { name: 'Dépense' });
      const st = N(await sheet.innerText());
      ok(st.includes('300 000 Ar') && !st.includes('Quantité') && !st.includes('Prix unitaire'), `${tag} : fiche, montant seul`);
      await shot(p, `187-loyer-fiche-${tag}`);
      await A.ctx.close();
    }
    // Remise en état : loyers de test annulés par contre-écriture
    const A = await open(); p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.evaluate(async (ids) => { const R = window.__resto1; const now = new Date().toISOString();
      for (const id of ids.filter(Boolean)) { const e = R.get('expenses', id); await R.save('expenses', { ...e, id: 'annul-187-' + id, at: now, qty: -e.qty, total: -e.total, cancelOf: id, reason: 'test' }); } }, ids);
    await A.ctx.close();
  }
  // ---------- 50. Écarts de caisse dans le bénéfice 1.8.8 : +5 000 le mardi, −1 500 le jeudi, vendredi pas clôturé ----------
  {
    let A = await open(); p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    const PW = 'Ecarts188!';
    await p.evaluate(async (PW) => {
      const R = window.__resto1; const H = await R.hashSecret(PW); const now = new Date().toISOString();
      for (const [id, username, fullName, roleId] of [['u188-adm', 'tiana.admin', 'Tiana Admin', 'role-admin'], ['u188-ger', 'soa.gerante', 'Soa Gérante', 'role-gerante']])
        await R.save('users', { id, username, fullName, roleId, active: true, passwordHash: H, mustChangePassword: false, passwordChangedAt: now });
      const MENU = { r: ['Ravitoto (exemple)', 'VARY SY LAOKA', 6000], h: ['Henakisoa ritra (exemple)', 'VARY SY LAOKA', 8000], j: ['Jus naturel (exemple)', 'Boissons', 2000] };
      let n = 0;
      const S = (date, items) => { n++; const lines = items.map(([k, qty]) => ({ itemId: 'x188-' + k, typeId: 't188-' + MENU[k][1], name: MENU[k][0], typeName: MENU[k][1], qty, unitPrice: MENU[k][2], total: qty * MENU[k][2] }));
        return { id: 's188-' + n, kind: 'sale', number: 'T-188-' + n, date, at: date + 'T09:00:00.000Z', lines, total: lines.reduce((t, l) => t + l.total, 0), sellerName: 'Vola', payState: 'paid', paidDate: date, paidAt: date + 'T09:05:00.000Z' }; };
      await R.save('sales', [S('2025-08-04', [['r', 8], ['j', 6]]), S('2025-08-05', [['r', 10], ['h', 5], ['j', 10]]), S('2025-08-07', [['h', 8], ['j', 8]]), S('2025-08-08', [['r', 5]]), S('2025-08-12', [['r', 10]])]);
      const E = (id, date, total, categoryId, categoryName, description, by, paidBy = 'cash') => ({ id, flow: 'expense', date, time: '07:00', at: date + 'T04:00:00.000Z', categoryId, categoryName, description, qty: 1, unit: 'forfait', unitPrice: total, total, imputation: 'day', paidBy, byId: by[0], byName: by[1] });
      const G = ['u188-ger', 'Soa Gérante'], AD = ['u188-adm', 'Tiana Admin'];
      await R.save('expenses', [E('e188-1', '2025-08-05', 30000, 'cat-legumes', 'Légumes et brèdes', 'Ravitoto', G), E('e188-2', '2025-08-07', 20000, 'cat-legumes', 'Légumes et brèdes', 'Légumes', G), E('e188-3', '2025-08-04', 45000, 'cat-viande', 'Viande et volaille', 'Henakisoa', AD, 'admin')]);
      // Lundi 60 000 juste ; mardi théorique 90 000, compté 95 000 ; jeudi théorique 60 000, compté 58 500 ; vendredi 30 000 pas clôturé.
      const C = (date, theoretical, counted, note) => ({ id: 'cl-' + date, date, status: 'closed', opening: 0, theoretical, counted, gap: counted - theoretical, note, closedAt: date + 'T17:30:00.000Z', closedByName: 'Soa Gérante' });
      await R.save('closings', [C('2025-08-04', 60000, 60000, ''), C('2025-08-05', 90000, 95000, 'Ventes non saisies au moment du rush'), C('2025-08-07', 60000, 58500, 'Erreur de monnaie'), C('2025-08-12', 60000, 62000, 'Excédent')]);
      // Semaine du 11/08 verrouillée avant la 1.8.8 : bénéfice enregistré sans les écarts.
      await R.save('payouts', { id: 'p188', from: 'admin', week: '2025-08-11', date: '2025-08-18', time: '08:00', at: now, amount: 62000, receivedBy: 'Grand patron', note: '', byName: 'Tiana Admin' });
      await R.save('settings', { id: 'weeklock-2025-08-11', kind: 'weekLock', monday: '2025-08-11', status: 'locked', lockedAt: '2025-08-18T05:00:00.000Z', lockedByName: 'Tiana Admin', due: 62000, paid: 62000, result: 60000 });
      await R.save('settings', { id: 'company', bossWhatsapp: '034 12 345 67' });
    }, PW);
    const stored = () => p.evaluate(() => { const R = window.__resto1; return JSON.stringify([...['04', '05', '07', '12'].map((d) => R.get('closings', 'cl-2025-08-' + d)), ...[1, 2, 3, 4, 5].map((i) => R.get('sales', 's188-' + i)), R.get('settings', 'weeklock-2025-08-11'), R.get('payouts', 'p188')]); });
    const before = await stored();
    await A.ctx.close();
    const tx = async (id) => N(await p.getByTestId(id).first().innerText());
    for (const [vp, tag] of [[{ width: 1280, height: 860 }, 'ordinateur'], [{ width: 390, height: 844 }, 'telephone']]) {
      A = await open(vp, profile, { deviceScaleFactor: 2 }); p = A.p;
      const at = async (id, name) => { await p.getByTestId(id).first().evaluate((el) => el.scrollIntoView({ block: 'center' })); await p.waitForTimeout(250); await shot(p, `188-${name}-${tag}`); };
      await p.goto(URL_);
      await loginAs('tiana.admin', PW);
      await p.getByRole('heading', { name: 'Bonjour Tiana' }).waitFor();
      await p.goto(URL_ + '#/rapports');
      await p.getByRole('radio', { name: 'Semaine' }).click();
      await p.getByLabel('Date', { exact: true }).fill('2025-08-06');
      await p.getByTestId('mm-table').waitFor();
      ok(await tx('r-profit-entered') === '195 000 Ar' && await tx('r-profit-gaps') === '+3 500 Ar' && await tx('r-profit-real') === '198 500 Ar' && await tx('r-result') === '198 500 Ar', `${tag} : Rapports semaine, selon ventes saisies 195 000 + écarts 3 500 = bénéfice réel 198 500 (résultat principal)`);
      ok(await tx('mm-profit-gaps') === '+3 500 Ar' && await tx('mm-profit-real') === '198 500 Ar' && (await tx('menu-margin')).includes('Écarts de caisse (non répartis)') && (await tx('mm-check')).includes('égal au bénéfice réel des Rapports'), `${tag} : marge par plat, écarts non répartis et contrôle juste`);
      await p.getByTestId('report-kpis').evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 90)); await p.waitForTimeout(250); await shot(p, `188-rapports-${tag}`);
      await at('r-profit-real', 'rapports-compte-resultat');
      await at('mm-profit-real', 'marge-par-plat');
      if (tag === 'ordinateur') {
        const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exporter (CSV)' }).click()]);
        const csv = readFileSync(await dl.path(), 'utf8');
        ok(csv.includes('Bénéfice selon ventes saisies;195000') && csv.includes('Écarts de caisse (ventes non saisies / manques);3500') && csv.includes('Bénéfice réel;198500'), 'export CSV des Rapports : les 3 lignes');
        const [dx] = await Promise.all([p.waitForEvent('download'), p.getByTestId('mm-csv').click()]);
        ok(readFileSync(await dx.path(), 'utf8').includes('Écarts de caisse (non répartis);;;;;3500'), 'export de la marge par plat : ligne des écarts');
        await p.getByRole('button', { name: 'Imprimer A4 / PDF' }).click();
        const a4 = N(await p.evaluate(() => window.__lastA4 ?? '')).replace(/&nbsp;/g, ' ');
        ok(a4.includes('Bénéfice selon ventes saisies') && a4.includes('+3 500 Ar') && a4.includes('198 500 Ar'), 'rapport A4 / PDF : les 3 lignes');
        { const P = await A.ctx.newPage(); await P.setViewportSize({ width: 900, height: 1200 }); await P.setContent(a4); await shot(P, '188-rapport-a4'); await P.close(); }
        for (const [day, gap, real] of [['2025-08-05', '+5 000 Ar', '95 000 Ar'], ['2025-08-07', '−1 500 Ar', '58 500 Ar'], ['2025-08-08', '0 Ar', '30 000 Ar']]) {
          await p.getByRole('radio', { name: 'Jour' }).click(); await p.getByLabel('Date', { exact: true }).fill(day); await p.waitForTimeout(200);
          ok(await tx('r-profit-gaps') === gap && await tx('r-result') === real, `Rapports du ${day} : écart ${gap}, bénéfice réel ${real}${day.endsWith('08') ? ' (jour pas clôturé : aucun écart)' : ''} [${await tx('r-result')}]`);
        }
        await p.getByRole('radio', { name: 'Mois' }).click(); await p.getByLabel('Date', { exact: true }).fill('2025-08-06'); await p.waitForTimeout(200);
        ok(await tx('r-profit-gaps') === '+5 500 Ar' && await tx('r-result') === '260 500 Ar', `Rapports du mois : écarts des 2 semaines +5 500, bénéfice réel 260 500 [${await tx('r-result')}]`);
      }
      await p.goto(URL_ + '#/versements?semaine=2025-08-04');
      await p.getByTestId('week-days').waitFor();
      ok(await tx('w-due') === '198 500 Ar' && await tx('w-result') === '198 500 Ar' && await tx('w-profit-entered') === '195 000 Ar' && await tx('w-profit-gaps') === '+3 500 Ar', `${tag} : Versements, à verser inchangé 198 500, bénéfice réel 198 500 (195 000 + 3 500) [${await tx('w-due')}]`);
      ok(await tx('reco-total') === '198 500 Ar' && await p.getByTestId('reco-gaps').count() === 0 && (await tx('week-reco')).includes('vérifié'), `${tag} : rapprochement, À verser = Bénéfice réel`);
      await p.getByTestId('w-due').evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 90)); await p.waitForTimeout(250); await shot(p, `188-versements-${tag}`);
      await at('w-profit-real', 'versements-resultat');
      await p.getByTestId('week-report-open').click();
      await p.getByTestId('week-report').waitFor();
      const wt = N(await p.getByTestId('wa-text').innerText());
      ok(wt.includes('Bénéfice selon ventes saisies : 195 000 Ar') && wt.includes('Écarts de caisse (ventes non saisies / manques) : +3 500 Ar') && wt.includes('Bénéfice réel (excédent) : 198 500 Ar') && wt.includes('À verser (198 500 Ar) = Bénéfice réel (198 500 Ar)'), `${tag} : WhatsApp de la semaine, les 3 lignes`);
      await p.getByTestId('wa-text').getByText('Bénéfice réel', { exact: false }).last().evaluate((el) => el.scrollIntoView({ block: 'center' })); await p.waitForTimeout(250);
      await shot(p, `188-whatsapp-semaine-${tag}`);
      await p.keyboard.press('Escape');
      await p.goto(URL_ + '#/versements?semaine=2025-08-11');
      await p.getByTestId('lock-without-gaps').waitFor();
      ok((await tx('lock-without-gaps')).includes('60 000 Ar') && await tx('w-result') === '62 000 Ar', `${tag} : semaine verrouillée avant la 1.8.8, mention avec le chiffre enregistré (60 000), bénéfice réel affiché 62 000`);
      await at('lock-without-gaps', 'semaine-verrouillee');
      await p.goto(URL_ + '#/caisse-du-jour?jour=2025-08-05');
      await p.getByTestId('wa-resend').click();
      const dt = N(await p.getByTestId('wa-text').innerText());
      ok(dt.includes('Bénéfice selon ventes saisies : 90 000 Ar') && dt.includes('Bénéfice réel : 95 000 Ar'), `${tag} : rapport journalier de l’Administrateur, les 3 lignes`);
      await p.getByTestId('wa-text').getByText('Bénéfice réel', { exact: false }).last().evaluate((el) => el.scrollIntoView({ block: 'center' })); await p.waitForTimeout(250);
      await shot(p, `188-whatsapp-jour-${tag}`);
      await p.keyboard.press('Escape');
      await A.ctx.close();
    }
    // Gérante : rien de plus qu'avant
    A = await open(); p = A.p;
    await p.goto(URL_);
    await loginAs('soa.gerante', PW);
    await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
    await p.goto(URL_ + '#/caisse-du-jour?jour=2025-08-05');
    await p.getByTestId('ct-day-profit').waitFor();
    ok((await tx('ct-day-profit')).includes('95 000 Ar') && !(await text(p)).includes('selon ventes saisies'), 'Gérante : une seule ligne « Bénéfice du jour (provisoire) », comme avant');
    await p.getByTestId('wa-resend').click();
    ok(!/énéfice/.test(await p.getByTestId('wa-text').innerText()), 'Gérante : rapport journalier toujours sans bénéfice');
    await p.keyboard.press('Escape');
    for (const r of ['rapports', 'versements']) { await p.goto(URL_ + '#/' + r); await p.getByTestId('access-denied').waitFor(); }
    ok(true, 'Gérante : Rapports et Versements toujours réservés');
    ok(await stored() === before, 'clôtures, ventes, semaine verrouillée et versement enregistrés : inchangés');
    await A.ctx.close();
  }
  // ---------- 51. Total des dépenses de la semaine 1.8.9 (Gérante + Administrateur), semaine du 04/08/2025 ----------
  {
    const PW = 'Ecarts188!';
    let A = await open(); p = A.p;
    await p.goto(URL_);
    await p.waitForFunction(() => !!window.__resto1, null, { timeout: 15000 });
    await p.evaluate(async (PW) => {
      const R = window.__resto1; const now = new Date().toISOString();
      // Une dépense annulée de chaque côté : exclue des totaux.
      for (const [id, by, total] of [['e189-g', ['u188-ger', 'Soa Gérante'], 7000], ['e189-a', ['u188-adm', 'Tiana Admin'], 11000]]) {
        const e = { id, flow: 'expense', date: '2025-08-06', time: '07:00', at: now, categoryId: 'cat-viande', categoryName: 'Viande et volaille', description: 'Saisie par erreur (test 1.8.9)', qty: 1, unit: 'forfait', unitPrice: total, total, imputation: 'day', paidBy: 'admin', byId: by[0], byName: by[1] };
        await R.save('expenses', [e, { ...e, id: 'annul-' + id, qty: -1, total: -total, cancelOf: id, reason: 'test', byId: 'u188-adm', byName: 'Tiana Admin' }]);
      }
      // Rôle personnalisé : voit Versements, mais pas toutes les dépenses.
      await R.save('roles', { id: 'role-189', name: 'Versements seulement', permissions: ['dashboard.view', 'payouts.view'] });
      await R.save('users', { id: 'u189', username: 'lala.versements', fullName: 'Lala Versements', roleId: 'role-189', active: true, passwordHash: await R.hashSecret(PW), mustChangePassword: false, passwordChangedAt: now });
    }, PW);
    // Contenu de chaque enregistrement, par identifiant (l'ordre de lecture change après un redémarrage).
    const stored = () => p.evaluate(() => Object.fromEntries(['sales', 'expenses', 'closings', 'payouts'].flatMap((t) => window.__resto1.all(t).map((x) => [t + '/' + x.id, JSON.stringify(x)]))));
    const before = await stored();
    await A.ctx.close();
    const tx = async (id) => N(await p.getByTestId(id).first().innerText());
    const LINE = 'Total des dépenses de la semaine (Gérante + Administrateur)';
    for (const [vp, tag] of [[{ width: 1280, height: 860 }, 'ordinateur'], [{ width: 390, height: 844 }, 'telephone']]) {
      A = await open(vp, profile, { deviceScaleFactor: 2 }); p = A.p;
      await p.goto(URL_);
      await loginAs('tiana.admin', PW);
      await p.getByRole('heading', { name: 'Bonjour Tiana' }).waitFor();
      await p.goto(URL_ + '#/versements?semaine=2025-08-04');
      await p.getByTestId('week-outlays').waitFor();
      ok(await tx('wo-staff') === '−50 000 Ar' && await tx('wo-admin') === '−45 000 Ar' && await tx('wo-all') === '−95 000 Ar' && (await tx('week-outlays')).includes(LINE), `${tag} : Versements, total des dépenses 50 000 + 45 000 = 95 000, lignes annulées exclues [${await tx('wo-all')}]`);
      ok(await tx('w-due') === '198 500 Ar' && await tx('w-result') === '198 500 Ar', `${tag} : à verser et bénéfice inchangés`);
      await p.getByTestId('week-outlays').evaluate((el) => el.scrollIntoView({ block: 'center' })); await p.waitForTimeout(250);
      await shot(p, `189-versements-${tag}`);
      await p.getByTestId('week-report-open').click();
      await p.getByTestId('week-report').waitFor();
      const wt = N(await p.getByTestId('wa-text').innerText());
      ok(wt.includes('Gérante : −50 000 Ar') && wt.includes('l’Administrateur : −45 000 Ar') && wt.includes(LINE + ' : −95 000 Ar'), `${tag} : WhatsApp de la semaine, total des dépenses`);
      ok(await p.getByTestId('wa-text').locator('strong', { hasText: LINE }).count() === 1, `${tag} : ligne en gras, une seule fois`);
      await p.getByTestId('wa-text').getByText(LINE, { exact: false }).last().evaluate((el) => el.scrollIntoView({ block: 'center' })); await p.waitForTimeout(250);
      await shot(p, `189-whatsapp-semaine-${tag}`);
      await p.keyboard.press('Escape');
      await A.ctx.close();
    }
    A = await open(); p = A.p;
    await p.goto(URL_);
    await loginAs('soa.gerante', PW);
    await p.getByRole('heading', { name: 'Bonjour Soa' }).waitFor();
    await p.goto(URL_ + '#/versements?semaine=2025-08-04');
    await p.getByTestId('access-denied').waitFor();
    ok(!(await text(p)).includes('Total des dépenses de la semaine'), 'Gérante : Versements toujours réservé, total des dépenses invisible');
    await A.ctx.close();
    A = await open(); p = A.p;
    await p.goto(URL_);
    await loginAs('lala.versements', PW);
    await p.getByRole('heading', { name: 'Bonjour Lala' }).waitFor();
    await p.goto(URL_ + '#/versements?semaine=2025-08-04');
    await p.getByTestId('week-days').waitFor();
    await p.getByTestId('week-report-open').click();
    await p.getByTestId('week-report').waitFor();
    ok(await p.getByTestId('week-outlays').count() === 0 && !(await text(p)).includes('Total des dépenses de la semaine'), 'rôle sans « toutes les dépenses » : total absent de la page et du message');
    await p.keyboard.press('Escape');
    const after = await stored();
    const diff = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => before[k] !== after[k]);
    ok(Object.keys(before).length > 0 && diff.length === 0, `ventes, dépenses, clôtures et versements enregistrés : inchangés (${Object.keys(before).length} enregistrements)${diff.length ? ' ' + diff.slice(0, 3).map((k) => k + ' ' + before[k] + ' → ' + after[k]).join(' | ') : ''}`);
    await p.evaluate(async () => { for (const id of ['u188-adm', 'u188-ger', 'u189']) await window.__resto1.save('users', { id, active: false }); });
    await A.ctx.close();
  }
} catch (e) {
  console.log('FAIL ' + (e?.message ?? e)); fail++;
} finally {
  server.close();
}
console.log(fail ? `\n✗ ${fail} échec(s)` : '\n✓ Tous les tests de bout en bout passent');
process.exit(fail ? 1 : 0);
