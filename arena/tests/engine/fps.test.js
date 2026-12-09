/**
 * arena/engine/fps.js — ilk örnek penceresinde eşik kararı (bir kez), duraklama boşlukları, reset.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFpsMonitor } from '../../engine/fps.js';

/** `fps` hızında `seconds` saniye kare üretir; son zaman damgasını döndürür. */
function run(monitor, start, fps, seconds) {
  const dt = 1000 / fps;
  const frames = Math.round(seconds * fps);
  let t = start;
  for (let i = 0; i < frames; i++) {
    t += dt;
    monitor.frame(t);
  }
  return t;
}

test('ilk 3 sn ortalaması eşiğin altındaysa onDegrade bir kez çağrılır', () => {
  const calls = [];
  const monitor = createFpsMonitor({ onDegrade: (avg) => calls.push(avg) });
  monitor.frame(0);
  run(monitor, 0, 30, 10);
  assert.equal(calls.length, 1);
  assert.ok(Math.abs(calls[0] - 30) < 0.5, `ortalama ≈ 30, gelen ${calls[0]}`);
  assert.equal(monitor.degraded, true);
  assert.equal(monitor.sampled, true);
  assert.ok(Math.abs(monitor.sampleFps - 30) < 0.5);
});

test('eşiğin üstünde onDegrade çağrılmaz; onSample ortalamayı bir kez bildirir', () => {
  const degrade = [];
  const samples = [];
  const monitor = createFpsMonitor({ onDegrade: (a) => degrade.push(a), onSample: (a) => samples.push(a) });
  monitor.frame(0);
  run(monitor, 0, 60, 5);
  assert.equal(degrade.length, 0);
  assert.equal(samples.length, 1);
  assert.ok(Math.abs(samples[0] - 60) < 0.5);
  assert.equal(monitor.degraded, false);
});

test('karar yalnız ilk pencerede verilir: sonradan düşen FPS tetiklemez', () => {
  const degrade = [];
  const monitor = createFpsMonitor({ sampleSec: 3, threshold: 45, onDegrade: (a) => degrade.push(a) });
  monitor.frame(0);
  const t = run(monitor, 0, 60, 3.5);
  run(monitor, t, 20, 5);
  assert.equal(degrade.length, 0);
  assert.equal(monitor.degraded, false);
  assert.ok(monitor.fps < 25, 'gösterge güncel kare hızını izler');
});

test('duraklama boşlukları (maxGapMs üstü) ölçüme katılmaz', () => {
  const degrade = [];
  const monitor = createFpsMonitor({ onDegrade: (a) => degrade.push(a) });
  monitor.frame(0);
  let t = run(monitor, 0, 60, 1);
  t += 5000;
  monitor.frame(t);
  run(monitor, t, 60, 3);
  assert.equal(degrade.length, 0);
  assert.equal(monitor.sampled, true);
  assert.ok(Math.abs(monitor.sampleFps - 60) < 0.5);
});

test('reset ölçümü baştan başlatır; karar yeniden verilebilir', () => {
  const degrade = [];
  const monitor = createFpsMonitor({ sampleSec: 1, onDegrade: (a) => degrade.push(a) });
  monitor.frame(0);
  run(monitor, 0, 20, 2);
  assert.equal(degrade.length, 1);
  monitor.reset();
  assert.equal(monitor.degraded, false);
  assert.equal(monitor.sampled, false);
  assert.equal(monitor.fps, 0);
  monitor.frame(10_000);
  run(monitor, 10_000, 20, 2);
  assert.equal(degrade.length, 2);
});

test('fps göstergesi ve geçersiz zaman damgaları', () => {
  const monitor = createFpsMonitor();
  assert.equal(monitor.fps, 0);
  monitor.frame(0);
  const t = run(monitor, 0, 50, 1);
  assert.ok(Math.abs(monitor.fps - 50) < 0.5, `≈ 50, gelen ${monitor.fps}`);
  const before = monitor.fps;
  monitor.frame(t);
  monitor.frame(t - 10);
  monitor.frame(Number.NaN);
  assert.equal(monitor.fps, before, 'tekrarlanan / geri giden / NaN zaman yok sayılır');
});

test('özel eşik ve pencere (ör. Yıldız Koşusu bloom kararı: ≥ 55)', () => {
  let bloom = null;
  const monitor = createFpsMonitor({ threshold: 55, onSample: (avg) => (bloom = avg >= 55) });
  monitor.frame(0);
  run(monitor, 0, 50, 4);
  assert.equal(bloom, false);
  assert.equal(monitor.degraded, true);
});
