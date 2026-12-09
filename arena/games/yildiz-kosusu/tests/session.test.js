/**
 * Oyun oturumu (döngü + simülasyon + zamanlı komutlar) sahte saatle: kare hızından bağımsızlık (30 / 60 / 144 Hz ve düzensiz
 * kareler aynı komut zaman damgalarıyla aynı oyunu verir), çarpışma → oyun sonu anı → onFinish TEK kez, 180 sn'de kutlama
 * → onFinish, end('inactive' | 'exit'), pause/resume her şeyi dondurur (sıçrama yok), `durationMs` duvar saati (K-64),
 * skor `maxPlausibleScore` emniyet sınırı.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, maxPlausibleScore } from '../defaults.js';
import { createSession } from '../session.js';
import { createSim, RUNNING, CRASHED, COMPLETE } from '../sim.js';
import { createBot } from '../bot.js';
import { STEP, fakeClock } from './util.js';

const cfg = { ...DEFAULTS };
const START = 5000;
const NO_POWER = { powerMinSec: 1e6, powerMaxSec: 1e6 + 1 };
const row = (z, o, gap = 4) => ({ z, o, gap });
const wallWorld = { opening: [{ id: 'w0', rows: [], stars: [], hints: [] }, { id: 'w1', rows: [row(20, '.W.')], stars: [], hints: [] }], patterns: [] };

/** Saf simülasyon + bot: komutların oyun saatleri (bot her adımdan önce düşünür). */
function schedule(seed, sec) {
  const sim = createSim(cfg, seed);
  const bot = createBot(cfg);
  const out = [];
  for (let i = 0; i < sec * 120 && sim.phase === RUNNING; i++) {
    const c = bot.think(sim);
    if (c) {
      out.push({ t: sim.t, c });
      sim.command(c);
    }
    sim.step(STEP);
    sim.drainEvents(() => {});
  }
  return out;
}

/**
 * Oturumu `frameMs(i)` kare aralıklarıyla koşar; komutlar iki kare arasında, olayın zaman damgasıyla teslim edilir.
 * `atStep` adımındaki durum (anlık görüntü) döner.
 */
function play(seed, cmds, frameMs, atStep) {
  const clock = fakeClock();
  clock.advance(START);
  let snap = null;
  const session = createSession({
    config: cfg,
    seed,
    loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null },
    wallNow: clock.now,
    onStep(dt, sim) {
      if (sim.steps === atStep) snap = { score: sim.score, stars: sim.stars, meters: sim.meters, dist: sim.dist, lane: sim.player.lane, lx: sim.player.lx, y: sim.player.y, state: sim.player.state, phase: sim.phase, powerups: sim.powerups, stats: sim.stats() };
    },
  });
  session.start(clock.now());
  let k = 0;
  let frame = 0;
  while (!snap && frame < 100_000) {
    const next = clock.time + frameMs(frame);
    // Bu kareden önce gerçekleşen dokunuşlar (olay kareden önce teslim edilir)
    while (k < cmds.length && START + cmds[k].t * 1000 < next) {
      const ts = START + cmds[k].t * 1000;
      if (ts > clock.time) clock.advance(ts - clock.time);
      session.input(cmds[k].c, ts);
      k++;
    }
    clock.frame(next - clock.time);
    frame++;
  }
  session.destroy();
  return snap;
}

test('kare hızından bağımsız: aynı zamanlı komutlar 30 / 60 / 144 Hz ve düzensiz karelerde aynı oyunu verir', () => {
  const seed = 2468;
  const cmds = schedule(seed, 32);
  assert.ok(cmds.length >= 15, `${cmds.length} komut`);
  const at = 30 * 120;
  const r60 = play(seed, cmds, () => 1000 / 60, at);
  const r30 = play(seed, cmds, () => 1000 / 30, at);
  const r144 = play(seed, cmds, () => 1000 / 144, at);
  const jitter = play(seed, cmds, (i) => [9, 41, 16, 27, 33, 12, 48, 20][i % 8], at);
  assert.ok(r60 && r60.phase === RUNNING && r60.meters > 500 && r60.stars > 20, JSON.stringify(r60));
  for (const [name, r] of [['30 Hz', r30], ['144 Hz', r144], ['düzensiz', jitter]]) assert.deepEqual(r, r60, `60 Hz ↔ ${name}`);
  // Saf simülasyonla da aynı (oturum komutları tam doğru adımda uyguluyor)
  const sim = createSim(cfg, seed);
  let k = 0;
  for (let i = 0; i < at; i++) {
    while (k < cmds.length && cmds[k].t <= sim.t + 1e-9) sim.command(cmds[k++].c);
    sim.step(STEP);
    sim.drainEvents(() => {});
  }
  assert.equal(sim.score, r60.score);
  assert.equal(sim.meters, r60.meters);
});

test('çarpışma → 0,6 sn ağır çekim + bekleme → onFinish TEK kez; durationMs duvar saati; tieBreaker = yıldız', () => {
  const clock = fakeClock();
  clock.advance(1000);
  const finishes = [];
  const session = createSession({ config: { ...cfg, ...NO_POWER }, seed: 9, world: wallWorld, loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null }, wallNow: clock.now, onFinish: (r) => finishes.push(r) });
  session.start(clock.now());
  let crashWall = NaN;
  for (let i = 0; i < 600 && !finishes.length; i++) {
    clock.frame(1000 / 60);
    if (session.sim.phase === CRASHED && !Number.isFinite(crashWall)) crashWall = clock.time;
  }
  assert.equal(finishes.length, 1);
  const moment = (clock.time - crashWall) / 1000;
  assert.ok(Math.abs(moment - (cfg.crashSlowSec + cfg.crashHoldSec)) < 0.05, `oyun sonu anı ${moment.toFixed(2)} sn`);
  const r = finishes[0];
  assert.equal(r.durationMs, Math.round(clock.time - 1000));
  assert.equal(r.score, session.sim.score);
  assert.equal(r.tieBreaker, session.sim.stars);
  assert.deepEqual(Object.keys(r.stats).sort(), ['distance', 'powerups', 'seed', 'shieldsUsed', 'stars', 'turboSmashes']);
  assert.equal(r.stats.seed, session.sim.seed);
  assert.ok(Number.isInteger(r.score) && r.score > 50);
  session.end('inactive');
  for (let i = 0; i < 60; i++) clock.frame(1000 / 60);
  assert.equal(finishes.length, 1, 'tek kez');
  assert.equal(session.finishCalls, 1);
});

