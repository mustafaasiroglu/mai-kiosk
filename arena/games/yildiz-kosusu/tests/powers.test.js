/**
 * spec 03 §5 güç tablosu ve §8 puanlama: Mıknatıs (7 sn, 2 şerit / 12 m), Katman Kalkanı (bir çarpışmayı emer ya da 15 sn;
 * sonra 1 sn dokunulmazlık, engel parçalanır), Turbo (4 sn, hız ×1,7, engel parçalama +5, şeritteki yıldızları toplar,
 * bitince 1 sn koruma), Çift Puan (8 sn, tüm puan ×2). Aynı anda birden fazlası etkin olabilir; aynı güç tekrar alınırsa
 * süresi yenilenir. Ayrıca: en kötü durumda bile (turbo + çift puan + mıknatıs tüm koşu boyunca) skor
 * `maxPlausibleScore(durationMs)` altında kalır — hem tüm tohumlar için geçerli analitik sınırla hem gerçek simülasyonla.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, maxPlausibleScore } from '../defaults.js';
import {
  createSim, RUNNING, CRASHED, BY_MAGNET, BY_TURBO, BY_TOUCH, EV_STAR, EV_POWER, EV_POWER_END, EV_SMASH, EV_SHIELD,
  CMD_LEFT,
} from '../sim.js';
import { PATTERNS, OPENING } from '../patterns.js';
import { createChunk, instantiate } from '../generator.js';
import {
  MAGNET, SHIELD, TURBO, DOUBLE, baseSpeed, nominalDistance, nominalTime, levelAt, starCap,
} from '../world.js';
import { STEP } from './util.js';

const cfg = { ...DEFAULTS };
const NO_POWER = { powerMinSec: 1e6, powerMaxSec: 1e6 + 1 };
const row = (z, o, gap = 4) => ({ z, o, gap });
const line = (lane, z, n, step) => ({ kind: 'line', lane, z, n, step });
const arc = (lane, r) => ({ kind: 'arc', lane, row: r });

function simWith(chunks, config = {}) {
  const opening = chunks.map((c, i) => ({ id: `g${i}`, rows: c.rows || [], stars: c.stars || [], hints: [], power: c.power }));
  return createSim({ ...cfg, ...NO_POWER, ...config }, 3, { opening, patterns: [] });
}
function collect(sim, sec, events) {
  for (let i = 0; i < Math.round(sec * 120) && sim.phase === RUNNING; i++) {
    sim.step(STEP);
    sim.drainEvents((e) => events?.push({ type: e.type, a: e.a, b: e.b, t: e.t, o: e.o }));
  }
}
function runTo(sim, z, events) {
  while (sim.dist < z && sim.phase === RUNNING) {
    sim.step(STEP);
    sim.drainEvents((e) => events?.push({ type: e.type, a: e.a, b: e.b, t: e.t, o: e.o }));
  }
}

test('Mıknatıs (yuva 0, Bisküvi): 7 sn; 2 şerit ve 12 m içindeki yıldızlar oyuncuya çekilir (toplanır)', () => {
  const sim = simWith([{ power: { lane: 1, z: 6, slot: MAGNET } }, { stars: [line(2, 10, 1, 1), line(1, 30, 1, 1)] }, {}, { stars: [line(2, 20, 3, 2)] }]);
  const ev = [];
  runTo(sim, 7, ev);
  sim.command(CMD_LEFT); // oyuncu sol şeritte: sağ şeritteki yıldız 2 şerit uzakta
  const pick = ev.find((e) => e.type === EV_POWER);
  assert.ok(pick && pick.a === MAGNET && sim.active(MAGNET), 'mıknatıs etkin');
  assert.equal(sim.stars, 0);
  // Sağ şeritteki yıldız (z = 50) 12 m'den uzakken alınmaz, 12 m içine girince çekilir
  runTo(sim, 50 - 12 - 0.2, ev);
  assert.equal(sim.stars, 0, '12 m dışında');
  runTo(sim, 50 - 12 + 0.2, ev);
  assert.equal(sim.stars, 1, '12 m içinde, 2 şerit ötede: çekildi');
  assert.equal(ev.find((e) => e.type === EV_STAR).b, BY_MAGNET);
  // 7 sn sonra biter; sonraki yıldızlar (sağ şerit, 140–144 m) artık çekilmez
  collect(sim, cfg.magnetSec - (sim.t - pick.t) + 0.05, ev);
  assert.equal(sim.active(MAGNET), false);
  assert.ok(ev.some((e) => e.type === EV_POWER_END && e.a === MAGNET), 'bitiş olayı (chip kalkar)');
  assert.ok(Math.abs(ev.find((e) => e.type === EV_POWER_END).t - (pick.t + cfg.magnetSec)) < 0.01);
  const before = sim.stars;
  runTo(sim, 150, ev);
  assert.equal(sim.stars, before, 'mıknatıs bitince uzak şerit toplanmaz');
});

test('Katman Kalkanı (yuva 1, Gofret): bir çarpışmayı emer, 1 sn dokunulmazlık (engel parçalanır), sonra çarpışma oyunu bitirir', () => {
  const walls = [{ power: { lane: 1, z: 6, slot: SHIELD } }, { rows: [row(4, '.W.'), row(10, '.W.')] }, { rows: [row(20, '.W.')] }];
  const sim = simWith(walls);
  const ev = [];
  runTo(sim, 8, ev);
  assert.equal(sim.shieldOn, true);
  runTo(sim, 46, ev);
  const hit = ev.find((e) => e.type === EV_SHIELD);
  assert.ok(hit, 'kalkan patladı');
  assert.equal(sim.phase, RUNNING);
  assert.equal(sim.shieldOn, false);
  assert.equal(sim.stats().shieldsUsed, 1);
  assert.equal(hit.o.smashed, true, 'engel parçalandı');
  assert.ok(sim.invulnerable && Math.abs(sim.invulnUntil - (hit.t + 1)) < 1e-9, '1 sn dokunulmazlık');
  // 6 m sonraki duvar (< 1 sn): parçalanır, puan yok, çarpışma yok
  runTo(sim, 52, ev);
  assert.equal(sim.phase, RUNNING);
  const smash = ev.find((e) => e.type === EV_SMASH);
  assert.ok(smash && smash.a === 0, 'dokunulmazlıkta parçalanır (puansız)');
  assert.equal(sim.stats().turboSmashes, 0);
  // Dokunulmazlık bitince (z = 100 duvarı > 1 sn sonra) çarpışma
  runTo(sim, 110, ev);
  assert.equal(sim.phase, CRASHED);
  // Kullanılmayan kalkan 15 sn'de biter
  const idle = simWith([{ power: { lane: 1, z: 6, slot: SHIELD } }]);
  const ev2 = [];
  runTo(idle, 8, ev2);
  const t0 = ev2.find((e) => e.type === EV_POWER).t;
  collect(idle, cfg.shieldSec - (idle.t - t0) - 0.1, ev2);
  assert.equal(idle.shieldOn, true);
  collect(idle, 0.2, ev2);
  assert.equal(idle.shieldOn, false);
  assert.ok(Math.abs(ev2.find((e) => e.type === EV_POWER_END && e.a === SHIELD).t - (t0 + 15)) < 0.01);
});

test('Turbo (yuva 2, Çikolata Bar): 4 sn hız ×1,7, engelleri parçalar (+5), şeritteki yıldızları (yaydakiler dahil) toplar; bitince 1 sn koruma', () => {
  const chunks = [{ power: { lane: 1, z: 6, slot: TURBO } }];
  for (let i = 1; i < 12; i++) chunks.push({ rows: [row(8, '.L.'), row(24, '.W.')], stars: [arc(1, 0), line(0, 30, 1, 1)] });
  const sim = simWith(chunks);
  const ev = [];
  runTo(sim, 8, ev);
  const pick = ev.find((e) => e.type === EV_POWER);
  const pickDist = sim.dist;
  assert.ok(sim.active(TURBO));
  collect(sim, 0.3, ev);
  assert.ok(Math.abs(sim.speed - cfg.turboMult * baseSpeed(sim.t, cfg)) < 1e-9, `hız ×1,7: ${sim.speed.toFixed(2)}`);
  collect(sim, cfg.turboSec - (sim.t - pick.t) - 0.01, ev);
  assert.equal(sim.phase, RUNNING, 'turboda dokunulmaz');
  // Turbo boyunca geçilen orta şerit engellerinin hepsi parçalandı (her biri +5)
  let passed = 0;
  sim.forEachChunk((c) => {
    for (let i = 0; i < c.nObs; i++) if (c.obs[i].z > pickDist && c.obs[i].z + c.obs[i].len < sim.dist - sim.box.pd) passed++;
  });
  const smashes = ev.filter((e) => e.type === EV_SMASH);
  assert.ok(passed >= 3 && smashes.length === passed && smashes.every((e) => e.a === cfg.pointsSmash), `${smashes.length}/${passed} engel, her biri +5`);
  assert.equal(sim.stats().turboSmashes, smashes.length);
  const stars = ev.filter((e) => e.type === EV_STAR);
  assert.ok(stars.length >= 10 && stars.every((e) => e.b === BY_TURBO && e.o.lane === 1), `yalnız bulunduğu şeridin yıldızları (yay yıldızları dahil): ${stars.length}`);
  assert.ok(stars.some((e) => e.o.y > 1.8), 'kafa hizasının üstündeki yay yıldızları da');
  // Bitince 1 sn koruma: engeller puansız parçalanır, çarpışma yok
  collect(sim, 0.9, ev);
  assert.equal(sim.active(TURBO), false);
  assert.equal(sim.phase, RUNNING);
  const protect = ev.filter((e) => e.type === EV_SMASH && e.a === 0);
  assert.ok(protect.length >= 1, 'koruma süresinde puansız parçalama');
  assert.equal(sim.stats().turboSmashes, smashes.length, 'korumada turbo parçalaması sayılmaz');
  collect(sim, 1.5, ev);
  assert.equal(sim.phase, CRASHED, 'koruma bitince ilk engel oyunu bitirir');
});

test('Çift Puan (yuva 3, Kek): 8 sn boyunca metre, yıldız, güç ve parçalama puanı ×2', () => {
  const chunks = [
    { power: { lane: 1, z: 6, slot: DOUBLE } },
    { stars: [line(1, 4, 10, 3)] },
    { power: { lane: 1, z: 10, slot: TURBO } },
    { rows: [row(20, '.L.')] },
  ];
  for (let i = 0; i < 8; i++) chunks.push({ stars: [line(1, 4, 6, 5)] });
  const sim = simWith(chunks);
  const ev = [];
  runTo(sim, 7, ev);
  const pick = ev.find((e) => e.type === EV_POWER);
  assert.equal(pick.b, cfg.pointsPower, 'alındığı an: +25 (çift puan henüz yok)');
  const s0 = sim.score;
  const m0 = sim.meters;
  const st0 = sim.stars;
  runTo(sim, 79, ev);
  assert.ok(sim.active(DOUBLE));
  assert.equal(sim.score - s0, 2 * (sim.meters - m0) + 20 * (sim.stars - st0), 'metre ×2, yıldız +20');
  runTo(sim, 92, ev);
  const turbo = ev.filter((e) => e.type === EV_POWER)[1];
  assert.equal(turbo.b, 2 * cfg.pointsPower, 'çift puandayken güç +50');
  runTo(sim, 145, ev);
  const smash = ev.find((e) => e.type === EV_SMASH);
  assert.equal(smash.a, 2 * cfg.pointsSmash, 'çift puan + turbo parçalaması +10');
  collect(sim, cfg.doubleSec - (sim.t - pick.t) + 0.05, ev);
  assert.equal(sim.active(DOUBLE), false);
  const s1 = sim.score;
  const m1 = sim.meters;
  const st1 = sim.stars;
  collect(sim, 1, ev);
  assert.equal(sim.score - s1, sim.meters - m1 + 10 * (sim.stars - st1), 'bitince ×1');
});

test('aynı anda birden fazla güç etkin; aynı güç tekrar alınırsa süresi yenilenir', () => {
  const sim = simWith([
    { power: { lane: 1, z: 6, slot: SHIELD } },
    { power: { lane: 1, z: 6, slot: DOUBLE } },
    { power: { lane: 1, z: 6, slot: MAGNET } },
    { power: { lane: 1, z: 6, slot: TURBO } },
    { power: { lane: 1, z: 30, slot: TURBO } },
  ]);
  const ev = [];
  runTo(sim, 127, ev);
  assert.deepEqual([MAGNET, SHIELD, TURBO, DOUBLE].map((s) => sim.active(s)), [true, true, true, true], 'dördü birden');
  const first = ev.filter((e) => e.type === EV_POWER && e.a === TURBO)[0];
  assert.ok(Math.abs(sim.until[TURBO] - (first.t + cfg.turboSec)) < 1e-9);
  runTo(sim, 192, ev);
  const second = ev.filter((e) => e.type === EV_POWER && e.a === TURBO)[1];
  assert.ok(second, 'ikinci turbo');
  assert.ok(Math.abs(sim.until[TURBO] - (second.t + cfg.turboSec)) < 1e-9, 'süre yenilendi');
  assert.ok(Math.abs(sim.protectUntil - (second.t + cfg.turboSec + cfg.turboProtectSec)) < 1e-9);
  assert.equal(sim.powerups, 5);
  assert.equal(ev.filter((e) => e.type === EV_POWER_END && e.a === TURBO).length, 0, 'yenilenen güç bitmedi');
});

/** Desen başına en çok engel nesnesi (seviyeye göre) ve başlangıç parçalarının gerçek sayıları. */
function obstacleCaps() {
  const caps = [0, 0, 0, 0, 0];
  for (const p of PATTERNS) {
    const c = createChunk();
    instantiate(c, p, false, cfg, { float: () => 0 });
    for (const l of p.levels) caps[l] = Math.max(caps[l], c.nObs);
  }
  return caps;
}

