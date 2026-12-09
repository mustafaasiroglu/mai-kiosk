import test from 'node:test';
import assert from 'node:assert/strict';
import { compareEntries, rankBoard, topEntries, rankOf, finishSummary, estimateSummary } from '../core/ranking.js';
import { istanbulDay } from '../core/util.js';
import { entry } from './helpers.js';

const NOW = Date.parse('2026-12-05T15:00:00.000Z');

test('sıralama: skor ↓ → tieBreaker ↓ → erken finishedAt önde', () => {
  const a = entry({ score: 100, tieBreaker: 1, finishedAt: '2026-12-05T10:00:00.000Z' });
  const b = entry({ score: 100, tieBreaker: 3, finishedAt: '2026-12-05T11:00:00.000Z' });
  const c = entry({ score: 100, tieBreaker: 3, finishedAt: '2026-12-05T09:00:00.000Z' });
  const d = entry({ score: 120 });
  assert.deepEqual([a, b, c, d].sort(compareEntries).map((e) => e.id), [d.id, c.id, b.id, a.id]);
});

test('oyuncu başına yalnız en iyi kayıt listelenir; gizli ve bitmemiş kayıt yok', () => {
  const p = 'oyuncu-x';
  const runs = [entry({ playerId: p, score: 50 }), entry({ playerId: p, score: 90 }), entry({ score: 70 }), entry({ score: 999, hidden: true }), entry({ score: 500, finishedAt: null })];
  const board = rankBoard(runs, { scope: 'event', now: NOW });
  assert.deepEqual(board.map((e) => e.score), [90, 70]);
  assert.equal(board.filter((e) => e.playerId === p).length, 1);
});

test('Bugün sekmesi İstanbul gece yarısına göre (UTC+03:00)', () => {
  const now = Date.parse('2026-12-05T21:30:00.000Z'); // İstanbul 6 Aralık 00:30
  const before = entry({ score: 10, finishedAt: '2026-12-05T20:59:59.000Z' }); // İstanbul 5 Aralık 23:59:59
  const after = entry({ score: 5, finishedAt: '2026-12-05T21:00:00.000Z' }); // İstanbul 6 Aralık 00:00
  assert.equal(istanbulDay(before.finishedAt), '2026-12-05');
  assert.equal(istanbulDay(after.finishedAt), '2026-12-06');
  const today = rankBoard([before, after], { scope: 'today', now });
  assert.deepEqual(today.map((e) => e.id), [after.id]);
  assert.equal(rankBoard([before, after], { scope: 'event', now }).length, 2);
});

test('ilk 10 dışındaki oyuncu kendi sırasıyla bulunur', () => {
  const runs = Array.from({ length: 30 }, (_, i) => entry({ score: 1000 - i * 10 }));
  const board = rankBoard(runs, { scope: 'event', now: NOW });
  const top = topEntries(board, 10);
  assert.equal(top.length, 10);
  assert.equal(top[0].rank, 1);
  const me = rankOf(board, runs[26].playerId);
  assert.equal(me.rank, 27);
  assert.equal(me.entry.name, runs[26].name);
});

test('finish özeti: kişisel rekor, ilk 10, yeni lider', () => {
  const others = Array.from({ length: 12 }, (_, i) => entry({ score: 100 + i * 10, finishedAt: '2026-12-05T12:00:00.000Z' }));
  const p = 'ben';
  const first = entry({ playerId: p, score: 50, finishedAt: '2026-12-05T12:30:00.000Z' });
  let s = finishSummary([...others, first], first, { now: NOW });
  assert.equal(s.isPersonalBest, true);
  assert.equal(s.isTopTen, false);
  assert.equal(s.rankToday, 13);
  const second = entry({ playerId: p, score: 500, finishedAt: '2026-12-05T13:00:00.000Z' });
  s = finishSummary([...others, first, second], second, { now: NOW });
  assert.equal(s.isPersonalBest, true);
  assert.equal(s.isNewRecord, true);
  assert.equal(s.isTopTen, true);
  assert.equal(s.rank, 1);
  assert.equal(s.personalBest, 500);
  const third = entry({ playerId: p, score: 120, finishedAt: '2026-12-05T13:30:00.000Z' });
  s = finishSummary([...others, first, second, third], third, { now: NOW });
  assert.equal(s.isPersonalBest, false);
  assert.equal(s.isTopTen, false, 'bugünkü en iyisi değil');
  assert.equal(s.personalBest, 500);
});

test('çevrimdışı tahmini sıra', () => {
  const cached = [entry({ score: 300 }), entry({ score: 200 }), entry({ score: 100 })];
  const s = estimateSummary(cached, entry({ score: 250 }));
  assert.equal(s.rank, 2);
  assert.equal(s.estimated, true);
});
