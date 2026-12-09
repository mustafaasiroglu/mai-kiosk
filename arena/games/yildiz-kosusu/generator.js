/**
 * Yıldız Koşusu — dünya üretici (spec 03 §1, §3–§6). Saf ve tohumla belirlenimli: aynı tohum → aynı yol (oyuncu girdisinden
 * bağımsız; seviye ve engel açılışları nominal mesafeyle, K-81).
 *
 * - Yol 40 m'lik parçalardan oluşur; parça nesneleri (engel / yıldız / güç dizileriyle birlikte) havuzdan gelir ve geri
 *   verilir — üretimden sonra yeni nesne ayrılmaz (spec 03 §1).
 * - İlk dört parça başlangıçtır: 5 sn boş yol + ipucu glifleri (`OPENING`). Sonra seviyeye göre ağırlıklı rastgele desen;
 *   aynı desen art arda gelmez; desen %50 aynalanır; her parça adalet kurallarıyla doğrulanır (`fairness.js`), ihlal eden
 *   aday elenir (tasarım gereği hiç olmaz; testler bunu sayar).
 * - Güç (ürün) 12–18 sn'de bir (nominal zaman): yuva sırası karıştırılmış torbadan, konum desenin güç noktasından ya da
 *   kural 4'e uyan ilk uygun yerden.
 */
import { createRng } from '../../engine/rng.js';
import {
  LOW, GAP, MOVER, OBSTACLE, STAR_Y, UNDER_Y, ARC_STARS, UNDER_STARS, UNDER_STEP,
  nominalTime, nominalDistance, speedAtDistance, levelAt, unlockSec, jumpY,
} from './world.js';
import { PATTERNS, OPENING, CELL, mirrorRow } from './patterns.js';
import { validateChunk, chunkTail } from './fairness.js';

export const MAX_OBS = 9;
export const MAX_STARS = 16;
export const MAX_HINTS = 2;

/** Havuzlanan parça nesnesi (tüm alt nesneler önceden ayrılır). */
export function createChunk() {
  const obs = [];
  for (let i = 0; i < MAX_OBS; i++) obs.push({ type: 0, lane: 0, z: 0, len: 0, phase: 0, row: 0, smashed: false, smashT: 0, crossed: false, id: 0 });
  const stars = [];
  for (let i = 0; i < MAX_STARS; i++) stars.push({ lane: 0, z: 0, y: 0, kind: 0, ref: null, taken: false, takenT: 0, by: 0, id: 0 });
  const hints = [];
  for (let i = 0; i < MAX_HINTS; i++) hints.push({ id: 0, z: 0 });
  return {
    index: -1,
    z0: 0,
    level: 1,
    patternId: '',
    mirrored: false,
    obs,
    nObs: 0,
    stars,
    nStars: 0,
    power: { slot: -1, lane: 0, z: 0, taken: false, takenT: 0, id: 0 },
    hasPower: false,
    hints,
    nHints: 0,
  };
}

/** Parçayı boşaltır (havuza dönerken). */
export function clearChunk(c) {
  c.index = -1;
  c.nObs = 0;
  c.nStars = 0;
  c.hasPower = false;
  c.nHints = 0;
  c.patternId = '';
  for (let i = 0; i < MAX_STARS; i++) c.stars[i].ref = null;
}

function addObstacle(c, type, lane, z, len, rowIndex, phase, ids) {
  if (c.nObs >= MAX_OBS) return null;
  const o = c.obs[c.nObs++];
  o.type = type;
  o.lane = lane;
  o.z = z;
  o.len = len;
  o.row = rowIndex;
  o.phase = phase;
  o.smashed = false;
  o.smashT = 0;
  o.crossed = false;
  o.id = ++ids.n;
  return o;
}

function addStar(c, lane, z, y, kind, ref, ids) {
  if (c.nStars >= MAX_STARS) return null;
  const s = c.stars[c.nStars++];
  s.lane = lane;
  s.z = z;
  s.y = y;
  s.kind = kind;
  s.ref = ref;
  s.taken = false;
  s.takenT = 0;
  s.by = 0;
  s.id = ++ids.n;
  return s;
}

function copyStar(dst, src) {
  dst.lane = src.lane;
  dst.z = src.z;
  dst.y = src.y;
  dst.kind = src.kind;
  dst.ref = src.ref;
  dst.taken = src.taken;
  dst.takenT = src.takenT;
  dst.by = src.by;
  dst.id = src.id;
}

function findObstacle(c, rowIndex, lane) {
  for (let i = 0; i < c.nObs; i++) {
    const o = c.obs[i];
    if (o.row === rowIndex && (o.lane === lane || (o.type === MOVER && o.lane + 1 === lane))) return o;
  }
  return null;
}

