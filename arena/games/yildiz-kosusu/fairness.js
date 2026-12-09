/**
 * Yıldız Koşusu — adalet kuralları (spec 03 §4) için saf denetimler. Üretici her parçayı yerleştirmeden önce bununla
 * doğrular (ihlal eden desen seçilmez); testler 10.000 parçalık simülasyonda aynı denetimi bağımsız olarak koşar.
 *
 * 1. Her engel sırası en az bir geçilebilir seçenek bırakır (boş şerit ya da zıplanabilir / kayılabilir engel).
 * 2. Ardışık iki sıra arası (önceki sıranın sonundan sonrakinin başına) ≥ nominal hız × 0,55 sn — parça sınırında da.
 * 3. Yıldız dizileri kaçınılmaz bir engele götürmez: yerdeki yıldız, aynı şeritteki engelden en az hız × 0,45 sn önce
 *    biter (şerit değiştirme payı) ve engelin / boşluğun içinde ya da hemen arkasında durmaz; engel üstündeki yıldız yayı
 *    zıplama yayının ta kendisidir ve o yayla atlayan oyuncu engeli temiz geçer, başka engele çarpmaz; kiriş altındaki
 *    yıldızlar kayan kürenin hizasındadır.
 * 4. Güç öğesinin şeridinde, önündeki 10 m içinde (ve öğenin altında) engel yoktur.
 * Ayrıca: engel türü ilk çıktığı andan önce gelmez (spec 03 §4 tablosu), yıldız sayısı seviye sınırını aşmaz (K-84).
 */
import {
  LOW, BEAM, WALL, GAP, MOVER, OBSTACLE, STAR_Y, UNDER_Y, GAP_EDGE, ARC_STARS,
  speedAtDistance, nominalTime, unlockSec, starCap, playerBox, playerSpan, jumpY,
} from './world.js';

/** Bir sıranın şerit seçenekleri: 'run' (boş), 'jump', 'slide' ya da null (geçilemez). */
export function rowOptions(cells) {
  const out = [null, null, null];
  for (let lane = 0; lane < 3; lane++) {
    const c = cells[lane];
    if (!c) out[lane] = 'run';
    else if (c === LOW || c === GAP) out[lane] = 'jump';
    else if (c === BEAM) out[lane] = 'slide';
    else out[lane] = null; // duvar, gezgin blok
  }
  return out;
}

/** Kural 1: sırada en az bir geçilebilir seçenek var mı? */
export function rowPassable(cells) {
  return rowOptions(cells).some((o) => o !== null);
}

/** Parçanın sıraları (z'ye göre): { z, zEnd, cells[3] } — gezgin blok iki şeridi de kapatır. */
export function chunkRows(chunk) {
  const rows = [];
  for (let i = 0; i < chunk.nObs; i++) {
    const o = chunk.obs[i];
    let r = rows.find((x) => Math.abs(x.z - o.z) < 1e-6);
    if (!r) {
      r = { z: o.z, zEnd: o.z, cells: [0, 0, 0] };
      rows.push(r);
    }
    r.zEnd = Math.max(r.zEnd, o.z + o.len);
    r.cells[o.lane] = o.type;
    if (o.type === MOVER) r.cells[o.lane + 1] = MOVER;
  }
  rows.sort((a, b) => a.z - b.z);
  return rows;
}

/** Engel o şeridi (yanal) kapatıyor mu? Gezgin blok iki şeridi kapatır. */
function inLane(o, lane) {
  return o.lane === lane || (o.type === MOVER && o.lane + 1 === lane);
}

/**
 * Bir zıplama yayını (kalkış `zt`, hız `v`) şeritteki engellere karşı dener: hedef engeli temiz geçmeli, başka engele
 * çarpmamalı, kalkış noktası boşlukta olmamalı. `target` null ise yalnız "başka engele çarpmama" denetlenir.
 */
