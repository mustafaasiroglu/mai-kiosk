#!/usr/bin/env node
/**
 * Tüm uçtan uca testleri sırayla koşar (K-53): `arena/tests/e2e/*.e2e.mjs` + `arena/games/<id>/tests/*.e2e.mjs`.
 * Argüman verilirse yolunda o metin geçen testler koşar: `node scripts/arena/e2e.mjs lezzet-kesici`.
 * Playwright kurulu değilse her test kendini atlar (K-23).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.e2e.mjs')).map((f) => path.join(dir, f)) : []);
const games = fs.readdirSync(path.join(ROOT, 'arena', 'games'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(ROOT, 'arena', 'games', d.name, 'tests'));
const files = [...list(path.join(ROOT, 'arena', 'tests', 'e2e')), ...games.flatMap(list)].sort();
const filters = process.argv.slice(2);
const chosen = filters.length ? files.filter((f) => filters.some((x) => f.includes(x))) : files;
let failed = 0;
for (const f of chosen) {
  console.log(`\n▶ ${path.relative(ROOT, f)}`);
  const r = spawnSync(process.execPath, [f], { cwd: ROOT, stdio: 'inherit', env: process.env });
  if (r.status !== 0) failed++;
}
console.log(`\nUçtan uca: ${chosen.length - failed}/${chosen.length} test dosyası geçti.`);
process.exit(failed ? 1 : 0);
