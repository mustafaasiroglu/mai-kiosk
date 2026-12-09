#!/usr/bin/env node
/**
 * Yıldız Arena — three.js'nin sabit sürümünü `arena/vendor/three/` altına kopyalar (karar K-12).
 *
 * Kullanım:
 *   node scripts/arena/vendor-three.mjs                  kaynak: <repo>/node_modules/three
 *   node scripts/arena/vendor-three.mjs --from <dizin>   başka bir three paket dizini
 *   node scripts/arena/vendor-three.mjs --dry-run        ne yapılacağını yazar, dosya yazmaz
 *   node scripts/arena/vendor-three.mjs --check          yalnız vendor kopyasını doğrular (kaynak gerekmez)
 *
 * - Beklenen sürüm kök `package.json`daki "three" bağımlılığıdır (^ ~ = v önekleri atılır); yoksa 0.186.1.
 * - Kaynak sürüm farklıysa hiçbir şey kopyalanmaz, çıkış kodu 1.
 * - İdempotent: içerik aynıysa dosya yeniden yazılmaz.
 * - Kopyalanan: build/three.module.js, build/three.core.js, LICENSE + VERSION dosyası.
 * - three.module.js'nin yalnız './three.core.js'i göreli içe aktardığı doğrulanır (çıplak ya da başka
 *   göreli içe aktarma tarayıcıda bundler olmadan çözülemez).
 *
 * Bağımlılık yok; yalnız Node yerleşik modülleri.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_VERSION = '0.186.1';

/** [kaynaktaki göreli yol, vendor dosya adı] */
export const VENDOR_FILES = Object.freeze([
  ['build/three.module.js', 'three.module.js'],
  ['build/three.core.js', 'three.core.js'],
  ['LICENSE', 'LICENSE'],
]);

/** Dosya başına izin verilen içe aktarma belirteçleri. */
export const ALLOWED_IMPORTS = Object.freeze({
  'three.module.js': ['./three.core.js'],
  'three.core.js': [],
});

export class VendorError extends Error {}

/** @returns {string} Depo kökü (bu betik `scripts/arena/` altında). */
export function repoRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
}

/** @returns {string} Vendor hedef dizini. */
export function vendorDir(root = repoRoot()) {
  return path.join(root, 'arena', 'vendor', 'three');
}

/**
 * Kök package.json'daki "three" sürümü (tam sürüm olmalı); yoksa DEFAULT_VERSION.
 * @param {string} root
 * @returns {string}
 */
export function expectedVersion(root = repoRoot()) {
  let pkg = null;
  try {
    pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  } catch {
    return DEFAULT_VERSION;
  }
  const spec =
    (pkg.dependencies && pkg.dependencies.three) ||
    (pkg.devDependencies && pkg.devDependencies.three) ||
    (pkg.optionalDependencies && pkg.optionalDependencies.three);
  if (typeof spec !== 'string' || !spec.trim()) return DEFAULT_VERSION;
  const version = spec.trim().replace(/^[\^~=v]+/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new VendorError(`Kök package.json'daki "three" sürümü tam sürüm olmalı (K-12), bulunan: ${spec}`);
  }
  return version;
}

/**
 * Modül kaynağındaki statik ve dinamik içe aktarma belirteçlerini bulur.
 * @param {string} source
 * @returns {string[]} Sıralı ve tekil.
 */
