/**
 * Lezzet Kesici — DOM'suz oyun oturumu: simülasyon + sabit adımlı döngü + oyun sonu kuralları (spec 01 §6, 02 §6).
 * `game.js` bunu tuval, dokunma, HUD ve sesle sarar; testler sahte saatle tam 60 sn oyunu milisaniyede koşar.
 *
 * - `onFinish` TEK kez: süre bitince ("SÜRE BİTTİ!" bandı 1,2 sn sonra) ya da `end('inactive')` ile hemen.
 * - `end('exit')` sessizce durur, `onFinish` çağrılmaz. `pause`/`resume` zaman sıçraması olmadan dondurur.
 * - `durationMs` duvar saatidir (`start` → `onFinish`, duraklamalar dahil): sunucunun ±5 sn denetimi
 *   (`runs/start` ile `runs/finish` arası) duvar saatini ölçer (K-64).
 * - Skor tamsayıdır ve `maxPlausibleScore(durationMs)` ile sınırlanır (yalnız aşırı config değişikliğine karşı emniyet).
 */
import { createLoop } from '../../engine/loop.js';
import { createSim } from './sim.js';
import { maxPlausibleScore } from './defaults.js';

const MAX_DURATION_MS = 1_800_000;

/**
 * @param {object} opts
 * @param {Record<string, number>} opts.config
 * @param {unknown} [opts.seed]
 * @param {number} [opts.productCount]
 * @param {number} [opts.W]
 * @param {(result: { score: number, tieBreaker: number, durationMs: number, stats: Record<string, number> }) => void} [opts.onFinish]
 * @param {(dt: number) => void} [opts.onStep] her sabit adımda, simülasyondan ÖNCE (efektler)
 * @param {(alpha: number, nowMs: number) => void} [opts.onFrame] kare başına (çizim + HUD)
 * @param {(error: unknown) => void} [opts.onError]
 * @param {object} [opts.loop] `createLoop` test seçenekleri (now, raf, caf, doc)
 * @param {() => number} [opts.wallNow] duvar saati (ms); varsayılan `performance.now()`
 */
export function createSession(opts) {
  const sim = createSim(opts.config, { seed: opts.seed, productCount: opts.productCount, W: opts.W });
  const wallNow = typeof opts.wallNow === 'function' ? opts.wallNow : () => globalThis.performance.now();
  let onFinish = typeof opts.onFinish === 'function' ? opts.onFinish : null;
  const onStep = typeof opts.onStep === 'function' ? opts.onStep : null;
  const onFrame = typeof opts.onFrame === 'function' ? opts.onFrame : null;
  /** 'ready' → 'running' → 'ended' */
  let state = 'ready';
  let startWall = 0;
  let finishCalls = 0;

  const loop = createLoop({
    ...(opts.loop || {}),
    update(dt) {
      if (onStep) onStep(dt);
      sim.step(dt);
      if (sim.finished) finish();
    },
    render(alpha, nowMs) {
      if (onFrame) onFrame(alpha, nowMs);
    },
    onError(error) {
      // Beklenmeyen hata: döngü durdu. Oyuncu skorunu kaybetmesin; oyun mevcut skorla biter.
      if (typeof opts.onError === 'function') opts.onError(error);
      else console.error('[lezzet-kesici]', error);
      if (state === 'running') {
        sim.releasePointers();
        finish();
      }
    },
  });

  function finish() {
    if (state !== 'running') return;
    state = 'ended';
    loop.stop();
    const durationMs = Math.min(MAX_DURATION_MS, Math.max(1000, Math.round(wallNow() - startWall)));
    const result = sim.result(durationMs);
    result.score = Math.max(0, Math.min(Math.floor(result.score), maxPlausibleScore(durationMs)));
    finishCalls++;
    const cb = onFinish;
    onFinish = null;
    if (cb) cb(result);
  }

  return {
    sim,
    loop,
    /** Geri sayım bitince (platform `instance.start()`). */
    start() {
      if (state !== 'ready') return;
      state = 'running';
      startWall = wallNow();
      loop.start();
    },
    /**
     * Dokunma girdisi (dünya birimi). `tMs` olay zaman damgası (`PointerEvent.timeStamp`); oyun saatine çevrilir.
     * Oyun çalışmıyorsa, duraklatıldıysa ya da süre bittiyse yok sayılır.
     */
    input(kind, id, x, y, tMs) {
      if (state !== 'running' || loop.paused) return false;
      return sim.queueInput(kind, id, x, y, loop.simTimeAt(tMs));
    },
    /** 'inactive' → oyun hemen biter, `onFinish` mevcut skorla; 'exit' (ve diğerleri) → sessizce durur. */
    end(reason) {
      if (state !== 'running') {
        state = 'ended';
        loop.stop();
        onFinish = null;
        return;
      }
      if (reason === 'inactive') {
        sim.releasePointers();
        finish();
        return;
      }
      state = 'ended';
      loop.stop();
      onFinish = null;
    },
    pause() {
      if (state !== 'running') return;
      sim.releasePointers();
      loop.pause();
    },
    resume() {
      if (state !== 'running') return;
      loop.resume();
    },
    destroy() {
      if (state !== 'destroyed') state = 'destroyed';
      onFinish = null;
      loop.destroy();
      sim.destroy();
    },
    get state() {
      return state;
    },
    get running() {
      return state === 'running' && loop.running && !loop.paused;
    },
    get paused() {
      return state === 'running' && loop.paused;
    },
    /** Test: `onFinish` kaç kez çağrıldı (0 ya da 1). */
    get finishCalls() {
      return finishCalls;
    },
  };
}
