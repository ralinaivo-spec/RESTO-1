// Contrôle d'affichage (1.8.0) : ouvre chaque écran, chaque onglet et les fenêtres principales de RESTO-1 sur téléphone,
// tablette et ordinateur, puis détecte automatiquement les textes qui se chevauchent, débordent de l'écran ou sont coupés.
// Lancer : npm run build && npm run test:layout     (DIST=autre-dossier, SHOTS=dossier pour les captures, SIZES=360x740,1366x768)
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const root = new URL('..', import.meta.url).pathname;
const dist = process.env.DIST || join(root, 'dist');
const SHOTS = process.env.SHOTS;
const PORT = Number(process.env.PORT || 5176);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const SIZES = (process.env.SIZES || '360x740,390x844,768x1024,1024x768,1366x768,1920x1080').split(',').map((s) => s.split('x').map(Number));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' };
const server = createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  try { const body = readFileSync(join(dist, p)); res.writeHead(200, { 'content-type': types[p.slice(p.lastIndexOf('.'))] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end('404'); }
});
await new Promise((r) => server.listen(PORT, r));
const U = `http://localhost:${PORT}/`;
const HIDE = '.toast, .toasts, .install-banner, [data-testid=install-banner] { display: none !important; } *, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }';

/** Détecteur, exécuté dans la page : renvoie la liste des problèmes d'affichage visibles. */
function audit() {
  const vw = window.innerWidth;
  const out = [];
  const dialogs = [...document.querySelectorAll('[role=dialog]')];
  const scope = dialogs.length ? dialogs[dialogs.length - 1] : document.querySelector('#root') || document.body;
  const short = (el) => { const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(); return t.slice(0, 60); };
  const path = (el) => { const p = []; for (let e = el; e && e !== document.body && p.length < 4; e = e.parentElement) p.unshift(e.tagName.toLowerCase() + (e.classList.length ? '.' + [...e.classList].slice(0, 2).join('.') : '') + (e.dataset.testid ? `[${e.dataset.testid}]` : '')); return p.join(' > '); };
  if (!dialogs.length && document.documentElement.scrollWidth > vw + 1) out.push({ type: 'page-overflow', where: `largeur ${document.documentElement.scrollWidth}px > écran ${vw}px` });
  const cs = new Map(); const st = (e) => { let s = cs.get(e); if (!s) { s = getComputedStyle(e); cs.set(e, s); } return s; };
  // Zone visible d'un élément : coupée par les ancêtres qui masquent ou font défiler leur contenu.
  const clipOf = (el) => {
    let r = { l: -1e9, t: -1e9, r: 1e9, b: 1e9 }; let layer = scope; let hscroll = false;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const s = st(e);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { const b = e.getBoundingClientRect(); r = { l: Math.max(r.l, b.left), t: Math.max(r.t, b.top), r: Math.min(r.r, b.right), b: Math.min(r.b, b.bottom) }; if (s.overflowX === 'auto' || s.overflowX === 'scroll') hscroll = true; }
      if ((s.position === 'fixed' || s.position === 'sticky') && layer === scope) layer = e;
    }
    return { r, layer, hscroll };
  };
  const ellipsed = (el) => { for (let e = el; e && e !== scope; e = e.parentElement) if (st(e).textOverflow === 'ellipsis') return true; return false; };
  const items = [];
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim()) continue;
    const el = n.parentElement; if (!el) continue;
    const s = st(el);
    if (s.visibility === 'hidden' || s.opacity === '0' || (s.clip && s.clip !== 'auto') || (s.clipPath && s.clipPath !== 'none') || el.closest('[aria-hidden=true], .sr-only, option, select, script, style, .toast, .toasts, .install-banner, svg')) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    // Texte écrasé dans une colonne trop étroite (quelques lettres par ligne).
    const words = n.textContent.trim().length;
    if (words > 12 && el.getBoundingClientRect().width < 70 && range.getClientRects().length >= 3) out.push({ type: 'squeezed', where: path(el), text: short(el) });
    const { r: clip, layer, hscroll } = clipOf(el);
    for (const q of range.getClientRects()) {
      if (q.width < 2 || q.height < 2) continue;
      const vis = { l: Math.max(q.left, clip.l), t: Math.max(q.top, clip.t), r: Math.min(q.right, clip.r), b: Math.min(q.bottom, clip.b) };
      if (vis.r - vis.l < 1 || vis.b - vis.t < 1) { continue; }
      // Texte coupé par un ancêtre qui masque (sans défilement) : une partie de la ligne n'est pas visible.
      if (!hscroll && (q.right - vis.r > 3 || vis.l - q.left > 3) && !ellipsed(el)) out.push({ type: 'clipped', where: path(el), text: short(el) });
      if (!hscroll && vis.r > vw + 1 && !dialogs.length) out.push({ type: 'offscreen', where: path(el), text: short(el) });
      items.push({ el, q: vis, layer });
    }
  }
  // Textes coupés par « … » alors que la place manque (signalé à part : à vérifier au cas par cas).
  for (const el of scope.querySelectorAll('*')) {
    const s = st(el);
    if (s.textOverflow === 'ellipsis' && s.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1 && el.getClientRects().length) out.push({ type: 'ellipsis', where: path(el), text: short(el) });
  }
  // Chevauchements : deux textes différents (ni parent ni enfant l'un de l'autre) qui se recouvrent dans la même couche.
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i], b = items[j];
    if (a.el === b.el || a.layer !== b.layer || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    const w = Math.min(a.q.r, b.q.r) - Math.max(a.q.l, b.q.l), h = Math.min(a.q.b, b.q.b) - Math.max(a.q.t, b.q.t);
    if (w > 3 && h > 4) out.push({ type: 'overlap', where: path(a.el) + '  ⟂  ' + path(b.el), text: `« ${short(a.el).slice(0, 30)} » / « ${short(b.el).slice(0, 30)} »` });
  }
  const seen = new Set();
  return out.filter((x) => { const k = x.type + x.where + x.text; if (seen.has(k)) return false; seen.add(k); return true; });
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = new Date(); const T = ymd(today); const day = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return ymd(d); };

