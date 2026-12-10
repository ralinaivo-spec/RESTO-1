// Génère les icônes de RESTO-1 (assiette, fourchette et couteau sur fond bordeaux).
// Lancer : node scripts/icons.mjs (nécessite Playwright et Chromium).
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
import { writeFileSync } from 'node:fs';
const svg = (full, scale = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#A82536"/><stop offset="1" stop-color="#6E1421"/></linearGradient></defs>
  <clipPath id="r"><rect width="512" height="512" rx="${full ? 0 : 116}"/></clipPath>
  <g clip-path="url(#r)"><rect width="512" height="512" fill="url(#bg)"/></g>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)" fill="none" stroke="#F6EBDD" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="256" cy="262" r="118" stroke-width="22"/>
    <circle cx="256" cy="262" r="62" stroke-width="12" opacity=".75"/>
    <path d="M92 132v68a22 22 0 0 0 22 22v170M114 132v68M136 132v68" stroke-width="18"/>
    <path d="M420 132c-24 16-32 48-32 80s8 44 32 44v136" stroke-width="18"/>
  </g>
</svg>`;
writeFileSync('public/icons/icon.svg', svg(false));
const b = await chromium.launch({ executablePath: process.env.CHROME || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome' });
const p = await b.newPage();
const render = async (s, size, file, transparent = true) => {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<html><body style="margin:0;background:transparent">${s.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`);
  await p.screenshot({ path: file, omitBackground: transparent, clip: { x: 0, y: 0, width: size, height: size } });
};
await render(svg(false), 192, 'public/icons/icon-192.png');
await render(svg(false), 512, 'public/icons/icon-512.png');
await render(svg(true, 0.78), 512, 'public/icons/icon-maskable-512.png', false);
await render(svg(true, 0.78), 192, 'public/icons/icon-maskable-192.png', false);
await render(svg(true, 0.9), 180, 'public/icons/apple-touch-icon.png', false);
await b.close();
console.log('Icônes générées');
