/**
 * Lezzet Kesici — lobi önizlemesinin "hayalet bıçağı" (spec 02 §8). Uçan ürünlerin gelecekteki konumunu balistik olarak
 * hesaplar ve oradan geçen hafif kavisli bir yol çizer; noktaları gerçek oyunun kesme kurallarıyla (sim.queueInput)
 * simülasyona verir. Saf ve tohumludur; DOM yok. İzi motorun `PointerTrail`'iyle tutar (sanal px, ms).
 */
import { PointerTrail } from '../../engine/pointer.js';
import { PRODUCT, INPUT_DOWN, INPUT_MOVE, INPUT_UP } from './sim.js';

const BOT_ID = 9001;

/**
 * @param {ReturnType<import('./sim.js').createSim>} sim
 * @param {{ rng: import('../../engine/rng.js').Rng, W: number, U: number, gravity: number, trailMs?: number }} opts
 */
export function createBot(sim, opts) {
  const rng = opts.rng;
  const W = opts.W;
  const U = opts.U;
  const g = opts.gravity;
  const trail = new PointerTrail(48, opts.trailMs || 120);
  let cooldown = 0.3;
  let active = false;
  let t0 = 0;
  let dur = 0.25;
  let sx = 0;
  let sy = 0;
  let cx = 0;
  let cy = 0;
  let ex = 0;
  let ey = 0;
  let lastTarget = -1;
  let strokes = 0;

  // Hedef seçimi (ayırmasız): görünür ve henüz hedeflenmemiş ürünlerden tepe noktasına en yakın olanı
  let best = null;
  let bestScore = Infinity;
  let lead = 0;
  function consider(o) {
    if (o.kind !== PRODUCT || o.id === lastTarget) return;
    const x = o.x + o.vx * lead;
    const y = o.y + o.vy * lead + 0.5 * g * lead * lead;
    if (x < 0.12 * W || x > 0.88 * W || y < 0.14 || y > 0.78) return;
    const vyAt = o.vy + g * lead;
    const score = Math.abs(vyAt) + rng.next() * 0.4;
    if (score < bestScore) {
      bestScore = score;
      best = o;
    }
  }

  function plan(T) {
    dur = rng.float(0.2, 0.28);
    lead = dur / 2;
    best = null;
    bestScore = Infinity;
    sim.forEachObject(consider);
    if (!best) {
      cooldown = 0.12;
      return;
    }
    const o = best;
    lastTarget = o.id;
    const px = o.x + o.vx * lead;
    const py = o.y + o.vy * lead + 0.5 * g * lead * lead;
    // Çoğunlukla yataya yakın, bazen çapraz; iki yönde de
    const a = rng.float(-0.65, 0.65) + (rng.chance(0.5) ? 0 : Math.PI);
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const L = rng.float(0.5, 0.8);
    const c = rng.float(-0.09, 0.09);
    const nX = -dy * c;
    const nY = dx * c;
    // Kuadratik eğri: başlangıç ve bitiş +n·c kaydırılır, kontrol noktası −n·c → eğri u = 0,5'te tam hedeften geçer
    sx = px - (dx * L) / 2 + nX;
    sy = py - (dy * L) / 2 + nY;
    ex = px + (dx * L) / 2 + nX;
    ey = py + (dy * L) / 2 + nY;
    cx = px - nX;
    cy = py - nY;
    t0 = T;
    active = true;
    strokes++;
    trail.clear();
    trail.push(sx * U, sy * U, T * 1000);
    sim.queueInput(INPUT_DOWN, BOT_ID, sx, sy, T);
  }

  return {
    /**
     * Bir sabit adımın sonundaki oyun saati `T` için noktayı üretir (sim.step'ten ÖNCE çağrılır).
     * @param {number} dt
     * @param {number} T
     */
    update(dt, T) {
      if (!active) {
        cooldown -= dt;
        if (cooldown <= 0) plan(T);
        return;
      }
      const u = Math.min(1, (T - t0) / dur);
      const iu = 1 - u;
      const x = iu * iu * sx + 2 * iu * u * cx + u * u * ex;
      const y = iu * iu * sy + 2 * iu * u * cy + u * u * ey;
      trail.push(x * U, y * U, T * 1000);
      if (u >= 1) {
        sim.queueInput(INPUT_UP, BOT_ID, x, y, T);
        active = false;
        cooldown = rng.float(0.18, 0.6);
      } else {
        sim.queueInput(INPUT_MOVE, BOT_ID, x, y, T);
      }
    },
    /** Çizici için: pointer izleyicisiyle aynı arayüz. */
    forEachTrail(fn, nowMs) {
      trail.prune(nowMs);
      if (trail.length > 1) fn(trail);
    },
    get strokes() {
      return strokes;
    },
  };
}