const browser = await chromium.launch();
const ctx0 = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'fr-FR' });
// Données de démonstration (noms longs exprès) dans un profil neuf, puis réutilisées pour chaque taille d'écran.
let p = await ctx0.newPage();
await p.goto(U);
await p.getByRole('button', { name: 'Commencer' }).click();
await p.getByLabel('Nom du restaurant').fill('Chez DADA ZEFA 2.0');
await p.getByRole('button', { name: 'Continuer' }).click();
await p.getByLabel('Votre nom').fill('Rado Rakotomalala');
await p.getByLabel("Nom d'utilisateur").fill('patron');
await p.getByLabel('Mot de passe', { exact: true }).fill('Mise-en-page-2026');
await p.getByLabel('Confirmez le mot de passe').fill('Mise-en-page-2026');
await p.getByRole('button', { name: 'Créer le compte' }).click();
await p.getByLabel("J'ai noté ce code en lieu sûr").check();
await p.getByRole('button', { name: 'Terminer' }).click();
await p.getByRole('heading', { name: /^Bonjour/ }).waitFor();
await p.evaluate(async ({ T, D }) => {
  const R = window.__resto1;
  await R.save('menuTypes', [{ id: 't1', name: 'VARY SY LAOKA', order: 1, active: true }, { id: 't2', name: 'SAKAFO MAIVANA ET SALADES COMPOSÉES', order: 2, active: true }, { id: 't3', name: 'JUS NATURELS', order: 3, active: true }]);
  await R.save('menuItems', [
    { id: 'i1', typeId: 't1', name: 'Henakisoa sy ravitoto', price: 9000, order: 1, active: true }, { id: 'i2', typeId: 't1', name: 'Akoho rony sy anana mitsikitsiky', price: 8500, order: 2, active: true },
    { id: 'i3', typeId: 't2', name: 'Salade composée du jour avec œuf, avocat et crudités de saison', price: 12000, order: 1, active: true }, { id: 'i4', typeId: 't3', name: 'Jus de corossol', price: 3000, order: 1, active: true }]);
  const L = (id, q) => { const it = { i1: ['Henakisoa sy ravitoto', 9000, 't1', 'VARY SY LAOKA'], i2: ['Akoho rony sy anana mitsikitsiky', 8500, 't1', 'VARY SY LAOKA'], i3: ['Salade composée du jour avec œuf, avocat et crudités de saison', 12000, 't2', 'SAKAFO MAIVANA ET SALADES COMPOSÉES'], i4: ['Jus de corossol', 3000, 't3', 'JUS NATURELS'] }[id]; return { itemId: id, typeId: it[2], name: it[0], typeName: it[3], qty: q, unitPrice: it[1], total: q * it[1] }; };
  const S = (id, date, lines, extra = {}) => ({ id, kind: 'sale', number: 'T-' + id.toUpperCase(), date, at: date + 'T08:30:00.000Z', lines, total: lines.reduce((a, l) => a + l.total, 0), sellerName: 'Soa Vendeuse', payState: 'paid', paidDate: date, paidAt: date + 'T08:35:00.000Z', ...extra });
  const sales = [];
  for (let k = -8; k <= 0; k++) { const d = D[k + 8]; sales.push(S('v' + (k + 8) + 'a', d, [L('i1', 3), L('i4', 2)]), S('v' + (k + 8) + 'b', d, [L('i3', 1), L('i2', 2)], { table: 'Table 12 terrasse' })); }
  sales.push(S('vnp', T, [L('i2', 1)], { payState: 'unpaid', paidDate: undefined, paidAt: undefined, customer: 'Client habitué de la boutique voisine' }));
  await R.save('sales', sales);
  const E = (id, date, total, imputation, paidBy, categoryId, categoryName, description, qty = 1, unit = 'forfait', flow = 'expense') => ({ id, flow, date, time: '08:48', at: date + 'T05:48:00.000Z', categoryId, categoryName, description, qty, unit, unitPrice: Math.round(total / qty), total, imputation, paidBy, byName: 'Rojo Caroline Randrianarisoa' });
  await R.save('expenses', [
    E('e1', T, 4300, 'week', 'cash', 'cat-epicerie', 'Épicerie de la semaine', 'Vivon_tsavony'), E('e2', T, 1200, 'week', 'cash', 'cat-epicerie', 'Épicerie de la semaine', 'Sira', 4, 'pièce'),
    E('e3', T, 1000, 'week', 'cash', 'cat-emballages', 'Emballages et ustensiles', 'Savon douche', 4, 'pièce'), E('e4', T, 45000, 'day', 'cash', 'cat-viande', 'Viande et volaille', 'Viande de porc pour henakisoa et poulet fermier du marché d’Andravoahangy', 5, 'kg'),
    E('e5', T, 40000, 'week', 'admin', 'cat-viande', 'Viande et volaille', 'Henakisoa 40 kg', 40, 'kg'), E('e6', T, 350000, 'month', 'cash', 'cat-loyer', 'Loyer', 'Loyer de décembre'),
    E('e7', T, 3000, 'day', 'cash', 'cat-recette-divers', 'Autres recettes', 'Vente de bouteilles vides et de sacs', 1, 'forfait', 'income'), E('e8', D[7], 12000, 'day', 'owner', 'cat-divers', 'Divers', 'Réparation de la porte'),
  ]);
  await R.save('closings', [{ id: 'cl-' + D[7], date: D[7], status: 'closed', opening: 0, counted: 54000, theoretical: 55000, gap: -1000, note: 'Erreur de monnaie sur un billet de 10 000 rendu deux fois', closedAt: D[7] + 'T17:00:00.000Z', closedByName: 'Hanta Gérante' }]);
  await R.save('payouts', [{ id: 'po1', from: 'admin', week: D[0], date: D[1], time: '10:15', at: new Date().toISOString(), amount: 150000, receivedBy: 'Grand patron', note: 'Versement de la semaine passée', byName: 'Rado Rakotomalala' }]);
  await R.save('contributions', [{ id: 'co1', date: T, time: '07:30', at: new Date().toISOString(), amount: 20000, givenBy: 'M. Rakoto (propriétaire)', note: 'Pour la monnaie', byName: 'Rado Rakotomalala' }]);
  const h = await R.hashSecret('Utilisateur-2026x'); const t = new Date().toISOString();
  await R.save('users', [['u1', 'hanta.gerante', 'Hanta Gérante Rasoanirina', 'role-gerante'], ['u2', 'soa.vendeuse', 'Soa Vendeuse', 'role-vendeur'], ['u3', 'sitraka', 'Sitraka Serveur de la terrasse', 'role-serveur'], ['u4', 'ando.admin', 'Ando Andriamanalina (Administrateur)', 'role-admin']]
    .map(([id, username, fullName, roleId]) => ({ id, username, fullName, roleId, active: true, passwordHash: h, mustChangePassword: false, passwordChangedAt: t })));
  await R.save('settings', { id: 'company', bossWhatsapp: '034 12 345 67' });
}, { T, D: Array.from({ length: 9 }, (_, i) => day(i - 8)) });
const state = await ctx0.storageState({ indexedDB: true });
await ctx0.close();

