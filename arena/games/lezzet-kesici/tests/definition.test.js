/**
 * Oyun tanımı (sözleşme `arena/games/contract.js`) ve sunucuyla paylaşılan `maxPlausibleScore` formülü:
 * `arena.config.json → games['lezzet-kesici'].maxPlausible.perSecond` ile birebir aynı olmalı (sunucu aşan skoru 422 ile reddeder).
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
const meta = config.games['lezzet-kesici'];

test('tanım sözleşmeye uyar ve kayıtta (registry) yer alır', () => {
  const frozen = defineGame(def);
  assert.equal(frozen.id, 'lezzet-kesici');
  assert.equal(frozen.title, 'Lezzet Kesici');
  assert.equal(frozen.tagline, '60 saniye. Kes, kombola, zirveye çık.');
  assert.equal(frozen.scoreUnit, 'puan');
  assert.equal(frozen.durationLabel, '60 sn');
  assert.equal(frozen.tieBreakerLabel, 'En uzun seri');
  assert.deepEqual(frozen.howTo.map((h) => h.text), [
    'Parmağını hızlıca kaydır, uçan lezzetleri kes.',
    'Tek hamlede 3+ ürün = KOMBO. Ürün kaçırmadan kes = SERİ çarpanı.',
    'Fırtına bulutuna dokunma: −5 saniye! Kuyruklu yıldızı yakala: Yıldız Yağmuru!',
  ]);
  assert.deepEqual(frozen.howTo.map((h) => h.icon), ['swipe', 'combo', 'star']);
  assert.equal(typeof frozen.load, 'function');
  assert.equal(typeof frozen.attract, 'function');
  assert.equal(registry.get('lezzet-kesici')?.title, 'Lezzet Kesici');
  // Başlık ve tagline config'teki lobi metinleriyle aynı
  assert.equal(meta.title, frozen.title);
  assert.equal(meta.tagline, frozen.tagline);
  assert.equal(meta.durationLabel, frozen.durationLabel);
  assert.equal(meta.scoreUnit, frozen.scoreUnit);
});

test('maxPlausibleScore(ms) = ceil(ms / 1000) × 250 — arena.config.json ile birebir aynı', () => {
  assert.equal(meta.maxPlausible.perSecond, PER_SECOND);
  for (const ms of [0, 1, 999, 1000, 1001, 15000, 59999, 60000, 60001, 61200, 81234, 1_800_000]) {
    const expected = Math.ceil(ms / 1000) * 250;
    assert.equal(def.maxPlausibleScore(ms), expected, `${ms} ms`);
    assert.equal(platformMax(meta, ms), def.maxPlausibleScore(ms), `platform formülü ${ms} ms`);
  }
});

test('platform doğrulaması: makul skor geçer, sınırın 1 üstü 422 (implausible_score)', () => {
  const stats = { sliced: 40, missed: 3, maxCombo: 4, longestStreak: 22, halleys: 1, cloudsHit: 1, seed: 4294967295 };
  const ok = { score: 1234, tieBreaker: 22, durationMs: 61200, stats };
  assert.equal(validateResult(meta, ok), null);
  assert.equal(validateResult(meta, { ...ok, score: def.maxPlausibleScore(61200) + 1 }), 'implausible_score');
  assert.equal(validateResult(meta, { ...ok, score: 12.5 }), 'implausible_score');
});

test('varsayılanlar: spec sabitleri, düz sayılar (Record<string, number>)', () => {
  const expect = {
    durationMs: 60000, gravity: 2.2, launchY: 1.1, launchXMin: 0.15, launchXMax: 0.85, apexMin: 0.15, apexMax: 0.45,
    vxMin: 0.1, vxMax: 0.4, spinMax: 3, exitY: 1.2, minSpacingW: 0.12, cloudsPerWave: 1, cloudsPerWaveLate: 2,
    cloudsLateFromSec: 40, comet1FromSec: 18, comet1ToSec: 28, comet2FromSec: 40, comet2ToSec: 50, cometSpeedW: 0.9,
    cometStartW: 0.1, cometYMin: 0.2, cometYMax: 0.45, starRainSec: 4, starRainEverySec: 0.15, starRainMultiplier: 2,
    cloudPenaltySec: 5, productPoints: 10, cometPoints: 25, comboMin: 3, comboPoints: 10, streakX2: 10, streakX3: 25,
    sliceSpeed: 0.55, trailMs: 120, swipePauseMs: 150, maxPointers: 3, hitScale: 0.85, endBandSec: 1.2, lowTimeSec: 10,
    shakeMs: 250,
  };
  for (const [k, v] of Object.entries(expect)) assert.equal(DEFAULTS[k], v, k);
  assert.ok(Object.values(DEFAULTS).every((v) => typeof v === 'number' && Number.isFinite(v)));
  assert.ok(Object.isFrozen(DEFAULTS));
  assert.strictEqual(def.defaults, DEFAULTS);
});

test('skor ekranı: tam 3 istatistik — Kesilen lezzet, En büyük kombo, En uzun seri', () => {
  const rows = def.resultStats({ sliced: 48, maxCombo: 5, longestStreak: 31, missed: 2, durationMs: 61200 });
  assert.deepEqual(rows, [
    { label: 'Kesilen lezzet', value: 48 },
    { label: 'En büyük kombo', value: 5 },
    { label: 'En uzun seri', value: 31 },
  ]);
  assert.deepEqual(def.resultStats({}).map((r) => r.value), [0, 0, 0]);
});