test('en kötü durum (analitik, tüm tohumlar): turbo + çift puan + mıknatıs tüm koşu boyunca bile skor ≤ maxPlausibleScore', () => {
  const caps = obstacleCaps();
  const opening = OPENING.map((o) => {
    const c = createChunk();
    instantiate(c, o, false, cfg, { float: () => 0 });
    return { stars: c.nStars, obs: c.nObs };
  });
  const L = cfg.chunkLength;
  let worst = 0;
  for (let t = 0.25; t <= cfg.maxDurationSec; t += 0.25) {
    // Hiçbir oyuncu turbosuz oyuncunun 1,7 katından hızlı gidemez; 12 m mıknatıs + 1 m dokunma erişimi
    const D = cfg.turboMult * nominalDistance(t, cfg);
    const reach = D + cfg.magnetRange + 1.5;
    let stars = 0;
    let obs = 0;
    for (let i = 0; i * L < reach; i++) {
      if (i < opening.length) {
        stars += opening[i].stars;
        obs += opening[i].obs;
      } else {
        const level = levelAt(nominalTime(i * L, cfg), cfg);
        stars += starCap(level, cfg);
        obs += caps[level];
      }
    }
    const tr = nominalTime(reach, cfg);
    const powers = tr < cfg.powerMinSec ? 0 : Math.floor((tr - cfg.powerMinSec) / cfg.powerMinSec) + 1;
    const m = cfg.doubleMult;
    const bound = m * (cfg.pointsPerMeter * D + cfg.pointsStar * stars + cfg.pointsSmash * obs + cfg.pointsPower * powers);
    const limit = maxPlausibleScore(t * 1000);
    worst = Math.max(worst, bound / limit);
    assert.ok(bound <= limit, `t=${t}: üst sınır ${Math.round(bound)} > ${limit}`);
  }
  assert.ok(worst < 1, `en kötü oran ${worst.toFixed(3)}`);
});

