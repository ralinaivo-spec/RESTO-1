// Tests iPad / iPhone avec le vrai moteur WebKit (Playwright WebKit), RESTO-1 servi sous /RESTO-1/ comme sur GitHub Pages.
// Lancer : node scripts/build.mjs, puis (WebKit fourni par l'image officielle Playwright) :
//   SHOTS=dossier node scripts/ipad-webkit.mjs   (PLAYWRIGHT=chemin/vers/playwright si besoin ; BASE=http://localhost:5190)
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { webkit } = require(process.env.PLAYWRIGHT || 'playwright');
const SHOTS = process.env.SHOTS;
const PORT = 5190;
const BASE = process.env.BASE || `http://localhost:${PORT}`;
const URL_ = BASE + '/RESTO-1/';
let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const N = (t) => t.replace(/[  ]/g, ' ');
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, name + '.png'), style: '.toast, .toasts { display: none !important; }' }).catch((e) => console.log('(capture ' + name + ' : ' + e.message.split('\n')[0] + ')')); };

let server;
if (!process.env.BASE) {
  const dist = new URL('../dist', import.meta.url).pathname;
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2' };
  server = createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (!p.startsWith('/RESTO-1/')) { res.writeHead(404); return res.end(); }
    p = p.slice('/RESTO-1'.length); if (p.endsWith('/')) p += 'index.html';
    const f = join(dist, p);
    if (!existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[p.slice(p.lastIndexOf('.'))] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(readFileSync(f));
  }).listen(PORT);
}

// iPadOS 13+ : Safari se présente comme un Mac (Macintosh, MacIntel) avec un écran tactile.
const UA_IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15';
const UA_MAC = UA_IPAD;
const UA_IPAD_CHROME = 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.7339.122 Mobile/15E148 Safari/604.1';
const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';
const touch = (n, standalone, plat = 'MacIntel') => `
  Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => ${n} });
  Object.defineProperty(Navigator.prototype, 'platform', { get: () => '${plat}' });
  ${standalone ? `Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true });
  const mm = window.matchMedia.bind(window);
  window.matchMedia = (q) => (/display-mode:\\s*standalone/.test(q) ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent() { return false; } } : mm(q));` : ''}`;

