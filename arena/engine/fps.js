/**
 * Yıldız Arena — FPS izleyici + otomatik performans koruması (spec 01 §12).
 *
 * İlk `sampleSec` saniyenin ortalama FPS'i `threshold` altındaysa `onDegrade()` BİR KEZ çağrılır.
 * Ne yarıya ineceğine (parçacık sayısı, glow, bloom) oyun karar verir; bu modül yalnız ölçer.
 * `maxGapMs`ten uzun kare aralıkları (sekme gizlendi, döngü duraklatıldı) ölçüme katılmaz.
 *
 * Modülün import anında yan etkisi yoktur; kare başına bellek ayırmaz.
 */

/**
 * @typedef {object} FpsMonitorOptions
 * @property {number} [sampleSec=3] Karar penceresi (sn).
 * @property {number} [threshold=45] Bu değerin altındaki ortalama FPS'te `onDegrade` çağrılır.
 * @property {(averageFps: number) => void} [onDegrade] Örnek penceresi bitince ortalama eşiğin altındaysa, bir kez.
 * @property {(averageFps: number) => void} [onSample] Örnek penceresi bitince her durumda bir kez
 *   (ör. Yıldız Koşusu: ortalama ≥ 55 ise bloom aç, spec 03 §9).
 * @property {number} [maxGapMs=1000] Bundan uzun kare aralığı duraklama sayılır ve ölçülmez.
 * @property {number} [windowMs=500] `fps` göstergesinin yenilenme penceresi (ms).
 */

/**
 * @typedef {object} FpsMonitor
 * @property {(nowMs: number) => void} frame Her karede bir kez çağırın (ör. döngünün `render(alpha, nowMs)` içinde).
 * @property {() => void} reset Ölçümü baştan başlatır; `degraded` sıfırlanır ve karar yeniden verilebilir.
 * @property {number} fps Son pencerenin kare hızı (ilk pencere dolana dek o ana kadarki ortalama; veri yoksa 0).
 * @property {boolean} degraded `onDegrade` tetiklendi mi.
 * @property {boolean} sampled Örnek penceresi tamamlandı mı.
 * @property {number} sampleFps Örnek penceresinin ortalaması (tamamlanmadıysa 0).
 */

/**
 * FPS izleyici oluşturur.
 * @param {FpsMonitorOptions} [options]
 * @returns {FpsMonitor}
 */
export function createFpsMonitor(options) {
  const opts = options || {};
  const sampleMs = (opts.sampleSec > 0 ? opts.sampleSec : 3) * 1000;
  const threshold = opts.threshold === undefined ? 45 : opts.threshold;
  const maxGapMs = opts.maxGapMs > 0 ? opts.maxGapMs : 1000;
  const windowMs = opts.windowMs > 0 ? opts.windowMs : 500;
  const onDegrade = typeof opts.onDegrade === 'function' ? opts.onDegrade : null;
  const onSample = typeof opts.onSample === 'function' ? opts.onSample : null;

  let started = false;
  let last = 0;
  let sampleElapsed = 0;
  let sampleFrames = 0;
  let winElapsed = 0;
  let winFrames = 0;
  let windowDone = false;
  let fps = 0;
  let sampled = false;
  let sampleFps = 0;
  let degraded = false;

  function reset() {
    started = false;
    last = 0;
    sampleElapsed = 0;
    sampleFrames = 0;
    winElapsed = 0;
    winFrames = 0;
    windowDone = false;
    fps = 0;
    sampled = false;
    sampleFps = 0;
    degraded = false;
  }

  return {
    frame(nowMs) {
      if (!Number.isFinite(nowMs)) return;
      if (!started) {
        started = true;
        last = nowMs;
        return;
      }
      const dt = nowMs - last;
      if (!(dt > 0)) return;
      last = nowMs;
      if (dt > maxGapMs) return;

      winElapsed += dt;
      winFrames++;
      if (winElapsed >= windowMs) {
        fps = (winFrames * 1000) / winElapsed;
        winElapsed = 0;
        winFrames = 0;
        windowDone = true;
      } else if (!windowDone) {
        fps = (winFrames * 1000) / winElapsed;
      }

      if (sampled) return;
      sampleElapsed += dt;
      sampleFrames++;
      if (sampleElapsed >= sampleMs) {
        sampled = true;
        sampleFps = (sampleFrames * 1000) / sampleElapsed;
        if (onSample) onSample(sampleFps);
        if (sampleFps < threshold) {
          degraded = true;
          if (onDegrade) onDegrade(sampleFps);
        }
      }
    },
    reset,
    get fps() {
      return fps;
    },
    get degraded() {
      return degraded;
    },
    get sampled() {
      return sampled;
    },
    get sampleFps() {
      return sampleFps;
    },
  };
}
