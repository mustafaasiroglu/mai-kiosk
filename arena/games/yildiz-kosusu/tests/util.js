/**
 * Yıldız Koşusu test yardımcıları: ortak oyun sahteleri (PT-05, `arena/tests/helpers/game-fakes.js`) + bu oyunun HUD'u
 * (skor kutusu + alt satır, güç chip'leri, orta duyuru, açılır yazı) ve simülasyon sürücüleri.
 */
import { DEFAULTS } from '../defaults.js';
import { createSim, RUNNING } from '../sim.js';
import { createBot } from '../bot.js';

export * from '../../../tests/helpers/game-fakes.js';

export const STEP = 1 / 120;

/** HUD sahtesi: her parçanın çağrılarını kaydeder. */
export function kosuHud() {
  const calls = { score: [], sub: [], chips: new Map(), chipLog: [], shouts: [], floats: [], destroyed: 0, boxOpts: null };
  const hud = {
    layer: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1920, height: 1080, bottom: 1080 }) },
    scoreBox(o) {
      calls.boxOpts = o;
      return {
        el: {},
        set(v) {
          calls.score.push(v);
        },
        sub(text, o2) {
          calls.sub.push([text, !!o2?.glow]);
        },
        destroy() {
          calls.destroyed++;
        },
      };
    },
    powerChips() {
      return {
        el: {},
        set(id, o) {
          calls.chips.set(id, { ...o });
          calls.chipLog.push(['set', id, o.label, o.icon]);
        },
        remove(id) {
          calls.chips.delete(id);
          calls.chipLog.push(['remove', id]);
        },
        clear() {
          calls.chips.clear();
        },
        destroy() {
          calls.destroyed++;
        },
      };
    },
    shout() {
      return {
        el: {},
        show(text, o) {
          calls.shouts.push({ text, ...(o || {}) });
        },
        hide() {},
        destroy() {
          calls.destroyed++;
        },
      };
    },
    float: (x, y, text, o) => calls.floats.push({ x, y, text, kind: o?.kind }),
    FLOAT_STYLE: {},
  };
  return { hud, calls };
}

/** Simülasyonu bir botla `sec` saniye (ya da bitene dek) koşar. */
export function runWithBot(seed, { sec = 180, config = {}, lookahead = 30, greed = 1, onStep = null } = {}) {
  const cfg = { ...DEFAULTS, ...config };
  const sim = createSim(cfg, seed);
  const bot = createBot(cfg, { lookahead, greed });
  const steps = Math.round(sec * 120);
  for (let i = 0; i < steps && sim.phase === RUNNING; i++) {
    const c = bot.think(sim);
    if (c) sim.command(c);
    sim.step(STEP);
    if (onStep) onStep(sim);
    sim.drainEvents(() => {});
  }
  return sim;
}

/** Simülasyonu komutsuz `sec` saniye ilerletir (olaylar toplanır). */
export function advance(sim, sec, events = null) {
  const steps = Math.round(sec * 120);
  for (let i = 0; i < steps; i++) {
    sim.step(STEP);
    sim.drainEvents((e) => events?.push({ type: e.type, a: e.a, b: e.b, t: e.t, o: e.o }));
  }
}