/**
 * Deseni parçaya yerleştirir (aynalı ya da değil). Yay yıldızları engelin nominal hızındaki zıplama yayına oturur.
 * @param {ReturnType<typeof createChunk>} c
 * @param {{ rows: any[], stars: any[], hints?: any[] }} pat
 * @param {boolean} mirrored
 * @param {Record<string, number>} cfg
 * @param {{ float: (a?: number, b?: number) => number }} rng  gezgin blok evresi
 * @param {{ n: number }} [ids]  nesne kimliği sayacı (üretici başına)
 */
export function instantiate(c, pat, mirrored, cfg, rng, ids = { n: 0 }) {
  const z0 = c.z0;
  c.nObs = 0;
  c.nStars = 0;
  c.nHints = 0;
  c.hasPower = false;
  for (let r = 0; r < pat.rows.length; r++) {
    const row = pat.rows[r];
    const cells = mirrored ? mirrorRow(row.o) : row.o;
    for (let lane = 0; lane < 3; lane++) {
      const type = CELL[cells[lane]] || 0;
      if (!type) continue;
      if (type === MOVER) {
        if (lane > 0 && CELL[cells[lane - 1]] === MOVER) continue; // ikinci 'M' aynı blok
        addObstacle(c, MOVER, lane, z0 + row.z, OBSTACLE[MOVER].len, r, rng.float(0, Math.PI * 2), ids);
      } else {
        addObstacle(c, type, lane, z0 + row.z, type === GAP ? row.gap : OBSTACLE[type].len, r, 0, ids);
      }
    }
  }
  for (const s of pat.stars) {
    const lane = mirrored ? 2 - s.lane : s.lane;
    if (s.kind === 'line') {
      for (let k = 0; k < s.n; k++) addStar(c, lane, z0 + s.z + k * s.step, STAR_Y, 0, null, ids);
    } else if (s.kind === 'arc') {
      const o = findObstacle(c, s.row, lane);
      if (!o || (o.type !== LOW && o.type !== GAP)) continue;
      const zc = o.z + o.len / 2;
      const v = speedAtDistance(zc, cfg);
      const span = v * cfg.jumpSec;
      const zt = zc - span / 2;
      for (let k = 0; k < ARC_STARS; k++) {
        const tau = (k + 0.5) / ARC_STARS;
        addStar(c, lane, zt + tau * span, STAR_Y + jumpY(tau, cfg), 1, o, ids);
      }
    } else if (s.kind === 'under') {
      const o = findObstacle(c, s.row, lane);
      if (!o) continue;
      const zc = o.z + o.len / 2;
      for (let k = 0; k < UNDER_STARS; k++) addStar(c, lane, zc + (k - (UNDER_STARS - 1) / 2) * UNDER_STEP, UNDER_Y, 2, o, ids);
    }
  }
  if (pat.hints) {
    for (const [id, z] of pat.hints) {
      if (c.nHints >= MAX_HINTS) break;
      const h = c.hints[c.nHints++];
      h.id = id;
      h.z = z0 + z;
    }
  }
}

/** Kural 4: güç (şerit, z) noktası uygun mu? Önündeki `powerClearM` içinde ve altında o şeritte engel yok. */
export function powerSpotOk(c, lane, z, cfg, prevObs) {
  const check = (o) => {
    const covers = o.lane === lane || (o.type === MOVER && o.lane + 1 === lane);
    return !(covers && o.z < z + cfg.powerClearM && o.z + o.len > z - 2);
  };
  for (let i = 0; i < c.nObs; i++) if (!check(c.obs[i])) return false;
  if (prevObs) for (const o of prevObs) if (!check(o)) return false;
  return true;
}

function placePower(c, lane, z, slot, ids) {
  c.hasPower = true;
  const p = c.power;
  p.slot = slot;
  p.lane = lane;
  p.z = z;
  p.taken = false;
  p.takenT = 0;
  p.id = ++ids.n;
  // Gücün üstüne denk gelen yer yıldızları kalkar (okunabilirlik); sıra korunur
  let w = 0;
  for (let i = 0; i < c.nStars; i++) {
    const s = c.stars[i];
    if (s.kind === 0 && s.lane === lane && Math.abs(s.z - z) < 1.6) continue;
    if (w !== i) copyStar(c.stars[w], s);
    w++;
  }
  for (let i = w; i < c.nStars; i++) c.stars[i].ref = null;
  c.nStars = w;
}

/**
 * @param {Record<string, number>} cfg
 * @param {unknown} seed
 * @param {{ patterns?: readonly any[], opening?: readonly any[] }} [opts]  testler için desen listesi
 */
