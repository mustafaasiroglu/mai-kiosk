#!/usr/bin/env node
/**
 * Yıldız Arena — build + lint yerine geçen kontrol (karar K-22). Repoda build/lint aracı yok; yeni paket eklenmez.
 *  1. Sözdizimi: arena/**.js ve scripts/arena/*.mjs için `node --check`; arena/server ve scripts/arena *.py için py_compile
 *  2. İçe aktarma çözümleme: göreli `import` / `import()` hedefleri var mı
 *  3. JSON geçerliliği
 *  4. İlk yük bütçesi: hub açılışında yüklenen Arena dosyaları ≤ mevcut ilk yükün %5'i (kabul A-3)
 *  5. Gizli değer taraması (kimlik bilgisi biçimli dize yok; yalnız dosya adı raporlanır)
 *  6. tr-TR kuralı: Arena kodunda yerel ayarsız toUpperCase/toLowerCase yok
 *  7. Arena anahtarları /local-config'e (ENV_FIELDS) girmiyor
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const problems = [];
const notes = [];
const fail = (msg) => problems.push(msg);

function walk(dir, filter, skip = []) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (skip.some((s) => rel(p).startsWith(s))) continue;
    if (e.isDirectory()) out.push(...walk(p, filter, skip));
    else if (filter(p)) out.push(p);
  }
  return out;
}

const SKIP = ['arena/vendor/', 'arena/server/__pycache__', 'arena/server/tests/__pycache__'];
const jsFiles = walk(path.join(ROOT, 'arena'), (p) => /\.(m?js)$/.test(p), SKIP).concat(walk(path.join(ROOT, 'scripts/arena'), (p) => /\.mjs$/.test(p)));
const pyFiles = walk(path.join(ROOT, 'arena/server'), (p) => p.endsWith('.py'), SKIP).concat(walk(path.join(ROOT, 'scripts/arena'), (p) => p.endsWith('.py')));

// 1. Sözdizimi
for (const f of jsFiles) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) fail(`sözdizimi: ${rel(f)}\n${(r.stderr || '').split('\n').slice(0, 4).join('\n')}`);
}
const python = ['python3', 'python', 'py'].find((cmd) => spawnSync(cmd, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'], { encoding: 'utf8' }).status === 0);
if (!python) notes.push('Python 3.10+ bulunamadı; .py sözdizimi denetimi atlandı.');
else if (pyFiles.length) {
  const r = spawnSync(python, ['-c', 'import sys, py_compile\nfor f in sys.argv[1:]:\n    py_compile.compile(f, doraise=True, cfile=None if False else None)', ...pyFiles], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  if (r.status !== 0) fail(`python sözdizimi:\n${(r.stderr || '').split('\n').slice(-6).join('\n')}`);
}

// 2. İçe aktarma çözümleme
const IMPORT_RE = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|export\s[^'"]*?from\s*|import\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
for (const f of jsFiles.filter((p) => !rel(p).startsWith('arena/tests/'))) {
  const src = stripComments(fs.readFileSync(f, 'utf8'));
  for (const m of src.matchAll(IMPORT_RE)) {
    const target = path.resolve(path.dirname(f), m[1].split('?')[0]);
    if (!fs.existsSync(target)) fail(`içe aktarma bulunamadı: ${rel(f)} → ${m[1]}`);
  }
}

// 3. JSON
for (const f of walk(path.join(ROOT, 'arena'), (p) => p.endsWith('.json'), SKIP)) {
  try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { fail(`JSON geçersiz: ${rel(f)} (${e.message})`); }
}

// 4. İlk yük bütçesi
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const refs = [...html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="([^"]+)"/g)].map((m) => m[1].split('?')[0]).filter((u) => !/^https?:/.test(u));
const size = (u) => { try { return fs.statSync(path.join(ROOT, u)).size; } catch { return 0; } };
const arenaBoot = ['arena/arena.config.json', 'arena/ui/glyphs.js'];
const arenaRefs = refs.filter((u) => u.startsWith('arena/')).concat(arenaBoot);
const baseBytes = size('index.html') + refs.filter((u) => !u.startsWith('arena/')).reduce((s, u) => s + size(u), 0);
const arenaBytes = arenaRefs.reduce((s, u) => s + size(u), 0);
const ratio = arenaBytes / baseBytes;
notes.push(`ilk yük: mevcut ${(baseBytes / 1024).toFixed(0)} KB, Arena eki ${(arenaBytes / 1024).toFixed(1)} KB (%${(ratio * 100).toFixed(2)}; sınır %5)`);
if (ratio > 0.05) fail(`ilk yük bütçesi aşıldı: %${(ratio * 100).toFixed(2)} > %5`);
if (/three/i.test(arenaRefs.join(' '))) fail('Three.js ilk yükte olmamalı');

// 5. Gizli değer taraması (değer yazdırılmaz)
// Desenler parçalardan kurulur; bu dosyanın kendisi de taramada temiz kalır.
const SECRET_RE = [
  ['s' + 'ig=', '[A-Za-z0-9%]{16,}'], ['Account' + 'Key=', '[A-Za-z0-9+/]{20,}'], ['SharedAccess' + 'Signature=', ''],
  ['-----BEGIN ', '[A-Z ]*PRIVATE ' + 'KEY-----'], ['gh' + 'p_', '[A-Za-z0-9]{20,}'], ['github' + '_pat_', '[A-Za-z0-9_]{20,}'], ['AK' + 'IA', '[0-9A-Z]{16}'],
].map(([a, b]) => new RegExp(a.replace(/[-]/g, '\\-') + b)).concat([new RegExp('["\']?(api[-_]?key|subscription[-_]?key)["\']?\\s*[:=]\\s*["\'][A-Za-z0-9]{24,}["\']', 'i')]);
const scan = walk(path.join(ROOT, 'arena'), (p) => /\.(m?js|py|json|md|css|html)$/.test(p), ['arena/vendor/'])
  .concat(walk(path.join(ROOT, 'scripts/arena'), () => true), walk(path.join(ROOT, 'docs/arena'), () => true))
  .concat(['.env.example', 'index.html', 'local_server.py'].map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f)))
  .filter((f) => rel(f) !== 'scripts/arena/check.mjs');
for (const f of scan) {
  const src = fs.readFileSync(f, 'utf8');
  if (SECRET_RE.some((re) => re.test(src))) fail(`kimlik bilgisi biçimli içerik: ${rel(f)}`);
}

// 6. tr-TR kuralı
for (const f of jsFiles.filter((p) => rel(p).startsWith('arena/') && !rel(p).startsWith('arena/tests/'))) {
  const src = fs.readFileSync(f, 'utf8');
  const lines = src.split('\n');
  lines.forEach((line, i) => { if (/\.to(Upper|Lower)Case\(\)/.test(line)) fail(`tr-TR kuralı: ${rel(f)}:${i + 1} — toLocaleUpperCase('tr-TR') / toLocaleLowerCase('tr-TR') kullan`); });
}

// 7. Arena anahtarları tarayıcıya gitmiyor
const ls = fs.existsSync(path.join(ROOT, 'local_server.py')) ? fs.readFileSync(path.join(ROOT, 'local_server.py'), 'utf8') : '';
const envFields = /ENV_FIELDS\s*=\s*\{([\s\S]*?)\}/.exec(ls)?.[1] || '';
if (/ARENA_|CONTENT_SAFETY|STORAGE_CONNECTION/.test(envFields)) fail('Arena anahtarı ENV_FIELDS (/local-config) içinde');

const ok = problems.length === 0;
console.log(`Yıldız Arena kontrolü — ${jsFiles.length} JS, ${pyFiles.length} Python dosyası`);
for (const n of notes) console.log(`  · ${n}`);
if (ok) console.log('  ✓ sözdizimi, içe aktarma, JSON, bütçe, gizli değer, tr-TR ve anahtar ayrımı temiz');
else { console.error(`  ✗ ${problems.length} sorun:`); for (const p of problems) console.error(`    - ${p}`); }
process.exit(ok ? 0 : 1);
