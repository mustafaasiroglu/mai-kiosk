/**
 * Yıldız Koşusu — ayar sabitlerinin varsayılanları (spec 03 §1–§11). Platform bunları `arena.config.json →
 * games['yildiz-kosusu'].settings` ile üzerine yazabilir (etkinlik günü kod değiştirmeden zorluk ayarı, spec 01 §14).
 * Sözleşme gereği değerler düz sayıdır (Record<string, number>).
 *
 * Dünya birimi metredir; süreler adlarında yazdığı birimle (sn / ms). Şeritler 0 (sol) · 1 (orta) · 2 (sağ).
 * Bu dosya küçük ve yan etkisizdir: oyun tanımı (`index.js`) lobi açılırken bunu yükler, oyun kodu ve three tembel kalır.
 */

/** Sunucuyla paylaşılan formülün katsayısı: `arena.config.json → games['yildiz-kosusu'].maxPlausible.perSecond`. */
export const PER_SECOND = 400;

/** spec 03 §8: `maxPlausibleScore(durationMs) = ceil(durationMs / 1000) × 400`. */
export function maxPlausibleScore(durationMs) {
  const ms = Math.max(0, Number(durationMs) || 0);
  return Math.ceil(ms / 1000) * PER_SECOND;
}

export const DEFAULTS = Object.freeze({
  // Hız ve zorluk (spec 03 §6): v(t) = min(14 + 0,18 · t, 34) m/s; seviye 1 · 0–20 sn, 2 · 20–50, 3 · 50–90, 4 · 90+
  speedBase: 14,
  speedPerSec: 0.18,
  speedMax: 34,
  level2At: 20,
  level3At: 50,
  level4At: 90,
  maxDurationSec: 180, // "YILDIZ YOLU TAMAMLANDI!" (spec 03 §7)

  // Dünya (spec 03 §1, §3): 40 m'lik parçalar; ilk 5 sn boş başlangıç yolu + ipucu glifleri
  chunkLength: 40,
  startRoadSec: 5,

  // Engellerin ilk çıktığı an (spec 03 §4 tablosu, sn) ve adalet kuralları
  lowFromSec: 5,
  beamFromSec: 10,
  wallFromSec: 15,
  gapFromSec: 25,
  moverFromSec: 60,
  rowGapSec: 0.55, // kural 2: ardışık iki engel sırası arası ≥ hız × 0,55 sn
  powerClearM: 10, // kural 4: güç, önündeki 10 m içinde engel olan şeride konmaz
  starClearSec: 0.45, // kural 3: yerdeki yıldız dizisi engelden en az hız × 0,45 sn önce biter (şerit değiştirme payı)

  // Oyuncu (spec 03 §2)
  laneWidth: 2.2, // m
  laneChangeMs: 120, // ease-out
  jumpSec: 0.6,
  jumpHeight: 1.6, // tepe (m)
  slideSec: 0.7,
  inputBufferMs: 150, // havadayken gelen zıplama / kayma komutu
  fastFallSpeed: 22, // havadayken aşağı → hızlı iniş (m/s)
  playerRadius: 0.55, // görsel küre yarıçapı (m)
  hitboxShrink: 0.15, // hitbox görselden %15 küçük (spec 03 §7)

  // Kontroller (spec 03 §3)
  swipePx: 40,

  // Güçler (spec 03 §5)
  powerMinSec: 12,
  powerMaxSec: 18,
  magnetSec: 7,
  magnetLanes: 2,
  magnetRange: 12, // m
  shieldSec: 15,
  shieldInvulnSec: 1,
  turboSec: 4,
  turboMult: 1.7,
  turboProtectSec: 1,
  doubleSec: 8,

  // Puanlama (spec 03 §8)
  pointsPerMeter: 1,
  pointsStar: 10,
  pointsPower: 25,
  pointsSmash: 5,
  doubleMult: 2,

  // Yıldız üst sınırı (parça başına, seviye 1–4): her olası koşu maxPlausibleScore altında kalsın (K-84)
  starCap1: 12,
  starCap2: 12,
  starCap3: 10,
  starCap4: 8,

  // Oyun sonu anları (spec 03 §7): çarpışmada 0,6 sn ağır çekim + bekleme; 180 sn'de kutlama
  crashSlowSec: 0.6,
  crashSlowScale: 0.25,
  crashHoldSec: 1.0,
  completeHoldSec: 2.6,

  // Kamera (spec 03 §5): turbo sırasında FOV 65° → 78°
  fovBase: 65,
  fovTurbo: 78,

  // Lobi önizlemesi (spec 03 §11): bot önündeki 30 m'yi okur; koşu ~75 sn'de bir baştan başlar
  attractLookahead: 30,
  attractRestartSec: 75,
});
