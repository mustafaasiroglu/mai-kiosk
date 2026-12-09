/**
 * Simülasyon çekirdeği (spec 03 §2, §6, §7): hız ve seviye formülleri, şerit değişimi (120 ms ease-out), zıplama
 * (0,6 sn yay, tepe 1,6 m), kayma (0,7 sn, hitbox yüksekliği yarıya), 150 ms girdi tamponu, hızlı iniş, şerit uzayında
 * AABB çarpışma (oyuncu hitbox'ı görselden %15 küçük), boşluk, gezgin blok, 180 sn sınırı, tohum belirlenimliliği.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import {
  createSim, RUNNING, CRASHED, COMPLETE, ST_RUN, ST_JUMP, ST_FALL, ST_SLIDE,
  CMD_LEFT, CMD_RIGHT, CMD_UP, CMD_DOWN, EV_COMPLETE, EV_BUMP, EV_LAND,
} from '../sim.js';
import {
  LOW, BEAM, WALL, GAP, MOVER, OBSTACLE, baseSpeed, levelAt, nominalDistance, nominalTime, playerBox, playerSpan,
  obstacleHit, gapFall, moverX, easeOut, MOVER_PERIOD,
} from '../world.js';
import { createBot } from '../bot.js';
import { STEP, advance, runWithBot } from './util.js';

const cfg = { ...DEFAULTS };
const NO_POWER = { powerMinSec: 1e6, powerMaxSec: 1e6 + 1 };
const row = (z, o, gap = 4) => ({ z, o, gap });

/** Elle kurulmuş yol: parça listesi (rows, stars, power); sonrası boş parçalar. */
function world(chunks) {
  return { opening: chunks.map((c, i) => ({ id: `t${i}`, rows: c.rows || [], stars: c.stars || [], hints: [], power: c.power })), patterns: [] };
}
function simWith(chunks, config = {}) {
  return createSim({ ...cfg, ...NO_POWER, ...config }, 1, world(chunks));
}
/** Oyuncu `z` noktasına (merkez) varana dek ilerler. */
function runTo(sim, z) {
  while (sim.dist < z && sim.phase === RUNNING) {
    sim.step(STEP);
    sim.drainEvents(() => {});
  }
}

