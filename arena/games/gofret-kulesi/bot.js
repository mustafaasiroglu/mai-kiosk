/**
 * Gofret Kulesi — lobi önizlemesinin botu (spec 04 §6). DOM'suz ve tohumlu: her kayan katman için bir dokunuş anı
 * (oyun saati) planlar. %70 mükemmel, %30 küçük hata (gerçek kesim, katmanı bitirmeyecek kadar küçük); 25–35 kat sonra
 * bilerek ıskalar (katman kuleye ulaşmadan durdurulur). Önizleme bundan sonra kuleyi sıfırlayıp yeni bir bot kurar.
 */
import { DEFAULTS } from './defaults.js';
import { AXIS_X, timeForOffset } from './stack.js';

/**
 * @param {import('../../engine/rng.js').Rng} rng
 * @param {Partial<typeof DEFAULTS>} [config]
 */
export function createKuleBot(rng, config) {
  const cfg = { ...DEFAULTS, ...(config || {}) };
  const missAt = rng.int(cfg.attractMissMin, cfg.attractMissMax);
  const tol = cfg.perfectTolerance;
  let planned = 0;
  let plannedPerfect = 0;

  return {
    /** Bu bot kaç kat dizdikten sonra ıskalayacak (25–35). */
    missAt,
    /**
     * Kayan katman için dokunuş anı (oyun saati). Aynı katman için bir kez çağrılır.
     * @param {ReturnType<typeof import('./stack.js').createStack>} stack
     * @returns {{ t: number, intent: 'perfect' | 'error' | 'miss' }}
     */
    plan(stack) {
      const size = stack.axis === AXIS_X ? stack.topSx : stack.topSz;
      const R = stack.range;
      let offset;
      let intent;
      let pass = 0;
      if (stack.floors >= missAt) {
        // Bilerek ıskala: katman kuleye ulaşmadan (taşan uçta) durdurulur
        intent = 'miss';
        offset = -stack.side * Math.min(R, size + 0.06 + rng.float(0, 0.12));
      } else if (rng.chance(cfg.attractPerfectChance)) {
        intent = 'perfect';
        plannedPerfect++;
        offset = rng.float(-0.6, 0.6) * tol;
        if (rng.chance(0.2)) pass = 1; // ara sıra dönüş geçişinde
      } else {
        // Küçük hata: toleransın üstünde ama katman küçüldükçe hata da küçülür (önizleme erken bitmesin)
        intent = 'error';
        const scale = Math.min(1, size / 0.7);
        const mag = Math.max(tol * 1.6, rng.float(0.045, 0.11) * scale);
        offset = (rng.chance(0.5) ? 1 : -1) * Math.min(mag, size * 0.35);
      }
      planned++;
      const t = stack.bornAt + timeForOffset(offset, stack.speed, stack.side, R, pass);
      return { t, intent };
    },
    get planned() {
      return planned;
    },
    get plannedPerfect() {
      return plannedPerfect;
    },
  };
}
