/**
 * Arena istemci API'si (API.md §6, §9). İki mod:
 *  - server: aynı kökenli veya açıkça ayarlanmış ortak /api/arena/* servisi
 *  - local : backend yok (ör. GitHub Pages) → LocalStorageStore + yalnız Katman 1
 * Ağ hatalarında oyun bekletilmez: yerel runId, outbox, tahmini sıra.
 */
import { checkLocal, messageFor } from '../moderation/normalize.js';
import { createLocalStore } from './local-store.js';
import { createOutbox } from './outbox.js';
import { estimateSummary } from './ranking.js';
import { ArenaError, isTransient } from './errors.js';
import { timeoutSignal, uuid } from './util.js';

const TIMEOUTS = { moderate: 4500, start: 2500, finish: 5000, read: 4000, admin: 6000 };

export function createApi({ config, compiled, apiBase, server = null, fetchImpl = globalThis.fetch?.bind(globalThis), storage = globalThis.localStorage, now = () => Date.now(), log = () => {} }) {
  const mode = server?.ok && server.store !== 'local' ? 'server' : 'local';
  const local = createLocalStore({ storage, config, now });
  const boards = new Map();
  let serverCfg = server;

  async function request(method, path, body, { timeoutMs = TIMEOUTS.read, pin, raw = false } = {}) {
    const headers = { Accept: raw ? 'text/csv' : 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (pin) headers['x-arena-admin-pin'] = pin;
    let res;
    try {
      res = await fetchImpl(new URL(path, apiBase).href, {
        method, headers, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        body: body === undefined ? undefined : JSON.stringify(body), signal: timeoutSignal(timeoutMs),
      });
    } catch {
      throw new ArenaError(0, 'network', 'Bağlantı kurulamadı.');
    }
    if (raw && res.ok) return res;
    let data = null;
    try { data = await res.json(); } catch { /* gövdesiz yanıt */ }
    if (!res.ok) throw new ArenaError(res.status, data?.error || `http_${res.status}`, data?.message, { retryAfterSec: data?.retryAfterSec });
    return data;
  }

  const localModeration = (name, offline) => {
    const r = checkLocal(name, compiled, config.name);
    const checks = { local: r.code === 'ok' ? 'pass' : r.code === 'reserved' ? 'reserved' : r.code === 'format' ? 'format' : 'block', contentSafety: 'not_run', foundry: 'not_run' };
    if (r.code !== 'ok') return { allowed: false, code: r.code, reason: r.reason, message: messageFor(r.code, r.reason), name: r.name, checks };
    if (offline) { checks.contentSafety = 'error'; checks.foundry = 'error'; }
    return { allowed: true, code: 'ok', name: r.name, nameToken: null, moderation: 'local', checks, offline: !!offline };
  };

  const outbox = createOutbox({
    storage, now,
    send: (body) => request('POST', 'runs/finish', body, { timeoutMs: TIMEOUTS.finish }),
    remoderate: async (name) => {
      const r = await request('POST', 'moderate-name', { name }, { timeoutMs: TIMEOUTS.moderate });
      return r?.allowed ? r.nameToken : null;
    },
    onDrop: (body, code) => log('outbox-drop', code),
  });

  const offlineBody = (run, result, player) => ({
    runId: run.runId, clientRunId: run.clientRunId || run.runId, offline: true,
    gameId: run.gameId, playerId: player.id, name: player.name, mascotId: player.mascotId, nameToken: player.nameToken || null,
    kioskId: run.kioskId, startedAt: run.startedAt, finishedAt: new Date(now()).toISOString(),
    score: result.score, tieBreaker: result.tieBreaker, durationMs: result.durationMs, stats: result.stats,
  });

  const adminLocal = (pin) => {
    if (String(pin) !== String(config.admin?.localModePin ?? '')) throw new ArenaError(401, 'pin', 'PIN yanlış.');
  };

  return {
    mode,
    local,
    outbox,
    get server() { return serverCfg; },

    /** Arena / oyun / ses / performans durumu (moda göre). */
    status() {
      if (mode === 'server') {
        const s = serverCfg || {};
        return { enabled: s.enabled !== false, games: Object.fromEntries(Object.keys(config.games).map((g) => [g, s.games?.[g]?.enabled !== false && config.games[g].enabled !== false])), audio: s.settings?.audio !== false, perfMode: s.settings?.perfMode || 'auto' };
      }
      const s = local.settings();
      return { enabled: config.enabled !== false && s.enabled !== false, games: Object.fromEntries(Object.keys(config.games).map((g) => [g, config.games[g].enabled !== false && s.games[g] !== false])), audio: s.audio !== false, perfMode: s.perfMode || 'auto' };
    },

    async refreshServerConfig() {
      if (mode !== 'server') return null;
      try { serverCfg = await request('GET', 'config', undefined, { timeoutMs: 2500 }); } catch { /* son bilinen */ }
      return serverCfg;
    },

    /** İsim doğrulama: yerel K1 anında; sunucuda K1 + K2 ∥ K3. */
    async moderateName(name) {
      const first = localModeration(name, false);
      if (!first.allowed || mode === 'local') return first;
      try {
        return await request('POST', 'moderate-name', { name }, { timeoutMs: TIMEOUTS.moderate });
      } catch (e) {
        if (isTransient(e)) return localModeration(name, true);
        throw e;
      }
    },

    /** "Başla!" anında çağrılır, oyunu bekletmez (K-32). */
    async startRun({ gameId, player, kioskId }) {
      const base = { gameId, kioskId, clientRunId: uuid() };
      if (mode === 'local') return { ...base, ...local.startRun({ gameId, playerId: player.id, name: player.name, mascotId: player.mascotId, kioskId }), online: false, localStore: true };
      if (!player.nameToken) return { ...base, runId: `local-${base.clientRunId}`, startedAt: new Date(now()).toISOString(), online: false };
      try {
        const r = await request('POST', 'runs/start', { gameId, playerId: player.id, name: player.name, mascotId: player.mascotId, nameToken: player.nameToken, kioskId }, { timeoutMs: TIMEOUTS.start });
        return { ...base, runId: r.runId, startedAt: r.startedAt, online: true };
      } catch (e) {
        log('start-failed', e.code);
        return { ...base, runId: `local-${base.clientRunId}`, startedAt: new Date(now()).toISOString(), online: false, error: e.code };
      }
    },

    /** Skor gönderimi; ağ hatasında outbox + tahmini sıra (spec 01 §5.6). */
    async finishRun(run, result, player) {
      if (run.localStore) return { ...local.finishRun({ runId: run.runId, ...result }), pending: false };
      if (run.online) {
        try {
          const res = await request('POST', 'runs/finish', { runId: run.runId, score: result.score, tieBreaker: result.tieBreaker, durationMs: result.durationMs, stats: result.stats }, { timeoutMs: TIMEOUTS.finish });
          return { ...res, pending: false };
        } catch (e) {
          if (!isTransient(e) && e.code !== 'run_not_found') throw e;
        }
      }
      const body = offlineBody(run, result, player);
      outbox.add(body);
      outbox.flush().catch(() => {});
      const cached = boards.get(`${run.gameId}|today`) || [];
      const entry = { id: body.clientRunId, playerId: player.id, name: player.name, mascotId: player.mascotId, score: result.score, tieBreaker: result.tieBreaker, durationMs: result.durationMs, finishedAt: body.finishedAt };
      return { entry, ...estimateSummary(cached, entry), pending: true };
    },

    async leaderboard(gameId, { scope = 'today', limit = config.leaderboard?.limit ?? 10, playerId } = {}) {
      if (mode === 'local') return local.leaderboard(gameId, { scope, limit, playerId });
      const q = new URLSearchParams({ scope, limit: String(limit) });
      if (playerId) q.set('playerId', playerId);
      const k = `${gameId}|${scope}`;
      try {
        const r = await request('GET', `leaderboard/${encodeURIComponent(gameId)}?${q}`);
        boards.set(k, r.entries);
        return r;
      } catch (e) {
        if (!isTransient(e)) throw e;
        return { gameId, scope, total: 0, entries: boards.get(k) || [], player: null, stale: true };
      }
    },

    async summary({ scope = 'today', limit = 3, games }) {
      if (mode === 'local') return local.summary({ scope, limit, games });
      const q = new URLSearchParams({ scope, limit: String(limit), games: games.join(',') });
      try {
        return await request('GET', `leaderboard?${q}`);
      } catch (e) {
        if (!isTransient(e)) throw e;
        return { scope, games: {}, stale: true };
      }
    },

    admin: {
      async verify(pin) { if (mode === 'local') { adminLocal(pin); return { ok: true }; } return request('POST', 'admin/verify', {}, { pin, timeoutMs: TIMEOUTS.admin }); },
      async settings(pin, patch) {
        if (mode === 'local') { adminLocal(pin); return { settings: local.saveSettings(patch) }; }
        const r = await request('POST', 'admin/settings', patch, { pin, timeoutMs: TIMEOUTS.admin });
        await this.refresh?.();
        return r;
      },
      async reset(pin, gameId) { if (mode === 'local') { adminLocal(pin); return local.reset(gameId); } return request('POST', 'admin/reset', { gameId, confirm: 'SIFIRLA' }, { pin, timeoutMs: TIMEOUTS.admin }); },
      async hide(pin, entryId, hidden) { if (mode === 'local') { adminLocal(pin); return local.hide(entryId, hidden); } return request('POST', 'admin/hide', { entryId, hidden }, { pin, timeoutMs: TIMEOUTS.admin }); },
      async recent(pin, limit = 50) { if (mode === 'local') { adminLocal(pin); return local.recent(limit); } return request('POST', 'admin/recent', { limit }, { pin, timeoutMs: TIMEOUTS.admin }); },
      async exportCsv(pin) {
        if (mode === 'local') { adminLocal(pin); return new Blob([local.exportCsv()], { type: 'text/csv;charset=utf-8' }); }
        const res = await request('POST', 'admin/export', {}, { pin, raw: true, timeoutMs: TIMEOUTS.admin });
        return res.blob();
      },
      async moderationTest(pin, name) {
        if (mode === 'local') {
          adminLocal(pin);
          const r = localModeration(name, false);
          return { name: r.name, local: { status: r.checks.local, code: r.code }, contentSafety: { status: 'skipped' }, foundry: { status: 'skipped' }, decision: { allowed: r.allowed, code: r.code, moderation: r.allowed ? 'local' : null } };
        }
        return request('POST', 'admin/moderation-test', { name }, { pin, timeoutMs: 8000 });
      },
    },
  };
}
