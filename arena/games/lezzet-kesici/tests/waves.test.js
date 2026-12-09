/**
 * spec 02 §2–§3: dalga / zorluk tablosu, fırlatma aralığı ≥ 0,12 W, bulut sınırları ve "farklı yay", oyun başına 2 kuyruklu
 * yıldız (18–28 sn ve 40–50 sn), Yıldız Yağmuru 4 sn (bu sırada bulut yok), tohumla belirlenimcilik.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { waveTable, phaseAt, spacedPositions, minSeparation } from '../spawner.js';
import { createSim, PRODUCT, CLOUD, COMET } from '../sim.js';
import { createRng } from '../../../engine/rng.js';
import { runUntil, queueSwipe, drain, cfgWith, DT, W } from './util.js';

const SPEC_TABLE = [
  // until, every, min, max, cloud
  [8, 1.4, 1, 2, 0],
  [20, 1.2, 1, 3, 0.08],
  [40, 1.0, 2, 3, 0.1],
  [52, 0.85, 2, 4, 0.12],
  [60, 0.7, 3, 5, 0.14],
];

/** Girdisiz tam oyun; tüm fırlatmaları kaydeder. */
function record(seed, over = {}, opts = {}) {
  const launches = [];
  const sim = createSim(cfgWith(over), {
    seed,
    ...opts,
    onLaunch(o, source, wave) {
      launches.push({ t: sim.clockSec, kind: o.kind, x: o.x, y: o.y, vx: o.vx, vy: o.vy, source, wave, id: o.id });
    },
  });
  return { sim, launches };
}

test('dalga tablosu spec 02 §3 ile birebir (config anahtarlarından)', () => {
  const t = waveTable(DEFAULTS);
  SPEC_TABLE.forEach((row, i) => {
    assert.deepEqual([t.until[i], t.every[i], t.min[i], t.max[i], t.cloud[i]], row, `satır ${i + 1}`);
  });
  const at = (s) => phaseAt(t, s);
  assert.deepEqual([at(0), at(7.99), at(8), at(19.99), at(20), at(39.99), at(40), at(51.99), at(52), at(59.99), at(75)], [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4]);
});

test('aralıklı konumlar: [0,15 W; 0,85 W] içinde, ardışıklar arası ≥ 0,12 W (5 nesneye kadar)', () => {
  const out = new Float64Array(8);
  for (let seed = 1; seed <= 300; seed++) {
    const rng = createRng(seed);
    for (let n = 1; n <= 5; n++) {
      assert.equal(spacedPositions(rng, n, 0.15 * W, 0.85 * W, 0.12 * W, out), n);
      for (let i = 0; i < n; i++) {
        assert.ok(out[i] >= 0.15 * W - 1e-12 && out[i] <= 0.85 * W + 1e-12);
        if (i) assert.ok(out[i] - out[i - 1] >= 0.12 * W - 1e-12, `tohum ${seed}, n ${n}`);
      }
    }
  }
});

/** Bulut ile ürünün, ikisi de ekrandayken iç içe (merkezler arası < r₁ + r₂) kaldığı en uzun kesintisiz süre (sn). */
function overlapRun(c, p) {
  const R = DEFAULTS.cloudRadius + DEFAULTS.productRadius;
  let run = 0;
  let worst = 0;
  for (let t = 0; t <= 2.5; t += 0.01) {
    const h = 0.5 * DEFAULTS.gravity * t * t;
    const cy = DEFAULTS.launchY + c.vy * t + h;
    const py = DEFAULTS.launchY + p.vy * t + h;
    const visible = cy < 1 || py < 1;
    if (visible && Math.hypot(c.x + c.vx * t - (p.x + p.vx * t), cy - py) < R) worst = Math.max(worst, (run += 0.01));
    else run = 0;
  }
  return worst;
}

