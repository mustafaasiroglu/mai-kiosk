/**
 * Gofret Kulesi — ayar sabitlerinin varsayılanları (spec 04 §1–§6). Platform bunları `arena.config.json →
 * games['gofret-kulesi'].settings` ile üzerine yazabilir (etkinlik günü kod değiştirmeden zorluk ayarı, spec 01 §14).
 * Sözleşme gereği değerler düz sayıdır (Record<string, number>).
 *
 * Dünya birimi: ilk katman 1,0 × 1,0, kalınlık 0,12 (spec 04 §1). Süreler oyun saatiyle (sn ya da ms, adında yazar).
 * Bu dosya küçük ve yan etkisizdir: oyun tanımı (`index.js`) lobi açılırken bunu yükler, oyun kodu ve three tembel kalır.
 */

/** Sunucuyla paylaşılan formülün katsayısı: `arena.config.json → games['gofret-kulesi'].maxPlausible.perMs`. */
export const PER_MS = 300;

/** spec 04 §4: `maxPlausibleScore(durationMs) = ceil(durationMs / 300)`. */
export function maxPlausibleScore(durationMs) {
  const ms = Math.max(0, Number(durationMs) || 0);
  return Math.ceil(ms / PER_MS);
}

export const DEFAULTS = Object.freeze({
  // Katman ve kayma (spec 04 §1)
  layerSize: 1.0, // ilk katman 1,0 × 1,0
  layerHeight: 0.12, // kalınlık
  slideRange: 1.4, // merkezden ±1,4 (üçgen dalga: pos(t) = side · (1,4 − |((t·s) mod 5,6) − 2,8|))
  perfectTolerance: 0.025, // |kayma| ≤ 0,025 → MÜKEMMEL (taban genişliğinin %2,5'i)
  regrowFromStreak: 3, // art arda 3. ve sonraki her mükemmelde…
  regrowAmount: 0.04, // …hareket ekseninde +0,04
  maxSize: 1.0, // en fazla 1,0
  debounceMs: 120, // önceki dokunuştan sonraki 120 ms yok sayılır
  spawnDelayMs: 150, // yeni katman ≈150 ms sonra doğar

  // Hız (spec 04 §2): s(n) = min(1,15 + 0,035 · n, 2,6) birim/sn
  speedBase: 1.15,
  speedPerFloor: 0.035,
  speedMax: 2.6,

  // Kilometre taşı ve gökyüzü yolculuğu (spec 04 §2–§3): her 10 katta "10 KAT!", Yıldız Katı, HIZLANIYOR;
  // 0–9 gün · 10–19 gün batımı · 20–29 gece · 30+ uzay
  milestoneEvery: 10,
  skyBandFloors: 10,

  // Kamera (spec 04 §3): tepe katmanı ekran yüksekliğinin ~%60'ında (alttan); kule yükseldikçe çok hafif uzaklaşma
  cameraTopFrac: 0.6,
  viewHalfHeight: 2.1, // ortografik görüşün yarı yüksekliği (dünya birimi)
  zoomOutMax: 0.18, // en fazla %18 uzaklaşma…
  zoomOutFloors: 60, // …60 katta

  // Efektler
  pieceFadeSec: 1.5, // kesilen parça 1,5 sn'de kaybolur
  pieceGravity: 7, // dünya birimi/sn²
  confettiCount: 72, // performans modunda / otomatik düşürmede yarısı

  // Oyun sonu anı (spec 04 §3): kamera 2 sn'de tüm kuleyi gösterir, kat sayısı büyük yazılır, sonra onFinish
  gameOverZoomMs: 2000,
  gameOverHoldMs: 700,

  // Lobi önizlemesi (spec 04 §6): %70 mükemmel, %30 küçük hata; 25–35 kat sonra bilerek ıskalar
  attractPerfectChance: 0.7,
  attractMissMin: 25,
  attractMissMax: 35,
});
