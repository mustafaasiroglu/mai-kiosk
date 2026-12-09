import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../core/api.js';
import { compileList } from '../moderation/normalize.js';
import { MemoryStorage, loadConfig, loadList } from './helpers.js';

const cfg = loadConfig();
const compiled = compileList(loadList());
const apiBase = 'http://localhost:8000/api/arena/';
const NOW = Date.parse('2026-12-05T10:00:00.000Z');
const player = { id: '8b6f2a3e-1c4d-4e5f-9a7b-1234567890ab', name: 'MİRSAT', mascotId: 'gunes', nameToken: `v1.${Math.floor(NOW / 1000) + 3600}.full.${'b'.repeat(43)}` };

function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init) => {
    const path = new URL(url).pathname.replace('/api/arena/', '');
    calls.push({ path, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers });
    const h = routes[path] || routes[path.split('?')[0]];
    if (!h) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
    const r = await h(init);
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status || 200, headers: { 'Content-Type': 'application/json' } });
  };
  fn.calls = calls;
  return fn;
}

test('Katman 1 reddi ağ çağrısı yapmaz', async () => {
  const fetchImpl = fakeFetch({});
  const api = createApi({ config: cfg, compiled, apiBase, server: { ok: true, store: 'file' }, fetchImpl, storage: new MemoryStorage(), now: () => NOW });
  const r = await api.moderateName('S1KT1R');
  assert.equal(r.allowed, false);
  assert.equal(r.code, 'blocked');
  assert.equal(fetchImpl.calls.length, 0);
});

test('sunucu kapalıysa temiz isim yerel moderasyonla kabul edilir (moderation: local)', async () => {
  const fetchImpl = fakeFetch({ 'moderate-name': async () => new TypeError('ağ yok') });
  const api = createApi({ config: cfg, compiled, apiBase, server: { ok: true, store: 'file' }, fetchImpl, storage: new MemoryStorage(), now: () => NOW });
  const r = await api.moderateName('MİRSAT');
  assert.equal(r.allowed, true);
  assert.equal(r.moderation, 'local');
  assert.equal(r.nameToken, null);
});

test('başlat + bitir çevrimiçi; bitir ağ hatasında outbox + tahmini sıra', async () => {
  let finishOk = true;
  const fetchImpl = fakeFetch({
    'runs/start': async () => ({ status: 201, body: { runId: 'srv-1', startedAt: new Date(NOW).toISOString() } }),
    'runs/finish': async () => (finishOk ? { body: { entry: { id: 'srv-1' }, rank: 3, rankToday: 2, personalBest: 7, isPersonalBest: true, isTopTen: true, isNewRecord: false } } : new TypeError('ağ yok')),
  });
  const storage = new MemoryStorage();
  const api = createApi({ config: cfg, compiled, apiBase, server: { ok: true, store: 'file' }, fetchImpl, storage, now: () => NOW });
  const run = await api.startRun({ gameId: '_test', player, kioskId: 'kiosk-1' });
  assert.equal(run.online, true);
  assert.equal(fetchImpl.calls[0].body.nameToken, player.nameToken);
  const result = { score: 7, tieBreaker: 2, durationMs: 10000, stats: { taps: 7 } };
  const ok = await api.finishRun(run, result, player);
  assert.equal(ok.pending, false);
  assert.equal(ok.rankToday, 2);
  finishOk = false;
  const run2 = await api.startRun({ gameId: '_test', player });
  const pending = await api.finishRun(run2, result, player);
  assert.equal(pending.pending, true);
  assert.equal(pending.estimated, true);
  assert.equal(api.outbox.size, 1);
  assert.equal(api.outbox.list()[0].body.offline, true);
  assert.equal(api.outbox.list()[0].body.nameToken, player.nameToken);
});

test('jetonsuz oyuncu sunucuya runs/start göndermez (yerel runId); 422 hata olarak döner', async () => {
  const fetchImpl = fakeFetch({ 'runs/finish': async () => ({ status: 422, body: { error: 'implausible_score' } }), 'runs/start': async () => ({ status: 201, body: { runId: 'r', startedAt: new Date(NOW).toISOString() } }) });
  const api = createApi({ config: cfg, compiled, apiBase, server: { ok: true, store: 'file' }, fetchImpl, storage: new MemoryStorage(), now: () => NOW });
  const local = await api.startRun({ gameId: '_test', player: { ...player, nameToken: null } });
  assert.match(local.runId, /^local-/);
  assert.equal(fetchImpl.calls.length, 0);
  const run = await api.startRun({ gameId: '_test', player });
  await assert.rejects(api.finishRun(run, { score: 9999, tieBreaker: 0, durationMs: 10000, stats: {} }, player), (e) => e.status === 422);
});

test('yerel mod: backend yokken tüm akış ve yönetici PIN kontrolü', async () => {
  const api = createApi({ config: cfg, compiled, apiBase, server: null, fetchImpl: fakeFetch({}), storage: new MemoryStorage(), now: () => NOW });
  assert.equal(api.mode, 'local');
  const m = await api.moderateName('ayşe');
  assert.equal(m.name, 'AYŞE');
  const run = await api.startRun({ gameId: '_test', player: { ...player, nameToken: null } });
  const res = await api.finishRun(run, { score: 5, tieBreaker: 1, durationMs: 10000, stats: {} }, player);
  assert.equal(res.rankToday, 1);
  await assert.rejects(api.admin.verify('0000'), (e) => e.status === 401);
  assert.deepEqual(await api.admin.verify('2760'), { ok: true });
  assert.equal(api.status().enabled, true);
});
