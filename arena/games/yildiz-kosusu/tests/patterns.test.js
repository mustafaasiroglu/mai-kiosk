/**
 * spec 03 §6: elle tasarlanmış desen kütüphanesi — en az 24 desen, her seviyeden (1–4) en az 6. Her desen, bildirdiği her
 * seviyede o seviyenin en yüksek hızına göre adalet kurallarını (spec 03 §4) kendi başına sağlar; aynalanmış hali de.
 * Parça başı / sonu boşlukları komşu desen ne olursa olsun kural 2'yi parça sınırında da sağlatır.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { PATTERNS, OPENING, HINT_TEXTS, CELL, mirrorRow } from '../patterns.js';
import { createChunk, instantiate } from '../generator.js';
import { validateChunk, rowPassable } from '../fairness.js';
import { OBSTACLE, GAP, levelMaxSpeed, starCap, nominalDistance, levelAt, nominalTime } from '../world.js';

const cfg = { ...DEFAULTS };
const L = cfg.chunkLength;
const rngStub = { float: (a = 0) => a };

/** Desenin seviyesine denk gelen bir parça başlangıcı (o seviyenin sonuna yakın: en yüksek hız). */
function z0ForLevel(level) {
  const end = level === 1 ? cfg.level2At : level === 2 ? cfg.level3At : level === 3 ? cfg.level4At : 170;
  return Math.floor(nominalDistance(end - 0.5, cfg) / L) * L;
}

function rowsOf(p) {
  return p.rows.map((r) => {
    const cells = [...r.o].map((ch) => CELL[ch]);
    const len = Math.max(...cells.map((c) => (c === GAP ? r.gap : c ? OBSTACLE[c].len : 0)));
    return { z: r.z, zEnd: r.z + len, cells };
  });
}

test('en az 24 desen, her seviyeden en az 6; kimlikler benzersiz; ağırlıklar pozitif', () => {
  assert.ok(PATTERNS.length >= 24, `${PATTERNS.length} desen`);
  for (const level of [1, 2, 3, 4]) {
    const n = PATTERNS.filter((p) => p.levels.includes(level)).length;
    assert.ok(n >= 6, `seviye ${level}: ${n} desen`);
  }
  const ids = PATTERNS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(PATTERNS.every((p) => p.w > 0 && p.levels.length > 0));
  // Desenlerde her engel türü kullanılır (alçak, kiriş, duvar, boşluk, gezgin)
  const kinds = new Set(PATTERNS.flatMap((p) => p.rows.flatMap((r) => [...r.o].filter((c) => c !== '.'))));
  assert.deepEqual([...kinds].sort(), ['B', 'G', 'L', 'M', 'W']);
});

test('her desen bildirdiği her seviyede (en yüksek hızda) ve aynalanınca adil: kural 1–4, yıldız sınırı', () => {
  for (const p of PATTERNS) {
    for (const level of p.levels) {
      for (const mirrored of [false, true]) {
        const c = createChunk();
        c.index = 99;
        c.z0 = z0ForLevel(level);
        c.level = level;
        c.patternId = p.id;
        c.mirrored = mirrored;
        instantiate(c, p, mirrored, cfg, rngStub);
        const problems = validateChunk(c, null, cfg).filter((x) => !/açılışı/.test(x));
        assert.deepEqual(problems, [], `${p.id} seviye ${level}${mirrored ? ' (ayna)' : ''}`);
        assert.ok(c.nStars <= starCap(level, cfg), `${p.id}: ${c.nStars} yıldız`);
      }
    }
  }
});