export function findImportSpecifiers(source) {
  const found = new Set();
  const patterns = [
    /^[ \t]*(?:import|export)\b[^;'"]*?\bfrom\s*(['"])([^'"\n]+)\1/gm,
    /^[ \t]*import\s*(['"])([^'"\n]+)\1/gm,
    /\bimport\s*\(\s*(['"`])([^'"`\n]+)\1\s*\)/g,
  ];
  for (const re of patterns) {
    for (const match of source.matchAll(re)) found.add(match[2]);
  }
  return [...found].sort();
}

/**
 * İçe aktarmaları izin listesiyle karşılaştırır.
 * @param {string} fileName
 * @param {string} source
 * @returns {string[]} Sorun listesi (boşsa geçerli).
 */
export function importProblems(fileName, source) {
  const allowed = ALLOWED_IMPORTS[fileName] || [];
  const actual = findImportSpecifiers(source);
  const problems = [];
  for (const spec of actual) {
    if (!allowed.includes(spec)) problems.push(`${fileName}: izin verilmeyen içe aktarma "${spec}"`);
  }
  for (const spec of allowed) {
    if (!actual.includes(spec)) problems.push(`${fileName}: beklenen içe aktarma yok "${spec}"`);
  }
  return problems;
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function sameContent(file, data) {
  if (!existsSync(file)) return false;
  if (statSync(file).size !== data.length) return false;
  return sha256(readFileSync(file)) === sha256(data);
}

/**
 * Vendor kopyasını doğrular (kaynak gerekmez).
 * @param {{ dest?: string, expected?: string }} [options]
 * @returns {string[]} Sorun listesi (boşsa geçerli).
 */
export function checkVendor({ dest = vendorDir(), expected = expectedVersion() } = {}) {
  const problems = [];
  for (const name of ['three.module.js', 'three.core.js', 'LICENSE', 'VERSION']) {
    if (!existsSync(path.join(dest, name))) problems.push(`eksik dosya: ${name}`);
  }
  if (problems.length) return problems;
  const version = readFileSync(path.join(dest, 'VERSION'), 'utf8').trim();
  if (version !== expected) problems.push(`VERSION ${version}, beklenen ${expected}`);
  for (const name of ['three.module.js', 'three.core.js']) {
    problems.push(...importProblems(name, readFileSync(path.join(dest, name), 'utf8')));
  }
  const core = readFileSync(path.join(dest, 'three.core.js'), 'utf8');
  const revision = /\bconst REVISION = '(\d+)'/.exec(core);
  const minor = expected.split('.')[1];
  if (!revision) problems.push('three.core.js: REVISION bulunamadı');
  else if (revision[1] !== minor) problems.push(`three.core.js: REVISION ${revision[1]}, beklenen ${minor}`);
  const license = readFileSync(path.join(dest, 'LICENSE'), 'utf8');
  if (!/MIT License/.test(license)) problems.push('LICENSE: MIT lisans metni bulunamadı');
  return problems;
}

/**
 * Kaynaktan vendor dizinine idempotent kopyalama.
 * @param {{ from: string, dest?: string, expected?: string, dryRun?: boolean }} options
 * @returns {{ version: string, files: Array<{ name: string, bytes: number, status: string }> }}
 */
export function vendorThree({ from, dest = vendorDir(), expected = expectedVersion(), dryRun = false }) {
  const pkgFile = path.join(from, 'package.json');
  if (!existsSync(pkgFile)) {
    throw new VendorError(`three kaynağı bulunamadı: ${pkgFile}. "--from <dizin>" ile bir three paketi gösterin.`);
  }
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  if (pkg.name !== 'three') throw new VendorError(`Kaynak paket "three" değil: ${pkg.name}`);
  if (pkg.version !== expected) {
    throw new VendorError(`Sürüm uyuşmuyor: kaynak ${pkg.version}, beklenen ${expected}. Hiçbir dosya kopyalanmadı.`);
  }
  const payload = VENDOR_FILES.map(([rel, name]) => {
    const file = path.join(from, rel);
    if (!existsSync(file)) throw new VendorError(`Kaynakta dosya yok: ${rel}`);
    return { name, data: readFileSync(file) };
  });
  const problems = [];
  for (const { name, data } of payload) {
    if (name.endsWith('.js')) problems.push(...importProblems(name, data.toString('utf8')));
  }
  if (problems.length) throw new VendorError(`İçe aktarma denetimi başarısız:\n- ${problems.join('\n- ')}`);

  payload.push({ name: 'VERSION', data: Buffer.from(`${expected}\n`, 'utf8') });
  if (!dryRun) mkdirSync(dest, { recursive: true });
  const files = payload.map(({ name, data }) => {
    const target = path.join(dest, name);
    const same = sameContent(target, data);
    if (!same && !dryRun) writeFileSync(target, data);
    const status = same ? 'değişmedi' : dryRun ? 'kopyalanacak' : 'kopyalandı';
    return { name, bytes: data.length, status };
  });
  return { version: expected, files };
}

/**
 * @param {string[]} argv
 * @returns {{ from: string | null, check: boolean, dryRun: boolean, help: boolean }}
 */
export function parseArgs(argv) {
  const out = { from: null, check: false, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--from') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new VendorError('--from bir dizin bekliyor.');
      out.from = value;
    } else if (arg.startsWith('--from=')) {
      out.from = arg.slice('--from='.length);
      if (!out.from) throw new VendorError('--from bir dizin bekliyor.');
    } else if (arg === '--check') out.check = true;
    else if (arg === '--dry-run') out.dryRun = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
    else throw new VendorError(`Bilinmeyen seçenek: ${arg}`);
  }
  return out;
}

function formatBytes(bytes) {
  const exact = `${bytes.toLocaleString('tr-TR')} bayt`;
  if (bytes < 1024) return exact;
  return `${exact} (${(bytes / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} KB)`;
}

const HELP = `Kullanım: node scripts/arena/vendor-three.mjs [--from <dizin>] [--dry-run] [--check]
  --from <dizin>  three paket dizini (varsayılan: <repo>/node_modules/three)
  --dry-run       yalnız raporla, dosya yazma
  --check         arena/vendor/three kopyasını doğrula (kaynak gerekmez)`;

/**
 * @param {string[]} argv
 * @returns {number} Çıkış kodu.
 */
export function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv);
    if (args.help) {
      console.log(HELP);
      return 0;
    }
    const root = repoRoot();
    const dest = vendorDir(root);
    const expected = expectedVersion(root);
    if (args.check) {
      const problems = checkVendor({ dest, expected });
      if (problems.length) {
        console.error(`arena/vendor/three doğrulanamadı:\n- ${problems.join('\n- ')}`);
        return 1;
      }
      console.log(`arena/vendor/three geçerli (three ${expected}).`);
      return 0;
    }
    const from = path.resolve(args.from || path.join(root, 'node_modules', 'three'));
    const result = vendorThree({ from, dest, expected, dryRun: args.dryRun });
    console.log(`three ${result.version} → ${path.relative(root, dest) || dest}${args.dryRun ? ' (deneme)' : ''}`);
    let total = 0;
    for (const file of result.files) {
      total += file.bytes;
      console.log(`  ${file.name.padEnd(16)} ${formatBytes(file.bytes)} · ${file.status}`);
    }
    console.log(`  toplam           ${formatBytes(total)}`);
    if (!args.dryRun) {
      const problems = checkVendor({ dest, expected });
      if (problems.length) {
        console.error(`Kopya doğrulanamadı:\n- ${problems.join('\n- ')}`);
        return 1;
      }
    }
    return 0;
  } catch (error) {
    if (error instanceof VendorError) {
      console.error(error.message);
      return 1;
    }
    throw error;
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) process.exitCode = main();