test('tam oyun (40 tohum): dalga aralığı, dalga başına nesne, x aralığı, tepe noktası, yatay hız, bulut sınırları', () => {
  const t = waveTable(DEFAULTS);
  let cloudObjects = [0, 0, 0, 0, 0];
  let allObjects = [0, 0, 0, 0, 0];
  let products = 0;
  let outward = 0;
  let clouds = 0;
  let touching = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { sim, launches } = record(seed);
    runUntil(sim, 62);
    assert.ok(sim.finished, 'oyun girdisiz de biter');
    const waves = new Map();
    for (const l of launches.filter((x) => x.source === 'wave')) {
      if (!waves.has(l.wave)) waves.set(l.wave, []);
      waves.get(l.wave).push(l);
    }
    const list = [...waves.values()];
    assert.ok(Math.abs(list[0][0].t - DEFAULTS.firstWaveSec) < 2 * DT, 'ilk dalga');
    for (let w = 0; w < list.length; w++) {
      const objs = list[w];
      const time = objs[0].t;
      const ph = phaseAt(t, time);
      assert.ok(objs.length >= t.min[ph] && objs.length <= t.max[ph], `dalga ${w} (${time.toFixed(2)} sn): ${objs.length} nesne`);
      assert.ok(objs.every((o) => o.t === time), 'aynı dalga aynı anda fırlar');
      const xs = objs.map((o) => o.x).sort((a, b) => a - b);
      xs.forEach((x, i) => {
        assert.ok(x >= 0.15 * W - 1e-9 && x <= 0.85 * W + 1e-9);
        if (i) assert.ok(x - xs[i - 1] >= 0.12 * W - 1e-9, 'x aralığı ≥ 0,12 W');
      });
      const waveClouds = objs.filter((o) => o.kind === CLOUD);
      for (const o of objs) {
        const apex = DEFAULTS.launchY - (o.vy * o.vy) / (2 * DEFAULTS.gravity);
        assert.ok(apex >= 0.15 - 1e-9 && apex <= 0.45 + 1e-9, `tepe ${apex}`);
        assert.ok(Math.abs(o.vx) >= 0.1 * W - 1e-9 && Math.abs(o.vx) <= 0.4 * W + 1e-9, `|vx| ${o.vx}`);
        const inward = Math.sign(o.vx) === Math.sign(W / 2 - o.x) || Math.abs(W / 2 - o.x) < 1e-6;
        if (o.kind === PRODUCT) products++;
        if (!inward) {
          // Yalnız bulutlu dalgada, bulutla kafa kafaya gelen ürün için son çare (K-62)
          assert.ok(o.kind === PRODUCT && waveClouds.length > 0, 'merkeze doğru');
          outward++;
        }
      }
      assert.ok(waveClouds.length <= (time >= 40 ? 2 : 1), `dalga ${w}: ${waveClouds.length} bulut`);
      if (time < 8) assert.equal(waveClouds.length, 0, 'ilk 8 sn bulut yok');
      for (const c of waveClouds) {
        clouds++;
        let worst = 0;
        let sep = Infinity;
        for (const p of objs.filter((o) => o.kind === PRODUCT)) {
          worst = Math.max(worst, overlapRun(c, p));
          sep = Math.min(sep, minSeparation(c.x, c.vx, c.vy, p.x, p.vx, p.vy, DEFAULTS.launchY, DEFAULTS.gravity, 2.5));
        }
        assert.ok(worst < 0.25, `bulut ürünün üstüne binmiyor (iç içe ${worst.toFixed(2)} sn)`);
        if (sep < DEFAULTS.cloudRadius + DEFAULTS.productRadius) touching++;
      }
      cloudObjects[ph] += waveClouds.length;
      allObjects[ph] += objs.length;
      if (w) {
        const prev = list[w - 1][0].t;
        const every = t.every[phaseAt(t, prev)];
        assert.ok(Math.abs(time - prev - every) < 1.5 * DT, `dalga aralığı ${(time - prev).toFixed(3)} ≠ ${every}`);
      }
    }
  }
  assert.ok(outward <= products * 0.01, `dışa fırlayan ürün ${outward}/${products}`);
  assert.ok(touching <= clouds * 0.01, `ürüne değen bulut ${touching}/${clouds}`);
  // Nesne başına bulut oranı tablodaki olasılığa yakın (en fazla 1–2 sınırı oranı biraz düşürür)
  const rate = cloudObjects.map((c, i) => c / allObjects[i]);
  assert.equal(rate[0], 0);
  for (let i = 1; i < 5; i++) assert.ok(rate[i] > SPEC_TABLE[i][4] * 0.45 && rate[i] < SPEC_TABLE[i][4] * 1.5, `satır ${i + 1}: oran ${rate[i].toFixed(3)}`);
});

test('kuyruklu yıldız: oyun başına 2 kez, biri 18–28 sn, biri 40–50 sn; yatay ve hızlı (|vx| = 0,9 W/s)', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const { sim, launches } = record(seed);
    runUntil(sim, 62);
    const comets = launches.filter((l) => l.source === 'comet');
    assert.equal(comets.length, 2, `tohum ${seed}`);
    assert.ok(comets[0].t >= 18 && comets[0].t < 28 + DT, `1. ${comets[0].t}`);
    assert.ok(comets[1].t >= 40 && comets[1].t < 50 + DT, `2. ${comets[1].t}`);
    for (const c of comets) {
      assert.ok(Math.abs(Math.abs(c.vx) - 0.9 * W) < 1e-9);
      assert.ok(Math.abs(c.x + 0.1 * W) < 1e-9 || Math.abs(c.x - 1.1 * W) < 1e-9, 'ekran dışından');
      assert.ok(c.y >= 0.2 - 0.03 && c.y <= 0.45 + 0.03);
    }
  }
});

