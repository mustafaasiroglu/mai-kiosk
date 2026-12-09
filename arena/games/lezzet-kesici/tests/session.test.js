/**
 * Oyun oturumu (döngü + simülasyon + oyun sonu) sahte saatle: tam 60 sn oyun `onFinish`'i TEK kez ve makul bir skorla
 * çağırır; 30 / 60 / 144 FPS'te aynı girdiler aynı sonucu verir; end('inactive' | 'exit'), pause/resume, destroy.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, maxPlausibleScore } from '../defaults.js';
import { createSession } from '../session.js';
import { PRODUCT, CLOUD, COMET, INPUT_DOWN, INPUT_MOVE, INPUT_UP } from '../sim.js';
import { segmentCircleHit } from '../../../engine/pointer.js';
import { fakeClock, W } from './util.js';

const G = DEFAULTS.gravity;

function newSession(clock, extra = {}) {
  const finishes = [];
  const session = createSession({
    config: { ...DEFAULTS },
    seed: 2026,
    productCount: 4,
    W,
    onFinish: (r) => finishes.push(r),
    loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null },
    wallNow: clock.now,
    ...extra,
  });
  return { session, finishes };
}

/** Konum tahmini (dünya birimi). */
function predict(o, t) {
  if (o.kind === COMET) return [o.x + o.vx * t, o.y];
  return [o.x + o.vx * t, o.y + o.vy * t + 0.5 * G * t * t];
}

/**
 * Basit "kâhin" oyuncu: görünen her ürünü (ve kuyruklu yıldızı) tahmini konumundan geçen hızlı bir hamleyle keser,
 * bulutlara yaklaşan hamleleri atlar. Gönderdiği girdileri `log`a yazar (başka kare hızında yeniden oynatmak için).
 */
function oracle(session, clock, log) {
  const targeted = new Set();
  let nextId = 1;
  let busyUntil = [0, 0, 0];
  return () => {
    const sim = session.sim;
    if (sim.timeUp) return;
    const now = clock.time;
    const clouds = [];
    const targets = [];
    sim.forEachObject((o) => {
      if (o.kind === CLOUD) clouds.push(o);
      else if (!targeted.has(o.id) && o.y < 0.9 && o.x > 0.05 && o.x < W - 0.05) targets.push(o);
    });
    targets.sort((a, b) => (b.kind === COMET) - (a.kind === COMET)); // kuyruklu yıldız önce
    for (const o of targets) {
      const slot = busyUntil.findIndex((b) => b <= now);
      if (slot < 0) return;
      const lead = 0.06;
      const [px, py] = predict(o, lead);
      const vertical = o.kind === COMET;
      const half = 0.22;
      const a = vertical ? [px, py - half] : [px - half, py];
      const b = vertical ? [px, py + half] : [px + half, py];
      // Bulut emniyeti: hamle süresince bulutların tahmini konumu hamle çizgisinden uzak olmalı
      const danger = clouds.some((c) => [0, 0.05, 0.1, 0.15].some((t) => {
        const [cx, cy] = predict(c, t);
        return segmentCircleHit(a[0], a[1], b[0], b[1], cx, cy, c.hr + 0.05);
      }));
      if (danger) continue;
      targeted.add(o.id);
      const id = nextId++;
      const t0 = now + (lead - 0.05) * 1000;
      const steps = 6;
      const events = [[INPUT_DOWN, id, a[0], a[1], t0]];
      for (let k = 1; k <= steps; k++) {
        const u = k / steps;
        events.push([k === steps ? INPUT_UP : INPUT_MOVE, id, a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, t0 + u * 100]);
      }
      for (const e of events) {
        session.input(...e);
        if (log) log.push(e);
      }
      busyUntil[slot] = now + 130;
    }
  };
}

/** Oyunu bitene dek kare kare koşar; her kare `beforeFrame` çağrılır. */
function play(clock, session, beforeFrame, maxMs = 90000, fps = 60) {
  const frameMs = 1000 / fps;
  session.start();
  let guard = 0;
  while (session.state === 'running' && clock.time < maxMs && guard++ < 100000) {
    if (beforeFrame) beforeFrame();
    clock.frame(frameMs);
  }
}

