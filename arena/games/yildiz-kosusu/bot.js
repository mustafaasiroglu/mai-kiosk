/**
 * Yıldız Koşusu — bot (lobi önizlemesi, spec 03 §11; ayrıca adalet testleri): önündeki `lookahead` (30 m) yolu okur,
 * en güvenli şeride geçer, gerektiğinde zıplar / kayar. DOM'suz ve belirlenimli: her sabit adımdan önce `think(sim)`
 * çağrılır ve en çok bir komut döner (0 = yok). Kare başına ayırma yok (önceden ayrılmış sıra kayıtları).
 */
import { LOW, BEAM, WALL, GAP, MOVER, OBSTACLE } from './world.js';
import { RUNNING, ST_JUMP, ST_FALL, ST_SLIDE, CMD_LEFT, CMD_RIGHT, CMD_UP, CMD_DOWN } from './sim.js';

const MAX_ROWS = 16;

/**
 * @param {Record<string, number>} cfg
 * @param {{ lookahead?: number, greed?: number }} [opts]  `greed` > 0: eşit güvenlikte yıldızlı / güçlü şeridi seçer
 */
export function createBot(cfg, opts = {}) {
  const lookahead = opts.lookahead || cfg.attractLookahead || 30;
  const greed = opts.greed ?? 1;
  const laneSec = cfg.laneChangeMs / 1000;
  const rows = [];
  for (let i = 0; i < MAX_ROWS; i++) rows.push({ z: 0, zEnd: 0, cells: [0, 0, 0], obs: [null, null, null] });
  let nRows = 0;
  const lure = [0, 0, 0];
  let sim = null;
  let dist = 0;
  let pd = 0;

  function addRow(o) {
    let r = null;
    for (let i = 0; i < nRows; i++) if (Math.abs(rows[i].z - o.z) < 1e-6) r = rows[i];
    if (!r) {
      if (nRows === MAX_ROWS) return;
      r = rows[nRows++];
      r.z = o.z;
      r.zEnd = o.z + o.len;
      r.cells[0] = r.cells[1] = r.cells[2] = 0;
      r.obs[0] = r.obs[1] = r.obs[2] = null;
    }
    r.zEnd = Math.max(r.zEnd, o.z + o.len);
    r.cells[o.lane] = o.type;
    r.obs[o.lane] = o;
    if (o.type === MOVER) {
      r.cells[o.lane + 1] = MOVER;
      r.obs[o.lane + 1] = o;
    }
  }

  function scan(ch) {
    if (ch.z0 > dist + lookahead || ch.z0 + cfg.chunkLength + 6 < dist - pd) return;
    for (let i = 0; i < ch.nObs; i++) {
      const o = ch.obs[i];
      if (o.smashed) continue;
      if (o.z + o.len < dist - pd || o.z > dist + lookahead) continue;
      addRow(o);
    }
    if (greed > 0) {
      for (let i = 0; i < ch.nStars; i++) {
        const s = ch.stars[i];
        if (!s.taken && s.kind === 0 && s.z > dist && s.z < dist + lookahead) lure[s.lane] += 1;
      }
      if (ch.hasPower && !ch.power.taken && ch.power.z > dist && ch.power.z < dist + lookahead) lure[ch.power.lane] += 4;
    }
  }

  /** Şeritteki ilk sıra (oyuncuya dokunmamış ya da şu an örtüşen). */
  function firstIn(lane) {
    for (let i = 0; i < nRows; i++) if (rows[i].cells[lane] && rows[i].zEnd > dist - pd) return rows[i];
    return null;
  }

  const passable = (c) => !c || c === LOW || c === GAP || c === BEAM;

  function laneCost(lane, fromLx, v) {
    let cost = Math.abs(lane - fromLx) * 0.6;
    let seen = 0;
    for (let i = 0; i < nRows && seen < 2; i++) {
      const r = rows[i];
      if (r.zEnd < dist - pd) continue;
      seen++;
      const c = r.cells[lane];
      const tReach = (r.z - pd - dist) / v;
      if (!passable(c)) cost += seen === 1 ? 1000 : 300;
      else if (c) cost += 1;
      // Yanal geçiş bu sıraya yetişmiyorsa o şerit seçilemez
      if (seen === 1 && Math.abs(lane - fromLx) * laneSec > tReach - 0.02 && lane !== Math.round(fromLx)) cost += 2000;
    }
    return cost - (greed > 0 ? Math.min(3, lure[lane] * 0.25) * greed : 0);
  }

  /** Bu z aralığında (oyuncunun hemen önü/yanı) şeritte engel var mı? Şerit değiştirirken yan geçiş için. */
  function laneBusyNow(lane, v) {
    const ahead = v * laneSec + pd + 0.3;
    for (let i = 0; i < nRows; i++) {
      const r = rows[i];
      if (r.zEnd < dist - pd - 0.2 || r.z > dist + ahead) continue;
      const c = r.cells[lane];
      if (c && c !== GAP) return true;
      if (c === GAP && sim.player.y <= 1e-6) return true;
    }
    return false;
  }

  return {
    get lookahead() {
      return lookahead;
    },
    /** @param {ReturnType<typeof import('./sim.js').createSim>} s */
    think(s) {
      if (s.phase !== RUNNING) return 0;
      sim = s;
      dist = s.dist;
      pd = s.box.pd;
      nRows = 0;
      lure[0] = lure[1] = lure[2] = 0;
      s.forEachChunk(scan);
      const p = s.player;
      const v = Math.max(1, s.speed);
      const turbo = s.active(2);

      // ---------- Şerit seçimi ----------
      if (!turbo) {
        let best = p.lane;
        let bestCost = laneCost(p.lane, p.lx, v);
        for (let lane = 0; lane < 3; lane++) {
          if (lane === p.lane) continue;
          const c = laneCost(lane, p.lx, v);
          if (c < bestCost - 0.05) {
            best = lane;
            bestCost = c;
          }
        }
        if (best !== p.lane) {
          const dir = best < p.lane ? -1 : 1;
          if (!laneBusyNow(p.lane + dir, v)) return dir < 0 ? CMD_LEFT : CMD_RIGHT;
        }
      } else if (greed > 0) {
        // Turboda engeller parçalanır: yıldızlı şeride kay
        let best = p.lane;
        for (let lane = 0; lane < 3; lane++) if (lure[lane] > lure[best] + 1) best = lane;
        if (best !== p.lane) return best < p.lane ? CMD_LEFT : CMD_RIGHT;
      }
      if (turbo) return 0;

      // ---------- Eylem: şeritteki ilk engel ----------
      const r = firstIn(p.lane);
      if (!r) return 0;
      const c = r.cells[p.lane];
      const o = r.obs[p.lane];
      const zc = o.z + o.len / 2;
      const airborne = p.state === ST_JUMP || p.state === ST_FALL;
      if (c === LOW || c === GAP) {
        const ideal = (v * cfg.jumpSec) / 2;
        const toCenter = zc - dist;
        if (!airborne && toCenter <= ideal + v / 120) return CMD_UP;
        if (airborne && p.state === ST_JUMP) {
          // Yere inmeden hemen önce tamponlu zıplama (art arda iki zıplama)
          const landIn = cfg.jumpSec - (s.t - p.jumpT0);
          const takeoffIn = (toCenter - ideal) / v;
          if (landIn < 0.12 && takeoffIn < landIn + 0.08 && p.buf !== CMD_UP && toCenter > 0) return CMD_UP;
        }
        if (airborne && p.state === ST_FALL && p.buf !== CMD_UP && toCenter - ideal < v * 0.1) return CMD_UP;
        return 0;
      }
      if (c === BEAM) {
        const d = OBSTACLE[BEAM];
        const endIn = (o.z + o.len + pd - dist) / v;
        const startIn = (o.z - pd - dist) / v;
        if (airborne) {
          // Kirişin üstünden geçemeyecekse hızlı iniş + tamponlu kayma
          if (startIn < 0.25 && p.y < d.y1 + 0.05) {
            if (p.state === ST_JUMP || p.buf !== CMD_DOWN) return CMD_DOWN;
          }
          return 0;
        }
        if (p.state === ST_SLIDE) {
          if (p.slideUntil < s.t + endIn + 0.02 && startIn < 0.3) return CMD_DOWN;
          return 0;
        }
        if (endIn <= cfg.slideSec - 0.1) return CMD_DOWN;
        return 0;
      }
      // Duvar / gezgin blok şeritte: kaçacak yer yoksa (şerit seçimi başarısız) son çare boş şerit
      if (c === WALL || c === MOVER) {
        for (let d = -1; d <= 1; d += 2) {
          const lane = p.lane + d;
          if (lane < 0 || lane > 2) continue;
          if (passable(r.cells[lane]) && !laneBusyNow(lane, v)) return d < 0 ? CMD_LEFT : CMD_RIGHT;
        }
      }
      return 0;
    },
  };
}
