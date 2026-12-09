/**
 * Gofret Kulesi — DOM'suz oyun oturumu: kule çekirdeği + sabit adımlı döngü + oyun sonu kuralları (spec 01 §6, 04 §1–§4).
 * `game.js` bunu Three sahnesi, dokunma, HUD ve sesle sarar; testler sahte saatle yüzlerce katı milisaniyede koşar.
 *
 * - Dokunuş, olayın zaman damgası oyun saatine çevrilerek işlenir (`input(event.timeStamp)` → `loop.simTimeAt`):
 *   konum son kareye göre değil dokunuşun gerçek anına göre hesaplanır; 30 ve 60 FPS aynı sonucu verir (spec 04 §8).
 * - Iskalamadan sonra "oyun sonu anı" (kamera 2 sn'de tüm kuleyi gösterir + bekleme) oyun saatiyle akar, sonra
 *   `onFinish` TEK kez. `end('inactive')` hemen bitirir (mevcut katla), `end('exit')` sessizce durur.
 * - `pause`/`resume` kaymayı tam dondurur: motorun duraklamada bıraktığı (< 1 adım) birikimi `timeFix` telafi eder,
 *   oyun saati kesintisiz akar (konum sıçraması yok).
 * - `durationMs` duvar saatidir (`start()` → `onFinish`, duraklama dahil; K-64). Skor `maxPlausibleScore` ile sınırlanır.
 */
import { createLoop } from '../../engine/loop.js';
import { createRng } from '../../engine/rng.js';
import { createStack } from './stack.js';
import { DEFAULTS, maxPlausibleScore } from './defaults.js';

const MAX_DURATION_MS = 1_800_000;

/**
 * @param {object} opts
 * @param {Record<string, number>} [opts.config]
 * @param {unknown} [opts.seed]                    stats.seed (oyun mantığı rastgelelik kullanmaz; efektler `rng.fork`)
 * @param {(result: { score: number, tieBreaker: number, durationMs: number, stats: Record<string, number> }) => void} [opts.onFinish]
 * @param {(dt: number, gameTime: number) => void} [opts.onStep]       her sabit adımda (efektler, kamera)
 * @param {(gameTime: number, alpha: number, nowMs: number) => void} [opts.onFrame]  kare başına (çizim + HUD)
 * @param {(error: unknown) => void} [opts.onError]
 * @param {object} [opts.loop]          `createLoop` test seçenekleri (now, raf, caf, doc)
 * @param {() => number} [opts.wallNow] duvar saati (ms); varsayılan `performance.now()`
 */
