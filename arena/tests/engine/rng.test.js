/**
 * arena/engine/rng.js — belirlenimcilik ve kiosk-engine.js'deki mulberry32 ile birebir eşdeğerlik.
 * kiosk-engine.js değiştirilmez; fonksiyon metni okunup `vm` ile ayrı bağlamda çalıştırılır.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRng, hashSeed, mulberry32, randomSeed } from '../../engine/rng.js';

const KIOSK_SOURCE = readFileSync(new URL('../../../kiosk-engine.js', import.meta.url), 'utf8');

/** kiosk-engine.js'den üst düzey bir fonksiyonun metnini çıkarıp ayrı bağlamda derler. */
function kioskFunction(name) {
  const header = `function ${name}(`;
  const start = KIOSK_SOURCE.indexOf(header);
  assert.ok(start >= 0, `kiosk-engine.js içinde ${name} bulunamadı`);
  const end = KIOSK_SOURCE.indexOf('\n}\n', start);
  assert.ok(end > start, `${name} fonksiyonunun sonu bulunamadı`);
  return vm.runInNewContext(`(${KIOSK_SOURCE.slice(start, end + 2)})`);
}

const kioskMulberry32 = kioskFunction('mulberry32');
const kioskHashStr = kioskFunction('hashStr');

const SEEDS = [0, 1, 7, 31, 42, 77, 7919, 123456789, 2 ** 31, 2 ** 32 - 1, -5, 3.75];

test('mulberry32 kiosk-engine.js ile aynı tohumdan aynı diziyi üretir', () => {
  for (const seed of SEEDS) {
    const kiosk = kioskMulberry32(seed);
    const raw = mulberry32(seed);
    const rng = createRng(seed);
    for (let i = 0; i < 1000; i++) {
      const expected = kiosk();
      assert.equal(raw(), expected, `ham üreteç, tohum ${seed}, adım ${i}`);
      assert.equal(rng.next(), expected, `createRng, tohum ${seed}, adım ${i}`);
    }
  }
});

test('aynı tohum aynı değerleri, farklı tohum farklı değerleri verir', () => {
  const a = createRng(2026);
  const b = createRng(2026);
  const c = createRng(2027);
  const seqA = Array.from({ length: 50 }, () => a.next());
  const seqB = Array.from({ length: 50 }, () => b.next());
  const seqC = Array.from({ length: 50 }, () => c.next());
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
  for (const v of seqA) assert.ok(v >= 0 && v < 1);
  assert.equal(a.seed, 2026);
});

test('metin tohumu kiosk-engine.js hashStr (FNV-1a) ile aynı özetlenir', () => {
  for (const text of ['Lezzet Kesici', 'gofret-kulesi', 'Yıldız Koşusu', 'ĞÜŞİÖÇ', '']) {
    assert.equal(hashSeed(text), kioskHashStr(text));
    assert.equal(createRng(text).seed, kioskHashStr(text));
  }
  assert.equal(hashSeed(-1), 4294967295);
});

test('float ve int sınırlar içinde kalır; int tüm değerleri üretir', () => {
  const rng = createRng(99);
  const faces = new Set();
  for (let i = 0; i < 5000; i++) {
    const f = rng.float(2, 5);
    assert.ok(f >= 2 && f < 5);
    const n = rng.int(1, 6);
    assert.ok(Number.isInteger(n) && n >= 1 && n <= 6);
    faces.add(n);
  }
  assert.equal(faces.size, 6);
  assert.equal(rng.int(3, 3), 3);
  const unit = rng.float();
  assert.ok(unit >= 0 && unit < 1);
  assert.throws(() => rng.int(5, 1), RangeError);
  assert.throws(() => rng.int(0, Infinity), RangeError);
});

test('pick, chance ve shuffle belirlenimli; shuffle yerinde karıştırır', () => {
  const items = ['bisküvi', 'gofret', 'çikolata', 'kek'];
  assert.equal(createRng(5).pick([]), undefined);
  assert.equal(createRng(5).pick(items), createRng(5).pick(items));

  const rng = createRng(11);
  for (let i = 0; i < 200; i++) {
    assert.equal(rng.chance(0), false);
    assert.equal(rng.chance(1), true);
  }

  const arr = Array.from({ length: 20 }, (_, i) => i);
  const same = rng.shuffle(arr);
  assert.equal(same, arr, 'aynı dizi döner');
  assert.deepEqual([...arr].sort((x, y) => x - y), Array.from({ length: 20 }, (_, i) => i));
  const x = createRng(8).shuffle(Array.from({ length: 20 }, (_, i) => i));
  const y = createRng(8).shuffle(Array.from({ length: 20 }, (_, i) => i));
  assert.deepEqual(x, y);
  assert.notDeepEqual(x, Array.from({ length: 20 }, (_, i) => i));
});

test('fork: aynı salt her zaman aynı alt dizi; ana diziyi etkilemez', () => {
  const parent = createRng(9);
  const childA = parent.fork('dalga');
  for (let i = 0; i < 5; i++) parent.next();
  const childB = parent.fork('dalga');
  const childC = parent.fork('parçacık');
  const seqA = Array.from({ length: 20 }, () => childA.next());
  const seqB = Array.from({ length: 20 }, () => childB.next());
  const seqC = Array.from({ length: 20 }, () => childC.next());
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);

  const fresh = createRng(9);
  const control = createRng(9);
  control.fork('dalga').next();
  for (let i = 0; i < 20; i++) assert.equal(control.next(), fresh.next());
});

test('randomSeed uint32 döndürür; tohumsuz createRng rastgele tohum alır', () => {
  const seeds = new Set();
  for (let i = 0; i < 20; i++) {
    const s = randomSeed();
    assert.ok(Number.isInteger(s) && s >= 0 && s < 2 ** 32);
    seeds.add(s);
  }
  assert.ok(seeds.size > 1);
  const rng = createRng();
  assert.ok(Number.isInteger(rng.seed));
  const replay = createRng(rng.seed);
  assert.equal(replay.next(), rng.next());
});
