/**
 * LocalStorageStore — backend yokken ya da tamamen çevrimdışı modda (spec 01 §5.4-3).
 * Moderasyon yalnız Katman 1'dir (`moderation: 'local'`). Sıralama kuralları sunucuyla aynı (ranking.js).
 */
import { rankBoard, topEntries, rankOf, finishSummary, publicEntry, adminEntry, compareEntries } from './ranking.js';
import { validateResult } from './plausibility.js';
import { uuid, readJson, writeJson } from './util.js';
import { toCsv } from './csv.js';
import { ArenaError } from './errors.js';

const SETTINGS_KEYS = ['enabled', 'games', 'audio', 'perfMode'];

/**
 * @param {{ storage: Storage, config: object, key?: string, now?: () => number }} opts `config` = arena.config.json → arena
 */
export function createLocalStore({ storage, config, key = 'arena.store.v1', now = () => Date.now() }) {
  const offsetMin = config.utcOffsetMinutes ?? 180;
  const limitDefault = config.leaderboard?.limit ?? 10;
  const pending = new Map();
  const empty = () => ({ eventId: config.eventId, runs: [], settings: {} });
  const load = () => {
    const d = readJson(storage, key, null);
    return d && d.eventId === config.eventId && Array.isArray(d.runs) ? d : { ...empty(), settings: d?.settings || {} };
  };
  const save = (d) => {
    if (!writeJson(storage, key, d)) throw new ArenaError(503, 'unavailable', 'Tarayıcı depolaması kullanılamıyor.');
  };
  const gameRuns = (d, gameId) => d.runs.filter((r) => r.gameId === gameId);

  return {
    settings() {
      const s = load().settings || {};
      return {
        enabled: s.enabled !== false,
        games: { ...(s.games || {}) },
        audio: s.audio ?? (config.audio?.enabled !== false),
        perfMode: s.perfMode || 'auto',
      };
    },
    saveSettings(patch = {}) {
      const d = load();
      const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => SETTINGS_KEYS.includes(k)));
      if (clean.games) clean.games = { ...(d.settings?.games || {}), ...clean.games };
      d.settings = { ...(d.settings || {}), ...clean };
      save(d);
      return this.settings();
    },
    startRun({ gameId, playerId, name, mascotId, kioskId }) {
      if (!config.games[gameId]) throw new ArenaError(404, 'unknown_game');
      const runId = uuid();
      const startedAt = new Date(now()).toISOString();
      pending.set(runId, { gameId, playerId, name, mascotId, kioskId, startedAt });
      return { runId, startedAt };
    },
    finishRun(body) {
      const { runId, score, tieBreaker = 0, durationMs, stats = {} } = body;
      const run = pending.get(runId) || (body.gameId ? { gameId: body.gameId, playerId: body.playerId, name: body.name, mascotId: body.mascotId, kioskId: body.kioskId, startedAt: body.startedAt } : null);
      if (!run) throw new ArenaError(404, 'run_not_found');
      const meta = config.games[run.gameId];
      if (!meta) throw new ArenaError(404, 'unknown_game');
      const bad = validateResult(meta, { score, tieBreaker, durationMs, stats }, { maxDurationMs: config.runs?.maxDurationMs });
      if (bad) throw new ArenaError(bad === 'implausible_score' ? 422 : 400, bad);
      const d = load();
      if (d.runs.some((r) => r.id === runId)) throw new ArenaError(409, 'already_finished');
      const entry = {
        id: runId, eventId: config.eventId, gameId: run.gameId, playerId: run.playerId, name: run.name, mascotId: run.mascotId,
        score, tieBreaker, durationMs, stats, moderation: 'local', hidden: false,
        startedAt: run.startedAt || new Date(now() - durationMs).toISOString(), finishedAt: body.finishedAt || new Date(now()).toISOString(),
        kioskId: run.kioskId || undefined, offline: false,
      };
      d.runs.push(entry);
      save(d);
      pending.delete(runId);
      return { entry: publicEntry(entry), ...finishSummary(gameRuns(d, run.gameId), entry, { now: now(), offsetMin, limit: limitDefault }) };
    },
    leaderboard(gameId, { scope = 'today', limit = limitDefault, playerId } = {}) {
      const board = rankBoard(gameRuns(load(), gameId), { scope, now: now(), offsetMin });
      return { gameId, scope, total: board.length, entries: topEntries(board, limit), player: rankOf(board, playerId) };
    },
    summary({ scope = 'today', limit = 3, games = [] } = {}) {
      const d = load();
      return { scope, games: Object.fromEntries(games.map((g) => [g, { entries: topEntries(rankBoard(gameRuns(d, g), { scope, now: now(), offsetMin }), limit) }])) };
    },
    reset(gameId) {
      const d = load();
      const before = d.runs.length;
      d.runs = gameId === 'all' ? [] : d.runs.filter((r) => r.gameId !== gameId);
      save(d);
      return { removed: before - d.runs.length };
    },
    hide(entryId, hidden) {
      const d = load();
      const e = d.runs.find((r) => r.id === entryId);
      if (!e) throw new ArenaError(404, 'not_found');
      e.hidden = !!hidden;
      save(d);
      return { entry: adminEntry(e) };
    },
    recent(limit = 50) {
      const runs = [...load().runs].sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt) || compareEntries(a, b));
      return { entries: runs.slice(0, limit).map(adminEntry) };
    },
    exportCsv() {
      return toCsv(load().runs);
    },
  };
}
