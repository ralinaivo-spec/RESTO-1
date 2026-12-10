// Tests de calcul (sans navigateur) : chaque fichier tests/*.test.ts est assemblé puis exécuté avec Node.
import * as esbuild from 'esbuild';
import { readdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), 'resto1-unit-'));
let failed = 0;
for (const f of readdirSync(join(root, 'tests')).filter((x) => x.endsWith('.test.ts')).sort()) {
  const file = join(out, f.replace(/\.ts$/, '.mjs'));
  await esbuild.build({ entryPoints: [join(root, 'tests', f)], bundle: true, format: 'esm', platform: 'node', outfile: file, logLevel: 'error' });
  console.log(`\n▶ ${f}`);
  const r = spawnSync(process.execPath, [file], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
console.log(failed ? `\n✗ ${failed} fichier(s) de test en échec` : '\n✓ Tous les tests de calcul passent');
process.exit(failed ? 1 : 0);