test('sıra aralıkları ve parça başı / sonu boşlukları seviyenin en yüksek hızına göre (kural 2, parça sınırında da)', () => {
  for (const p of PATTERNS) {
    const rows = rowsOf(p);
    const maxLevel = Math.max(...p.levels);
    const need = levelMaxSpeed(maxLevel, cfg) * cfg.rowGapSec;
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i].z - rows[i - 1].zEnd >= need - 1e-9, `${p.id}: sıra ${i} aralığı ${(rows[i].z - rows[i - 1].zEnd).toFixed(2)} < ${need.toFixed(2)}`);
    if (rows.length) {
      assert.ok(rows[0].z >= need / 2 - 1e-9, `${p.id}: baş boşluğu ${rows[0].z} < ${(need / 2).toFixed(2)}`);
      assert.ok(L - rows[rows.length - 1].zEnd >= need / 2 - 1e-9, `${p.id}: son boşluğu ${(L - rows[rows.length - 1].zEnd).toFixed(2)} < ${(need / 2).toFixed(2)}`);
    }
    for (const r of rows) assert.ok(rowPassable(r.cells), `${p.id}: z=${r.z} geçilemez`);
    // Gezgin blok yalnız iki komşu şeritte, üçüncü şerit boş
    for (const r of p.rows) {
      const m = [...r.o].map((ch, i) => (ch === 'M' ? i : -1)).filter((i) => i >= 0);
      if (m.length) {
        assert.equal(m.length, 2, `${p.id}: gezgin iki şeritte`);
        assert.equal(m[1] - m[0], 1);
        assert.equal([...r.o].filter((ch) => ch === '.').length, 1, `${p.id}: gezgin sırasında bir şerit boş`);
      }
    }
  }
});

test('yer yıldızları parça sonunda komşu parçanın ilk engeline götürmez; güç noktaları z ≤ 30 m (kural 4 parça sınırında)', () => {
  for (const p of PATTERNS) {
    const maxLevel = Math.max(...p.levels);
    const v = levelMaxSpeed(maxLevel, cfg);
    const head = (v * cfg.rowGapSec) / 2;
    for (const s of p.stars) {
      if (s.kind !== 'line') continue;
      const last = s.z + (s.n - 1) * s.step;
      assert.ok(last <= L + head - v * cfg.starClearSec + 1e-9, `${p.id}: son yıldız ${last} m, sonraki parçanın ilk sırasına çok yakın`);
    }
    for (const sp of p.spots) assert.ok(sp.z <= 30 && sp.z + cfg.powerClearM < L + head, `${p.id}: güç noktası ${sp.z}`);
  }
});

test('aynalama sol ↔ sağ şeritleri değiştirir, ortayı korur', () => {
  assert.equal(mirrorRow('LW.'), '.WL');
  assert.equal(mirrorRow('MM.'), '.MM');
  assert.equal(mirrorRow('.B.'), '.B.');
});

test('başlangıç (spec 03 §3): ilk 5 sn boş yol; ipucu glifleri "← → kaydır", "↑ zıpla", "↓ kay" sırayla, her biri ilgili engelin hemen önünde', () => {
  assert.deepEqual([...HINT_TEXTS], ['← → kaydır', '↑ zıpla', '↓ kay']);
  const rows = [];
  const hints = [];
  OPENING.forEach((ch, i) => {
    for (const r of ch.rows) rows.push({ z: i * L + r.z, o: r.o });
    for (const [id, z] of ch.hints) hints.push({ id, z: i * L + z });
  });
  // İlk engel 5 sn'den önce değil (boş başlangıç yolu)
  assert.ok(nominalTime(rows[0].z, cfg) >= cfg.startRoadSec, `ilk engel ${nominalTime(rows[0].z, cfg).toFixed(2)} sn`);
  assert.deepEqual(hints.map((h) => h.id), [0, 1, 2], 'glifler sırayla');
  // Her glif ilgili engelin 15 m içinde önünde: kaydır → tek engel, zıpla → tam alçak sıra, kay → tam kiriş sırası
  const target = [rows[0], rows[1], rows[2]];
  hints.forEach((h, i) => {
    const d = target[i].z - h.z;
    assert.ok(d > 4 && d <= 15, `glif ${i}: engelden ${d} m önce`);
  });
  assert.equal(rows[0].o, '.L.', 'şerit değiştir (ya da zıpla): orta şeritte tek engel');
  assert.equal(rows[1].o, 'LLL', 'zıpla');
  assert.equal(rows[2].o, 'BBB', 'kay');
  assert.ok(Math.abs(nominalTime(rows[1].z, cfg) - 7.5) < 0.5 && Math.abs(nominalTime(rows[2].z, cfg) - 10) < 0.3);
  assert.equal(levelAt(nominalTime(OPENING.length * L, cfg), cfg), 1);
});
