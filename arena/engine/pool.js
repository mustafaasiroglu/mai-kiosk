/**
 * Yıldız Arena — nesne havuzu (spec 01 §12: "oyun döngüsünde her karede nesne/dizi oluşturma").
 *
 * - `acquire()` boşta bir nesne verir, yoksa `factory()` ile üretir (`max`a kadar).
 * - `release(obj)` nesneyi O(1) swap-remove ile aktif listeden çıkarır ve `reset(obj)` çağırır.
 * - Isınma (warm-up) sonrasında sabit durumda bellek ayrılmaz: diziler küçültülmez, sayaçlarla yönetilir.
 * - `forEachActive(fn)` sırasında yapılan `release` çağrıları (hangi nesne olursa olsun) güvenlidir:
 *   bırakılan nesne bu turda bir daha ziyaret edilmez, gerçek çıkarma tur bitince yapılır.
 *   Tur sırasında `acquire` edilen nesneler o turda ziyaret edilmez.
 *
 * Modülün import anında yan etkisi yoktur.
 */

const FREE = -1;
const PENDING = -2;

/**
 * @template T
 * @typedef {object} Pool
 * @property {() => T | null} acquire Boşta nesne (ya da yeni üretilen); `max` doluysa `null`.
 * @property {(obj: T) => boolean} release Nesneyi havuza döndürür; bu havuzun aktif nesnesi değilse `false`.
 * @property {() => void} releaseAll Tüm aktif nesneleri havuza döndürür.
 * @property {(fn: (obj: T, index: number) => void) => void} forEachActive Aktif nesneleri gezer.
 * @property {number} active Aktif nesne sayısı.
 * @property {number} size Havuzun ürettiği toplam nesne sayısı (aktif + boşta).
 */

/**
 * Nesne havuzu oluşturur.
 * @template T
 * @param {() => T} factory Yeni nesne üretir (nesne olmalı; ilkel değer olamaz).
 * @param {((obj: T) => void) | null} [reset] Nesne havuza dönerken çağrılır (ör. `mesh.visible = false`).
 * @param {{ initial?: number, max?: number }} [options] `initial`: önceden üretilecek nesne sayısı;
 *   `max`: üretilebilecek en fazla nesne (varsayılan sınırsız).
 * @returns {Pool<T>}
 */
export function createPool(factory, reset, options) {
  if (typeof factory !== 'function') throw new TypeError('createPool: factory fonksiyonu zorunlu.');
  const resetFn = typeof reset === 'function' ? reset : null;
  const opts = options || {};
  const max = opts.max === undefined ? Infinity : Math.max(0, Math.floor(opts.max));
  if (Number.isNaN(max)) throw new RangeError('createPool: max sayı olmalı.');
  const initial = Math.min(max, Math.max(0, Math.floor(opts.initial || 0)));

  /** @type {T[]} */
  const activeList = [];
  let activeCount = 0;
  /** @type {T[]} */
  const freeList = [];
  let freeCount = 0;
  /** Nesne → aktif listedeki indeks (FREE: boşta, PENDING: tur sonunda bırakılacak). */
  const state = new Map();
  let created = 0;
  let iterating = 0;
  let pendingCount = 0;

  function create() {
    const obj = factory();
    if (obj === null || (typeof obj !== 'object' && typeof obj !== 'function')) {
      throw new TypeError('createPool: factory bir nesne döndürmeli.');
    }
    created++;
    state.set(obj, FREE);
    return obj;
  }

  function pushFree(obj) {
    state.set(obj, FREE);
    freeList[freeCount++] = obj;
  }

  function removeAt(index) {
    const obj = activeList[index];
    const lastIndex = --activeCount;
    if (index !== lastIndex) {
      const moved = activeList[lastIndex];
      activeList[index] = moved;
      if (state.get(moved) >= 0) state.set(moved, index);
    }
    activeList[lastIndex] = /** @type {any} */ (null);
    if (resetFn) resetFn(obj);
    pushFree(obj);
  }

  /** Tur sonunda bekleyen bırakmaları uygular (sıra korunarak sıkıştırma). */
  function flushPending() {
    if (pendingCount === 0) return;
    let write = 0;
    const n = activeCount;
    for (let read = 0; read < n; read++) {
      const obj = activeList[read];
      if (state.get(obj) === PENDING) {
        if (resetFn) resetFn(obj);
        pushFree(obj);
      } else {
        if (write !== read) activeList[write] = obj;
        state.set(obj, write);
        write++;
      }
    }
    for (let i = write; i < n; i++) activeList[i] = /** @type {any} */ (null);
    activeCount = write;
    pendingCount = 0;
  }

  for (let i = 0; i < initial; i++) pushFree(create());

  return {
    acquire() {
      let obj;
      if (freeCount > 0) {
        obj = freeList[--freeCount];
        freeList[freeCount] = /** @type {any} */ (null);
      } else if (created < max) {
        obj = create();
      } else {
        return null;
      }
      state.set(obj, activeCount);
      activeList[activeCount++] = obj;
      return obj;
    },
    release(obj) {
      const index = state.get(obj);
      if (index === undefined || index < 0) return false;
      if (iterating > 0) {
        state.set(obj, PENDING);
        pendingCount++;
        return true;
      }
      removeAt(index);
      return true;
    },
    releaseAll() {
      if (iterating > 0) {
        for (let i = 0; i < activeCount; i++) {
          const obj = activeList[i];
          if (state.get(obj) !== PENDING) {
            state.set(obj, PENDING);
            pendingCount++;
          }
        }
        return;
      }
      while (activeCount > 0) removeAt(activeCount - 1);
    },
    forEachActive(fn) {
      const n = activeCount;
      iterating++;
      try {
        for (let i = 0; i < n; i++) {
          const obj = activeList[i];
          if (state.get(obj) === PENDING) continue;
          fn(obj, i);
        }
      } finally {
        iterating--;
        if (iterating === 0) flushPending();
      }
    },
    get active() {
      return activeCount - pendingCount;
    },
    get size() {
      return created;
    },
  };
}