test('en kötü durum (gerçek simülasyon): turbo + çift puan + mıknatıs 180 sn açık; skor her saniye ≤ 400 × ⌈t⌉', () => {
  for (const seed of [1, 42, 2026, 31337, 4294967295]) {
    const sim = createSim(cfg, seed);
    for (const slot of [TURBO, DOUBLE, MAGNET]) sim.force(slot, 1e9);
    let maxRatio = 0;
    while (sim.phase === RUNNING) {
      sim.step(STEP);
      sim.drainEvents(() => {});
      if (sim.steps % 120 === 0) {
        const limit = maxPlausibleScore(sim.t * 1000);
        maxRatio = Math.max(maxRatio, sim.score / limit);
        assert.ok(sim.score <= limit, `tohum ${seed}, ${sim.t} sn: ${sim.score} > ${limit}`);
      }
    }
    assert.notEqual(sim.phase, CRASHED, 'turboda çarpışma yok');
    assert.ok(sim.score <= maxPlausibleScore(180_000), `180 sn: ${sim.score}`);
    assert.ok(sim.stats().turboSmashes > 100 && sim.stars > 500, 'gerçekten her şey toplandı / parçalandı');
    assert.ok(maxRatio < 0.9, `tohum ${seed}: en yüksek oran ${maxRatio.toFixed(3)}`);
  }
});

test('gerçekçi üst sınır: 30 m okuyan kusursuz bot 180 sn\'de maxPlausibleScore\'un çok altında', () => {
  const sim = createSim(cfg, 99);
  let touch = 0;
  // Bot (util.runWithBot ile aynı) — yalnız sınırı göstermek için
  return import('../bot.js').then(({ createBot }) => {
    const bot = createBot(cfg);
    while (sim.phase === RUNNING) {
      const c = bot.think(sim);
      if (c) sim.command(c);
      sim.step(STEP);
      sim.drainEvents((e) => {
        if (e.type === EV_STAR && e.b === BY_TOUCH) touch++;
      });
    }
    assert.ok(touch > 100);
    assert.ok(sim.score < maxPlausibleScore(180_000) * 0.35, `${sim.score} / ${maxPlausibleScore(180_000)}`);
  });
});
