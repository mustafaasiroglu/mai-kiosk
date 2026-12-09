/**
 * Yıldız Koşusu — DOM'suz oyun oturumu: simülasyon + sabit adımlı döngü + zamanlı komut kuyruğu + oyun sonu kuralları
 * (spec 01 §6, 03 §7). `game.js` bunu Three sahnesi, dokunma, HUD ve sesle sarar; testler sahte saatle koşar.
 *
 * - Komutlar olayın zaman damgasıyla oyun saatine çevrilir (`loop.simTimeAt`) ve zamanı gelen 1/120 sn adımının başında
 *   uygulanır: 30 / 60 / 144 Hz ekranda aynı girdi aynı oyunu verir (K-63 kalıbı).
 * - Çarpışmada oyun sonu anı (0,6 sn ağır çekim + bekleme), 180 sn'de kutlama; sonra `onFinish` TEK kez.
 *   `end('inactive')` hemen bitirir (mevcut skorla), `end('exit')` sessizce durur. `pause`/`resume` her şeyi dondurur.
 * - `durationMs` duvar saatidir (`start()` → `onFinish`, duraklama dahil; K-64). Skor ayrıca `maxPlausibleScore` ile
 *   sınırlanır (yalnız aşırı config değişikliğine karşı emniyet; varsayılanlarla hiçbir koşu sınıra ulaşmaz, K-84).
 */
import { createLoop } from '../../engine/loop.js';
import { DEFAULTS, maxPlausibleScore } from './defaults.js';
import { createSim, RUNNING, CRASHED, COMMANDS } from './sim.js';

const MAX_DURATION_MS = 1_800_000;
const QUEUE_CAP = 64;

/**
 * @param {object} opts
 * @param {Record<string, number>} [opts.config]
 * @param {unknown} [opts.seed]
 * @param {(result: { score: number, tieBreaker: number, durationMs: number, stats: Record<string, number> }) => void} [opts.onFinish]
 * @param {(dt: number, sim: any) => void} [opts.onStep]          her sabit adımdan sonra (olaylar, efektler)
 * @param {(alpha: number, nowMs: number, sim: any) => void} [opts.onFrame]   kare başına (çizim + HUD)
 * @param {(error: unknown) => void} [opts.onError]
 * @param {{ think: (sim: any) => number } | null} [opts.bot]   otomatik pilot (lobi önizlemesi / testler)
 * @param {object} [opts.loop]          `createLoop` seçenekleri (testte sahte saat; önizlemede maxFps)
 * @param {() => number} [opts.wallNow] duvar saati (ms)
 * @param {{ patterns?: readonly any[], opening?: readonly any[] }} [opts.world]  testler için elle kurulmuş yol
 */
