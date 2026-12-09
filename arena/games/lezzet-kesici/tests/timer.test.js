/**
 * spec 02 §1, §6, §10: bulut −5 sn uygular, süre 0'ın altına düşmez, 0 olursa oyun biter; "SÜRE BİTTİ!" bandı 1,2 sn,
 * bu sırada nesneler düşmeye devam eder ve yeni nesne çıkmaz; son 10 saniyede her saniye bir tik.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { createSim, CLOUD, PRODUCT } from '../sim.js';
import { staticSim, runUntil, runSteps, queueSwipe, drain, cfgWith, DT } from './util.js';

function hitCloud(sim, y = 0.5) {
  sim.debugSpawn(CLOUD, 0.9, y);
  const end = queueSwipe(sim, { from: [0.4, y], to: [1.4, y], speed: 3 });
  runUntil(sim, end + DT);
}

test('bulut: −5 sn, seri sıfırlanır, puan düşmez; "cloud" olayı (sarsıntı + −5 SN yazısı için)', () => {
  const sim = staticSim();
  sim.debugSpawn(PRODUCT, 0.9, 0.3);
  let end = queueSwipe(sim, { from: [0.4, 0.3], to: [1.4, 0.3], speed: 3 });
  runUntil(sim, end + 0.2);
  assert.equal(sim.streak, 1);
  const before = sim.remainingMs;
  const t0 = sim.simTime;
  hitCloud(sim);
  const flowed = (sim.simTime - t0) * 1000;
  assert.ok(Math.abs(before - flowed - 5000 - sim.remainingMs) < 1e-6, `${before} − ${flowed} − 5000 ≠ ${sim.remainingMs}`);
  assert.equal(sim.streak, 0);
  assert.equal(sim.score, 10);
  assert.equal(sim.stats.cloudsHit, 1);
  const ev = drain(sim).find((e) => e.type === 'cloud');
  assert.ok(ev && ev.v === 5);
  assert.ok(Math.abs(sim.clockSec - (sim.elapsedSec + 5)) < 1e-9, 'oyun saati 5 sn ileri atladı');
});

test('bulut kalan süre < 5 sn iken: süre 0\'da sıkışır (eksiye düşmez), oyun biter', () => {
  const sim = staticSim();
  runUntil(sim, 57); // kalan 3 sn
  assert.ok(Math.abs(sim.remainingMs - 3000) < 10);
  hitCloud(sim);
  assert.equal(sim.remainingMs, 0);
  assert.ok(sim.timeUp, 'süre bitti');
  const ev = drain(sim).map((e) => e.type);
  assert.ok(ev.includes('timeUp'));
  for (let i = 0; i < 200; i++) {
    sim.step(DT);
    assert.ok(sim.remainingMs >= 0);
  }
  assert.ok(sim.finished);
});

test('art arda bulutlar oyunu erken bitirir; kalan süre hiçbir adımda 0\'ın altına inmez', () => {
  const sim = staticSim();
  let hits = 0;
  while (!sim.timeUp && hits < 20) {
    hitCloud(sim, 0.3 + (hits % 4) * 0.1);
    hits++;
    assert.ok(sim.remainingMs >= 0);
  }
  assert.ok(sim.timeUp);
  assert.ok(hits <= 12, `${hits} bulut`);
  assert.ok(sim.elapsedSec < 60);
});

test('SÜRE BİTTİ: 1,2 sn bant; nesneler düşmeye devam eder, yeni nesne çıkmaz, kesme ve kaçırma sayılmaz; sonra biter', () => {
  const sim = createSim(cfgWith(), { seed: 11 });
  runUntil(sim, 59.5);
  let timeUpAt = -1;
  while (!sim.timeUp) {
    sim.step(DT);
    for (const e of drain(sim)) if (e.type === 'timeUp') timeUpAt = sim.simTime;
  }
  if (timeUpAt < 0) for (const e of drain(sim)) if (e.type === 'timeUp') timeUpAt = sim.simTime;
  assert.ok(Math.abs(timeUpAt - 60) < 1.5 * DT, `süre ${timeUpAt}`);
  const waves = sim.waves;
  const stats = JSON.stringify(sim.stats);
  const score = sim.score;
  const ys = [];
  sim.forEachObject((o) => ys.push([o.id, o.y]));
  assert.ok(ys.length > 0, 'ekranda nesne var');
  // Süre bittikten sonra hamle: hiçbir şey kesilmez
  const end = queueSwipe(sim, { from: [0.1, 0.5], to: [1.7, 0.5], speed: 4 });
  assert.equal(sim.queueInput(0, 9, 0.5, 0.5, sim.simTime + DT), false, 'girdi kabul edilmez');
  runSteps(sim, 60);
  let moved = 0;
  sim.forEachObject((o) => {
    const prev = ys.find((p) => p[0] === o.id);
    if (prev && o.y !== prev[1]) moved++;
  });
  assert.ok(moved > 0, 'nesneler düşmeye devam ediyor');
  assert.equal(sim.waves, waves, 'yeni dalga yok');
  assert.ok(!sim.finished, 'bant sürüyor');
  runUntil(sim, timeUpAt + 1.2 - 1.5 * DT);
  assert.ok(!sim.finished, 'bandın son adımına dek sürer');
  sim.step(DT);
  assert.ok(sim.finished, '1,2 sn sonra bitti');
  assert.ok(Math.abs(sim.simTime - timeUpAt - 1.2) < DT / 2);
  assert.equal(sim.score, score);
  assert.equal(JSON.stringify(sim.stats), stats, 'bantta istatistik değişmez');
  assert.ok(end > 0);
});

test('son 10 saniye: kalan 10, 9, …, 1 saniyede birer tik; bulut sıçramasında tek tik', () => {
  const sim = staticSim();
  const ticks = [];
  while (!sim.timeUp) {
    sim.step(DT);
    for (const e of drain(sim)) if (e.type === 'tick') ticks.push([Math.round(sim.remainingMs), e.n]);
    if (Math.abs(sim.simTime - 53) < DT / 2) hitCloud(sim, 0.5); // kalan 7 → 2
  }
  const secs = ticks.map((t) => t[1]);
  assert.deepEqual(secs.slice(0, 4), [10, 9, 8, 7]);
  assert.ok(secs.length >= 5 && secs.length <= 7, `tikler ${secs}`);
  assert.equal(secs[secs.length - 1], 1);
  assert.ok(ticks.every(([ms]) => ms <= 10000));
});

test('config ile süre: durationMs değişince süre ve bitiş ona uyar', () => {
  const sim = createSim(cfgWith({ durationMs: 20000 }), { seed: 4 });
  runUntil(sim, 25);
  assert.ok(sim.finished);
  assert.ok(Math.abs(sim.elapsedSec - 20) < DT);
  assert.equal(DEFAULTS.durationMs, 60000);
});
