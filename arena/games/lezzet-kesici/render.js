/**
 * Lezzet Kesici — Canvas 2D çizici ve efektler (spec 02 §6). Simülasyonu okur, kendi görsel durumunu (yarılar, kırıntılar,
 * parıltılar, flaş, sarsıntı, bantlar) sabit adımla ilerletir; kare başına ayırma yapmaz (havuzlar, önceden ayrılmış
 * diziler, bir kez oluşturulan gradyanlar). Görsel rastgelelik ayrı bir RNG dalıyla üretilir; oyun mantığını etkilemez.
 */
import { createPool } from '../../engine/pool.js';
import { createRng } from '../../engine/rng.js';
import { PRODUCT, CLOUD, COMET } from './sim.js';
import { rgba, mix } from './art.js';

const TAU = Math.PI * 2;
const SUB = 3;
const MAX_TRAIL_POINTS = 256;
const HALF_LIFE = 1.2; // yarılar 1,2 sn'de söner
const SPLAT_LIFE = 1.5; // soluk kırıntı izi 1,5 sn'de kaybolur
const SPLAT_DOTS = 7;
const BIG_TEXT_SEC = 0.95;
const FLASH_SEC = 0.25;
const BOLT_SEC = 0.2;
const TICK_PULSE_SEC = 0.45;

/**
 * @param {import('../../engine/canvas2d.js').CanvasStage} stage
 * @param {object} opts
 * @param {ReturnType<import('./art.js').createArt>} opts.art
 * @param {string[]} opts.productColors
 * @param {{ acc1: string, acc2: string, gold: string, red: string, font: string }} opts.tokens
 * @param {Record<string, number>} opts.cfg
 * @param {string} opts.bladeColor
 * @param {boolean} [opts.perfMode]
 * @param {boolean} [opts.attract] lobi önizlemesi: opak kart arka planı, bant / büyük yazı yok
 * @param {number} [opts.seed]
 */
