/**
 * spec 02 §5 / §10: "Kombo ve seri puanları yukarıdaki formüle birebir uyar (birim testleri yazılmalı: scoring.test)".
 * Formüller hem saf fonksiyonlarda hem de gerçek kesme akışında (sim) denetlenir.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { streakMultiplier, productPoints, comboBonus, createScore } from '../scoring.js';
import { PRODUCT, COMET, CLOUD } from '../sim.js';
import { staticSim, runUntil, queueSwipe, drain, DT } from './util.js';

const cfg = DEFAULTS;

test('seri çarpanı: 0–9 → ×1, 10–24 → ×2, 25+ → ×3', () => {
  const table = [[0, 1], [1, 1], [9, 1], [10, 2], [14, 2], [24, 2], [25, 3], [26, 3], [99, 3]];
  for (const [streak, mult] of table) assert.equal(streakMultiplier(streak, cfg), mult, `seri ${streak}`);
});

test('ürün puanı: 10 × çarpan, Yıldız Yağmuru\'nda ayrıca ×2 (çarpan kesimden önceki seriyle)', () => {
  assert.equal(productPoints(0, false, cfg), 10);
  assert.equal(productPoints(9, false, cfg), 10);
  assert.equal(productPoints(10, false, cfg), 20);
  assert.equal(productPoints(24, false, cfg), 20);
  assert.equal(productPoints(25, false, cfg), 30);
  assert.equal(productPoints(0, true, cfg), 20);
  assert.equal(productPoints(10, true, cfg), 40);
  assert.equal(productPoints(25, true, cfg), 60);
});

test('kombo bonusu: tek hamlede N ≥ 3 ürün → (N − 2) × 10, çarpandan etkilenmez', () => {
  const expected = { 0: 0, 1: 0, 2: 0, 3: 10, 4: 20, 5: 30, 6: 40, 10: 80 };
  for (const [n, bonus] of Object.entries(expected)) assert.equal(comboBonus(Number(n), cfg), bonus, `N=${n}`);
});

test('puan durumu: 30 ürünlük seri, kaçırma ve bulut seriyi sıfırlar, en uzun seri korunur', () => {
  const s = createScore(cfg);
  let total = 0;
  for (let i = 0; i < 30; i++) total += s.product(false);
  // 10 ürün ×1 (seri 0–9) + 15 ürün ×2 (seri 10–24) + 5 ürün ×3 (seri 25–29)
  assert.equal(total, 10 * 10 + 15 * 20 + 5 * 30);
  assert.equal(s.score, 550);
  assert.equal(s.streak, 30);
  assert.equal(s.longestStreak, 30);
  assert.equal(s.multiplier, 3);
  s.miss();
  assert.equal(s.streak, 0, 'kaçırma seriyi sıfırlar');
  assert.equal(s.score, 550, 'kaçırmada puan kaybı yok');
  assert.equal(s.product(false), 10);
  s.cloud();
  assert.equal(s.streak, 0, 'bulut seriyi sıfırlar');
  assert.equal(s.score, 560, 'bulut puan düşürmez');
  assert.equal(s.longestStreak, 30);
  assert.deepEqual([s.sliced, s.missed, s.cloudsHit], [31, 1, 1]);
});

test('kuyruklu yıldız +25; kombo bonusu ve en büyük kombo', () => {
  const s = createScore(cfg);
  assert.equal(s.comet(), 25);
  assert.equal(s.halleys, 1);
  assert.equal(s.swipe(2), 0);
  assert.equal(s.maxCombo, 0, '2 ürün kombo değildir');
  assert.equal(s.swipe(4), 20);
  assert.equal(s.swipe(3), 10);
  assert.equal(s.maxCombo, 4);
  assert.equal(s.score, 25 + 20 + 10);
});

/** Yatay bir sıra ürün yerleştirir (yerçekimsiz). */
function row(sim, n, y = 0.5, x0 = 0.5, gap = 0.2) {
  for (let i = 0; i < n; i++) sim.debugSpawn(PRODUCT, x0 + i * gap, y);
}

test('gerçek kesme akışı: tek hamlede 4 ürün → 4 × 10 + KOMBO ×4 (+20)', () => {
  const sim = staticSim();
  row(sim, 4);
  const end = queueSwipe(sim, { from: [0.3, 0.5], to: [1.5, 0.5], speed: 3 });
  runUntil(sim, end + 0.05);
  const ev = drain(sim);
  const combos = ev.filter((e) => e.type === 'combo');
  assert.equal(ev.filter((e) => e.type === 'slice').length, 4);
  assert.equal(combos.length, 1);
  assert.deepEqual([combos[0].n, combos[0].v], [4, 20]);
  assert.equal(sim.score, 4 * 10 + 20);
  assert.equal(sim.stats.maxCombo, 4);
});

test('Yıldız Yağmuru: ürün puanı ×2, kombo bonusu formüldeki gibi (N − 2) × 10', () => {
  const sim = staticSim();
  sim.debugSpawn(COMET, 0.4, 0.2);
  let end = queueSwipe(sim, { id: 2, from: [0.4, 0.05], to: [0.4, 0.4], speed: 3 });
  runUntil(sim, end + DT);
  assert.equal(sim.score, 25);
  assert.ok(sim.starRain, 'Yıldız Yağmuru başladı');
  // Yağmur ürünleri yanlardan y ≥ 0,55'ten girer; test sırası onların yolundan uzakta (y = 0,3)
  row(sim, 3, 0.3, 0.6);
  end = queueSwipe(sim, { from: [0.4, 0.3], to: [1.3, 0.3], speed: 3 });
  runUntil(sim, end + 0.05);
  // 3 ürün × (10 × 1 × 2) + (3 − 2) × 10
  assert.equal(sim.score, 25 + 3 * 20 + 10);
});

test('seri çarpanı akışta: 10. üründen sonra ×2, 25. üründen sonra ×3; "mult" olayı chip parlaması için', () => {
  const sim = staticSim();
  let expected = 0;
  const mults = [];
  for (let i = 0; i < 27; i++) {
    sim.debugSpawn(PRODUCT, 0.9, 0.5);
    const end = queueSwipe(sim, { from: [0.5, 0.5], to: [1.3, 0.5], speed: 3 });
    runUntil(sim, end + 0.2); // hamleler arası 150 ms'den uzun ara → her ürün ayrı hamle (kombo yok)
    expected += 10 * (i < 10 ? 1 : i < 25 ? 2 : 3);
    for (const e of drain(sim)) if (e.type === 'mult') mults.push([sim.streak, e.n]);
  }
  assert.equal(sim.score, expected);
  assert.equal(sim.streak, 27);
  assert.deepEqual(mults.map((m) => m[1]), [2, 3]);
  // Bulut kesilince seri ve çarpan sıfırlanır
  sim.debugSpawn(CLOUD, 0.9, 0.5);
  const end = queueSwipe(sim, { from: [0.5, 0.5], to: [1.3, 0.5], speed: 3 });
  runUntil(sim, end + 0.2);
  assert.equal(sim.streak, 0);
  assert.equal(sim.multiplier, 1);
  assert.equal(sim.stats.longestStreak, 27);
});
