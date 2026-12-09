/**
 * Lezzet Kesici — ayar sabitlerinin varsayılanları (spec 02 §2–§5). Platform bunları `arena.config.json →
 * games['lezzet-kesici'].settings` ile üzerine yazabilir (etkinlik günü kod değiştirmeden zorluk ayarı, spec 01 §14).
 * Sözleşme gereği değerler düz sayıdır (Record<string, number>); dalga tablosu bu yüzden `waveN…` anahtarlarıyla yazılır.
 *
 * Dünya birimi (spec 02 §2): ekran yüksekliği H = 1; genişlik W = en-boy oranı (16:9 sahnede 1,777…); y aşağı doğru artar.
 * Bu dosya küçük ve yan etkisizdir: oyun tanımı (`index.js`) lobi açılırken bunu yükler, oyun kodu tembel kalır.
 */

/** Sunucuyla paylaşılan formülün katsayısı: `arena.config.json → games['lezzet-kesici'].maxPlausible.perSecond`. */
export const PER_SECOND = 250;

/** spec 02 §5: `maxPlausibleScore(durationMs) = ceil(durationMs / 1000) × 250`. */
export function maxPlausibleScore(durationMs) {
  const ms = Math.max(0, Number(durationMs) || 0);
  return Math.ceil(ms / 1000) * PER_SECOND;
}

export const DEFAULTS = Object.freeze({
  // Süre ve dünya
  durationMs: 60000,
  gravity: 2.2, // H/s²
  launchY: 1.1, // ekranın altından fırlatma
  launchXMin: 0.15, // × W
  launchXMax: 0.85, // × W
  apexMin: 0.15, // tepe noktası ekranın üst %15–%45 aralığında (y)
  apexMax: 0.45,
  vxMin: 0.1, // W/s, merkeze doğru
  vxMax: 0.4, // W/s
  spinMax: 3, // rad/s → ω ∈ [−3, 3]
  exitY: 1.2, // bunun altına inen nesne havuza döner; ürünse "kaçırıldı"
  keepInW: 0.06, // yatay hız, nesne ekranın yanından çıkmayacak biçimde sınırlanır (× W, K-62)
  minSpacingW: 0.12, // aynı dalgadaki fırlatma x'leri arasında en az 0,12 W
  firstWaveSec: 0.6, // "Başla!"dan sonra ilk dalga

  // Dalga ve zorluk eğrisi (spec 02 §3) — Until: oyun saati üst sınırı (sn), Every: dalga aralığı (sn),
  // Min/Max: dalga başına nesne, Cloud: nesne başına bulut olasılığı
  wave1Until: 8, wave1Every: 1.4, wave1Min: 1, wave1Max: 2, wave1Cloud: 0,
  wave2Until: 20, wave2Every: 1.2, wave2Min: 1, wave2Max: 3, wave2Cloud: 0.08,
  wave3Until: 40, wave3Every: 1.0, wave3Min: 2, wave3Max: 3, wave3Cloud: 0.1,
  wave4Until: 52, wave4Every: 0.85, wave4Min: 2, wave4Max: 4, wave4Cloud: 0.12,
  wave5Until: 60, wave5Every: 0.7, wave5Min: 3, wave5Max: 5, wave5Cloud: 0.14,
  cloudsPerWave: 1, // bir dalgada en fazla 1 bulut…
  cloudsPerWaveLate: 2, // …40 sn sonrası en fazla 2
  cloudsLateFromSec: 40,

  // Kuyruklu yıldız (Halley): oyun başına 2 kez, biri 18–28 sn, biri 40–50 sn arasında rastgele bir anda
  comet1FromSec: 18, comet1ToSec: 28,
  comet2FromSec: 40, comet2ToSec: 50,
  cometSpeedW: 0.9, // |vx| = 0,9 W/s, yerçekimi yok
  cometStartW: 0.1, // x = −0,1 W ya da 1,1 W
  cometYMin: 0.2,
  cometYMax: 0.45,
  cometWaveAmp: 0.025, // hafif sinüs dalgası (H)
  cometWaveHz: 1.2,

  // Yıldız Yağmuru
  starRainSec: 4,
  starRainEverySec: 0.15, // iki yandan 0,15 sn arayla ürün
  starRainMultiplier: 2,

  // Bulut
  cloudPenaltySec: 5,

  // Puanlama (spec 02 §5)
  productPoints: 10,
  cometPoints: 25,
  comboMin: 3, // tek hamlede N ≥ 3 ürün → (N − 2) × 10
  comboPoints: 10,
  streakX2: 10, // seri 0–9 → ×1, 10–24 → ×2, 25+ → ×3
  streakX3: 25,

  // Kesme girdisi (spec 02 §4)
  sliceSpeed: 0.55, // H/s, iki ardışık nokta arası
  minTravel: 0.012, // H; yeni hamle bu kadar yol almadan kesmez (dokunma titremesi, K-63)
  trailMs: 120, // bıçak izi: son 120 ms
  swipePauseMs: 150, // hareket 150 ms'den uzun durursa hamle biter
  maxPointers: 3,
  hitScale: 0.85, // hitbox r = görsel yarıçap × 0,85

  // Görsel yarıçaplar (H)
  productRadius: 0.075,
  cloudRadius: 0.09,
  cometRadius: 0.05,

  // Oyun sonu ve geri bildirim
  endBandSec: 1.2, // "SÜRE BİTTİ!" bandı
  lowTimeSec: 10, // son 10 saniye: kırmızı halka + her saniye tik
  shakeMs: 250, // bulut: ekran sarsıntısı
});