test('tam 60 sn oyun: süre bitince kendiliğinden biter, onFinish TEK kez, skor makul ve tamsayı', () => {
  const clock = fakeClock();
  const { session, finishes } = newSession(clock);
  const log = [];
  play(clock, session, oracle(session, clock, log));
  for (let i = 0; i < 120; i++) clock.frame(); // bitişten sonra da kareler: ikinci çağrı yok
  assert.equal(finishes.length, 1);
  assert.equal(session.finishCalls, 1);
  const r = finishes[0];
  assert.ok(Number.isInteger(r.score) && r.score > 0, `skor ${r.score}`);
  assert.ok(r.score <= maxPlausibleScore(r.durationMs), `${r.score} ≤ ${maxPlausibleScore(r.durationMs)}`);
  assert.equal(r.tieBreaker, r.stats.longestStreak);
  assert.deepEqual(Object.keys(r.stats).sort(), ['cloudsHit', 'halleys', 'longestStreak', 'maxCombo', 'missed', 'seed', 'sliced']);
  assert.ok(Object.values(r.stats).every((v) => Number.isFinite(v)));
  assert.equal(r.stats.seed, session.sim.seed);
  assert.ok(r.stats.sliced > 40, `kesilen ${r.stats.sliced}`);
  assert.equal(r.stats.halleys, 2, 'iki kuyruklu yıldız yakalandı');
  // 60 sn oyun + 1,2 sn "SÜRE BİTTİ!" bandı (bulut cezası varsa o kadar kısa)
  const expected = 60000 + 1200 - r.stats.cloudsHit * 5000;
  assert.ok(Math.abs(r.durationMs - expected) <= 20, `süre ${r.durationMs} ≈ ${expected}`);
  assert.equal(clock.pending, 0, 'döngü durdu (rAF istenmiyor)');
  console.log(`  tam oyun: skor ${r.score}, kesilen ${r.stats.sliced}, kaçan ${r.stats.missed}, en uzun seri ${r.stats.longestStreak}, en büyük kombo ${r.stats.maxCombo}, bulut ${r.stats.cloudsHit}, süre ${r.durationMs} ms`);
});

test('aynı girdiler 30, 60 ve 144 FPS\'te aynı sonucu verir (sabit adım + olay zamanına göre işleme)', () => {
  const clock = fakeClock();
  const { session, finishes } = newSession(clock);
  const log = [];
  play(clock, session, oracle(session, clock, log));
  const reference = finishes[0];
  for (const fps of [30, 144]) {
    const c2 = fakeClock();
    const { session: s2, finishes: f2 } = newSession(c2);
    let i = 0;
    play(c2, s2, () => {
      // kayıttaki girdileri zamanı gelmeden (≤ 120 ms önce) ver
      while (i < log.length && log[i][4] <= c2.time + 120) s2.input(...log[i++]);
    }, 90000, fps);
    assert.equal(f2.length, 1);
    assert.equal(f2[0].score, reference.score, `${fps} FPS skor`);
    assert.deepEqual(f2[0].stats, reference.stats, `${fps} FPS istatistikler`);
  }
});

