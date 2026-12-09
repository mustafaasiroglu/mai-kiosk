/**
 * spec 03 §13 madde 2: "Üretici hiçbir zaman geçilemez bir sıra üretmez (10.000 parçalık simülasyon testi)".
 * 200 tohum × 55 parça (her tohum seviye 1–4'ün hepsinden geçer) + 4 uzun koşu × 1.500 parça = 17.000 parça üretilir ve
 * her biri üreticiden BAĞIMSIZ olarak yeniden denetlenir: kural 1 (her sırada geçilebilir seçenek), kural 2 (ardışık sıralar
 * arası ≥ nominal hız × 0,55 sn, parça sınırında da), kural 3 (yıldızlar kaçınılmaz engele götürmez; yay = zıplama yayı ve
 * temiz geçer), kural 4 (güç şeridinde önündeki 10 m'de engel yok); engel türleri ilk çıktıkları andan önce gelmez; aynı
 * desen art arda gelmez; güç 12–18 sn'de bir; parça başına yıldız sınırı. Ayrıca şerit-zaman erişilebilirlik denetimi ve
 * gerçek fizikle bot koşusu (180 sn, 30 m okuma) — hiçbir tohumda çarpışma yok.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { createGenerator, createChunk } from '../generator.js';
import { validateChunk, chunkTail, chunkRows, rowOptions } from '../fairness.js';
import { PATTERNS } from '../patterns.js';
import {
  LOW, BEAM, WALL, GAP, MOVER, nominalTime, speedAtDistance, levelAt, unlockSec, starCap, nominalDistance,
} from '../world.js';
import { runWithBot } from './util.js';
import { COMPLETE } from '../sim.js';

const cfg = { ...DEFAULTS };
const L = cfg.chunkLength;

/** Üreticiyi `n` parça koşar; her parçayı bağımsız denetimden geçirir ve özet toplar. */
function generate(seed, n, sink) {
  const gen = createGenerator(cfg, seed);
  const pool = [createChunk(), createChunk()];
  let tail = null;
  let prevId = '';
  for (let i = 0; i < n; i++) {
    const c = pool[i % 2];
    gen.fill(c);
    sink.chunks++;
    sink.levels[c.level]++;
    const problems = validateChunk(c, tail, cfg);
    if (problems.length) sink.problems.push(...problems.slice(0, 3));
    if (c.patternId === prevId && !c.patternId.startsWith('acilis')) sink.repeats++;
    prevId = c.patternId;
    sink.used.set(c.patternId, (sink.used.get(c.patternId) || 0) + 1);
    if (c.nStars > starCap(c.level, cfg)) sink.overCap++;
    for (const r of chunkRows(c)) {
      sink.rows++;
      const opts = rowOptions(r.cells);
      if (!opts.some((o) => o !== null)) sink.impassable++;
      // Erişilebilirlik: önceki sıranın her seçeneğinden bu sıranın en az bir seçeneğine şerit değişimi yetişir
      if (sink.lastRow) {
        const dt = (r.z - sink.lastRow.zEnd) / speedAtDistance(r.z, cfg);
        const from = rowOptions(sink.lastRow.cells).map((o, lane) => (o ? lane : -1)).filter((x) => x >= 0);
        const to = opts.map((o, lane) => (o ? lane : -1)).filter((x) => x >= 0);
        for (const a of from) if (!to.some((b) => Math.abs(a - b) * (cfg.laneChangeMs / 1000) <= dt - 0.25)) sink.unreachable++;
        sink.minGapSec = Math.min(sink.minGapSec, dt);
      }
      sink.lastRow = r;
      for (const t of r.cells) if (t) {
        sink.types.add(t);
        const at = nominalTime(r.z, cfg);
        if (at + 1e-9 < unlockSec(t, cfg)) sink.early++;
        sink.first[t] = Math.min(sink.first[t] ?? Infinity, at);
      }
    }
    if (c.hasPower) {
      const t = nominalTime(c.power.z, cfg);
      if (sink.lastPowerT !== null) sink.powerGaps.push(t - sink.lastPowerT);
      else sink.firstPower.push(t);
      sink.lastPowerT = t;
      sink.slots[c.power.slot]++;
    }
    tail = chunkTail(c);
  }
  sink.rejected += gen.stats.rejected;
  sink.fallbacks += gen.stats.fallbacks;
}