export function createSession(opts = {}) {
  const cfg = { ...DEFAULTS, ...(opts.config || {}) };
  const sim = createSim(cfg, opts.seed, opts.world);
  const wallNow = typeof opts.wallNow === 'function' ? opts.wallNow : () => globalThis.performance.now();
  const clockNow = typeof opts.loop?.now === 'function' ? opts.loop.now : () => globalThis.performance.now();
  let onFinish = typeof opts.onFinish === 'function' ? opts.onFinish : null;
  const onStep = typeof opts.onStep === 'function' ? opts.onStep : null;
  const onFrame = typeof opts.onFrame === 'function' ? opts.onFrame : null;
  let bot = opts.bot || null;
  /** 'ready' → 'running' → 'ending' (çarpışma / tamamlama anı) → 'ended' | 'destroyed' */
  let state = 'ready';
  let startWall = 0;
  let endAt = NaN;
  let finishCalls = 0;
  /** @type {null | { score: number, tieBreaker: number, durationMs: number, stats: Record<string, number> }} */
  let result = null;
  let applied = 0;

  // Zaman sıralı komut kuyruğu (halka; ayırmasız)
  const qT = new Float64Array(QUEUE_CAP);
  const qCmd = new Int8Array(QUEUE_CAP);
  let qHead = 0;
  let qCount = 0;

  const loop = createLoop({
    ...(opts.loop || {}),
    update(dt) {
      while (qCount > 0 && qT[qHead] <= sim.t + 1e-9) {
        sim.command(qCmd[qHead]);
        applied++;
        qHead = (qHead + 1) % QUEUE_CAP;
        qCount--;
      }
      if (bot && sim.phase === RUNNING) {
        const c = bot.think(sim);
        if (c) sim.command(c);
      }
      sim.step(dt);
      if (onStep) onStep(dt, sim);
      if (state === 'running' && sim.phase !== RUNNING) {
        state = 'ending';
        endAt = sim.t + (sim.phase === CRASHED ? cfg.crashSlowSec + cfg.crashHoldSec : cfg.completeHoldSec);
      }
      if (state === 'ending' && sim.t >= endAt - 1e-9) finish();
    },
    render(alpha, nowMs) {
      if (onFrame) onFrame(alpha, nowMs, sim);
    },
    onError(error) {
      if (typeof opts.onError === 'function') opts.onError(error);
      else console.error('[yildiz-kosusu]', error);
      if (state === 'running' || state === 'ending') finish();
    },
  });

  function finish() {
    if (state !== 'running' && state !== 'ending') return;
    state = 'ended';
    loop.stop();
    const durationMs = Math.min(MAX_DURATION_MS, Math.max(1000, Math.round(wallNow() - startWall)));
    result = {
      score: Math.max(0, Math.min(Math.floor(sim.score), maxPlausibleScore(durationMs))),
      tieBreaker: sim.stars,
      durationMs,
      stats: { ...sim.stats(), seed: sim.seed },
    };
    finishCalls++;
    const cb = onFinish;
    onFinish = null;
    if (cb) cb(result);
  }

  /** Zaman damgası (ms) → oyun saati (sn). */
  function timeAt(ms) {
    return loop.simTimeAt(ms);
  }

  return {
    sim,
    loop,
    cfg,
    timeAt,
    /** Oyunu başlatır. `wallStartMs`: platformun `start()` anı (sahne geç hazırlanırsa süre yine oradan, K-64/K-79). */
    start(wallStartMs) {
      if (state !== 'ready') return;
      state = 'running';
      startWall = Number.isFinite(wallStartMs) ? wallStartMs : wallNow();
      loop.start();
    },
    /**
     * Komut: 'left' | 'right' | 'up' | 'down' (ya da sim sabiti). `tMs` olayın zaman damgası. Oyun koşmuyorsa / duraklatıldıysa
     * yok sayılır (`null`); kabul edilince komutun oyun saati döner.
     */
    input(cmd, tMs) {
      if (state !== 'running' || loop.paused || sim.phase !== RUNNING) return null;
      const c = typeof cmd === 'number' ? cmd : COMMANDS[cmd];
      if (!c) return null;
      const t = Math.max(sim.t, timeAt(Number.isFinite(tMs) ? tMs : clockNow()));
      if (qCount === QUEUE_CAP) {
        qHead = (qHead + 1) % QUEUE_CAP;
        qCount--;
      }
      // Zamana göre kararlı sıralı ekleme (genelde sondan O(1))
      let k = qCount;
      while (k > 0) {
        const prev = (qHead + k - 1) % QUEUE_CAP;
        if (qT[prev] <= t) break;
        const cur = (qHead + k) % QUEUE_CAP;
        qT[cur] = qT[prev];
        qCmd[cur] = qCmd[prev];
        k--;
      }
      const i = (qHead + k) % QUEUE_CAP;
      qT[i] = t;
      qCmd[i] = c;
      qCount++;
      return t;
    },
    /** 'inactive' → oyun hemen biter, `onFinish` mevcut skorla; 'exit' (ve diğerleri) → sessizce durur. */
    end(reason) {
      if ((state === 'running' || state === 'ending') && reason === 'inactive') {
        finish();
        return;
      }
      if (state !== 'destroyed') state = 'ended';
      loop.stop();
      onFinish = null;
    },
    pause() {
      if (state === 'running' || state === 'ending') loop.pause();
    },
    resume() {
      if (state === 'running' || state === 'ending') loop.resume();
    },
    destroy() {
      state = 'destroyed';
      onFinish = null;
      bot = null;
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
      return (state === 'running' || state === 'ending') && loop.running && !loop.paused;
    },
    get paused() {
      return (state === 'running' || state === 'ending') && loop.paused;
    },
    get result() {
      return result;
    },
    get finishCalls() {
      return finishCalls;
    },
    /** Uygulanan zamanlı komut sayısı (test / hata ayıklama). */
    get applied() {
      return applied;
    },
    get pending() {
      return qCount;
    },
  };
}
