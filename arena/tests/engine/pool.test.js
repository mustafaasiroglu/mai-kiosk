/**
 * arena/engine/pool.js — yeniden kullanım, active/size sayıları, swap-remove ve tur içi bırakma.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPool } from '../../engine/pool.js';

function particlePool(options) {
  let made = 0;
  const resets = [];
  const pool = createPool(
    () => ({ id: made++, alive: false }),
    (p) => {
      p.alive = false;
      resets.push(p.id);
    },
    options,
  );
  return { pool, resets, made: () => made };
}

test('bırakılan nesne yeniden verilir; yeni üretim olmaz', () => {
  const { pool, made } = particlePool();
  const a = pool.acquire();
  const b = pool.acquire();
  const c = pool.acquire();
  assert.equal(pool.size, 3);
  assert.equal(pool.active, 3);
  assert.equal(pool.release(b), true);
  assert.equal(pool.active, 2);
  const again = pool.acquire();
  assert.equal(again, b, 'aynı nesne yeniden kullanılır');
  assert.equal(pool.size, 3);
  assert.equal(made(), 3);
  assert.notEqual(a, c);
});

test('reset nesne havuza dönerken çağrılır', () => {
  const { pool, resets } = particlePool();
  const p = pool.acquire();
  p.alive = true;
  pool.release(p);
  assert.equal(p.alive, false);
  assert.deepEqual(resets, [p.id]);
});

test('initial önceden üretir, max dolunca acquire null döner', () => {
  const { pool, made } = particlePool({ initial: 4, max: 5 });
  assert.equal(made(), 4);
  assert.equal(pool.size, 4);
  assert.equal(pool.active, 0);
  const got = Array.from({ length: 5 }, () => pool.acquire());
  assert.ok(got.every(Boolean));
  assert.equal(pool.acquire(), null);
  assert.equal(pool.size, 5);
  pool.release(got[0]);
  assert.equal(pool.acquire(), got[0]);
  const zero = createPool(() => ({}), null, { max: 0 });
  assert.equal(zero.acquire(), null);
});

test('çift bırakma ve yabancı nesne false döner', () => {
  const { pool } = particlePool();
  const p = pool.acquire();
  assert.equal(pool.release(p), true);
  assert.equal(pool.release(p), false);
  assert.equal(pool.release({}), false);
  assert.equal(pool.release(null), false);
  assert.equal(pool.active, 0);
});

test('swap-remove sonrası forEachActive her aktif nesneyi bir kez gezer', () => {
  const { pool } = particlePool();
  const items = Array.from({ length: 6 }, () => pool.acquire());
  pool.release(items[0]);
  pool.release(items[3]);
  const seen = [];
  pool.forEachActive((p) => seen.push(p.id));
  assert.equal(seen.length, 4);
  assert.deepEqual([...seen].sort(), [1, 2, 4, 5]);
});

test('forEachActive sırasında herhangi bir nesneyi bırakmak güvenli', () => {
  const { pool, resets } = particlePool();
  const items = Array.from({ length: 10 }, () => pool.acquire());
  const visits = new Map();
  let spawned = null;
  pool.forEachActive((p) => {
    visits.set(p.id, (visits.get(p.id) || 0) + 1);
    if (p.id % 2 === 0) pool.release(p);
    if (p.id === 1) pool.release(items[9]);
    if (p.id === 3) spawned = pool.acquire();
    assert.equal(resets.length, 0, 'reset tur bitene dek ertelenir');
  });
  assert.ok(![...visits.values()].some((n) => n > 1), 'hiçbir nesne iki kez gezilmez');
  assert.equal(visits.has(9), false, 'turda bırakılan nesne ziyaret edilmez');
  assert.equal(visits.has(spawned.id), false, 'turda alınan nesne ziyaret edilmez');
  assert.equal(pool.active, 10 - 5 - 1 + 1);
  assert.deepEqual([...resets].sort((a, b) => a - b), [0, 2, 4, 6, 8, 9]);
  const after = [];
  pool.forEachActive((p) => after.push(p.id));
  assert.deepEqual(after.sort((a, b) => a - b), [1, 3, 5, 7, spawned.id].sort((a, b) => a - b));
});

test('releaseAll tüm aktifleri döndürür (tur içinde de ertelenmiş olarak)', () => {
  const { pool, resets } = particlePool();
  for (let i = 0; i < 5; i++) pool.acquire();
  pool.releaseAll();
  assert.equal(pool.active, 0);
  assert.equal(pool.size, 5);
  assert.equal(resets.length, 5);

  for (let i = 0; i < 3; i++) pool.acquire();
  let visited = 0;
  pool.forEachActive(() => {
    visited++;
    pool.releaseAll();
  });
  assert.equal(visited, 1, 'releaseAll sonrası kalanlar ziyaret edilmez');
  assert.equal(pool.active, 0);
  assert.equal(pool.size, 5);
});

test('sabit durumda yeni nesne üretilmez (ısınma sonrası size sabit)', () => {
  const { pool, made } = particlePool();
  const live = [];
  let seed = 1;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let frame = 0; frame < 2000; frame++) {
    if (live.length < 50 && rand() < 0.6) live.push(pool.acquire());
    if (live.length > 0 && rand() < 0.5) {
      const idx = Math.floor(rand() * live.length);
      pool.release(live[idx]);
      live[idx] = live[live.length - 1];
      live.pop();
    }
    assert.equal(pool.active, live.length);
  }
  assert.ok(made() <= 50, `en fazla 50 nesne üretilmeli, üretilen ${made()}`);
  assert.equal(pool.size, made());
});

test('factory nesne döndürmezse TypeError', () => {
  assert.throws(() => createPool(() => 5).acquire(), TypeError);
  assert.throws(() => createPool(null), TypeError);
});

test('forEachActive içinde hata olsa da havuz tutarlı kalır', () => {
  const { pool } = particlePool();
  const a = pool.acquire();
  pool.acquire();
  assert.throws(() =>
    pool.forEachActive((p) => {
      pool.release(p);
      throw new Error('oyun hatası');
    }),
  );
  assert.equal(pool.active, 1);
  assert.equal(pool.release(a), false, 'bırakma tur sonunda uygulanmış');
});