const browser = await webkit.launch();
const ctxOf = async (o) => { const c = await browser.newContext({ locale: 'fr-FR', deviceScaleFactor: 2, hasTouch: true, ...o.opts }); if (o.init) await c.addInitScript(o.init); return c; };
try {
  console.log('WebKit ' + browser.version());
  // ---------- 1. Balises Apple et manifeste ----------
  {
    const c = await ctxOf({ opts: { viewport: { width: 820, height: 1180 }, userAgent: UA_IPAD }, init: touch(5) });
    const p = await c.newPage();
    await p.goto(URL_ + '?install');
    await p.getByTestId('install-screen').waitFor();
    const head = await p.evaluate(async () => {
      const icons = [...document.querySelectorAll('link[rel=apple-touch-icon]')].map((l) => ({ sizes: l.getAttribute('sizes'), href: l.href }));
      const info = [];
      for (const i of icons) {
        const r = await fetch(i.href); const blob = await r.blob(); const bmp = await createImageBitmap(blob);
        const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height; const g = cv.getContext('2d'); g.drawImage(bmp, 0, 0);
        const d = g.getImageData(0, 0, bmp.width, bmp.height).data; let minA = 255; for (let k = 3; k < d.length; k += 4) minA = Math.min(minA, d[k]);
        info.push({ ...i, status: r.status, type: blob.type, w: bmp.width, h: bmp.height, minA });
      }
      const meta = (n) => document.querySelector(`meta[name="${n}"]`)?.getAttribute('content');
      const mlink = document.querySelector('link[rel=manifest]').href;
      const m = await (await fetch(mlink)).json();
      return { info, capable: meta('apple-mobile-web-app-capable'), title: meta('apple-mobile-web-app-title'), bar: meta('apple-mobile-web-app-status-bar-style'), theme: meta('theme-color'), viewport: meta('viewport'),
        start: new URL(m.start_url, mlink).href, scope: new URL(m.scope, mlink).href, display: m.display, name: m.short_name };
    });
    for (const i of head.info) console.log('     icône', i.sizes ?? '(défaut)', i.href.replace(BASE, ''), i.status, i.type, `${i.w}×${i.h}`, 'alpha min', i.minA);
    const by = (s) => head.info.find((i) => i.sizes === s);
    ok(['152x152', '167x167', '180x180'].every((s) => by(s) && by(s).status === 200 && by(s).type === 'image/png' && `${by(s).w}x${by(s).h}` === s && by(s).minA === 255 && by(s).href.startsWith(URL_ + 'icons/')), 'apple-touch-icon 152, 167 (iPad) et 180 : PNG à la bonne taille, sans transparence, sous /RESTO-1/icons/');
    ok(head.info.some((i) => !i.sizes && i.status === 200 && i.w === 180), 'apple-touch-icon par défaut (180×180) trouvé');
    ok(head.capable === 'yes' && head.title === 'RESTO-1' && !!head.bar && /^#[0-9a-f]{6}$/i.test(head.theme) && /viewport-fit=cover/.test(head.viewport), `balises : apple-mobile-web-app-capable=yes, titre « ${head.title} », barre d’état « ${head.bar} », theme-color ${head.theme}`);
    ok(head.start === URL_ && head.scope === URL_ && head.display === 'standalone' && head.name === 'RESTO-1', `manifeste : start_url ${head.start.replace(BASE, '')}, scope ${head.scope.replace(BASE, '')}, display ${head.display}`);
    await c.close();
  }
  // ---------- 2. Détection : iPad (se présente comme un Mac), vrai Mac, Chrome sur iPad, iPhone ----------
  for (const [name, ua, n, kind] of [['iPad Safari (UA Mac + écran tactile)', UA_IPAD, 5, 'ipad'], ['Mac Safari (sans écran tactile)', UA_MAC, 0, 'mac-safari'], ['Chrome sur iPad', UA_IPAD_CHROME, 5, 'ios-other'], ['iPhone Safari', UA_IPHONE, 5, 'ios']]) {
    const c = await ctxOf({ opts: { viewport: name.startsWith('iPhone') ? { width: 390, height: 844 } : { width: 820, height: 1180 }, userAgent: ua }, init: touch(n, false, name.startsWith('iPhone') ? 'iPhone' : name.startsWith('Chrome') ? 'iPad' : 'MacIntel') });
    const p = await c.newPage();
    await p.goto(URL_ + '?install');
    await p.getByTestId('install-screen').waitFor();
    const k = await p.getByTestId('install-screen').getAttribute('data-kind');
    ok(k === kind, `${name} : aide « ${k} »`);
    await c.close();
  }
  // ---------- 3. Aide iPad illustrée, portrait et paysage ----------
  for (const [label, vp] of [['portrait', { width: 820, height: 1180 }], ['paysage', { width: 1180, height: 820 }]]) {
    const c = await ctxOf({ opts: { viewport: vp, userAgent: UA_IPAD }, init: touch(5) });
    const p = await c.newPage();
    await p.goto(URL_ + '?install');
    const sc = p.getByTestId('install-screen');
    await sc.waitFor();
    await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1500); await sc.waitFor();
    const t = N(await sc.innerText());
    ok(await sc.locator('ol.ios-steps[data-device=ipad] > li').count() === 4 && t.includes('en haut à droite') && t.includes('dernière page') && t.includes('« RESTO »') && t.includes('Ouvrir en tant qu’app web') && t.includes('Temps d’écran') && t.includes('Sur l’écran d’accueil') && t.includes('Ajouter') && t.includes('16.4') && t.includes('Chrome') && t.includes('navigation privée') && t.includes('séparées de celles de Safari') && t.includes('Relier cet appareil au cloud') && t.includes('hors connexion'), `aide iPad (${label}) : Partager en haut à droite → Sur l’écran d’accueil → Ajouter → icône sur la dernière page / recherche « RESTO » ; « Ouvrir en tant qu’app web » ; Temps d’écran ; Chrome/Edge 16.4 ; navigation privée ; données séparées ; hors connexion`);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(over <= 0, `aide iPad (${label}) : rien ne dépasse en largeur`);
    await shot(p, `173-aide-ipad-${label}`);
    await sc.locator('.ios-after').scrollIntoViewIfNeeded();
    await shot(p, `173-aide-ipad-${label}-apres`);
    // Bouton « Comment installer » depuis l'écran de connexion (bannière) : même aide dans une fenêtre
    if (label === 'portrait') {
      await p.getByRole('button', { name: 'Continuer dans le navigateur' }).click();
      await p.getByRole('heading', { name: 'Bienvenue dans RESTO-1' }).waitFor();
      await shot(p, '173-ipad-safari-bienvenue');
    }
    await c.close();
  }
  // iPhone : aide iPhone
  {
    const c = await ctxOf({ opts: { viewport: { width: 390, height: 844 }, userAgent: UA_IPHONE, isMobile: true }, init: touch(5, false, 'iPhone') });
    const p = await c.newPage();
    await p.goto(URL_ + '?install');
    await p.getByTestId('install-screen').waitFor();
    ok(await p.locator('ol.ios-steps[data-device=iphone] > li').count() === 3 && N(await p.getByTestId('install-screen').innerText()).includes('en bas de l’écran'), 'aide iPhone : bouton Partager en bas de l’écran');
    await shot(p, '173-aide-iphone');
    await c.close();
  }
  // ---------- 4. Ouvert depuis l'icône (plein écran) : données séparées, connexion conservée, hors connexion, stockage persistant ----------
  for (const [label, vp] of [['portrait', { width: 820, height: 1180 }], ['paysage', { width: 1180, height: 820 }]]) {
    const c = await ctxOf({ opts: { viewport: vp, userAgent: UA_IPAD }, init: touch(5, true) });
    const p = await c.newPage();
    p.on('pageerror', (e) => { console.log('ERREUR PAGE ' + e.message); fail++; });
    await p.goto(URL_);
    if (!(await p.getByRole('heading', { name: 'Bienvenue dans RESTO-1' }).waitFor({ timeout: 20000 }).then(() => true, () => false))) { console.log('DIAG', N(await p.locator('body').innerText()).slice(0, 600)); await shot(p, 'diag-standalone'); }
    ok(await p.getByTestId('install-screen').count() === 0 && await p.getByTestId('install-banner').count() === 0, `ouvert depuis l’icône (${label}) : plus d’invitation à installer`);
    ok(await p.getByTestId('ios-separate-data').isVisible(), `ouvert depuis l’icône (${label}) : rappel « données séparées de Safari, reliez l’appareil au cloud »`);
    await shot(p, `173-ipad-icone-bienvenue-${label}`);
    if (label === 'paysage') { await c.close(); continue; }
    await p.getByRole('button', { name: 'Commencer' }).click();
    await p.getByLabel('Nom du restaurant').fill('Chez Fara');
    await p.getByRole('button', { name: 'Continuer' }).click();
    await p.getByLabel('Votre nom').fill('Rado Rakoto');
    await p.getByLabel("Nom d'utilisateur").fill('patron');
    await p.getByLabel('Mot de passe', { exact: true }).fill('Fara2026!');
    await p.getByLabel('Confirmez le mot de passe').fill('Fara2026!');
    await p.getByRole('button', { name: 'Créer le compte' }).click();
    await p.getByTestId('recovery-code').waitFor();
    await p.getByLabel("J'ai noté ce code en lieu sûr").check();
    await p.getByRole('button', { name: 'Terminer' }).click();
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor();
    // Menu du jour pour la caisse
    await p.evaluate(async () => {
      const R = window.__resto1; const d = new Date(); const t = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (!R.all('menuItems').length) {
        await R.save('menuTypes', [{ id: 'wk-t1', name: 'VARY SY LAOKA', order: 1, active: true }, { id: 'wk-t2', name: 'BOISSONS', order: 2, active: true }]);
        const names = [['Henakisoa', 8000], ['Akoho', 7000], ['Tilapia', 10000], ['Ravitoto', 6000], ['Nem', 500], ['Sambos', 500], ['Jus naturel', 2000]];
        await R.save('menuItems', names.map(([name, price], k) => ({ id: 'wk-i' + k, typeId: k < 4 ? 'wk-t1' : 'wk-t2', name, price, order: k, active: true })));
      }
      const items = R.all('menuItems').filter((i) => i.active).slice(0, 8);
      await R.save('dayMenus', { id: 'dm-' + t, date: t, lines: items.map((i) => ({ itemId: i.id, price: i.price || 5000 })) });
    });
    const persist = await p.evaluate(async () => ({ api: !!navigator.storage?.persist, persisted: await navigator.storage?.persisted?.().catch(() => null), asked: await navigator.storage?.persist?.().catch((e) => 'erreur ' + e) }));
    ok(persist.api, `stockage persistant : navigator.storage.persist disponible dans WebKit (réponse ici : ${JSON.stringify(persist.asked)} ; sur un vrai iPad, accordé aux applications de l’écran d’accueil)`);
    // Rouvrir l'application : connexion conservée
    await p.reload();
    await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor({ timeout: 20000 });
    ok(true, 'application rouverte : toujours connecté');
    // Hors connexion
    const sw = await p.evaluate(async () => { if (!('serviceWorker' in navigator)) return 'absent'; const r = await Promise.race([navigator.serviceWorker.ready.then(() => 'prêt'), new Promise((res) => setTimeout(() => res('délai'), 15000))]); return r; });
    ok(sw === 'prêt', `service worker (hors connexion) : ${sw}`);
    await p.waitForTimeout(1500);
    await c.setOffline(true);
    await p.reload().catch(() => {});
    const offline = await p.getByRole('heading', { name: 'Bonjour Rado' }).waitFor({ timeout: 20000 }).then(() => true, () => false);
    ok(offline, 'sans Internet : l’application se rouvre (service worker) et reste connectée');
    await p.goto(URL_ + '#/caisse').catch(() => {});
    const posOk = await p.locator('.pos, [data-testid=pos], main').first().waitFor({ timeout: 10000 }).then(() => true, () => false);
    ok(posOk, 'sans Internet : la caisse s’ouvre');
    await c.setOffline(false);
    // Caisse en portrait et paysage
    for (const [l2, v2] of [['portrait', { width: 820, height: 1180 }], ['paysage', { width: 1180, height: 820 }], ['portrait-ipad-10', { width: 768, height: 1024 }], ['paysage-ipad-10', { width: 1024, height: 768 }]]) {
      await p.setViewportSize(v2);
      await p.goto(URL_ + '#/caisse');
      await p.waitForTimeout(800);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const tiles = await p.locator('main button').count();
      ok(over <= 0 && tiles > 8, `caisse iPad ${l2} (${v2.width}×${v2.height}) : rien ne dépasse, ${tiles} boutons`);
      if (!l2.includes('ipad-10')) await shot(p, `173-caisse-ipad-${l2}`);
    }
    // Écran de connexion en portrait et paysage
    await p.goto(URL_ + '#/compte');
    await p.locator('main').getByRole('button', { name: 'Se déconnecter' }).click();
    for (const [l2, v2] of [['portrait', { width: 820, height: 1180 }], ['paysage', { width: 1180, height: 820 }]]) {
      await p.setViewportSize(v2);
      await p.getByRole('button', { name: 'Se connecter' }).waitFor();
      await p.waitForTimeout(400);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const btn = await p.getByRole('button', { name: 'Se connecter' }).boundingBox();
      ok(over <= 0 && btn && btn.y + btn.height <= v2.height + 400 && btn.height >= 40, `connexion iPad ${l2} : rien ne dépasse, bouton « Se connecter » de ${Math.round(btn?.height ?? 0)} px`);
      await shot(p, `173-connexion-ipad-${l2}`);
    }
    await c.close();
  }
} catch (e) {
  console.log('FAIL ' + (e?.stack ?? e)); fail++;
} finally {
  await browser.close();
  server?.close();
}
console.log(fail ? `\n✗ ${fail} échec(s)` : '\n✓ Tous les tests WebKit iPad passent');
process.exit(fail ? 1 : 0);