function newSink() {
  return { chunks: 0, rows: 0, problems: [], repeats: 0, impassable: 0, unreachable: 0, early: 0, overCap: 0, rejected: 0, fallbacks: 0, minGapSec: Infinity, powerGaps: [], firstPower: [], lastPowerT: null, lastRow: null, used: new Map(), levels: [0, 0, 0, 0, 0], types: new Set(), first: {}, slots: [0, 0, 0, 0] };
}

test('10.000+ parça (200 tohum × 55 + 4 × 1.500): adalet kuralları hiç ihlal edilmez, geçilemez sıra yok', () => {
  const sink = newSink();
  for (let seed = 1; seed <= 200; seed++) {
    sink.lastPowerT = null;
    sink.lastRow = null;
    generate(seed * 7919, 55, sink);
  }
  for (const seed of [11, 2026, 4294967295, 123456789]) {
    sink.lastPowerT = null;
    sink.lastRow = null;
    generate(seed, 1500, sink);
  }
  assert.ok(sink.chunks >= 10_000, `${sink.chunks} parça`);
  assert.deepEqual(sink.problems.slice(0, 5), [], 'bağımsız denetim: kural 1–4 ihlali yok');
  assert.equal(sink.impassable, 0, 'geçilemez sıra yok');
  assert.equal(sink.unreachable, 0, 'her sıranın seçeneğine önceki sıradan şerit değişimiyle yetişilir');
  assert.ok(sink.minGapSec >= cfg.rowGapSec - 1e-9, `en kısa sıra aralığı ${sink.minGapSec.toFixed(3)} sn`);
  assert.equal(sink.repeats, 0, 'aynı desen art arda gelmez');
  assert.equal(sink.early, 0, 'engel türü ilk çıktığı andan önce gelmez');
  assert.equal(sink.overCap, 0, 'parça başına yıldız sınırı');
  assert.equal(sink.rejected, 0, 'üreticinin kendi doğrulaması da hiçbir adayı reddetmedi (desenler tasarım gereği adil)');
  assert.equal(sink.fallbacks, 0);
  // Her seviyeden bolca parça; her desen kullanıldı; her tür çıktı
  for (const level of [1, 2, 3, 4]) assert.ok(sink.levels[level] >= 800, `seviye ${level}: ${sink.levels[level]} parça`);
  for (const p of PATTERNS) assert.ok((sink.used.get(p.id) || 0) > 20, `${p.id} kullanıldı (${sink.used.get(p.id) || 0})`);
  assert.deepEqual([...sink.types].sort(), [LOW, BEAM, WALL, GAP, MOVER].sort());
  // İlk çıkış anları spec 03 §4 tablosuna yakın (ilk tam desen parçasına denk gelir)
  assert.ok(sink.first[LOW] >= 5 && sink.first[LOW] < 6, `alçak ${sink.first[LOW]}`);
  assert.ok(sink.first[BEAM] >= 10 && sink.first[BEAM] < 11, `kiriş ${sink.first[BEAM]}`);
  assert.ok(sink.first[WALL] >= 15 && sink.first[WALL] < 17, `duvar ${sink.first[WALL]}`);
  assert.ok(sink.first[GAP] >= 25 && sink.first[GAP] < 28, `boşluk ${sink.first[GAP]}`);
  assert.ok(sink.first[MOVER] >= 60 && sink.first[MOVER] < 63, `gezgin ${sink.first[MOVER]}`);
  // Güç 12–18 sn'de bir (nominal zaman), ilki 12–18 sn; yuvalar dengeli (karıştırılmış torba)
  assert.ok(sink.powerGaps.length > 1000);
  assert.ok(Math.min(...sink.powerGaps) >= cfg.powerMinSec - 1e-6 && Math.max(...sink.powerGaps) <= cfg.powerMaxSec + 1e-6, `güç aralığı ${Math.min(...sink.powerGaps).toFixed(2)}–${Math.max(...sink.powerGaps).toFixed(2)} sn`);
  assert.ok(sink.firstPower.every((t) => t >= cfg.powerMinSec - 1e-6 && t <= cfg.powerMaxSec + 1e-6));
  const total = sink.slots.reduce((a, b) => a + b, 0);
  for (const n of sink.slots) assert.ok(Math.abs(n / total - 0.25) < 0.02, `yuva dağılımı ${sink.slots}`);
});

