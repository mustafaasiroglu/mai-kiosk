/**
 * Yıldız Arena — tohumlu rastgele sayı üreteci.
 *
 * Algoritma mulberry32: `kiosk-engine.js` içindeki `mulberry32` fonksiyonuyla birebir aynıdır
 * (aynı tohum → aynı dizi; eşdeğerlik `arena/tests/engine/rng.test.js` ile doğrulanır).
 * Oyunlar tohumu `stats.seed` olarak kaydeder (spec 02 §3, 03 §6); aynı tohumla oyun yeniden üretilebilir.
 *
 * Modülün import anında yan etkisi yoktur.
 */

const UINT32 = 4294967296;

/**
 * Ham mulberry32 üreteci; `[0, 1)` aralığında sayı döndüren fonksiyon verir.
 * `kiosk-engine.js` L193'teki fonksiyonla birebir aynıdır.
 * @param {number} seed
 * @returns {() => number}
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Herhangi bir değeri 32 bit işaretsiz tohuma çevirir. Sayılar `>>> 0` ile, diğer her şey
 * metne çevrilip FNV-1a ile özetlenir (`kiosk-engine.js` → `hashStr` ile aynı).
 * @param {unknown} value
 * @returns {number}
 */
export function hashSeed(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value >>> 0;
  let h = 2166136261 >>> 0;
  for (const ch of String(value)) {
    h ^= /** @type {number} */ (ch.codePointAt(0));
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Kriptografik kaynaktan rastgele uint32 tohum (`crypto.getRandomValues`).
 * @returns {number}
 */
export function randomSeed() {
  const c = /** @type {any} */ (globalThis).crypto;
  if (c && typeof c.getRandomValues === 'function') {
    return c.getRandomValues(new Uint32Array(1))[0] >>> 0;
  }
  return Math.floor(Math.random() * UINT32) >>> 0;
}

/**
 * @typedef {object} Rng
 * @property {number} seed Normalize edilmiş uint32 tohum (`stats.seed` olarak kaydedin).
 * @property {() => number} next `[0, 1)` aralığında sayı.
 * @property {(min?: number, max?: number) => number} float `[min, max)` aralığında sayı (varsayılan 0–1).
 * @property {(min: number, maxInclusive: number) => number} int `[min, maxInclusive]` aralığında tamsayı.
 * @property {<T>(arr: ArrayLike<T>) => T | undefined} pick Diziden rastgele öğe (boşsa `undefined`).
 * @property {(p: number) => boolean} chance `p` olasılıkla `true` (p ≤ 0 → hiç, p ≥ 1 → her zaman).
 * @property {<T>(arr: T[]) => T[]} shuffle Fisher–Yates; diziyi YERİNDE karıştırır ve aynı diziyi döndürür.
 * @property {(salt: unknown) => Rng} fork Aynı tohum + `salt` için her zaman aynı olan, ana diziden bağımsız
 *   alt üreteç (ör. görsel parçacıklar oyun mantığının dizisini kaydırmasın diye).
 */

/**
 * Tohumlu üreteç oluşturur. Tohum verilmezse `randomSeed()` kullanılır.
 * @param {unknown} [seed] Sayı (uint32'ye çevrilir) ya da metin (FNV-1a ile özetlenir).
 * @returns {Rng}
 */
export function createRng(seed) {
  const normalized = seed === undefined ? randomSeed() : hashSeed(seed);
  const next = mulberry32(normalized);
  /** @type {Rng} */
  const rng = {
    seed: normalized,
    next,
    float(min = 0, max = 1) {
      return min + next() * (max - min);
    },
    int(min, maxInclusive) {
      if (!Number.isFinite(min) || !Number.isFinite(maxInclusive)) {
        throw new RangeError('rng.int: sınırlar sonlu sayı olmalı.');
      }
      const lo = Math.ceil(min);
      const hi = Math.floor(maxInclusive);
      if (hi < lo) throw new RangeError('rng.int: maxInclusive, min değerinden küçük olamaz.');
      return lo + Math.floor(next() * (hi - lo + 1));
    },
    pick(arr) {
      const n = arr ? arr.length : 0;
      return n > 0 ? arr[Math.floor(next() * n)] : undefined;
    },
    chance(p) {
      return next() < p;
    },
    shuffle(arr) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
      return arr;
    },
    fork(salt) {
      return createRng(hashSeed(`${normalized}:${String(salt)}`));
    },
  };
  return rng;
}
