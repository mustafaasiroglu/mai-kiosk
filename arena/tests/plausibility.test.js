import test from 'node:test';
import assert from 'node:assert/strict';
import { maxPlausibleScore, validateResult } from '../core/plausibility.js';
import { registry } from '../games/registry.js';
import { defineGame, GAME_IDS } from '../games/contract.js';
import { loadConfig } from './helpers.js';

const cfg = loadConfig();

test('maxPlausibleScore formülleri spec ile aynı (02 / 03 / 04)', () => {
  assert.equal(maxPlausibleScore(cfg.games['lezzet-kesici'], 60000), 60 * 250);
  assert.equal(maxPlausibleScore(cfg.games['lezzet-kesici'], 60001), 61 * 250);
  assert.equal(maxPlausibleScore(cfg.games['yildiz-kosusu'], 45500), 46 * 400);
  assert.equal(maxPlausibleScore(cfg.games['gofret-kulesi'], 30000), 100);
  assert.equal(maxPlausibleScore(cfg.games['gofret-kulesi'], 30001), 101);
});

test('kayıtlı her oyunun maxPlausibleScore fonksiyonu config (sunucu) formülüyle aynı', () => {
  for (const [id, def] of registry) {
    for (const ms of [1000, 9999, 10000, 45678, 60000, 123456]) assert.equal(def.maxPlausibleScore(ms), maxPlausibleScore(cfg.games[id], ms), `${id} @${ms}`);
  }
  for (const id of GAME_IDS) assert.ok(cfg.games[id], `config'te ${id}`);
});

test('üst sınırı aşan skor implausible_score (sunucuda 422)', () => {
  const meta = cfg.games._test;
  assert.equal(validateResult(meta, { score: 300, tieBreaker: 1, durationMs: 10000, stats: {} }), null);
  assert.equal(validateResult(meta, { score: 301, tieBreaker: 1, durationMs: 10000, stats: {} }), 'implausible_score');
  assert.equal(validateResult(meta, { score: -1, durationMs: 10000 }), 'implausible_score');
  assert.equal(validateResult(meta, { score: 1.5, durationMs: 10000 }), 'implausible_score');
  assert.equal(validateResult(meta, { score: '12', durationMs: 10000 }), 'bad_request');
  assert.equal(validateResult(meta, { score: 1, durationMs: 500 }), 'bad_request');
  assert.equal(validateResult(meta, { score: 1, durationMs: 10000, stats: { 'kötü anahtar': 1 } }), 'bad_request');
});

test('oyun sözleşmesi doğrulaması eksik alanı yakalar', () => {
  const ok = { id: 'x', title: 'X', tagline: 't', scoreUnit: 'puan', durationLabel: '1 sn', tieBreakerLabel: 'tb', howTo: [{ icon: 'tap', text: 'a' }, { icon: 'tap', text: 'b' }, { icon: 'tap', text: 'c' }], maxPlausibleScore: () => 1, load: async () => ({}) };
  assert.ok(defineGame(ok));
  assert.throws(() => defineGame({ ...ok, howTo: ok.howTo.slice(0, 2) }), /howTo/);
  assert.throws(() => defineGame({ ...ok, scoreUnit: 'metre' }), /scoreUnit/);
  assert.throws(() => defineGame({ ...ok, load: null }), /load/);
});