test('mükemmele yakın oyuncu (her dalga tek hamlede, kombolar, iki Yıldız Yağmuru) bile maxPlausibleScore altında kalır', () => {
  let best = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const clock = fakeClock();
    const { session, finishes } = newSession(clock, { seed });
    let id = 100;
    let last = -1e9;
    play(clock, session, () => {
      const sim = session.sim;
      if (sim.timeUp || clock.time - last < 160) return;
      const pts = [];
      const clouds = [];
      sim.forEachObject((o) => {
        if (o.kind === CLOUD) clouds.push(o);
        else if (o.y < 0.95 && o.x > 0.02 && o.x < W - 0.02) pts.push(predict(o, 0.05));
      });
      if (!pts.length) return;
      pts.sort((p, q) => p[0] - q[0]);
      const path = [[pts[0][0] - 0.15, pts[0][1]], ...pts, [pts[pts.length - 1][0] + 0.15, pts[pts.length - 1][1]]];
      const safe = path.every((p, k) => !k || !clouds.some((c) => segmentCircleHit(path[k - 1][0], path[k - 1][1], p[0], p[1], ...predict(c, 0.05), c.hr + 0.04)));
      if (!safe) return;
      last = clock.time;
      const t0 = clock.time;
      const pid = id++;
      session.input(INPUT_DOWN, pid, path[0][0], path[0][1], t0);
      for (let k = 1; k < path.length; k++) session.input(k === path.length - 1 ? INPUT_UP : INPUT_MOVE, pid, path[k][0], path[k][1], t0 + k * 12);
    });
    const r = finishes[0];
    assert.ok(r.score <= maxPlausibleScore(r.durationMs), `tohum ${seed}: ${r.score} > ${maxPlausibleScore(r.durationMs)}`);
    assert.ok(r.score <= maxPlausibleScore(60000), 'oyun süresinin (60 sn) sınırının da altında');
    best = Math.max(best, r.score);
  }
  console.log(`  mükemmele yakın oyuncu en yüksek skor: ${best} (sınır ${maxPlausibleScore(60000)})`);
});

test("end('inactive'): oyun hemen biter, onFinish mevcut skorla bir kez; sonraki kareler etkisiz", () => {
  const clock = fakeClock();
  const { session, finishes } = newSession(clock);
  const tick = oracle(session, clock, null);
  session.start();
  while (clock.time < 15000) { tick(); clock.frame(); }
  const scoreNow = session.sim.score;
  session.end('inactive');
  for (let i = 0; i < 300; i++) clock.frame();
  session.end('inactive');
  assert.equal(finishes.length, 1);
  assert.equal(finishes[0].score, scoreNow);
  assert.ok(Math.abs(finishes[0].durationMs - 15000) <= 20);
  assert.equal(session.state, 'ended');
});

test("end('exit'): sessizce durur, onFinish hiç çağrılmaz", () => {
  const clock = fakeClock();
  const { session, finishes } = newSession(clock);
  session.start();
  for (let i = 0; i < 600; i++) clock.frame();
  session.end('exit');
  for (let i = 0; i < 6000; i++) clock.frame();
  assert.equal(finishes.length, 0);
  assert.equal(clock.pending, 0);
  assert.equal(session.input(INPUT_DOWN, 1, 0.5, 0.5, clock.time), false, 'girdi yok sayılır');
});

test('pause/resume: duraklamada her şey donar, devamda zaman sıçraması yok; durationMs duvar saatidir (K-64)', () => {
  const clock = fakeClock();
  const { session, finishes } = newSession(clock);
  session.start();
  while (clock.time < 10000) clock.frame();
  const before = { rem: session.sim.remainingMs, objs: session.sim.objectCount, sim: session.sim.simTime };
  session.pause();
  assert.ok(session.paused);
  for (let i = 0; i < 1200; i++) clock.frame(); // 20 sn duraklama
  assert.equal(session.sim.remainingMs, before.rem);
  assert.equal(session.sim.simTime, before.sim);
  assert.equal(session.input(INPUT_DOWN, 1, 0.5, 0.5, clock.time), false, 'duraklamada girdi yok sayılır');
  session.resume();
  clock.frame();
  assert.ok(before.rem - session.sim.remainingMs < 40, 'zaman sıçraması yok');
  while (session.state === 'running' && clock.time < 120000) clock.frame();
  assert.equal(finishes.length, 1);
  assert.ok(Math.abs(finishes[0].durationMs - (61200 + 20000)) <= 40, `süre ${finishes[0].durationMs}`);
});

test('destroy: başlatmadan önce ve iki kez güvenli; sonrasında start/end etkisiz', () => {
  const clock = fakeClock();
  const a = newSession(clock);
  a.session.destroy();
  a.session.destroy();
  a.session.start();
  clock.frame();
  assert.equal(clock.pending, 0);
  const b = newSession(clock);
  b.session.start();
  clock.frame();
  b.session.destroy();
  b.session.end('inactive');
  b.session.destroy();
  for (let i = 0; i < 10; i++) clock.frame();
  assert.equal(b.finishes.length, 0);
  assert.equal(clock.pending, 0);
});