test('tohum: aynı tohum + aynı girdi → aynı oyun; farklı tohum → farklı oyun', () => {
  const play = (seed) => {
    const { sim, launches } = record(seed);
    // aynı hamle dizisi
    for (let k = 0; k < 40; k++) queueSwipe(sim, { id: 1 + (k % 3), from: [0.2, 0.25 + (k % 5) * 0.12], to: [1.6, 0.3 + (k % 4) * 0.1], speed: 2.5, t0: 1 + k * 1.3 });
    runUntil(sim, 62);
    return { launches: JSON.stringify(launches), result: JSON.stringify(sim.result(60000)), events: sim.waves };
  };
  const a = play(12345);
  const b = play(12345);
  const c = play(54321);
  assert.equal(a.launches, b.launches);
  assert.equal(a.result, b.result);
  assert.notEqual(a.launches, c.launches);
  assert.equal(JSON.parse(a.result).stats.seed, 12345, 'stats.seed tohumu taşır');
});

test('Yıldız Yağmuru: 4 sn sürer, iki yandan 0,15 sn arayla ürün; bu sırada bulut çıkmaz', () => {
  // Bulut olasılığı her satırda %100: yağmur dışında her dalgada bulut olur
  const always = { wave1Cloud: 1, wave2Cloud: 1, wave3Cloud: 1, wave4Cloud: 1, wave5Cloud: 1, firstWaveSec: 0.3 };
  const { sim, launches } = record(99, always, { comets: false });
  runUntil(sim, 3);
  assert.ok(launches.some((l) => l.kind === CLOUD), 'yağmur öncesi bulut var');
  const comet = sim.debugSpawn(COMET, 0.5, 0.2);
  assert.ok(comet);
  const end = queueSwipe(sim, { from: [0.5, 0.02], to: [0.5, 0.45], speed: 4 });
  let started = -1;
  let ended = -1;
  let guard = 0;
  while (sim.simTime < end + 6 && guard++ < 2000) {
    sim.step(DT);
    for (const e of drain(sim)) {
      if (e.type === 'rainStart') started = sim.simTime;
      if (e.type === 'rainEnd') ended = sim.simTime;
    }
    if (started >= 0 && ended < 0) assert.ok(sim.starRain);
  }
  assert.ok(started > 0 && ended > 0);
  assert.ok(Math.abs(ended - started - 4) < 1.5 * DT, `yağmur süresi ${(ended - started).toFixed(3)} sn`);
  const during = launches.filter((l) => l.t > started - 1e-9 && l.t <= ended + 1e-9);
  assert.equal(during.filter((l) => l.kind === CLOUD).length, 0, 'yağmurda bulut yok');
  assert.ok(during.some((l) => l.source === 'wave'), 'normal dalgalar sürer (yalnız ürün)');
  const rain = during.filter((l) => l.source === 'rain');
  assert.equal(rain.length, 27, '4 sn / 0,15 sn');
  rain.forEach((r, i) => {
    assert.equal(r.x < 0 ? 'sol' : 'sağ', i % 2 === 0 ? 'sol' : 'sağ', 'yanlar dönüşümlü');
    if (i) assert.ok(Math.abs(r.t - rain[i - 1].t - 0.15) < 1.5 * DT, 'aralık 0,15 sn');
  });
  runUntil(sim, ended + 3);
  assert.ok(launches.some((l) => l.kind === CLOUD && l.t > ended), 'yağmurdan sonra bulut yeniden çıkar');
});

test('fırlatma: ekranın altından (y = 1,1); nesne alttan çıkınca (y > 1,2) havuza döner, ürünse kaçırıldı', () => {
  const { sim, launches } = record(5, {}, { comets: false });
  runUntil(sim, 12);
  const waves = launches.filter((l) => l.source === 'wave');
  assert.ok(waves.every((l) => Math.abs(l.y - 1.1) < 1e-12));
  let onScreen = 0;
  sim.forEachObject((o) => { if (o.kind === PRODUCT) onScreen++; });
  const products = waves.filter((l) => l.kind === PRODUCT);
  assert.equal(sim.stats.missed, products.length - onScreen, 'girdisiz oyunda ekrandan çıkan her ürün kaçırıldı sayılır');
  assert.ok(sim.objectCount < 12, 'havuz geri dönüşümü');
});