// Écrans et fenêtres à contrôler. open : boutons qui ouvrent une fenêtre (fermée ensuite par Échap).
const SCREENS = [
  { name: 'accueil', path: '/' },
  { name: 'caisse', path: '/caisse', act: async () => { const it = p.locator('.pos-item'); if (await it.count()) { await it.first().click(); await it.nth(1).click().catch(() => {}); } } },
  { name: 'ventes', path: '/ventes', open: [{ sel: '.list-item >> nth=0', as: 'ticket' }, { role: 'Imprimer' }] },
  { name: 'caisse-du-jour', path: '/caisse-du-jour', open: ['ct-sales', 'ct-income', 'ct-contributions', 'ct-purchases', 'ct-charges', 'ct-payouts', 'ct-theoretical', 'opening-change', { role: 'Apport du propriétaire' }, { role: 'Imprimer' }, { fill: ['Argent compté dans la caisse (Ar)', '1000'], role: /^Clôturer la caisse/, as: 'confirmation-cloture' }] },
  { name: 'depenses', path: '/depenses', open: [{ role: 'Nouvelle dépense' }, { role: '+ Recette diverse' }, { sel: '[data-testid=expense-list] .list-item >> nth=0', as: 'detail-depense' }, { role: 'Imprimer' }] },
  { name: 'versements', path: '/versements?semaine=' + day(-7), open: [{ role: 'Nouveau versement' }, 'week-report-open', { sel: '[data-testid^=ph-] >> nth=0', as: 'detail-semaine' }, { role: 'Apport du propriétaire' }, { role: 'Imprimer' }] },
  { name: 'menu-du-jour', path: '/menu-du-jour', open: [{ role: '+ Ajouter un prix' }] },
  { name: 'menus', path: '/menus', open: [{ role: 'Ajouter un type' }, { sel: '.list-item .btn:has-text("Modifier") >> nth=0', as: 'modifier-menu' }] },
  { name: 'rapports', path: '/rapports', open: [{ role: 'Imprimer' }] },
  { name: 'utilisateurs', path: '/utilisateurs', open: [{ role: 'Ajouter un utilisateur' }, { sel: '[data-testid=user-list] .list-item >> nth=1', as: 'fiche-utilisateur' }] },
  { name: 'journal', path: '/journal' },
  { name: 'parametres', path: '/parametres' },
  { name: 'compte', path: '/compte' },
  { name: 'notifications', path: '/notifications' },
];
const all = [];
let shots = 0;
for (const [w, h] of SIZES) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'fr-FR', storageState: state, hasTouch: w < 1024, isMobile: w < 768 });
  p = await ctx.newPage();
  p.on('pageerror', (e) => all.push({ size: `${w}x${h}`, screen: '?', type: 'page-error', where: e.message.slice(0, 120) }));
  await p.goto(U);
  await p.waitForFunction(() => !!window.__resto1, null, { timeout: 20000 });
  if (await p.getByRole('button', { name: 'Se connecter' }).count()) {
    await p.getByLabel("Nom d'utilisateur").fill('patron');
    await p.getByLabel('Mot de passe', { exact: true }).fill('Mise-en-page-2026');
    await p.getByRole('button', { name: 'Se connecter' }).click();
  }
  await p.locator('main').first().waitFor();
  await p.addStyleTag({ content: HIDE });
  const check = async (screen, label) => {
    await p.waitForTimeout(250);
    const found = await p.evaluate(audit);
    for (const f of found) all.push({ size: `${w}x${h}`, screen: label ? `${screen} › ${label}` : screen, ...f });
    if (SHOTS && (found.some((f) => f.type !== 'ellipsis') || process.env.ALLSHOTS)) { shots++; await p.screenshot({ path: join(SHOTS, `${w}x${h}-${screen}${label ? '-' + label.replace(/[^\w-]+/g, '_') : ''}.png`) }).catch(() => {}); }
  };
  const closeDialogs = async () => { for (let k = 0; k < 4 && await p.locator('[role=dialog]').count(); k++) { await p.keyboard.press('Escape'); await p.waitForTimeout(120); } };
  for (const s of SCREENS) {
    await p.goto(U + '#' + s.path);
    await p.locator('main').first().waitFor();
    await p.waitForTimeout(350);
    await p.addStyleTag({ content: HIDE });
    if (s.act) await s.act();
    await check(s.name);
    const tabs = p.locator('main [role=tab]');
    const nt = await tabs.count();
    for (let i = 1; i < nt; i++) { const lab = (await tabs.nth(i).innerText()).trim(); await tabs.nth(i).click(); await check(s.name, 'onglet ' + lab); }
    if (nt > 1) await tabs.first().click();
    for (const o of s.open ?? []) {
      if (o.fill) await p.getByLabel(o.fill[0]).fill(o.fill[1]).catch(() => {});
      const loc = typeof o === 'string' ? p.getByTestId(o).first() : o.role ? p.locator('main').getByRole('button', { name: o.role, exact: typeof o.role === 'string' }).first() : p.locator('main').locator(o.sel).first();
      if (!(await loc.count()) || !(await loc.isVisible().catch(() => false))) continue;
      await loc.scrollIntoViewIfNeeded().catch(() => {});
      await loc.click().catch(() => {});
      await p.waitForTimeout(300);
      await check(s.name, typeof o === 'string' ? o : o.as || String(o.role));
      if (o.role === 'Imprimer' || o.as === 'detail-semaine') { const pv = p.getByRole('dialog').getByRole('button', { name: /Imprimer|Aperçu/ }).first(); void pv; }
      // Fenêtre de saisie de dépense : aussi la création de catégorie sur place
      if (typeof o === 'object' && o.role === 'Nouvelle dépense') { const sel = p.getByRole('dialog').getByLabel('Catégorie'); if (await sel.count()) { await sel.selectOption({ label: '+ Nouvelle catégorie…' }).catch(() => {}); await p.getByRole('dialog').getByLabel('Nom de la nouvelle catégorie').fill('Légume').catch(() => {}); await check(s.name, 'nouvelle-categorie'); } }
      await closeDialogs();
    }
  }
  await ctx.close();
}
await browser.close();
server.close();
const real = all.filter((x) => x.type !== 'ellipsis');
const by = {}; for (const x of all) by[x.type] = (by[x.type] ?? 0) + 1;
writeFileSync(process.env.REPORT || join(mkdtempSync(join(tmpdir(), 'layout-')), 'rapport.json'), JSON.stringify(all, null, 1));
for (const x of real) console.log(`FAIL ${x.size} ${x.screen} : ${x.type} ${x.where}${x.text ? ' — ' + x.text : ''}`);
console.log(`\nContrôle d'affichage : ${SIZES.length} tailles d'écran, ${SCREENS.length} écrans. Problèmes : ${JSON.stringify(by)}${SHOTS ? ` · ${shots} captures` : ''}`);
console.log(real.length ? `✗ ${real.length} problème(s) d'affichage` : '✓ Aucun texte qui se chevauche, déborde ou est coupé');
process.exit(real.length ? 1 : 0);
