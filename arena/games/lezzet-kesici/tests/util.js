/** Lezzet Kesici birim testleri için ortak yardımcılar (test dosyası değildir). */
import { DEFAULTS } from '../defaults.js';
import { createSim, INPUT_DOWN, INPUT_MOVE, INPUT_UP } from '../sim.js';

export const DT = 1 / 120;
export const W = 16 / 9;

export const cfgWith = (over = {}) => ({ ...DEFAULTS, ...over });

/** Kendiliğinden nesne çıkarmayan, yerçekimsiz sim: nesneler `debugSpawn` ile elle yerleştirilir. */
export function staticSim(over = {}, opts = {}) {
  return createSim(cfgWith({ gravity: 0, firstWaveSec: 1e9, ...over }), { seed: 7, comets: false, ...opts });
}

/** Simülasyonu oyun saati `t`ye (sn) kadar sabit adımla ilerletir. */
export function runUntil(sim, t) {
  let guard = 0;
  while (sim.simTime < t - 1e-9 && !sim.finished && guard++ < 1e6) sim.step(DT);
}

export function runSteps(sim, n) {
  for (let i = 0; i < n; i++) sim.step(DT);
}

/**
 * Düz çizgide kaydırma: `hz` örnekleme sıklığıyla (30 / 60 / 120 Hz) noktalar, `speed` (H/s) sabit hız.
 * Girdiler oyun saatiyle sıraya alınır; döndürülen değer bitiş zamanı (sn).
 */
export function queueSwipe(sim, { id = 1, from, to, speed = 2, hz = 60, t0 = sim.simTime + DT, down = true, up = true }) {
  const [x1, y1] = from;
  const [x2, y2] = to;
  const len = Math.hypot(x2 - x1, y2 - y1);
  const dur = len / speed;
  const n = Math.max(1, Math.ceil(dur * hz));
  if (down) sim.queueInput(INPUT_DOWN, id, x1, y1, t0);
  for (let i = 1; i <= n; i++) {
    const k = i / n;
    const t = t0 + dur * k;
    if (i === n && up) sim.queueInput(INPUT_UP, id, x1 + (x2 - x1) * k, y1 + (y2 - y1) * k, t);
    else sim.queueInput(INPUT_MOVE, id, x1 + (x2 - x1) * k, y1 + (y2 - y1) * k, t);
  }
  return t0 + dur;
}

/** Olayları toplar (sim.drainEvents yeniden kullanılan nesneler verir; kopyalanır). */
export function drain(sim) {
  const out = [];
  sim.drainEvents((e) => out.push({ ...e }));
  return out;
}

/** createLoop için sahte saat + rAF (Node'da gerçek zaman beklemeden). */
export function fakeClock(fps = 60) {
  let now = 0;
  let queue = [];
  let nextId = 1;
  return {
    now: () => now,
    raf: (cb) => { const id = nextId++; queue.push({ id, cb }); return id; },
    caf: (id) => { queue = queue.filter((q) => q.id !== id); },
    /** Bir kare: saat ilerler, bekleyen rAF geri çağrıları koşar. */
    frame(ms = 1000 / fps) {
      now += ms;
      const run = queue;
      queue = [];
      for (const q of run) q.cb(now);
    },
    advance(ms) { now += ms; },
    get time() { return now; },
    get pending() { return queue.length; },
  };
}
