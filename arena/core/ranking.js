/** Liderlik sıralama kuralları (API.md §7) — sunucu (Python) ile aynı anlam. */
import { istanbulDay } from './util.js';

/** score ↓ → tieBreaker ↓ → finishedAt ↑ → id ↑ */
export function compareEntries(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  if ((b.tieBreaker || 0) !== (a.tieBreaker || 0)) return (b.tieBreaker || 0) - (a.tieBreaker || 0);
  const fa = Date.parse(a.finishedAt), fb = Date.parse(b.finishedAt);
  if (fa !== fb) return fa - fb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const visible = (e) => e && e.finishedAt && !e.hidden;

/**
 * Oyuncu başına en iyi kaydın sıralı listesi.
 * @param {object[]} entries bir oyunun kayıtları
 * @param {{scope?: 'today'|'event', now?: number, offsetMin?: number}} opts
 */
export function rankBoard(entries, { scope = 'today', now = Date.now(), offsetMin = 180 } = {}) {
  const today = istanbulDay(now, offsetMin);
  const best = new Map();
  for (const e of entries) {
    if (!visible(e)) continue;
    if (scope === 'today' && istanbulDay(e.finishedAt, offsetMin) !== today) continue;
    const cur = best.get(e.playerId);
    if (!cur || compareEntries(e, cur) < 0) best.set(e.playerId, e);
  }
  return [...best.values()].sort(compareEntries);
}

export function publicEntry(e, rank) {
  const out = { id: e.id, playerId: e.playerId, name: e.name, mascotId: e.mascotId, score: e.score, tieBreaker: e.tieBreaker || 0, durationMs: e.durationMs, finishedAt: e.finishedAt };
  if (e.kioskId) out.kioskId = e.kioskId;
  if (rank !== undefined) out.rank = rank;
  return out;
}

export function adminEntry(e) {
  return { ...publicEntry(e), gameId: e.gameId, moderation: e.moderation, hidden: !!e.hidden, stats: e.stats || {}, offline: !!e.offline };
}

export const topEntries = (board, limit = 10) => board.slice(0, limit).map((e, i) => publicEntry(e, i + 1));

export function rankOf(board, playerId) {
  if (!playerId) return null;
  const i = board.findIndex((e) => e.playerId === playerId);
  return i < 0 ? null : { rank: i + 1, entry: publicEntry(board[i], i + 1) };
}

/** `runs/finish` özeti (API.md §7-4). `entries` bu kaydı da içerir. */
export function finishSummary(entries, entry, { now = Date.now(), offsetMin = 180, limit = 10 } = {}) {
  const game = entries.filter((e) => e.gameId === entry.gameId);
  const eventBoard = rankBoard(game, { scope: 'event', now, offsetMin });
  const todayBoard = rankBoard(game, { scope: 'today', now, offsetMin });
  const mine = game.filter((e) => visible(e) && e.playerId === entry.playerId);
  const previous = mine.filter((e) => e.id !== entry.id).sort(compareEntries)[0];
  const best = [...mine].sort(compareEntries)[0] || entry;
  const todayPos = todayBoard.findIndex((e) => e.playerId === entry.playerId);
  const rankToday = todayPos < 0 ? null : todayPos + 1;
  const mineToday = todayPos < 0 ? null : todayBoard[todayPos];
  return {
    rank: rankOf(eventBoard, entry.playerId)?.rank ?? null,
    rankToday,
    personalBest: best.score,
    isPersonalBest: !previous || compareEntries(entry, previous) < 0,
    isTopTen: !!mineToday && mineToday.id === entry.id && rankToday <= limit,
    isNewRecord: todayBoard[0]?.id === entry.id,
  };
}

/** Çevrimdışı tahmini sıra: önbellekteki ilk N + bu kayıt (yaklaşık). */
export function estimateSummary(cachedEntries, entry) {
  const others = (cachedEntries || []).filter((e) => e.playerId !== entry.playerId);
  const better = others.filter((e) => compareEntries(e, entry) < 0).length;
  const rank = better + 1;
  return { rank, rankToday: rank, personalBest: entry.score, isPersonalBest: false, isTopTen: rank <= 10, isNewRecord: rank === 1, estimated: true };
}
