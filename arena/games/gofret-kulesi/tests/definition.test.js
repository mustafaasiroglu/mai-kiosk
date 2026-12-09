/**
 * Oyun tanımı (sözleşme `arena/games/contract.js`) ve sunucuyla paylaşılan `maxPlausibleScore` formülü:
 * `arena.config.json → games['gofret-kulesi'].maxPlausible.perMs` ile birebir aynı olmalı (sunucu aşan skoru 422 ile reddeder).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import def from '../index.js';
import { DEFAULTS, PER_MS } from '../defaults.js';
import { defineGame } from '../../contract.js';
import { registry } from '../../registry.js';
import { maxPlausibleScore as platformMax, validateResult } from '../../../core/plausibility.js';

const config = JSON.parse(fs.readFileSync(new URL('../../../arena.config.json', import.meta.url), 'utf8')).arena;
const meta = config.games['gofret-kulesi'];

test('tanım sözleşmeye uyar ve kayıtta (registry) yer alır; metinler spec 04 tablosuyla aynı', () => {
  const frozen = defineGame(def);
  assert.equal(frozen.id, 'gofret-kulesi');
  assert.equal(frozen.title, 'Gofret Kulesi');
  assert.equal(frozen.tagline, 'Katman katman yüksel. Tek dokunuş, tek şans.');
  assert.equal(frozen.scoreUnit, 'kat');
  assert.equal(frozen.durationLabel, '≈ 1 dk');
  assert.equal(frozen.tieBreakerLabel, 'Mükemmel yerleştirme');
  assert.deepEqual(frozen.howTo.map((h) => h.text), [
    'Kayan katmanı durdurmak için ekrana dokun.',
    'Taşan kısım kesilir; katman küçülür. Tamamen kaçırırsan kule biter.',
    'Tam üstüne denk getir: MÜKEMMEL! Üst üste 3 mükemmel = katman büyür.',
  ]);
  assert.deepEqual(frozen.howTo.map((h) => h.icon), ['tap', 'stack', 'star']);
  assert.equal(typeof frozen.load, 'function');
  assert.equal(typeof frozen.attract, 'function');
  assert.equal(registry.get('gofret-kulesi')?.title, 'Gofret Kulesi');
  // Lobi metinleri config ile aynı
  assert.equal(meta.title, frozen.title);
  assert.equal(meta.tagline, frozen.tagline);
  assert.equal(meta.durationLabel, frozen.durationLabel);
  assert.equal(meta.scoreUnit, frozen.scoreUnit);
  assert.ok(config.gameOrder.includes('gofret-kulesi'));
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

test('maxPlausibleScore(ms) = ceil(ms / 300) — arena.config.json (perMs) ve platform formülüyle birebir aynı', () => {
  assert.equal(meta.maxPlausible.perMs, PER_MS);
  assert.equal(PER_MS, 300);
  for (const ms of [0, 1, 299, 300, 301, 599, 600, 1000, 30_000, 45_123, 60_000, 61_234, 119_999, 120_000, 1_800_000]) {
    const expected = Math.ceil(ms / 300);
    assert.equal(def.maxPlausibleScore(ms), expected, `${ms} ms`);
    assert.equal(platformMax(meta, ms), def.maxPlausibleScore(ms), `platform formülü ${ms} ms`);
  }
  assert.equal(def.maxPlausibleScore(-5), 0);
  assert.equal(def.maxPlausibleScore(Number.NaN), 0);
});

test('platform doğrulaması: makul skor geçer, sınırın 1 üstü 422 (implausible_score)', () => {
  const stats = { floors: 42, perfects: 17, longestPerfectStreak: 6, regrows: 4, seed: 4294967295 };
  const ok = { score: 42, tieBreaker: 17, durationMs: 61_200, stats };
  assert.equal(validateResult(meta, ok), null);
  assert.equal(validateResult(meta, { ...ok, score: def.maxPlausibleScore(61_200) }), null);
  assert.equal(validateResult(meta, { ...ok, score: def.maxPlausibleScore(61_200) + 1 }), 'implausible_score');
  assert.equal(validateResult(meta, { ...ok, score: 4.5 }), 'implausible_score');
});

test('varsayılanlar: spec 04 sabitleri, düz sayılar (Record<string, number>)', () => {
  const expect = {
    layerSize: 1.0, layerHeight: 0.12, slideRange: 1.4, perfectTolerance: 0.025, regrowFromStreak: 3, regrowAmount: 0.04,
    maxSize: 1.0, debounceMs: 120, spawnDelayMs: 150, speedBase: 1.15, speedPerFloor: 0.035, speedMax: 2.6, milestoneEvery: 10,
    skyBandFloors: 10, cameraTopFrac: 0.6, pieceFadeSec: 1.5, gameOverZoomMs: 2000, attractPerfectChance: 0.7,
    attractMissMin: 25, attractMissMax: 35,
  };
  for (const [k, v] of Object.entries(expect)) assert.equal(DEFAULTS[k], v, k);
  assert.ok(Object.values(DEFAULTS).every((v) => typeof v === 'number' && Number.isFinite(v)));
  assert.ok(Object.isFrozen(DEFAULTS));
  assert.strictEqual(def.defaults, DEFAULTS);
});

test('skor ekranı: tam 3 istatistik — Kat, Mükemmel, En uzun mükemmel serisi', () => {
  const rows = def.resultStats({ floors: 42, perfects: 17, longestPerfectStreak: 6, regrows: 4, durationMs: 61_200 });
  assert.deepEqual(rows, [
    { label: 'Kat', value: 42 },
    { label: 'Mükemmel', value: 17 },
    { label: 'En uzun mükemmel serisi', value: 6 },
  ]);
  assert.deepEqual(def.resultStats({}).map((r) => r.value), [0, 0, 0]);
});