test("180 sn: 'YILDIZ YOLU TAMAMLANDI!' anı (2,6 sn) sonra onFinish; skor 180. saniyede donar", () => {
  const clock = fakeClock();
  const finishes = [];
  const session = createSession({ config: cfg, seed: 4242, bot: createBot(cfg), loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null }, wallNow: clock.now, onFinish: (r) => finishes.push(r) });
  session.start(clock.now());
  let completeAt = NaN;
  let scoreAt = 0;
  for (let i = 0; i < 200 * 60 && !finishes.length; i++) {
    clock.frame(1000 / 60);
    if (session.sim.phase === COMPLETE && !Number.isFinite(completeAt)) {
      completeAt = session.sim.t;
      scoreAt = session.sim.score;
    }
  }
  assert.equal(finishes.length, 1);
  assert.ok(Math.abs(completeAt - 180) < 0.02, `tamamlandı ${completeAt}`);
  assert.ok(Math.abs(session.sim.t - (180 + cfg.completeHoldSec)) < 0.03);
  assert.equal(finishes[0].score, scoreAt, 'kutlamada puan artmaz');
  assert.ok(finishes[0].durationMs >= 182_000 && finishes[0].durationMs <= 183_000);
  assert.ok(finishes[0].score <= maxPlausibleScore(finishes[0].durationMs));
  assert.ok(finishes[0].stats.distance > 4900);
});

test("end('inactive') hemen mevcut skorla biter; end('exit') hiç onFinish çağırmaz; komutlar yalnız koşarken", () => {
  const clock = fakeClock();
  const a = [];
  const s1 = createSession({ config: cfg, seed: 1, loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null }, wallNow: clock.now, onFinish: (r) => a.push(r) });
  assert.equal(s1.input('left', clock.now()), null, 'başlamadan komut yok');
  s1.start(clock.now());
  for (let i = 0; i < 90; i++) clock.frame(1000 / 60);
  s1.end('inactive');
  s1.end('inactive');
  assert.equal(a.length, 1);
  assert.equal(a[0].score, s1.sim.score);
  assert.equal(a[0].durationMs, 1500);
  assert.equal(s1.input('left', clock.now()), null, 'bittikten sonra komut yok');
  const b = [];
  const s2 = createSession({ config: cfg, seed: 1, loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null }, wallNow: clock.now, onFinish: (r) => b.push(r) });
  s2.start(clock.now());
  for (let i = 0; i < 60; i++) clock.frame(1000 / 60);
  s2.end('exit');
  for (let i = 0; i < 400; i++) clock.frame(1000 / 60);
  s2.end('inactive');
  assert.equal(b.length, 0, "'exit' skor göndermez");
  s2.destroy();
  s2.destroy();
});

test('pause/resume her şeyi dondurur (sıçrama yok); duraklamada komut yok sayılır; durationMs duraklamayı içerir (K-64)', () => {
  const clock = fakeClock();
  clock.advance(2000);
  const done = [];
  const session = createSession({ config: cfg, seed: 3, loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null }, wallNow: clock.now, onFinish: (r) => done.push(r) });
  session.start(clock.now());
  for (let i = 0; i < 120; i++) clock.frame(1000 / 60);
  session.pause();
  const t0 = session.sim.t;
  const d0 = session.sim.dist;
  assert.equal(session.paused, true);
  for (let i = 0; i < 300; i++) clock.frame(1000 / 60);
  assert.equal(session.sim.t, t0, 'oyun saati donuk');
  assert.equal(session.sim.dist, d0, 'dünya donuk');
  assert.equal(session.input('left', clock.now()), null);
  session.resume();
  clock.frame(1000 / 60);
  assert.ok(session.sim.t - t0 <= 1 / 60 + 1e-9, `devamda sıçrama yok (${((session.sim.t - t0) * 1000).toFixed(1)} ms)`);
  for (let i = 0; i < 30; i++) clock.frame(1000 / 60);
  session.end('inactive');
  assert.equal(done.length, 1);
  assert.ok(Math.abs(done[0].durationMs - (2 + 5 + 0.5 + 1 / 60) * 1000) < 2, `duvar saati: ${done[0].durationMs}`);
});

test('skor emniyet sınırı: aşırı config bile sunucu sınırını aşamaz (score ≤ maxPlausibleScore(durationMs))', () => {
  const clock = fakeClock();
  const done = [];
  const session = createSession({ config: { ...cfg, pointsPerMeter: 1000 }, seed: 5, loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null }, wallNow: clock.now, onFinish: (r) => done.push(r) });
  session.start(clock.now());
  for (let i = 0; i < 180; i++) clock.frame(1000 / 60);
  session.end('inactive');
  assert.ok(session.sim.score > maxPlausibleScore(3000));
  assert.equal(done[0].score, maxPlausibleScore(done[0].durationMs));
});
