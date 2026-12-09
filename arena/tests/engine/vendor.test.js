/**
 * arena/vendor/three — dosyaların varlığı, VERSION, göreli içe aktarma kuralı ve
 * scripts/arena/vendor-three.mjs betiğinin yazma yapmayan modları.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_VERSION,
  VendorError,
  checkVendor,
  expectedVersion,
  findImportSpecifiers,
  importProblems,
  parseArgs,
  vendorThree,
} from '../../../scripts/arena/vendor-three.mjs';

const VENDOR = new URL('../../vendor/three/', import.meta.url);
const SCRIPT = fileURLToPath(new URL('../../../scripts/arena/vendor-three.mjs', import.meta.url));
const LOCAL_THREE = '/opt/appbuilder/templates/v1/node_modules/three';

const read = (name) => readFileSync(new URL(name, VENDOR), 'utf8');

test('vendor dosyaları mevcut; VERSION 0.186.1; lisans MIT', () => {
  for (const name of ['three.module.js', 'three.core.js', 'LICENSE', 'VERSION']) {
    assert.ok(existsSync(new URL(name, VENDOR)), `${name} eksik`);
  }
  assert.equal(read('VERSION').trim(), '0.186.1');
  assert.equal(DEFAULT_VERSION, '0.186.1');
  assert.match(read('LICENSE'), /The MIT License/);
  assert.match(read('three.core.js'), /const REVISION = '186'/);
});

test('three.module.js yalnız ./three.core.js içe aktarır; three.core.js hiçbir şey içe aktarmaz', () => {
  assert.deepEqual(findImportSpecifiers(read('three.module.js')), ['./three.core.js']);
  assert.deepEqual(findImportSpecifiers(read('three.core.js')), []);
  assert.deepEqual(checkVendor(), []);
});

test('findImportSpecifiers çıplak, göreli ve dinamik içe aktarmaları yakalar', () => {
  const source = [
    "import { a } from './a.js';",
    'import {',
    '  b,',
    '  c',
    "} from \"three/addons/x.js\";",
    "export { d } from '../d.js';",
    "export * from './e.js';",
    "import './side-effect.js';",
    "const lazy = () => import('./lazy.js');",
    "const text = 'import nothing from here';",
  ].join('\n');
  assert.deepEqual(findImportSpecifiers(source), [
    '../d.js',
    './a.js',
    './e.js',
    './lazy.js',
    './side-effect.js',
    'three/addons/x.js',
  ]);
  assert.deepEqual(importProblems('three.core.js', "import x from 'three';"), [
    'three.core.js: izin verilmeyen içe aktarma "three"',
  ]);
  assert.equal(importProblems('three.module.js', '').length, 1, 'beklenen içe aktarma yoksa sorun');
});

test('beklenen sürüm kök package.json\'dan (yoksa 0.186.1); argümanlar ayrıştırılır', () => {
  assert.equal(expectedVersion(), '0.186.1');
  assert.deepEqual(parseArgs(['--from', '/x', '--dry-run']), { from: '/x', check: false, dryRun: true, help: false });
  assert.deepEqual(parseArgs(['--from=/y', '--check']), { from: '/y', check: true, dryRun: false, help: false });
  assert.throws(() => parseArgs(['--from']), VendorError);
  assert.throws(() => parseArgs(['--bilinmeyen']), VendorError);
});

test('betik --check ile kopyayı doğrular (yazma yok)', () => {
  const result = spawnSync(process.execPath, [SCRIPT, '--check'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /geçerli \(three 0\.186\.1\)/);
});

test('kaynak sürümü uyuşmazsa hiçbir şey yazılmaz; deneme modunda kopya güncel görünür', (t) => {
  if (!existsSync(`${LOCAL_THREE}/package.json`)) {
    t.skip('yerel three kaynağı bu makinede yok');
    return;
  }
  assert.throws(
    () => vendorThree({ from: LOCAL_THREE, expected: '0.0.1', dryRun: true }),
    (error) => error instanceof VendorError && /Sürüm uyuşmuyor/.test(error.message),
  );
  const result = vendorThree({ from: LOCAL_THREE, dryRun: true });
  assert.equal(result.version, '0.186.1');
  assert.deepEqual(
    result.files.map((f) => [f.name, f.status]),
    [
      ['three.module.js', 'değişmedi'],
      ['three.core.js', 'değişmedi'],
      ['LICENSE', 'değişmedi'],
      ['VERSION', 'değişmedi'],
    ],
  );
  assert.ok(result.files.every((f) => f.bytes > 0));
});