export function jumpClears(zt, v, lane, obstacles, target, cfg) {
  const box = playerBox(cfg);
  const pd = box.pd;
  const span = v * cfg.jumpSec;
  const ps = { y0: 0, y1: 0 };
  for (const o of obstacles) {
    if (!inLane(o, lane)) continue;
    if (o.type === GAP) {
      // Kalkış ve iniş katı zeminde; merkez deliğin içindeyken havada
      const g0 = o.z + GAP_EDGE;
      const g1 = o.z + o.len - GAP_EDGE;
      if (zt > g0 && zt < g1) return false;
      if (zt + span > g0 && zt + span < g1) return false;
      if (o === target && !(zt <= g0 && zt + span >= g1)) return false;
      continue;
    }
    const d = OBSTACLE[o.type];
    // Oyuncu hitbox'ının engelle z örtüşmesi boyunca alt nokta engelin üstünde mi (ya da tamamen altında mı)?
    const steps = 48;
    const z0 = o.z - pd;
    const z1 = o.z + o.len + pd;
    for (let k = 0; k <= steps; k++) {
      const zp = z0 + ((z1 - z0) * k) / steps;
      const tau = (zp - zt) / span;
      // Yalnız kalkış ile iniş arası (yayın dışındaki engeller kural 2'nin konusu)
      if (tau < 0 || tau > 1) continue;
      playerSpan(box, jumpY(tau, cfg), false, ps);
      if (ps.y0 < d.y1 && ps.y1 > d.y0) return false;
    }
  }
  return true;
}

/**
 * Parçayı doğrular. `prev` (isteğe bağlı) önceki parçanın kuyruk bilgisidir: { rowEnd, rowSpeedZ, obs: [...] }.
 * Sorun listesi döner (boşsa adil).
 * @param {any} chunk
 * @param {{ rowEnd: number, obs: any[] } | null} prev
 * @param {Record<string, number>} cfg
 * @returns {string[]}
 */
