/**
 * Oyun tanımı (sözleşme `arena/games/contract.js`) ve sunucuyla paylaşılan `maxPlausibleScore` formülü:
 * `arena.config.json → games['yildiz-kosusu'].maxPlausible.perSecond` ile birebir aynı olmalı (sunucu aşan skoru 422 ile reddeder).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import def from '../index.js';
import { DEFAULTS, PER_SECOND } from '../defaults.js';
import { defineGame } from '../../contract.js';
import { registry } from '../../registry.js';
import { maxPlausibleScore as platformMax, validateResult } from '../../../core/plausibility.js';

const config = JSON.parse(fs.readFileSync(new URL('../../../arena.config.json', import.meta.url), 'utf8')).arena;
const meta = config.games['yildiz-kosusu'];

test('tanım sözleşmeye uyar ve kayıtta (registry) yer alır; metinler spec 03 tablosuyla aynı', () => {
  const frozen = defineGame(def);
  assert.equal(frozen.id, 'yildiz-kosusu');
  assert.equal(frozen.title, 'Yıldız Koşusu');
  assert.equal(frozen.tagline, 'Yıldızları topla, lezzetlerle güçlen, yolda kal.');
  assert.equal(frozen.scoreUnit, 'puan');
  assert.equal(frozen.durationLabel, '≈ 1–2 dk');
  assert.equal(frozen.tieBreakerLabel, 'Toplanan yıldız');
  assert.deepEqual(frozen.howTo.map((h) => h.text), [
    'Sağa-sola kaydır: şerit değiştir. Yukarı: zıpla. Aşağı: kay.',
    'Yıldızları topla. Lezzetler sana güç verir: Mıknatıs, Kalkan, Turbo, Çift Puan.',
    'Engele çarparsan oyun biter. Hız giderek artar!',
  ]);
  assert.deepEqual(frozen.howTo.map((h) => h.icon), ['swipe', 'star', 'combo']);
  assert.equal(typeof frozen.load, 'function');
  assert.equal(typeof frozen.attract, 'function');
  assert.equal(registry.get('yildiz-kosusu')?.title, 'Yıldız Koşusu');
  // Lobi metinleri config ile aynı
  assert.equal(meta.title, frozen.title);
  assert.equal(meta.tagline, frozen.tagline);
  assert.equal(meta.durationLabel, frozen.durationLabel);
  assert.equal(meta.scoreUnit, frozen.scoreUnit);
  assert.ok(config.gameOrder.includes('yildiz-kosusu'));
});

test('tanım modülü küçük ve yan etkisiz: three ve oyun kodu tembel (statik içe aktarma yalnız defaults.js)', () => {
  const src = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const statics = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(statics, ['./defaults.js']);
  assert.match(src, /load: \(\) => import\('\.\/game\.js'\)/);
  assert.match(src, /attract: \(\) => import\('\.\/attract\.js'\)/);
  const defaults = fs.readFileSync(new URL('../defaults.js', import.meta.url), 'utf8');
  assert.doesNotMatch(defaults, /^import /m);
});

test('maxPlausibleScore(ms) = ceil(ms / 1000) × 400 — arena.config.json (perSecond) ve platform formülüyle birebir aynı', () => {
  assert.equal(meta.maxPlausible.perSecond, PER_SECOND);
  assert.equal(PER_SECOND, 400);
  for (const ms of [0, 1, 999, 1000, 1001, 4_321, 45_000, 60_000, 61_234, 90_500, 119_999, 150_000, 180_000, 182_345, 1_800_000]) {
    const expected = Math.ceil(ms / 1000) * 400;
    assert.equal(def.maxPlausibleScore(ms), expected, `${ms} ms`);
    assert.equal(platformMax(meta, ms), def.maxPlausibleScore(ms), `platform formülü ${ms} ms`);
  }
  assert.equal(def.maxPlausibleScore(-5), 0);
  assert.equal(def.maxPlausibleScore(Number.NaN), 0);
});

test('platform doğrulaması: makul skor geçer, sınırın 1 üstü 422 (implausible_score); 6 istatistik anahtarı kabul', () => {
  const stats = { distance: 1412, stars: 61, powerups: 4, turboSmashes: 3, shieldsUsed: 1, seed: 4294967295 };
  const ok = { score: 2731, tieBreaker: 61, durationMs: 72_400, stats };
  assert.equal(validateResult(meta, ok), null);
  assert.equal(validateResult(meta, { ...ok, score: def.maxPlausibleScore(72_400) }), null);
  assert.equal(validateResult(meta, { ...ok, score: def.maxPlausibleScore(72_400) + 1 }), 'implausible_score');
  assert.equal(validateResult(meta, { ...ok, score: 10.5 }), 'implausible_score');
});

test('varsayılanlar: spec 03 sabitleri, düz sayılar (Record<string, number>)', () => {
  const expect = {
    speedBase: 14, speedPerSec: 0.18, speedMax: 34, level2At: 20, level3At: 50, level4At: 90, maxDurationSec: 180,
    chunkLength: 40, startRoadSec: 5, lowFromSec: 5, beamFromSec: 10, wallFromSec: 15, gapFromSec: 25, moverFromSec: 60,
    rowGapSec: 0.55, powerClearM: 10, laneChangeMs: 120, jumpSec: 0.6, jumpHeight: 1.6, slideSec: 0.7, inputBufferMs: 150,
    hitboxShrink: 0.15, swipePx: 40, powerMinSec: 12, powerMaxSec: 18, magnetSec: 7, magnetLanes: 2, magnetRange: 12,
    shieldSec: 15, shieldInvulnSec: 1, turboSec: 4, turboMult: 1.7, turboProtectSec: 1, doubleSec: 8, pointsPerMeter: 1,
    pointsStar: 10, pointsPower: 25, pointsSmash: 5, doubleMult: 2, crashSlowSec: 0.6, fovBase: 65, fovTurbo: 78,
    attractLookahead: 30,
  };
  for (const [k, v] of Object.entries(expect)) assert.equal(DEFAULTS[k], v, k);
  assert.ok(Object.values(DEFAULTS).every((v) => typeof v === 'number' && Number.isFinite(v)));
  assert.ok(Object.isFrozen(DEFAULTS));
  assert.strictEqual(def.defaults, DEFAULTS);
});

test('skor ekranı: tam 3 istatistik — Koşulan mesafe (m), Toplanan yıldız, Alınan güç', () => {
  const rows = def.resultStats({ distance: 1412, stars: 61, powerups: 4, turboSmashes: 3, shieldsUsed: 1, seed: 7 });
  assert.deepEqual(rows, [
    { label: 'Koşulan mesafe (m)', value: 1412 },
    { label: 'Toplanan yıldız', value: 61 },
    { label: 'Alınan güç', value: 4 },
  ]);
  assert.deepEqual(def.resultStats({}).map((r) => r.value), [0, 0, 0]);
});
