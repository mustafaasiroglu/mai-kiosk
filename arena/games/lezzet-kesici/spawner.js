/**
 * Lezzet Kesici — dalga / zorluk eğrisi ve fırlatma hesapları (spec 02 §2–§3). Saf ve tohumlu; DOM yok.
 * Tüm uzunluklar dünya biriminde (H = 1, W = en-boy oranı), süreler saniyedir.
 */

export const PHASES = 5;

/**
 * Config'teki düz `waveN…` anahtarlarından dalga tablosu (oyun başında bir kez kurulur).
 * @param {Record<string, number>} cfg
 */
export function waveTable(cfg) {
  const t = {
    until: new Float64Array(PHASES),
    every: new Float64Array(PHASES),
    min: new Int32Array(PHASES),
    max: new Int32Array(PHASES),
    cloud: new Float64Array(PHASES),
  };
  for (let i = 0; i < PHASES; i++) {
    const k = `wave${i + 1}`;
    t.until[i] = Number(cfg[`${k}Until`]);
    t.every[i] = Math.max(0.05, Number(cfg[`${k}Every`]) || 1);
    t.min[i] = Math.max(0, Math.round(Number(cfg[`${k}Min`]) || 0));
    t.max[i] = Math.max(t.min[i], Math.round(Number(cfg[`${k}Max`]) || 0));
    t.cloud[i] = Math.min(1, Math.max(0, Number(cfg[`${k}Cloud`]) || 0));
  }
  return t;
}

/** Oyun saatine (sn, = süre − kalan) göre dalga satırı (0…4); son satır sona kadar geçerli. */
export function phaseAt(table, clockSec) {
  for (let i = 0; i < PHASES - 1; i++) if (clockSec < table.until[i]) return i;
  return PHASES - 1;
}

/** Tepe noktası `apexY` olacak düşey fırlatma hızı: vy = −√(2·g·h). */
export function launchVy(launchY, apexY, g) {
  return -Math.sqrt(2 * g * Math.max(0, launchY - apexY));
}

/** y(t) = y0 + vy·t + ½·g·t² eğrisinin `yTarget`a (inişte) ulaştığı an (büyük kök); ulaşmıyorsa 0. */
export function timeToY(y0, vy, g, yTarget) {
  const a = 0.5 * g;
  const c = y0 - yTarget;
  const disc = vy * vy - 4 * a * c;
  if (disc < 0 || a <= 0) return 0;
  return (-vy + Math.sqrt(disc)) / (2 * a);
}

/**
 * [lo, hi] aralığında, ardışıkları arasında en az `gap` olan `n` konum üretir (artan sırada `out`a yazar).
 * Yöntem: kalan boşluğa n tekdüze sayı serpiştir, sırala, i·gap ekle → aralık koşulu her zaman sağlanır.
 * Sığmıyorsa sığan kadar konum üretir ve o sayıyı döndürür.
 * @param {{ float(min?: number, max?: number): number }} rng
 * @param {number} n
 * @param {number} lo
 * @param {number} hi
 * @param {number} gap
 * @param {Float64Array | number[]} out
 * @returns {number}
 */
export function spacedPositions(rng, n, lo, hi, gap, out) {
  let count = Math.max(0, Math.min(n, out.length));
  while (count > 1 && hi - lo < (count - 1) * gap) count--;
  const free = hi - lo - (count - 1) * gap;
  for (let i = 0; i < count; i++) {
    const v = rng.float(0, free);
    let j = i - 1;
    while (j >= 0 && out[j] > v) {
      out[j + 1] = out[j];
      j--;
    }
    out[j + 1] = v;
  }
  for (let i = 0; i < count; i++) out[i] = lo + out[i] + i * gap;
  return count;
}

/**
 * Ekranın altından fırlatılan nesne için merkeze doğru yatay hız (spec 02 §2: |vx| ∈ [0,10; 0,40] W/s).
 * Nesne alt kenara inene dek [keepIn, W − keepIn] içinde kalacak şekilde üst sınır kısılır (K-62).
 * @returns {number} H/s
 */
export function launchVx(rng, x, vy, cfg, W) {
  const tLand = Math.max(0.2, timeToY(cfg.launchY, vy, cfg.gravity, 1));
  const center = W / 2;
  const dir = x < center - 1e-9 ? 1 : x > center + 1e-9 ? -1 : (rng.next() < 0.5 ? -1 : 1);
  const room = dir > 0 ? W * (1 - cfg.keepInW) - x : x - W * cfg.keepInW;
  const lo = cfg.vxMin * W;
  const hi = Math.max(lo, Math.min(cfg.vxMax * W, room / tLand));
  return dir * rng.float(lo, hi);
}

/**
 * Aynı anda fırlatılan iki balistik nesne arasındaki en küçük uzaklık (ekranda göründükleri sürece).
 * Bulutun ürünün tam üstüne binmemesi için (spec 02 §3) kullanılır.
 */
export function minSeparation(ax, avx, avy, bx, bvx, bvy, y0, g, tEnd) {
  let best = Infinity;
  for (let t = 0; t <= tEnd; t += 0.05) {
    const half = 0.5 * g * t * t;
    const ay = y0 + avy * t + half;
    const by = y0 + bvy * t + half;
    if (ay > 1.05 && by > 1.05) continue;
    const d = Math.hypot(ax + avx * t - (bx + bvx * t), ay - by);
    if (d < best) best = d;
  }
  return best;
}