export function createGenerator(cfg, seed, opts = {}) {
  const patterns = opts.patterns || PATTERNS;
  const opening = opts.opening === undefined ? OPENING : opts.opening;
  const root = createRng(seed);
  const pick = root.fork('desen');
  const powerRng = root.fork('guc');
  const L = cfg.chunkLength;
  let index = 0;
  let lastId = '';
  /** @type {ReturnType<typeof chunkTail> | null} */
  let tail = null;
  let bag = [];
  let lastPowerT = 0;
  let powerDueT = powerRng.float(cfg.powerMinSec, cfg.powerMaxSec);
  const stats = { chunks: 0, rejected: 0, fallbacks: 0, used: new Map(), problems: [] };
  const candidates = [];
  const ids = { n: 0 };

  function nextSlot() {
    if (!bag.length) bag = powerRng.shuffle([0, 1, 2, 3]);
    return bag.pop();
  }

  function eligible(p, level, z0) {
    if (!p.levels.includes(level) || p.id === lastId) return false;
    for (const row of p.rows) {
      const t = nominalTime(z0 + row.z, cfg);
      for (const ch of row.o) {
        const type = CELL[ch];
        if (type && t + 1e-9 < unlockSec(type, cfg)) return false;
      }
    }
    return true;
  }

  /**
   * Zamanı gelen gücü bu parçaya yerleştirir: 12–18 sn penceresinde (önceki güçten nominal zamanla), kural 4'e uyan ve
   * zamanı gelen ana en yakın yere. Pencerenin son parçasıysa pencerede uygun ilk yer kabul edilir (pencere kaçmasın).
   */
  function maybePower(c, pat, mirrored) {
    const zFrom = nominalDistance(lastPowerT + cfg.powerMinSec, cfg);
    const zTo = nominalDistance(lastPowerT + cfg.powerMaxSec, cfg);
    const zDue = nominalDistance(powerDueT, cfg);
    if (c.z0 + 30 < zFrom) return;
    const late = c.z0 + 2 > zTo;
    // Sonraki parçada pencereden 22 m'den az kalacaksa bu parça son şanstır (orada uygun yer olmayabilir)
    const lastChance = late || c.z0 + L + 22 > zTo;
    if (!lastChance && c.z0 + L <= zDue) return;
    const lo = late ? -Infinity : lastChance ? zFrom : Math.max(zFrom, zDue - L);
    const hi = late ? Infinity : zTo;
    const ok = (lane, z) => z >= c.z0 + 2 && z <= c.z0 + 30 && z >= lo && z <= hi && powerSpotOk(c, lane, z, cfg, tail && tail.obs);
    let best = null;
    const consider = (lane, z) => {
      if (ok(lane, z) && (!best || Math.abs(z - zDue) < Math.abs(best.z - zDue) - 1e-9)) best = { lane, z };
    };
    const spots = pat && pat.spots ? pat.spots : [];
    for (const s of spots) consider(mirrored ? 2 - s.lane : s.lane, c.z0 + s.z);
    if (!best) {
      for (let z = c.z0 + 2; z <= c.z0 + 30; z += 1) {
        consider(1, z);
        consider(0, z);
        consider(2, z);
      }
    }
    if (!best) return;
    placePower(c, best.lane, best.z, nextSlot(), ids);
    lastPowerT = nominalTime(best.z, cfg);
    powerDueT = lastPowerT + powerRng.float(cfg.powerMinSec, cfg.powerMaxSec);
  }

  return {
    stats,
    /** Sıradaki parçayı doldurur. `c` havuzdan gelen boş parça nesnesi. */
    fill(c) {
      c.index = index;
      c.z0 = index * L;
      c.level = levelAt(nominalTime(c.z0, cfg), cfg);
      c.mirrored = false;
      if (index < opening.length) {
        const pat = opening[index];
        c.patternId = pat.id;
        instantiate(c, pat, false, cfg, pick, ids);
        if (pat.power) placePower(c, pat.power.lane, c.z0 + pat.power.z, pat.power.slot, ids);
        else maybePower(c, null, false);
      } else {
        candidates.length = 0;
        let total = 0;
        for (const p of patterns) {
          if (eligible(p, c.level, c.z0)) {
            candidates.push(p);
            total += p.w;
          }
        }
        let done = false;
        while (candidates.length && !done) {
          let r = pick.float(0, total);
          let k = 0;
          for (; k < candidates.length - 1; k++) {
            r -= candidates[k].w;
            if (r < 0) break;
          }
          const p = candidates[k];
          const mirrored = pick.chance(0.5);
          c.patternId = p.id;
          c.mirrored = mirrored;
          instantiate(c, p, mirrored, cfg, pick, ids);
          // Önce desen (güçsüz) doğrulanır; reddedilen aday güç zamanlamasını tüketmez
          const problems = validateChunk(c, tail, cfg);
          if (!problems.length) {
            done = true;
            lastId = p.id;
            stats.used.set(p.id, (stats.used.get(p.id) || 0) + 1);
            maybePower(c, p, mirrored);
          } else {
            stats.rejected++;
            if (stats.problems.length < 20) stats.problems.push(...problems);
            candidates.splice(k, 1);
            total -= p.w;
          }
        }
        if (!done) {
          // Son çare (tasarım gereği olmaz): engelsiz parça
          stats.fallbacks++;
          c.patternId = 'yedek-bos';
          c.nObs = 0;
          c.nStars = 0;
          c.hasPower = false;
          lastId = '';
        }
      }
      tail = chunkTail(c);
      stats.chunks++;
      index++;
      return c;
    },
    get index() {
      return index;
    },
  };
}
