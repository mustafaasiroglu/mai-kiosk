import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalStore } from '../core/local-store.js';
import { MemoryStorage, loadConfig } from './helpers.js';

const cfg = loadConfig();
let clock = Date.parse('2026-12-05T10:00:00.000Z');
const now = () => clock;

function play(store, playerId, score, gameId = '_test') {
  const { runId } = store.startRun({ gameId, playerId, name: `İSİM ${playerId}`, mascotId: 'kalp' });
  clock += 10_000;
  return store.finishRun({ runId, score, tieBreaker: 1, durationMs: 10_000, stats: { taps: score } });
}

test('yerel mod: koşu, sıralama, kişisel rekor ve 422', () => {
  const store = createLocalStore({ storage: new MemoryStorage(), config: cfg, now });
  assert.equal(play(store, 'a', 40).rankToday, 1);
  assert.equal(play(store, 'b', 60).isNewRecord, true);
  const r = play(store, 'a', 80);
  assert.equal(r.isPersonalBest, true);
  assert.equal(r.rank, 1);
  const lb = store.leaderboard('_test', { scope: 'event', playerId: 'b' });
  assert.deepEqual(lb.entries.map((e) => e.score), [80, 60]);
  assert.equal(lb.player.rank, 2);
  const { runId } = store.startRun({ gameId: '_test', playerId: 'c', name: 'C', mascotId: 'tac' });
  assert.throws(() => store.finishRun({ runId, score: 9999, tieBreaker: 0, durationMs: 10_000, stats: {} }), (e) => e.status === 422 && e.code === 'implausible_score');
});

test('yönetim: gizle, oyun bazında sıfırla, son kayıtlar, CSV (BOM + ;) ve ayarlar', () => {
  const storage = new MemoryStorage();
  const store = createLocalStore({ storage, config: cfg, now });
  const a = play(store, 'x', 10);
  play(store, 'y', 20, 'gofret-kulesi');
  store.hide(a.entry.id, true);
  assert.equal(store.leaderboard('_test', { scope: 'event' }).entries.length, 0, 'gizlenen tablodan kalkar');
  assert.equal(store.recent(50).entries.length, 2);
  const csv = store.exportCsv();
  assert.ok(csv.startsWith('\uFEFF'), 'UTF-8 BOM');
  assert.ok(csv.split('\r\n')[0].includes(';'));
  assert.ok(csv.includes('İSİM x'), 'Türkçe karakter korunur');
  assert.equal(store.reset('_test').removed, 1);
  assert.equal(store.leaderboard('gofret-kulesi', { scope: 'event' }).entries.length, 1, 'yalnız seçilen oyun silinir');
  store.saveSettings({ enabled: false, games: { '_test': false } });
  const again = createLocalStore({ storage, config: cfg, now });
  assert.equal(again.settings().enabled, false);
  assert.equal(again.settings().games._test, false);
  assert.equal(again.reset('all').removed, 1);
});
