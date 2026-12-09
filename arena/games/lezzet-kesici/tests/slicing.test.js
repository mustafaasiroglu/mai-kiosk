/**
 * spec 02 §4 / §10: hızlı kaydırma güvenilir keser (30 ve 60 Hz örneklemede aynı), yavaş sürükleme ve dokunma kesmez,
 * 3 parmak aynı anda keser, hamle parmak kalkınca ya da 150 ms duraklamada biter, bir nesne yalnız bir kez kesilir.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { createSlicer } from '../slicer.js';
import { createSim, PRODUCT, CLOUD, INPUT_DOWN, INPUT_MOVE, INPUT_UP } from '../sim.js';
import { staticSim, runUntil, queueSwipe, drain, cfgWith, DT } from './util.js';

const slices = (ev) => ev.filter((e) => e.type === 'slice').length;

test('hızlı kaydırma 30 Hz, 60 Hz ve 120 Hz örneklemede aynı sonucu verir', () => {
  for (const speed of [0.8, 1.5, 3, 6]) {
    const results = [];
    for (const hz of [30, 60, 120]) {
      const sim = staticSim();
      sim.debugSpawn(PRODUCT, 0.9, 0.5);
      sim.debugSpawn(PRODUCT, 1.3, 0.62);
      const end = queueSwipe(sim, { from: [0.3, 0.5], to: [1.6, 0.62], speed, hz });
      runUntil(sim, end + 0.05);
      results.push(slices(drain(sim)));
    }
    assert.deepEqual(results, [2, 2, 2], `hız ${speed} H/s`);
  }
});

test('hareketli ürün: tepe noktasındaki ürünü 30 ve 60 Hz kaydırma ikisi de keser', () => {
  for (const hz of [30, 60]) {
    const sim = createSim(cfgWith({ firstWaveSec: 1e9 }), { seed: 3, comets: false });
    const o = sim.debugSpawn(PRODUCT, 0.9, 1.1, 0.12, -2);
    runUntil(sim, 0.8);
    // ürünün 0,12 sn sonraki tahmini konumundan geçen yatay hamle
    const t = 0.12;
    const yHit = o.y + o.vy * t + 0.5 * DEFAULTS.gravity * t * t;
    const xHit = o.x + o.vx * t;
    const end = queueSwipe(sim, { from: [xHit - 0.36, yHit], to: [xHit + 0.36, yHit], speed: 3, hz, t0: sim.simTime + DT });
    runUntil(sim, end + 0.05);
    assert.equal(slices(drain(sim)), 1, `${hz} Hz`);
  }
});

test('kesme eşiği 0,55 H/s: eşiğin altı kesmez, üstü keser; yavaş sürükleme hiçbir şeyi kesmez', () => {
  const run = (speed) => {
    const sim = staticSim();
    sim.debugSpawn(PRODUCT, 0.9, 0.5);
    sim.debugSpawn(CLOUD, 1.2, 0.5);
    const end = queueSwipe(sim, { from: [0.5, 0.5], to: [1.0, 0.5], speed, hz: 60 });
    runUntil(sim, end + 0.05);
    return slices(drain(sim));
  };
  assert.equal(run(0.53), 0, 'eşiğin hemen altı');
  assert.equal(run(0.3), 0, 'yavaş sürükleme');
  assert.equal(run(0.6), 1, 'eşiğin üstü');
  // Yavaş sürükleme buluttan da geçse ceza yok
  const sim = staticSim();
  sim.debugSpawn(CLOUD, 0.9, 0.5);
  const before = sim.remainingMs;
  const end = queueSwipe(sim, { from: [0.4, 0.5], to: [1.4, 0.5], speed: 0.25, hz: 60 });
  runUntil(sim, end + 0.05);
  assert.equal(drain(sim).filter((e) => e.type === 'cloud').length, 0);
  assert.ok(Math.abs(sim.remainingMs - (before - (end + 0.05 - DT) * 1000)) < 40, 'süre yalnız akarak azaldı');
});

test('dokunma kesmez: ürünün ve bulutun tam üstüne dokunma, titreyerek dokunma', () => {
  const sim = staticSim();
  sim.debugSpawn(PRODUCT, 0.9, 0.5);
  sim.debugSpawn(CLOUD, 1.3, 0.5);
  let t = sim.simTime + DT;
  for (const [x, y] of [[0.9, 0.5], [1.3, 0.5]]) {
    sim.queueInput(INPUT_DOWN, 1, x, y, t);
    sim.queueInput(INPUT_UP, 1, x, y, t + 0.09);
    t += 0.2;
  }
  // Titreme: 2 ms arayla ±0,003 H (anlık hız > 1 H/s) ama parmak yerinden ayrılmıyor
  sim.queueInput(INPUT_DOWN, 4, 0.9, 0.5, t);
  for (let i = 1; i <= 30; i++) sim.queueInput(INPUT_MOVE, 4, 0.9 + (i % 2 ? 0.003 : -0.003), 0.5 + (i % 3 ? 0.002 : 0), t + i * 0.002);
  sim.queueInput(INPUT_UP, 4, 0.9, 0.5, t + 0.07);
  runUntil(sim, t + 0.3);
  const ev = drain(sim);
  assert.equal(slices(ev), 0);
  assert.equal(ev.filter((e) => e.type === 'cloud').length, 0);
  assert.equal(sim.objectCount, 2);
});

test('3 parmak aynı anda keser; 4. parmak yok sayılır', () => {
  const sim = staticSim();
  const ys = [0.3, 0.5, 0.7, 0.9];
  for (const y of ys) sim.debugSpawn(PRODUCT, 0.9, y);
  const t0 = sim.simTime + DT;
  // Dört parmak aynı anda iner, hamleler iç içe (aynı zaman damgalarıyla) ilerler
  ys.forEach((y, i) => sim.queueInput(INPUT_DOWN, 10 + i, 0.4, y, t0));
  for (let k = 1; k <= 30; k++) ys.forEach((y, i) => sim.queueInput(k === 30 ? INPUT_UP : INPUT_MOVE, 10 + i, 0.4 + k * 0.035, y, t0 + k / 60));
  runUntil(sim, t0 + 0.6);
  const all = drain(sim);
  const ev = all.filter((e) => e.type === 'slice');
  assert.equal(ev.length, 3, '3 ürün kesildi');
  assert.deepEqual(ev.map((e) => e.ptr).sort(), [10, 11, 12], 'her parmak kendi ürününü kesti');
  assert.equal(sim.maxPointersSeen, 3);
  assert.equal(sim.objectCount, 1, '4. parmağın yolundaki ürün duruyor');
  assert.equal(all.filter((e) => e.type === 'combo').length, 0, 'kombo parmak başına sayılır (her parmak 1 ürün)');
});

test('kombo hamle içinde sayılır: 150 ms\'den uzun duraklama hamleyi böler', () => {
  const lay = (sim) => [0.6, 0.9, 1.2].forEach((x) => sim.debugSpawn(PRODUCT, x, 0.5));
  // Kesintisiz hamle: 3 ürün → KOMBO ×3
  let sim = staticSim();
  lay(sim);
  let end = queueSwipe(sim, { from: [0.4, 0.5], to: [1.4, 0.5], speed: 3 });
  runUntil(sim, end + 0.05);
  let ev = drain(sim);
  assert.deepEqual(ev.filter((e) => e.type === 'combo').map((e) => e.n), [3]);
  assert.equal(sim.score, 3 * 10 + 10);

  // Aynı parmak: ilk ürün → 200 ms bekleme (nokta yok) → kalan iki ürün: iki ayrı hamle, kombo yok
  sim = staticSim();
  lay(sim);
  end = queueSwipe(sim, { from: [0.4, 0.5], to: [0.75, 0.5], speed: 3, up: false });
  end = queueSwipe(sim, { from: [0.75, 0.5], to: [1.4, 0.5], speed: 3, down: false, t0: end + 0.2 });
  runUntil(sim, end + 0.05);
  ev = drain(sim);
  assert.equal(slices(ev), 3);
  assert.equal(ev.filter((e) => e.type === 'combo').length, 0);
  assert.equal(sim.score, 30);

  // Yavaş sürükleme 150 ms'den uzun sürerse de hamle biter
  sim = staticSim();
  lay(sim);
  end = queueSwipe(sim, { from: [0.4, 0.5], to: [0.75, 0.5], speed: 3, up: false });
  end = queueSwipe(sim, { from: [0.75, 0.5], to: [0.8, 0.5], speed: 0.2, down: false, up: false, t0: end + 0.01 });
  end = queueSwipe(sim, { from: [0.8, 0.5], to: [1.4, 0.5], speed: 3, down: false, t0: end + 0.01 });
  runUntil(sim, end + 0.05);
  ev = drain(sim);
  assert.equal(ev.filter((e) => e.type === 'combo').length, 0);
});

test('bir nesne yalnız bir kez kesilir; hitbox yarıçapı görsel × 0,85', () => {
  const sim = staticSim();
  const o = sim.debugSpawn(PRODUCT, 0.9, 0.5);
  assert.equal(o.hr, DEFAULTS.productRadius * 0.85);
  // Aynı ürünün üstünden ileri-geri üç kez geç
  let end = queueSwipe(sim, { from: [0.5, 0.5], to: [1.3, 0.5], speed: 3, up: false });
  end = queueSwipe(sim, { from: [1.3, 0.5], to: [0.5, 0.5], speed: 3, down: false, up: false, t0: end + 0.01 });
  end = queueSwipe(sim, { from: [0.5, 0.5], to: [1.3, 0.5], speed: 3, down: false, t0: end + 0.01 });
  runUntil(sim, end + 0.05);
  assert.equal(slices(drain(sim)), 1);

  // Görsel yarıçap içinde ama hitbox dışında kalan teğet geçiş kesmez
  const sim2 = staticSim();
  sim2.debugSpawn(PRODUCT, 0.9, 0.5);
  const off = DEFAULTS.productRadius * 0.92;
  end = queueSwipe(sim2, { from: [0.5, 0.5 + off], to: [1.3, 0.5 + off], speed: 3 });
  runUntil(sim2, end + 0.05);
  assert.equal(slices(drain(sim2)), 0);
});

test('kesim açısı bıçağın yönüdür (yarılar buna dik savrulur)', () => {
  const sim = staticSim();
  sim.debugSpawn(PRODUCT, 0.9, 0.5);
  const end = queueSwipe(sim, { from: [0.6, 0.2], to: [1.2, 0.8], speed: 3 });
  runUntil(sim, end + 0.05);
  const e = drain(sim).find((x) => x.type === 'slice');
  assert.ok(Math.abs(e.a - Math.PI / 4) < 1e-6, `açı ${e.a}`);
});

test('slicer: saf modül — yuva sınırı, aynı zaman damgası birikir, flush duraklamayı yakalar', () => {
  const cuts = [];
  const ends = [];
  const sl = createSlicer(DEFAULTS, { cut: (s, x1, y1, x2, y2) => cuts.push([s.id, x1, x2]), swipeEnd: (s) => ends.push(s.id) });
  assert.ok(sl.down(1, 0, 0, 0));
  assert.ok(sl.down(2, 0, 0.5, 0));
  assert.ok(sl.down(3, 0, 0.8, 0));
  assert.equal(sl.down(4, 0, 0.9, 0), false, '4. parmak');
  assert.equal(sl.active, 3);
  sl.move(1, 0.05, 0, 0.01); // 5 H/s
  sl.move(1, 0.08, 0, 0.01); // aynı zaman damgası: biriktirilir
  sl.move(1, 0.1, 0, 0.02);
  assert.deepEqual(cuts.map((c) => c[2]), [0.05, 0.1]);
  sl.flush(0.1);
  assert.deepEqual(ends, [], '150 ms dolmadı');
  sl.flush(0.18);
  assert.deepEqual(ends, [1], '150 ms\'den uzun duraklama hamleyi bitirdi');
  sl.up(1, 0.1, 0, 0.2);
  assert.equal(sl.active, 2);
  sl.endAll(true);
  assert.equal(sl.active, 0);
});