export function createSession(opts = {}) {
  const cfg = { ...DEFAULTS, ...(opts.config || {}) };
  const stack = createStack(cfg);
  const seed = createRng(opts.seed).seed;
  const wallNow = typeof opts.wallNow === 'function' ? opts.wallNow : () => globalThis.performance.now();
  let onFinish = typeof opts.onFinish === 'function' ? opts.onFinish : null;
  const onStep = typeof opts.onStep === 'function' ? opts.onStep : null;
  const onFrame = typeof opts.onFrame === 'function' ? opts.onFrame : null;
  const overSec = (cfg.gameOverZoomMs + cfg.gameOverHoldMs) / 1000;
  /** 'ready' → 'running' → 'over' (oyun sonu anı) → 'ended' | 'destroyed' */
  let state = 'ready';
  let startWall = 0;
  let overAt = NaN;
  let finishCalls = 0;
  /** Duraklamada motorun bıraktığı birikim (sn): oyun saati = loop saati + timeFix. */
  let timeFix = 0;
  let pausedAt = NaN;
  /** @type {null | { score: number, tieBreaker: number, durationMs: number, stats: Record<string, number> }} */
  let result = null;

  const loop = createLoop({
    ...(opts.loop || {}),
    update(dt, simTime) {
      const t = simTime + timeFix;
      if (onStep) onStep(dt, t);
      if (state === 'over' && t - overAt >= overSec - 1e-9) finish();
    },
    render(alpha, nowMs) {
      if (onFrame) onFrame(loop.simTime + alpha * loop.step + timeFix, alpha, nowMs);
    },
    onError(error) {
      // Beklenmeyen hata: döngü durdu. Oyuncu katlarını kaybetmesin; oyun mevcut katla biter.
      if (typeof opts.onError === 'function') opts.onError(error);
      else console.error('[gofret-kulesi]', error);
      if (state === 'running' || state === 'over') finish();
    },
  });

  function finish() {
    if (state !== 'running' && state !== 'over') return;
    state = 'ended';
    loop.stop();
    const durationMs = Math.min(MAX_DURATION_MS, Math.max(1000, Math.round(wallNow() - startWall)));
    const floors = stack.floors;
    result = {
      score: Math.max(0, Math.min(floors, maxPlausibleScore(durationMs))),
      tieBreaker: stack.perfects,
      durationMs,
      stats: { ...stack.stats(), seed },
    };
    finishCalls++;
    const cb = onFinish;
    onFinish = null;
    if (cb) cb(result);
  }

  /** Oyun saati (sn): zaman damgası (ms, `performance.now()` tabanı) → oyun saati. Duraklamada duraklama anında donar. */
  function timeAt(ms) {
    if (loop.paused && Number.isFinite(pausedAt)) return pausedAt;
    return loop.simTimeAt(ms) + timeFix;
  }

  /** Döngünün saatiyle aynı taban (testte sahte saat). */
  const clockNow = typeof opts.loop?.now === 'function' ? opts.loop.now : () => globalThis.performance.now();

  return {
    stack,
    loop,
    cfg,
    seed,
    timeAt,
    /**
     * Oyunu başlatır: ilk katman şimdi doğar. `wallStartMs`: platformun `start()` çağrısının duvar saati (sahne o anda
     * henüz hazır değilse oyun saati sahne hazır olunca başlar ama süre `start()`tan ölçülür; sunucu ±5 sn, K-64).
     */
    start(wallStartMs) {
      if (state !== 'ready') return;
      state = 'running';
      startWall = Number.isFinite(wallStartMs) ? wallStartMs : wallNow();
      loop.start();
      stack.begin(loop.simTime + timeFix);
    },
    /**
     * Dokunuş (ekran ya da Boşluk/Enter). `tMs` olayın zaman damgası. Oyun çalışmıyorsa / duraklatıldıysa `null`.
     * @returns {import('./stack.js').TapResult | null}
     */
    input(tMs) {
      if (state !== 'running' || loop.paused) return null;
      const r = stack.tap(timeAt(tMs));
      if (r.kind === 'miss') {
        state = 'over';
        overAt = r.t;
      }
      return r;
    },
    /** 'inactive' → oyun hemen biter, `onFinish` mevcut katla; 'exit' (ve diğerleri) → sessizce durur. */
    end(reason) {
      if (state === 'running' || state === 'over') {
        if (reason === 'inactive') {
          finish();
          return;
        }
      }
      if (state !== 'destroyed') state = 'ended';
      loop.stop();
      onFinish = null;
    },
    pause() {
      if (state !== 'running' && state !== 'over') return;
      if (!Number.isFinite(pausedAt)) pausedAt = timeAt(clockNow());
      loop.pause();
    },
    resume() {
      if (state !== 'running' && state !== 'over') return;
      const frozen = pausedAt;
      pausedAt = NaN;
      loop.resume();
      if (Number.isFinite(frozen) && !loop.paused) {
        // Motor duraklamada son karenin birikimini bıraktı: oyun saati duraklama anından kesintisiz devam etsin
        const gap = frozen - timeAt(clockNow());
        if (gap > 0 && gap < 0.5) timeFix += gap;
      }
    },
    destroy() {
      state = 'destroyed';
      onFinish = null;
      loop.destroy();
    },
    /** Oyun saati şu an (sn). */
    now() {
      return timeAt(clockNow());
    },
    get state() {
      return state;
    },
    get running() {
      return state === 'running' && loop.running && !loop.paused;
    },
    get paused() {
      return (state === 'running' || state === 'over') && loop.paused;
    },
    get overAt() {
      return overAt;
    },
    get overSec() {
      return overSec;
    },
    get result() {
      return result;
    },
    /** Test: `onFinish` kaç kez çağrıldı (0 ya da 1). */
    get finishCalls() {
      return finishCalls;
    },
  };
}