export function createRenderer(stage, opts) {
  const ctx = stage.ctx;
  const VW = stage.width;
  const VH = stage.height;
  const U = VH;
  const art = opts.art;
  const S = art.sprites;
  const cfg = opts.cfg;
  const tokens = opts.tokens;
  const attract = !!opts.attract;
  const fx = createRng(`${(opts.seed ?? 0) >>> 0}:efekt`);
  let particleScale = opts.perfMode ? 0.5 : 1;
  let glow = !opts.perfMode;
  let kx = 1;
  let ky = 1;
  let ox = 0;
  let oy = 0;
  let time = 0;
  let destroyed = false;
  let ended = false;

  const bladeColor = opts.bladeColor || tokens.acc1;
  const bladeWidth = (attract ? 0.03 : 0.017) * U;
  const bigFont = `800 ${Math.round(0.14 * U)}px ${tokens.font}`;
  const bandFont = `800 ${Math.round(0.115 * U)}px ${tokens.font}`;
  const fallbackFill = opts.productColors.map((c) => c || '#E8B56A');

  // ---------- Efekt havuzları ----------
  const halves = createPool(() => ({ x: 0, y: 0, vx: 0, vy: 0, rot: 0, spin: 0, phi: 0, side: 1, p: 0, life: 0 }), null, { initial: 24, max: 72 });
  const parts = createPool(() => ({ x: 0, y: 0, vx: 0, vy: 0, size: 0, life: 0, max: 1, kind: 0, p: 0, g: 1, tw: 0 }), null, { initial: 120, max: 360 });
  const splats = createPool(() => ({ x: 0, y: 0, p: 0, life: 0, dx: new Float32Array(SPLAT_DOTS), dy: new Float32Array(SPLAT_DOTS), r: new Float32Array(SPLAT_DOTS) }), null, { initial: 12, max: 40 });
  const misses = createPool(() => ({ x: 0, life: 0 }), null, { initial: 4, max: 10 });
  const bokeh = [];
  const bokehCount = attract ? 6 : opts.perfMode ? 8 : 16;
  for (let i = 0; i < bokehCount; i++) {
    bokeh.push({ x: fx.float(0, VW), y: fx.float(0, VH), r: fx.float(0.02, 0.07) * U, vx: fx.float(-6, 6), vy: -fx.float(5, 18), a: fx.float(0.05, 0.14), tw: fx.float(0, TAU), c: i % 3 });
  }

  let flashT = 0;
  let shakeT = 0;
  const shakeDur = Math.max(0.05, cfg.shakeMs / 1000);
  let boltT = 0;
  let boltX = 0;
  let boltY = 0;
  const boltPts = new Float32Array(16);
  let bigT = 0;
  let tickT = 0;
  let goldT = 0;
  let rainA = 0;
  let glitterAcc = 0;
  let sparkAcc = 0;

  // Bir kez oluşturulan gradyanlar (sanal koordinatta; dönüşümden bağımsız)
  const edge = 0.085 * U;
  const gTop = ctx.createLinearGradient(0, 0, 0, edge);
  const gBottom = ctx.createLinearGradient(0, VH, 0, VH - edge);
  const gLeft = ctx.createLinearGradient(0, 0, edge, 0);
  const gRight = ctx.createLinearGradient(VW, 0, VW - edge, 0);
  for (const g of [gTop, gBottom, gLeft, gRight]) {
    g.addColorStop(0, rgba(tokens.gold, 0.6));
    g.addColorStop(0.45, rgba(tokens.gold, 0.18));
    g.addColorStop(1, rgba(tokens.gold, 0));
  }
  const gVignette = ctx.createRadialGradient(VW / 2, VH / 2, VH * 0.42, VW / 2, VH / 2, Math.hypot(VW, VH) * 0.56);
  gVignette.addColorStop(0, rgba(tokens.red, 0));
  gVignette.addColorStop(1, rgba(tokens.red, 0.55));
  const gAccent = ctx.createLinearGradient(0, 0, VW, 0);
  gAccent.addColorStop(0, tokens.acc1);
  gAccent.addColorStop(1, tokens.acc2);
  const gBgLinear = ctx.createLinearGradient(0, 0, VW, VH);
  gBgLinear.addColorStop(0, mix(tokens.acc1, '#0b0b1e', 0.72));
  gBgLinear.addColorStop(1, mix(tokens.acc2, '#0b0b1e', 0.7));
  const gBgRadial = ctx.createRadialGradient(VW / 2, 0, 0, VW / 2, 0, Math.max(VW, VH) * 0.62);
  gBgRadial.addColorStop(0, rgba(tokens.acc1, 0.34));
  gBgRadial.addColorStop(1, rgba(tokens.acc1, 0));

  // Bıçak izi tamponları
  const bx = new Float32Array(MAX_TRAIL_POINTS);
  const by = new Float32Array(MAX_TRAIL_POINTS);
  const nx = new Float32Array(MAX_TRAIL_POINTS);
  const ny = new Float32Array(MAX_TRAIL_POINTS);

  // ---------- Dönüşüm yardımcıları ----------
  function base() {
    ctx.setTransform(kx, 0, 0, ky, ox * kx, oy * ky);
  }
  function place(x, y, rot, s) {
    const c = Math.cos(rot) * s;
    const n = Math.sin(rot) * s;
    ctx.setTransform(kx * c, ky * n, -kx * n, ky * c, (x + ox) * kx, (y + oy) * ky);
  }

  function resize() {
    kx = stage.canvas.width / VW;
    ky = stage.canvas.height / VH;
    art.setScale(Math.max(kx, ky));
  }

  // ---------- Olaylardan efekt ----------
  function spawnPart(kind, x, y, vx, vy, size, life, p, g) {
    const o = parts.acquire();
    if (!o) return;
    o.kind = kind;
    o.x = x;
    o.y = y;
    o.vx = vx;
    o.vy = vy;
    o.size = size;
    o.life = life;
    o.max = life;
    o.p = p;
    o.g = g;
    o.tw = fx.float(0, TAU);
  }

  function onSlice(e) {
    const x = e.x * U;
    const y = e.y * U;
    const nX = -Math.sin(e.a);
    const nY = Math.cos(e.a);
    const tX = Math.cos(e.a);
    const tY = Math.sin(e.a);
    // İki yarı: kesim çizgisi bıçak yönünde, yarılar ona dik ve zıt yönlere savrulur (K-66)
    for (let side = -1; side <= 1; side += 2) {
      const h = halves.acquire();
      if (!h) break;
      const push = (0.28 + fx.float(0, 0.12)) * U;
      h.x = x;
      h.y = y;
      h.vx = e.vx * U * 0.8 + nX * push * side + tX * fx.float(-0.05, 0.05) * U;
      h.vy = e.vy * U * 0.6 + nY * push * side - 0.12 * U;
      h.rot = e.rot;
      h.spin = e.spin + side * fx.float(1.6, 3.2);
      h.phi = e.a - e.rot;
      h.side = side;
      h.p = e.p;
      h.life = HALF_LIFE;
    }
    // 12–16 parçacık: ürün rengi kırıntılar + 3–4 yıldız parıltısı (performans modunda yarısı)
    const total = Math.max(2, Math.round(fx.int(12, 16) * particleScale));
    const stars = Math.max(1, Math.round(fx.int(3, 4) * particleScale));
    for (let i = 0; i < total - stars; i++) {
      const side = fx.chance(0.5) ? 1 : -1;
      const sp = fx.float(0.25, 0.95) * U;
      const along = fx.float(-0.8, 0.8);
      spawnPart(0, x + fx.float(-0.02, 0.02) * U, y + fx.float(-0.02, 0.02) * U,
        (nX * side + tX * along) * sp + e.vx * U * 0.3, (nY * side + tY * along) * sp - 0.15 * U,
        fx.float(0.011, 0.024) * U, fx.float(0.45, 0.9), e.p, 1);
    }
    for (let i = 0; i < stars; i++) {
      const a = fx.float(0, TAU);
      const sp = fx.float(0.08, 0.4) * U;
      spawnPart(1, x, y, Math.cos(a) * sp, Math.sin(a) * sp - 0.1 * U, fx.float(0.03, 0.05) * U, fx.float(0.35, 0.7), 0, 0.25);
    }
    // Soluk kırıntı izi (1,5 sn)
    const s = splats.acquire();
    if (s) {
      s.x = x;
      s.y = y;
      s.p = e.p;
      s.life = SPLAT_LIFE;
      for (let i = 0; i < SPLAT_DOTS; i++) {
        const along = fx.float(-1, 1) * 0.07 * U;
        const off = fx.float(-1, 1) * 0.025 * U;
        s.dx[i] = tX * along + nX * off;
        s.dy[i] = tY * along + nY * off;
        s.r[i] = fx.float(0.008, 0.02) * U;
      }
    }
  }

  function onCloud(e) {
    flashT = FLASH_SEC;
    shakeT = shakeDur;
    boltT = BOLT_SEC;
    boltX = e.x * U;
    boltY = e.y * U;
    for (let i = 0; i < 8; i++) {
      boltPts[i * 2] = fx.float(-0.035, 0.035) * U;
      boltPts[i * 2 + 1] = (i / 7) * 0.32 * U;
    }
    bigT = BIG_TEXT_SEC;
    const n = Math.max(3, Math.round(10 * particleScale));
    for (let i = 0; i < n; i++) {
      const a = fx.float(0, TAU);
      const sp = fx.float(0.15, 0.6) * U;
      spawnPart(2, boltX, boltY, Math.cos(a) * sp, Math.sin(a) * sp, fx.float(0.014, 0.03) * U, fx.float(0.4, 0.8), 0, 0.6);
    }
  }

  function onComet(e) {
    goldT = 0.35;
    const n = Math.max(6, Math.round(22 * particleScale));
    for (let i = 0; i < n; i++) {
      const a = fx.float(0, TAU);
      const sp = fx.float(0.15, 0.75) * U;
      spawnPart(1, e.x * U, e.y * U, Math.cos(a) * sp, Math.sin(a) * sp, fx.float(0.03, 0.06) * U, fx.float(0.5, 1.0), 0, 0.2);
    }
  }

  // ---------- Sabit adım ----------
  let stepDt = 0;
  function stepHalf(h) {
    h.life -= stepDt;
    if (h.life <= 0) {
      halves.release(h);
      return;
    }
    h.vy += cfg.gravity * U * stepDt;
    h.x += h.vx * stepDt;
    h.y += h.vy * stepDt;
    h.rot += h.spin * stepDt;
  }
  function stepPart(o) {
    o.life -= stepDt;
    if (o.life <= 0) {
      parts.release(o);
      return;
    }
    o.vy += cfg.gravity * U * o.g * stepDt;
    o.x += o.vx * stepDt;
    o.y += o.vy * stepDt;
    o.tw += stepDt * 14;
  }
  function stepSplat(s) {
    s.life -= stepDt;
    if (s.life <= 0) splats.release(s);
  }
  function stepMiss(m) {
    m.life -= stepDt;
    if (m.life <= 0) misses.release(m);
  }
  function emitCometSpark(o) {
    if (o.kind !== COMET) return;
    spawnPart(1, o.x * U - Math.sign(o.vx) * fx.float(0.02, 0.12) * U, o.y * U + fx.float(-0.03, 0.03) * U,
      -o.vx * U * fx.float(0.05, 0.2), fx.float(-0.06, 0.06) * U, fx.float(0.02, 0.04) * U, fx.float(0.3, 0.6), 0, 0.05);
  }

  // ---------- Çizim ----------
  let alphaNow = 0;
  function drawObject(o) {
    const x = (o.px + (o.x - o.px) * alphaNow) * U;
    const y = (o.py + (o.y - o.py) * alphaNow) * U;
    if (o.kind === PRODUCT) {
      const g = S.glow[o.p];
      if (g) {
        ctx.globalAlpha = 0.9;
        base();
        ctx.drawImage(g.canvas, x - g.w / 2, y - g.h / 2, g.w, g.h);
      }
      const rot = o.prot + (o.rot - o.prot) * alphaNow;
      const sp = S.product[o.p];
      ctx.globalAlpha = 1;
      if (sp) {
        place(x, y, rot, 1);
        ctx.drawImage(sp.canvas, -sp.w / 2, -sp.h / 2, sp.w, sp.h);
      } else {
        base();
        ctx.fillStyle = fallbackFill[o.p] || '#E8B56A';
        ctx.beginPath();
        ctx.arc(x, y, o.r * U * 0.8, 0, TAU);
        ctx.fill();
      }
    } else if (o.kind === CLOUD) {
      const wob = Math.sin(time * 2.1 + o.phase) * 0.07;
      const flick = Math.abs(Math.sin(time * 21 + o.phase * 3) * Math.sin(time * 6.7 + o.phase));
      if (S.cloudRim) {
        ctx.globalAlpha = 0.3 + 0.55 * flick;
        place(x, y, wob, 1);
        ctx.drawImage(S.cloudRim.canvas, -S.cloudRim.w / 2, -S.cloudRim.h / 2, S.cloudRim.w, S.cloudRim.h);
      }
      if (S.cloud) {
        ctx.globalAlpha = 1;
        place(x, y, wob, 1);
        ctx.drawImage(S.cloud.canvas, -S.cloud.w / 2, -S.cloud.h / 2, S.cloud.w, S.cloud.h);
      }
      if (S.bolt) {
        ctx.globalAlpha = 0.6 + 0.4 * Math.abs(Math.sin(time * 9.3 + o.phase));
        place(x, y + o.r * U * 0.12, wob, 1);
        ctx.drawImage(S.bolt.canvas, -S.bolt.w / 2, -S.bolt.h / 2, S.bolt.w, S.bolt.h);
      }
    } else if (o.kind === COMET) {
      const dirA = Math.atan2(o.y - o.py, o.x - o.px);
      ctx.globalCompositeOperation = 'lighter';
      if (S.cometTail) {
        ctx.globalAlpha = 0.95;
        place(x, y, dirA + Math.PI, 1);
        const t = S.cometTail;
        ctx.drawImage(t.canvas, -o.r * U * 0.2, -t.h / 2, t.w, t.h);
      }
      if (S.cometHead) {
        ctx.globalAlpha = 1;
        const h = S.cometHead;
        place(x, y, time * 2.4, 1 + 0.08 * Math.sin(time * 11));
        ctx.drawImage(h.canvas, -h.w / 2, -h.h / 2, h.w, h.h);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  function drawHalf(h) {
    const sp = S.product[h.p];
    if (!sp) return;
    ctx.globalAlpha = h.life < 0.55 ? h.life / 0.55 : 1;
    const big = Math.max(sp.w, sp.h);
    ctx.save();
    place(h.x, h.y, h.rot + h.phi, 1);
    ctx.beginPath();
    ctx.rect(-big, h.side > 0 ? 0 : -big, big * 2, big);
    ctx.clip();
    place(h.x, h.y, h.rot, 1);
    ctx.drawImage(sp.canvas, -sp.w / 2, -sp.h / 2, sp.w, sp.h);
    ctx.restore();
  }

  function drawCrumb(o) {
    if (o.kind === 1) return;
    const sp = o.kind === 2 ? S.dust : S.crumb[o.p];
    if (!sp) return;
    const k = o.life / o.max;
    ctx.globalAlpha = k < 0.6 ? k / 0.6 : 1;
    const s = o.size;
    ctx.drawImage(sp.canvas, o.x - s / 2, o.y - s / 2, s, s);
  }

  function drawSparkle(o) {
    if (o.kind !== 1 || !S.sparkle) return;
    const k = o.life / o.max;
    ctx.globalAlpha = Math.min(1, k * 1.6);
    const s = o.size * (0.65 + 0.35 * Math.sin(o.tw));
    ctx.drawImage(S.sparkle.canvas, o.x - s / 2, o.y - s / 2, s, s);
  }

  function drawSplat(s) {
    const sp = S.crumb[s.p];
    if (!sp) return;
    ctx.globalAlpha = 0.26 * (s.life / SPLAT_LIFE);
    for (let i = 0; i < SPLAT_DOTS; i++) {
      const r = s.r[i];
      ctx.drawImage(sp.canvas, s.x + s.dx[i] - r, s.y + s.dy[i] - r, r * 2, r * 2);
    }
  }

  function drawMiss(m) {
    const sp = S.missGlow;
    if (!sp) return;
    ctx.globalAlpha = Math.min(1, m.life / 0.7);
    ctx.drawImage(sp.canvas, m.x - sp.w / 2, VH - sp.h / 2, sp.w, sp.h);
  }

  function drawBokeh() {
    for (let i = 0; i < bokeh.length; i++) {
      const b = bokeh[i];
      const sp = S.bokeh[b.c];
      if (!sp) continue;
      ctx.globalAlpha = b.a * (0.6 + 0.4 * Math.sin(time * 0.7 + b.tw));
      ctx.drawImage(sp.canvas, b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
    }
  }

  // Bıçak izi: son 120 ms; uca (kuyruğa) doğru incelen şerit, maskot rengi → beyaz, 'lighter' (spec 02 §6)
  function strip(m, maxW) {
    ctx.beginPath();
    for (let j = 0; j < m; j++) {
      const w = maxW * Math.pow((j + 1) / m, 0.85);
      ctx.lineTo(bx[j] + nx[j] * w, by[j] + ny[j] * w);
    }
    for (let j = m - 1; j >= 0; j--) {
      const w = maxW * Math.pow((j + 1) / m, 0.85);
      ctx.lineTo(bx[j] - nx[j] * w, by[j] - ny[j] * w);
    }
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(bx[m - 1], by[m - 1], maxW, 0, TAU);
    ctx.fill();
  }

  function drawTrail(trail) {
    const n = Math.min(trail.length, Math.floor((MAX_TRAIL_POINTS - 1) / SUB));
    if (n < 2) return;
    const off = trail.length - n;
    let m = 0;
    let len = 0;
    for (let i = 0; i < n - 1; i++) {
      const i0 = i > 0 ? i - 1 : i;
      const i3 = i + 2 < n ? i + 2 : n - 1;
      const x0 = trail.x(off + i0), y0 = trail.y(off + i0);
      const x1 = trail.x(off + i), y1 = trail.y(off + i);
      const x2 = trail.x(off + i + 1), y2 = trail.y(off + i + 1);
      const x3 = trail.x(off + i3), y3 = trail.y(off + i3);
      len += Math.abs(x2 - x1) + Math.abs(y2 - y1);
      for (let s = 0; s < SUB; s++) {
        const t = s / SUB;
        const t2 = t * t;
        const t3 = t2 * t;
        bx[m] = 0.5 * (2 * x1 + (-x0 + x2) * t + (2 * x0 - 5 * x1 + 4 * x2 - x3) * t2 + (-x0 + 3 * x1 - 3 * x2 + x3) * t3);
        by[m] = 0.5 * (2 * y1 + (-y0 + y2) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 + (-y0 + 3 * y1 - 3 * y2 + y3) * t3);
        m++;
      }
    }
    bx[m] = trail.x(off + n - 1);
    by[m] = trail.y(off + n - 1);
    m++;
    if (len < 4) return;
    for (let j = 0; j < m; j++) {
      const a = j > 0 ? j - 1 : j;
      const b = j < m - 1 ? j + 1 : j;
      let dx = bx[b] - bx[a];
      let dy = by[b] - by[a];
      const l = Math.sqrt(dx * dx + dy * dy) || 1;
      dx /= l;
      dy /= l;
      nx[j] = -dy;
      ny[j] = dx;
    }
    base();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = bladeColor;
    ctx.globalAlpha = attract ? 0.75 : 0.9;
    if (glow) {
      ctx.shadowColor = bladeColor;
      ctx.shadowBlur = bladeWidth * 1.4 * kx;
    }
    strip(m, bladeWidth);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = attract ? 0.8 : 0.95;
    strip(m, bladeWidth * 0.42);
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawRainFrame() {
    if (rainA <= 0.01) return;
    base();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = rainA * (0.72 + 0.28 * Math.sin(time * 5.5));
    ctx.fillStyle = gTop;
    ctx.fillRect(0, 0, VW, edge);
    ctx.fillStyle = gBottom;
    ctx.fillRect(0, VH - edge, VW, edge);
    ctx.fillStyle = gLeft;
    ctx.fillRect(0, 0, edge, VH);
    ctx.fillStyle = gRight;
    ctx.fillRect(VW - edge, 0, edge, VH);
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawOverlays(sim) {
    base();
    if (tickT > 0) {
      ctx.globalAlpha = 0.65 * (tickT / TICK_PULSE_SEC);
      ctx.fillStyle = gVignette;
      ctx.fillRect(0, 0, VW, VH);
    }
    if (goldT > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.5 * (goldT / 0.35);
      ctx.fillStyle = gTop;
      ctx.fillRect(0, 0, VW, edge * 1.6);
      ctx.globalCompositeOperation = 'source-over';
    }
    if (flashT > 0) {
      ctx.globalAlpha = 0.42 * (flashT / FLASH_SEC);
      ctx.fillStyle = '#c3c7da';
      ctx.fillRect(0, 0, VW, VH);
    }
    if (boltT > 0) {
      // Şimşek çakması: geniş altın parıltı + beyaz çekirdek
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (let pass = 0; pass < 2; pass++) {
        ctx.globalAlpha = (boltT / BOLT_SEC) * (pass ? 1 : 0.55);
        ctx.strokeStyle = pass ? '#FFFBEA' : tokens.gold;
        ctx.lineWidth = (pass ? 0.007 : 0.022) * U;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) ctx.lineTo(boltX + boltPts[i * 2], boltY - 0.3 * U + boltPts[i * 2 + 1]);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    if (bigT > 0 && !attract) {
      const t = 1 - bigT / BIG_TEXT_SEC;
      const s = 1 + 0.3 * Math.max(0, 1 - t / 0.18);
      ctx.globalAlpha = t > 0.6 ? Math.max(0, 1 - (t - 0.6) / 0.4) : 1;
      ctx.font = bigFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      place(VW / 2, VH * 0.42 - t * 0.05 * U, 0, s);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillText('−5 SN', 0, 0.008 * U);
      ctx.fillStyle = tokens.red;
      ctx.fillText('−5 SN', 0, 0);
    }
    if (!attract && !ended && sim && sim.timeUp) drawTimeUp(sim.endProgress);
  }

  // "SÜRE BİTTİ!" bandı (1,2 sn)
  function drawTimeUp(p) {
    const k = Math.min(1, p / 0.14);
    const ease = 1 - Math.pow(1 - k, 3);
    const h = 0.2 * U * ease;
    base();
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(9, 11, 30, 0.8)';
    ctx.fillRect(0, VH / 2 - h / 2, VW, h);
    ctx.fillStyle = gAccent;
    ctx.fillRect(0, VH / 2 - h / 2, VW, 0.005 * U);
    ctx.fillRect(0, VH / 2 + h / 2 - 0.005 * U, VW, 0.005 * U);
    const pop = p < 0.2 ? 0.86 + 0.14 * Math.sin((p / 0.2) * Math.PI * 0.5) : 1;
    ctx.globalAlpha = ease;
    ctx.font = bandFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    place(VW / 2, VH / 2, 0, pop);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.fillText('SÜRE BİTTİ!', 0, 0.007 * U);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('SÜRE BİTTİ!', 0, 0);
  }

  resize();

  return {
    resize,
    /** Oyun bitti: "SÜRE BİTTİ!" bandı görevini yaptı; platformun "Skorun kaydediliyor…" katmanı temiz sahnenin üstüne gelir. */
    finish() {
      ended = true;
    },
    /** Otomatik performans koruması: parçacıklar ve glow yarıya iner (spec 01 §12). */
    degrade() {
      particleScale = Math.min(particleScale, 0.5);
      glow = false;
    },
    get particleScale() {
      return particleScale;
    },
    get activeParticles() {
      return parts.active;
    },
    onEvent(e) {
      if (destroyed) return;
      switch (e.type) {
        case 'slice': onSlice(e); break;
        case 'cloud': onCloud(e); break;
        case 'comet': onComet(e); break;
        case 'miss': {
          const m = misses.acquire();
          if (m) {
            m.x = e.x * U;
            m.life = 0.7;
          }
          break;
        }
        case 'tick': tickT = TICK_PULSE_SEC; break;
        default: break;
      }
    },
    /** Efektleri bir sabit adım ilerletir. */
    update(dt, sim) {
      if (destroyed) return;
      time += dt;
      stepDt = dt;
      halves.forEachActive(stepHalf);
      parts.forEachActive(stepPart);
      splats.forEachActive(stepSplat);
      misses.forEachActive(stepMiss);
      for (let i = 0; i < bokeh.length; i++) {
        const b = bokeh[i];
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (b.y < -b.r) b.y = VH + b.r;
        if (b.x < -b.r) b.x = VW + b.r;
        else if (b.x > VW + b.r) b.x = -b.r;
      }
      if (flashT > 0) flashT -= dt;
      if (shakeT > 0) shakeT -= dt;
      if (boltT > 0) boltT -= dt;
      if (bigT > 0) bigT -= dt;
      if (tickT > 0) tickT -= dt;
      if (goldT > 0) goldT -= dt;
      const rain = !!(sim && sim.starRain);
      rainA += ((rain ? 1 : 0) - rainA) * Math.min(1, dt * 6);
      if (rain) {
        glitterAcc += dt * 26 * particleScale;
        while (glitterAcc >= 1) {
          glitterAcc -= 1;
          const side = fx.int(0, 3);
          const along = fx.next();
          const x = side === 0 || side === 1 ? along * VW : side === 2 ? fx.float(0, edge) : VW - fx.float(0, edge);
          const y = side === 2 || side === 3 ? along * VH : side === 0 ? fx.float(0, edge) : VH - fx.float(0, edge);
          spawnPart(1, x, y, fx.float(-20, 20), fx.float(-30, 10), fx.float(0.02, 0.04) * U, fx.float(0.5, 0.9), 0, 0);
        }
      }
      if (sim) {
        sparkAcc += dt * 40 * particleScale;
        if (sparkAcc >= 1) {
          sparkAcc -= 1;
          sim.forEachObject(emitCometSpark);
        }
      }
    },
    /**
     * Bir kare çizer.
     * @param {any} sim
     * @param {number} alpha interpolasyon (0…1)
     * @param {number} nowMs iz budama saati (izlerin zaman tabanıyla aynı)
     * @param {{ forEachTrail(fn: (t: any) => void, nowMs?: number): void } | null} trails
     */
    draw(sim, alpha, nowMs, trails) {
      if (destroyed) return;
      if (stage.canvas.width / VW !== kx || stage.canvas.height / VH !== ky) resize();
      if (shakeT > 0) {
        const k = shakeT / shakeDur;
        ox = fx.float(-1, 1) * 0.013 * U * k;
        oy = fx.float(-1, 1) * 0.01 * U * k;
      } else {
        ox = 0;
        oy = 0;
      }
      ctx.setTransform(kx, 0, 0, ky, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      if (attract) {
        ctx.fillStyle = gBgLinear;
        ctx.fillRect(0, 0, VW, VH);
        ctx.fillStyle = gBgRadial;
        ctx.fillRect(0, 0, VW, VH);
      } else {
        ctx.clearRect(0, 0, VW, VH);
      }
      base();
      drawBokeh();
      splats.forEachActive(drawSplat);
      if (sim) {
        alphaNow = alpha;
        sim.forEachObject(drawObject);
      }
      halves.forEachActive(drawHalf);
      base();
      parts.forEachActive(drawCrumb);
      ctx.globalCompositeOperation = 'lighter';
      parts.forEachActive(drawSparkle);
      ctx.globalCompositeOperation = 'source-over';
      misses.forEachActive(drawMiss);
      drawRainFrame();
      if (trails) trails.forEachTrail(drawTrail, nowMs);
      drawOverlays(sim);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.setTransform(kx, 0, 0, ky, 0, 0);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      halves.releaseAll();
      parts.releaseAll();
      splats.releaseAll();
      misses.releaseAll();
      bokeh.length = 0;
    },
  };
}