test('hız v(t) = min(14 + 0,18·t, 34) m/s; seviye 0–20 / 20–50 / 50–90 / 90+ sn; nominal mesafe = ∫v', () => {
  assert.deepEqual([0, 10, 50, 100, 111.2, 150, 180].map((t) => +baseSpeed(t, cfg).toFixed(6)), [14, 15.8, 23, 32, 34, 34, 34]);
  assert.deepEqual([0, 19.99, 20, 49.99, 50, 89.99, 90, 179].map((t) => levelAt(t, cfg)), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.ok(Math.abs(nominalDistance(111.111111, cfg) - 2666.6667) < 0.01);
  assert.ok(Math.abs(nominalDistance(180, cfg) - 5008.89) < 0.01);
  for (const d of [0, 72.25, 500, 2666, 4000]) assert.ok(Math.abs(nominalDistance(nominalTime(d, cfg), cfg) - d) < 1e-6);
  const sim = simWith([]);
  for (let i = 0; i < 120 * 60; i++) sim.step(STEP);
  assert.ok(Math.abs(sim.t - 60) < 1e-9, 'oyun saati adım sayısı × adım (kayma yok)');
  assert.ok(Math.abs(sim.speed - baseSpeed(60, cfg)) < 1e-9);
  assert.ok(Math.abs(sim.dist - nominalDistance(60, cfg)) < 0.1, `mesafe ${sim.dist} ≈ ${nominalDistance(60, cfg)}`);
  assert.equal(sim.level, 3);
  assert.equal(sim.meters, Math.floor(sim.dist));
});

test('şerit değişimi: 120 ms ease-out tween, kenarda tampon (bump); şeritler 0–2', () => {
  const sim = simWith([]);
  sim.command(CMD_LEFT);
  assert.equal(sim.player.lane, 0);
  const lx = [];
  for (let i = 0; i < 16; i++) {
    sim.step(STEP);
    lx.push(sim.player.lx);
  }
  // 58 ms'de yolun ~%86'sı (ease-out: hızlı başlar), 120 ms'de tam şeritte
  assert.ok(Math.abs(lx[6] - (1 - easeOut(7 / 120 / 0.12))) < 1e-9 && 1 - lx[6] > 0.8, `58 ms: ${lx[6]}`);
  assert.ok(lx[13] > 0 && lx[13] < 0.001, `116 ms: ${lx[13]}`);
  assert.equal(lx[14], 0, '120 ms: şeritte');
  const ev = [];
  sim.command(CMD_LEFT);
  sim.step(STEP);
  sim.drainEvents((e) => ev.push(e.type));
  assert.equal(sim.player.lane, 0);
  assert.ok(ev.includes(EV_BUMP), 'kenarda tampon olayı');
  sim.command(CMD_RIGHT);
  sim.command(CMD_RIGHT);
  assert.equal(sim.player.lane, 2);
  sim.command(CMD_RIGHT);
  assert.equal(sim.player.lane, 2);
});

test('zıplama: 0,6 sn yay, tepe 1,6 m (τ = 0,5), 72. adımda iniş', () => {
  const sim = simWith([]);
  sim.command(CMD_UP);
  assert.equal(sim.player.state, ST_JUMP);
  let peak = 0;
  for (let i = 1; i <= 72; i++) {
    sim.step(STEP);
    peak = Math.max(peak, sim.player.y);
    if (i === 36) assert.ok(Math.abs(sim.player.y - 1.6) < 1e-9, `tepe ${sim.player.y}`);
    if (i < 72) assert.equal(sim.player.state, ST_JUMP);
  }
  assert.ok(Math.abs(peak - cfg.jumpHeight) < 1e-9);
  assert.equal(sim.player.state, ST_RUN, '0,6 sn sonra yerde');
  assert.equal(sim.player.y, 0);
});

test('kayma 0,7 sn; hitbox yüksekliği yarıya (küre %50 basılır); kayarken yukarı → hemen zıplama', () => {
  const sim = simWith([]);
  sim.command(CMD_DOWN);
  for (let i = 1; i <= 84; i++) {
    sim.step(STEP);
    if (i < 84) assert.equal(sim.player.state, ST_SLIDE, `adım ${i}`);
  }
  assert.equal(sim.player.state, ST_RUN);
  const box = playerBox(cfg);
  const a = playerSpan(box, 0, false, {});
  const b = playerSpan(box, 0, true, {});
  assert.ok(Math.abs((b.y1 - b.y0) - (a.y1 - a.y0) / 2) < 1e-12, 'kayarken yükseklik yarı');
  sim.command(CMD_DOWN);
  advance(sim, 0.2);
  sim.command(CMD_UP);
  assert.equal(sim.player.state, ST_JUMP, 'kayma iptal, zıplama');
});

test('girdi tamponu: havadayken gelen zıplama/kayma 150 ms tutulur, yere değince uygulanır; daha eskisi düşer', () => {
  // İnişten 140 ms önce yukarı → inince yeniden zıplar
  let sim = simWith([]);
  sim.command(CMD_UP);
  for (let i = 0; i < 55; i++) sim.step(STEP);
  sim.command(CMD_UP);
  assert.equal(sim.player.state, ST_JUMP, 'havada: tamponda');
  for (let i = 0; i < 17; i++) sim.step(STEP);
  assert.equal(sim.player.state, ST_JUMP, 'iner inmez yeni zıplama');
  assert.ok(Math.abs(sim.player.jumpT0 - 0.6) < 1e-9, `yeni zıplama ${sim.player.jumpT0}`);
  // İnişten 200 ms önce yukarı → tampon (150 ms) dolar, inişte zıplamaz
  sim = simWith([]);
  sim.command(CMD_UP);
  for (let i = 0; i < 48; i++) sim.step(STEP);
  sim.command(CMD_UP);
  for (let i = 0; i < 24; i++) sim.step(STEP);
  assert.equal(sim.player.state, ST_RUN, 'süresi dolan tampon uygulanmaz');
  // Havadayken aşağı → hızlı iniş + tamponlu kayma
  sim = simWith([]);
  sim.command(CMD_UP);
  for (let i = 0; i < 36; i++) sim.step(STEP);
  sim.command(CMD_DOWN);
  assert.equal(sim.player.state, ST_FALL, 'hızlı iniş');
  let steps = 0;
  const ev = [];
  while (sim.player.state === ST_FALL && steps < 60) {
    sim.step(STEP);
    sim.drainEvents((e) => ev.push(e.type));
    steps++;
  }
  assert.ok(steps * STEP < 0.1, `tepeden iniş ${(steps * STEP * 1000).toFixed(0)} ms (normal 300 ms)`);
  assert.ok(ev.includes(EV_LAND));
  assert.equal(sim.player.state, ST_SLIDE, 'inişte tampondaki kayma');
});

test('çarpışma şerit uzayında AABB; oyuncu hitbox\'ı görselden %15 küçük (yanal, dikey, z sınırları)', () => {
  const box = playerBox(cfg);
  assert.ok(Math.abs(box.pw - (0.85 * cfg.playerRadius) / cfg.laneWidth) < 1e-12);
  assert.ok(Math.abs(box.pd - 0.85 * cfg.playerRadius) < 1e-12);
  assert.ok(Math.abs(box.h - 0.85 * 2 * cfg.playerRadius) < 1e-12);
  const low = { type: LOW, lane: 0, z: 50, len: OBSTACLE[LOW].len, phase: 0 };
  // Yanal: görsel küre (0,25 şerit) değerdi ama hitbox (0,2125) değmiyor
  const visualEdge = cfg.playerRadius / cfg.laneWidth + OBSTACLE[LOW].hw;
  assert.equal(obstacleHit(low, visualEdge - 0.02, 0, false, 50.4, 0, box), false, 'görsel temas, hitbox temassız: affedici');
  assert.equal(obstacleHit(low, box.pw + OBSTACLE[LOW].hw - 0.01, 0, false, 50.4, 0, box), true);
  // Dikey: alçak engelin üstünde (görsel alt 0,55 m < 0,6 m engel tepesi) ama hitbox alt kenarı engelin üstünde
  assert.equal(obstacleHit(low, 0, 0.55, false, 50.4, 0, box), false);
  assert.equal(obstacleHit(low, 0, 0.4, false, 50.4, 0, box), true);
  // z: oyuncu merkezi engel önünden pd kadar gerideyken temas yok
  assert.equal(obstacleHit(low, 0, 0, false, 50 - box.pd - 0.01, 0, box), false);
  assert.equal(obstacleHit(low, 0, 0, false, 50 - box.pd + 0.01, 0, box), true);
  assert.equal(obstacleHit(low, 0, 0, false, 50 + low.len + box.pd + 0.01, 0, box), false);
  // Kiriş: ayakta çarpar, kayarken altından geçer; duvar en yüksek zıplamada bile çarpar
  const beam = { type: BEAM, lane: 1, z: 80, len: OBSTACLE[BEAM].len, phase: 0 };
  assert.equal(obstacleHit(beam, 1, 0, false, 80.2, 0, box), true);
  assert.equal(obstacleHit(beam, 1, 0, true, 80.2, 0, box), false);
  const wall = { type: WALL, lane: 2, z: 90, len: OBSTACLE[WALL].len, phase: 0 };
  assert.equal(obstacleHit(wall, 2, cfg.jumpHeight, false, 90.3, 0, box), true, 'duvar zıplanamaz');
  // Boşluk: yerdeyken merkez deliğin içinde → düşer; havada ya da kenar payında düşmez
  const gap = { type: GAP, lane: 1, z: 100, len: 4 };
  assert.equal(gapFall(gap, 1, 0, false, 102), true);
  assert.equal(gapFall(gap, 1, 0.3, true, 102), false);
  assert.equal(gapFall(gap, 1, 0, false, 100.1), false);
  assert.equal(gapFall(gap, 0, 0, false, 102), false);
  // Gezgin blok iki şerit arasında salınır
  const mover = { type: MOVER, lane: 0, z: 120, len: OBSTACLE[MOVER].len, phase: 0 };
  assert.ok(Math.abs(moverX(mover, 0) - 0) < 1e-9 && Math.abs(moverX(mover, MOVER_PERIOD / 2) - 1) < 1e-9);
  assert.equal(obstacleHit(mover, 0, 0, false, 120.3, 0, box), true);
  assert.equal(obstacleHit(mover, 0, 0, false, 120.3, MOVER_PERIOD / 2, box), false);
  assert.equal(obstacleHit(mover, 2, 0, false, 120.3, MOVER_PERIOD / 2, box), false, 'üçüncü şerit hep boş');
});

test('oyunda: alçak engel zıplanır (kayma geçmez), kiriş kayılır, duvardan şerit değiştirilir, boşluk zıplanır', () => {
  const zc = (z, len) => z + len / 2;
  // Alçak engel: hiçbir şey yapmayan oyuncu çarpar
  let sim = simWith([{ rows: [row(30, '.L.')] }]);
  runTo(sim, 80);
  assert.equal(sim.phase, CRASHED);
  assert.equal(sim.crashType, LOW);
  // İdeal zıplama (merkezden v·0,3 sn önce) geçer
  sim = simWith([{ rows: [row(30, '.L.')] }]);
  runTo(sim, zc(30, 0.9) - sim.speed * 0.3);
  sim.command(CMD_UP);
  runTo(sim, 70);
  assert.equal(sim.phase, RUNNING, 'zıplayarak geçti');
  // Kayma alçak engelden kurtarmaz
  sim = simWith([{ rows: [row(30, '.L.')] }]);
  runTo(sim, 27);
  sim.command(CMD_DOWN);
  runTo(sim, 40);
  assert.equal(sim.phase, CRASHED);
  // Kiriş: ayakta çarpar, kayarak geçer
  sim = simWith([{ rows: [row(30, '.B.')] }]);
  runTo(sim, 70);
  assert.equal(sim.crashType, BEAM);
  sim = simWith([{ rows: [row(30, '.B.')] }]);
  runTo(sim, 27);
  sim.command(CMD_DOWN);
  runTo(sim, 70);
  assert.equal(sim.phase, RUNNING, 'kayarak geçti');
  // Duvar: zıplama çarpar, şerit değişimi geçer
  sim = simWith([{ rows: [row(30, '.W.')] }]);
  runTo(sim, zc(30, 0.6) - sim.speed * 0.3);
  sim.command(CMD_UP);
  runTo(sim, 70);
  assert.equal(sim.crashType, WALL);
  sim = simWith([{ rows: [row(30, '.W.')] }]);
  runTo(sim, 24);
  sim.command(CMD_LEFT);
  runTo(sim, 70);
  assert.equal(sim.phase, RUNNING);
  // Boşluk: yerde düşer, zıplayarak geçer
  sim = simWith([{ rows: [row(30, '.G.', 4)] }]);
  runTo(sim, 70);
  assert.equal(sim.crashType, GAP);
  sim = simWith([{ rows: [row(30, '.G.', 4)] }]);
  runTo(sim, 32 - sim.speed * 0.3);
  sim.command(CMD_UP);
  runTo(sim, 70);
  assert.equal(sim.phase, RUNNING);
});

test('çarpışma anı: 0,6 sn ağır çekim (×0,25), skor ve mesafe donar', () => {
  const sim = simWith([{ rows: [row(30, '.W.')] }]);
  runTo(sim, 80);
  assert.equal(sim.phase, CRASHED);
  const score = sim.score;
  const meters = sim.meters;
  sim.step(STEP);
  assert.equal(sim.timeScale, cfg.crashSlowScale);
  advance(sim, 0.7);
  assert.equal(sim.timeScale, 1);
  assert.equal(sim.score, score);
  assert.equal(sim.meters, meters);
  sim.command(CMD_LEFT);
  assert.equal(sim.player.lane, 1, 'çarpıştıktan sonra komut yok');
});

test('180 sn üst sınırında oyun kendiliğinden biter (tam 21.600. adım), skor donar', () => {
  let events = 0;
  let completeAtStep = -1;
  const sim = runWithBot(31337, {
    sec: 182,
    onStep(s) {
      if (s.phase === COMPLETE && completeAtStep < 0) completeAtStep = s.steps;
    },
  });
  assert.equal(sim.phase, COMPLETE);
  assert.equal(completeAtStep, 180 * 120);
  assert.ok(Math.abs(sim.phaseT - 180) < 1e-9);
  const score = sim.score;
  const meters = sim.meters;
  advance(sim, 2, { push: (e) => { if (e.type === EV_COMPLETE) events++; } });
  assert.equal(sim.score, score, 'tamamlandıktan sonra puan yok');
  assert.equal(sim.meters, meters);
  assert.equal(events, 0, 'tamamlanma olayı bir kez (önceden)');
});

test('tohum belirlenimliliği: aynı tohum + aynı komutlar → aynı oyun; farklı tohum → farklı yol', () => {
  // Botun ürettiği zamanlı komutlar kaydedilir, ikinci simülasyona aynı adımlarda verilir
  const log = [];
  const a = createSim(cfg, 777);
  const bot = createBot(cfg);
  for (let i = 0; i < 120 * 70 && a.phase === RUNNING; i++) {
    const c = bot.think(a);
    if (c) {
      log.push([a.steps, c]);
      a.command(c);
    }
    a.step(STEP);
    a.drainEvents(() => {});
  }
  const b = createSim(cfg, 777);
  let k = 0;
  for (let i = 0; i < 120 * 70 && b.phase === RUNNING; i++) {
    while (k < log.length && log[k][0] === b.steps) b.command(log[k++][1]);
    b.step(STEP);
    b.drainEvents(() => {});
  }
  assert.ok(log.length > 30);
  assert.deepEqual([b.score, b.stars, b.meters, b.powerups, b.phase, b.t], [a.score, a.stars, a.meters, a.powerups, a.phase, a.t]);
  assert.deepEqual(b.stats(), a.stats());
  assert.equal(a.seed, createSim(cfg, 777).seed);
  const ids = (seed) => {
    const s = createSim(cfg, seed);
    const out = [];
    s.forEachChunk((c) => out.push(c.patternId));
    for (let i = 0; i < 120 * 30; i++) s.step(STEP);
    s.forEachChunk((c) => out.push(`${c.patternId}${c.mirrored ? '~' : ''}`));
    return out.join(',');
  };
  assert.equal(ids(5), ids(5));
  assert.notEqual(ids(5), ids(6));
});