export function validateChunk(chunk, prev, cfg) {
  const problems = [];
  const rows = chunkRows(chunk);
  const id = `${chunk.patternId}${chunk.mirrored ? '~' : ''}@${chunk.index}`;
  const obstacles = [];
  for (let i = 0; i < chunk.nObs; i++) obstacles.push(chunk.obs[i]);
  const near = prev ? prev.obs.concat(obstacles) : obstacles;

  // Kural 1 + tür açılış zamanı
  for (const r of rows) {
    if (!rowPassable(r.cells)) problems.push(`${id}: z=${r.z.toFixed(1)} sırası geçilemez (${r.cells.join(',')})`);
    for (const c of r.cells) if (c && nominalTime(r.z, cfg) + 1e-9 < unlockSec(c, cfg)) problems.push(`${id}: tür ${c} ${nominalTime(r.z, cfg).toFixed(1)} sn'de, açılışı ${unlockSec(c, cfg)} sn`);
  }
  // Kural 2 (parça içi ve parça sınırı)
  let lastEnd = prev && Number.isFinite(prev.rowEnd) ? prev.rowEnd : -Infinity;
  for (const r of rows) {
    const need = speedAtDistance(r.z, cfg) * cfg.rowGapSec;
    if (r.z - lastEnd < need - 1e-6) problems.push(`${id}: z=${r.z.toFixed(1)} sırası öncekine ${(r.z - lastEnd).toFixed(2)} m (gereken ${need.toFixed(2)} m)`);
    lastEnd = r.zEnd;
  }
  // Kural 3 — yıldızlar
  const level = chunk.level;
  if (chunk.nStars > starCap(level, cfg)) problems.push(`${id}: ${chunk.nStars} yıldız > seviye ${level} sınırı ${starCap(level, cfg)}`);
  for (let i = 0; i < chunk.nStars; i++) {
    const s = chunk.stars[i];
    const v = speedAtDistance(s.z, cfg);
    if (s.kind === 0) {
      if (Math.abs(s.y - STAR_Y) > 1e-6) problems.push(`${id}: yer yıldızı yüksekliği ${s.y}`);
      for (const o of near) {
        if (!inLane(o, s.lane)) continue;
        const before = v * cfg.starClearSec;
        if (s.z > o.z - before && s.z < o.z + o.len + 0.6) problems.push(`${id}: şerit ${s.lane} z=${s.z.toFixed(1)} yıldızı engele (${o.type} @${o.z.toFixed(1)}) götürüyor`);
      }
    } else if (s.kind === 1) {
      // Yay: hedef engelin yayına ait mi? (generator `s.ref` = engel)
      const o = s.ref;
      if (!o || !(o.type === LOW || o.type === GAP) || o.lane !== s.lane) {
        problems.push(`${id}: yay yıldızı zıplanabilir bir engelin üstünde değil`);
        continue;
      }
      const zc = o.z + o.len / 2;
      const vo = speedAtDistance(zc, cfg);
      const zt = zc - (vo * cfg.jumpSec) / 2;
      const tau = (s.z - zt) / (vo * cfg.jumpSec);
      const curve = STAR_Y + jumpY(tau, cfg);
      if (!(tau > 0 && tau < 1) || Math.abs(curve - s.y) > 0.05) problems.push(`${id}: yay yıldızı zıplama yayıyla örtüşmüyor (τ=${tau.toFixed(2)}, y=${s.y.toFixed(2)} ≠ ${curve.toFixed(2)})`);
      if (!jumpClears(zt, vo, s.lane, near, o, cfg)) problems.push(`${id}: şerit ${s.lane} yay zıplaması engeli temiz geçmiyor ya da başka engele çarpıyor`);
    } else if (s.kind === 2) {
      const o = s.ref;
      if (!o || o.type !== BEAM || o.lane !== s.lane) {
        problems.push(`${id}: kayma yıldızı kirişin altında değil`);
        continue;
      }
      if (Math.abs(s.y - UNDER_Y) > 1e-6 || Math.abs(s.z - (o.z + o.len / 2)) > 2) problems.push(`${id}: kayma yıldızı kiriş hizasında değil`);
      for (const q of near) {
        if (q === o || !inLane(q, s.lane)) continue;
        if (s.z > q.z - v * cfg.starClearSec && s.z < q.z + q.len + 0.6) problems.push(`${id}: kayma yıldızı başka engele götürüyor`);
      }
    }
  }
  const arcs = new Map();
  for (let i = 0; i < chunk.nStars; i++) if (chunk.stars[i].kind === 1) arcs.set(chunk.stars[i].ref, (arcs.get(chunk.stars[i].ref) || 0) + 1);
  for (const [, n] of arcs) if (n !== ARC_STARS) problems.push(`${id}: yay ${n} yıldız (beklenen ${ARC_STARS})`);
  // Kural 4 — güç
  if (chunk.hasPower) {
    const p = chunk.power;
    for (const o of near) {
      if (!inLane(o, p.lane)) continue;
      if (o.z < p.z + cfg.powerClearM && o.z + o.len > p.z - 2) problems.push(`${id}: güç (şerit ${p.lane} z=${p.z.toFixed(1)}) önündeki 10 m'de engel var (${o.type} @${o.z.toFixed(1)})`);
    }
  }
  return problems;
}

/** Bir sonraki parçayı doğrulamak için kuyruk bilgisi (önceki parçanın son sırası ve engelleri). */
export function chunkTail(chunk) {
  const rows = chunkRows(chunk);
  const obs = [];
  // Kopya: havuzdaki parça nesneleri sonra yeniden kullanılır
  for (let i = 0; i < chunk.nObs; i++) {
    const o = chunk.obs[i];
    obs.push({ type: o.type, lane: o.lane, z: o.z, len: o.len, phase: o.phase });
  }
  return { rowEnd: rows.length ? rows[rows.length - 1].zEnd : -Infinity, obs, z0: chunk.z0 };
}

/** Kaçınılmaz: oyuncunun gerçekten geçemeyeceği engel türleri (duvar, gezgin blok). */
export const BLOCKING = Object.freeze([WALL, MOVER]);
