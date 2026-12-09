import test from 'node:test';
import assert from 'node:assert/strict';
import { createOutbox } from '../core/outbox.js';
import { ArenaError } from '../core/errors.js';
import { MemoryStorage } from './helpers.js';

const NOW = Date.parse('2026-12-05T10:00:00.000Z');
const token = (offsetSec) => `v1.${Math.floor(NOW / 1000) + offsetSec}.full.${'a'.repeat(43)}`;
const body = (id, tok = token(3600)) => ({ clientRunId: id, runId: `local-${id}`, offline: true, name: 'MİRSAT', nameToken: tok, score: 10, tieBreaker: 1, durationMs: 10000, stats: {} });

test('ağ hatasında kayıt kalır, bağlantı gelince gönderilip silinir (06 §E)', async () => {
  const storage = new MemoryStorage();
  let online = false;
  const sent = [];
  const ob = createOutbox({ storage, now: () => NOW, send: async (b) => { if (!online) throw new ArenaError(0, 'network'); sent.push(b.clientRunId); return { ok: true }; }, remoderate: async () => null });
  ob.add(body('a'));
  ob.add(body('a'));
  assert.equal(ob.size, 1, 'aynı clientRunId iki kez eklenmez');
  assert.equal(await ob.flush(), 0);
  assert.equal(ob.size, 1);
  online = true;
  assert.equal(await ob.flush(), 1);
  assert.equal(ob.size, 0);
  assert.deepEqual(sent, ['a']);
});

test('jetonsuz / süresi dolmuş kayıt önce yeniden doğrulanır; red gelirse atılır (K-33)', async () => {
  const storage = new MemoryStorage();
  const seen = [];
  const dropped = [];
  const ob = createOutbox({
    storage, now: () => NOW,
    send: async (b) => { seen.push(b.nameToken); return {}; },
    remoderate: async (name) => (name === 'MİRSAT' ? token(3600) : null),
    onDrop: (b, code) => dropped.push([b.clientRunId, code]),
  });
  ob.add(body('eski', token(-10)));
  ob.add({ ...body('yok', null) });
  ob.add({ ...body('kotu', null), name: 'KÖTÜ' });
  await ob.flush();
  assert.equal(ob.size, 0);
  assert.equal(seen.length, 2);
  assert.ok(seen.every((t) => t === token(3600)));
  assert.deepEqual(dropped, [['kotu', 'name_rejected']]);
});

test('4xx kalıcı hata kaydı düşürür; 409 sessizce düşer; 5xx / 429 bekletir', async () => {
  const storage = new MemoryStorage();
  const answers = { a: new ArenaError(422, 'implausible_score'), b: new ArenaError(409, 'already_finished'), c: new ArenaError(503, 'unavailable') };
  const dropped = [];
  const ob = createOutbox({ storage, now: () => NOW, send: async (b) => { throw answers[b.clientRunId]; }, remoderate: async () => null, onDrop: (b, code) => dropped.push(code) });
  ob.add(body('a')); ob.add(body('b')); ob.add(body('c'));
  await ob.flush();
  assert.deepEqual(ob.list().map((i) => i.body.clientRunId), ['c']);
  assert.equal(ob.list()[0].tries, 1);
  assert.deepEqual(dropped, ['implausible_score']);
});