test('seviye ağırlıklı seçim: her seviyede yalnız o seviyenin desenleri; ağırlığa göre dağılım', () => {
  const byLevel = [null, new Map(), new Map(), new Map(), new Map()];
  for (let seed = 1; seed <= 120; seed++) {
    const gen = createGenerator(cfg, seed);
    const c = createChunk();
    for (let i = 0; i < 80; i++) {
      gen.fill(c);
      if (c.patternId.startsWith('acilis')) continue;
      byLevel[c.level].set(c.patternId, (byLevel[c.level].get(c.patternId) || 0) + 1);
    }
  }
  for (const level of [1, 2, 3, 4]) {
    for (const id of byLevel[level].keys()) assert.ok(PATTERNS.find((p) => p.id === id).levels.includes(level), `${id} seviye ${level}'de çıkmamalı`);
  }
  // Seviye 4: ağırlık 3 olan desen, ağırlık 2 olandan belirgin sık
  const l4 = byLevel[4];
  const w3 = PATTERNS.filter((p) => p.levels.includes(4) && p.w === 3).map((p) => l4.get(p.id) || 0);
  const w2 = PATTERNS.filter((p) => p.levels.includes(4) && p.w === 2).map((p) => l4.get(p.id) || 0);
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(avg(w3) > avg(w2) * 1.2, `ağırlık 3 ort. ${avg(w3).toFixed(0)}, ağırlık 2 ort. ${avg(w2).toFixed(0)}`);
});

test('tohum belirlenimliliği: aynı tohum → aynı yol (desen, aynalama, engel, yıldız, güç); farklı tohum → farklı', () => {
  const dump = (seed) => {
    const gen = createGenerator(cfg, seed);
    const c = createChunk();
    const out = [];
    for (let i = 0; i < 120; i++) {
      gen.fill(c);
      const obs = [];
      for (let k = 0; k < c.nObs; k++) obs.push([c.obs[k].type, c.obs[k].lane, +c.obs[k].z.toFixed(6), +c.obs[k].phase.toFixed(6)]);
      const st = [];
      for (let k = 0; k < c.nStars; k++) st.push([c.stars[k].lane, +c.stars[k].z.toFixed(6), +c.stars[k].y.toFixed(6)]);
      out.push([c.patternId, c.mirrored, obs, st, c.hasPower ? [c.power.slot, c.power.lane, +c.power.z.toFixed(6)] : null]);
    }
    return JSON.stringify(out);
  };
  assert.equal(dump(99), dump(99));
  assert.notEqual(dump(99), dump(100));
});

test('başlangıç yolu: ilk 5 sn engelsiz, sonra ipucu glifleri sırayla ilgili engelin hemen önünde; seviye nominal mesafeyle', () => {
  const gen = createGenerator(cfg, 5);
  const c = createChunk();
  const hints = [];
  let firstObs = Infinity;
  for (let i = 0; i < 6; i++) {
    gen.fill(c);
    for (let k = 0; k < c.nHints; k++) hints.push([c.hints[k].id, c.hints[k].z]);
    for (let k = 0; k < c.nObs; k++) firstObs = Math.min(firstObs, c.obs[k].z);
  }
  assert.ok(firstObs >= nominalDistance(cfg.startRoadSec, cfg), `ilk engel ${firstObs} m`);
  assert.deepEqual(hints.map((h) => h[0]), [0, 1, 2]);
  assert.ok(hints[0][1] > nominalDistance(4, cfg), 'ilk glif boş yolun sonunda');
  // Seviye geçişleri: 0–20 sn 1, 20–50 2, 50–90 3, 90+ 4 (nominal mesafe)
  assert.deepEqual([0, 19.9, 20, 49.9, 50, 89.9, 90, 179].map((t) => levelAt(t, cfg)), [1, 1, 2, 2, 3, 3, 4, 4]);
});

test('gerçek fizikle bot koşusu: 30 m okuyan bot 180 sn boyunca hiçbir tohumda çarpmaz (geçilebilirliğin dinamik kanıtı)', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const sim = runWithBot(seed * 104729, { sec: 181, lookahead: 30 });
    assert.equal(sim.phase, COMPLETE, `tohum ${seed * 104729}: ${sim.t.toFixed(2)} sn'de çarptı`);
    assert.ok(sim.meters > 4900, `${sim.meters} m`);
  }
});
