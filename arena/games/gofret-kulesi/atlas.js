/**
 * Gofret Kulesi — prosedürel doku atlası (Canvas 2D, bir kez çizilir; spec 04 §3). Dosya/indirme yok, desenler özgün.
 * Sütunlar: 0 gofret (ızgara desenli), 1 krema (açık, pürüzsüz), 2 çikolata (koyu, parlak), 3 Yıldız Katı (altın + küçük
 * yıldızlar). Her sütunda üst yüz karosu, yan yüz bandı ve kesik yüz bandı ("iç doku": biraz daha açık) vardır.
 * Desenler bölge payının (gutter) içine devam eder: mipmap / doğrusal filtre komşu bölgeden renk sızdırmaz.
 * Renkler `palette.js → derivePalette` (ürün paleti) ile gelir; burada yalnız açma/koyultma yapılır.
 */
import { mix } from './palette.js';
import { TYPE_WAFER, TYPE_CREAM, TYPE_CHOCOLATE, TYPE_GOLD } from './stack.js';

/** Belirlenimli küçük gürültü (atlas her kurulumda aynı görünür; rastgele dizi tüketmez). */
function hash(i, j) {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function star(ctx, x, y, r, inner = 0.45) {
  ctx.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5;
    const rr = k % 2 === 0 ? r : r * inner;
    if (k === 0) ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    else ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
}

/** Bölgeyi kırp ve (ox, oy) desen başlangıcıyla `draw` çağır. */
function region(ctx, x, y, w, h, draw) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  draw();
  ctx.restore();
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('./slab.js').AtlasLayout} L
 * @param {{ wafer: string, cream: string, chocolate: string, gold: string }} pal
 */
export function drawAtlas(ctx, L, pal) {
  const T = L.tile;
  for (let col = 0; col < L.columns; col++) {
    const x = col * L.pitch;
    const ox = x + L.g; // u = 0
    // Üst yüz karosu (+ paylar)
    region(ctx, x, 0, L.pitch, L.topY + T + L.g, () => TOP[col](ctx, x, 0, L.pitch, L.topY + T + L.g, ox, L.topY, T, pal));
    // Yan yüz bandı ve kesik yüz bandı (+ paylar)
    region(ctx, x, L.sideY - L.g, L.pitch, L.band + 2 * L.g, () => SIDE[col](ctx, x, L.sideY - L.g, L.pitch, L.band + 2 * L.g, ox, L.sideY, T, L.band, pal, false));
    region(ctx, x, L.innerY - L.g, L.pitch, L.band + 2 * L.g, () => SIDE[col](ctx, x, L.innerY - L.g, L.pitch, L.band + 2 * L.g, ox, L.innerY, T, L.band, pal, true));
  }
}

const TOP = {
  /** Gofret: kabartmalı kare ızgara (8 × 8 hücre / birim). */
  [TYPE_WAFER](ctx, x, y, w, h, ox, oy, T, pal) {
    const base = pal.wafer;
    ctx.fillStyle = mix(base, '#000000', 0.22);
    ctx.fillRect(x, y, w, h);
    const n = 8;
    const c = T / n;
    const inset = c * 0.14;
    const i0 = Math.floor((x - ox) / c) - 1;
    const j0 = Math.floor((y - oy) / c) - 1;
    for (let i = i0; i <= i0 + Math.ceil(w / c) + 2; i++) {
      for (let j = j0; j <= j0 + Math.ceil(h / c) + 2; j++) {
        const px = ox + i * c + inset;
        const py = oy + j * c + inset;
        const s = c - 2 * inset;
        ctx.fillStyle = mix(base, '#ffffff', 0.1 + hash(i, j) * 0.05);
        ctx.fillRect(px, py, s, s);
        ctx.fillStyle = mix(base, '#ffffff', 0.32);
        ctx.fillRect(px, py, s, Math.max(1, s * 0.12));
        ctx.fillRect(px, py, Math.max(1, s * 0.12), s);
        ctx.fillStyle = mix(base, '#000000', 0.12);
        ctx.fillRect(px, py + s * 0.88, s, s * 0.12);
        ctx.fillRect(px + s * 0.88, py, s * 0.12, s);
      }
    }
  },
  /** Krema: açık, pürüzsüz; hafif sıvama kıvrımları. */
  [TYPE_CREAM](ctx, x, y, w, h, ox, oy, T, pal) {
    const base = pal.cream;
    ctx.fillStyle = base;
    ctx.fillRect(x, y, w, h);
    ctx.lineCap = 'round';
    for (let k = 0; k < 9; k++) {
      const cx = ox + hash(k, 3) * T;
      const cy = oy + hash(k, 7) * T;
      ctx.strokeStyle = mix(base, '#ffffff', 0.55);
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = T * (0.012 + hash(k, 9) * 0.012);
      ctx.beginPath();
      ctx.arc(cx, cy, T * (0.08 + hash(k, 11) * 0.12), hash(k, 13) * 6.28, hash(k, 13) * 6.28 + 2.4);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = mix(base, '#000000', 0.06);
    for (let k = 0; k < 140; k++) ctx.fillRect(ox + hash(k, 1) * T - T * 0.1, oy + hash(k, 2) * T - T * 0.1, T * 0.006, T * 0.006);
  },
  /** Çikolata: koyu, 4 × 4 tablet dilimleri, parlak çapraz yansıma. */
  [TYPE_CHOCOLATE](ctx, x, y, w, h, ox, oy, T, pal) {
    const base = pal.chocolate;
    ctx.fillStyle = mix(base, '#000000', 0.25);
    ctx.fillRect(x, y, w, h);
    const n = 4;
    const c = T / n;
    const gap = c * 0.06;
    const i0 = Math.floor((x - ox) / c) - 1;
    const j0 = Math.floor((y - oy) / c) - 1;
    for (let i = i0; i <= i0 + Math.ceil(w / c) + 2; i++) {
      for (let j = j0; j <= j0 + Math.ceil(h / c) + 2; j++) {
        const px = ox + i * c + gap;
        const py = oy + j * c + gap;
        const s = c - 2 * gap;
        ctx.fillStyle = base;
        ctx.fillRect(px, py, s, s);
        ctx.fillStyle = mix(base, '#ffffff', 0.18);
        ctx.fillRect(px, py, s, s * 0.08);
        ctx.fillRect(px, py, s * 0.08, s);
      }
    }
    const g = ctx.createLinearGradient(ox, oy, ox + T, oy + T);
    g.addColorStop(0.3, 'rgba(255,255,255,0)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.16)');
    g.addColorStop(0.6, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  },
  /** Yıldız Katı: altın, küçük yıldız deseni (3 × 3, kaydırmalı satırlar). */
  [TYPE_GOLD](ctx, x, y, w, h, ox, oy, T, pal) {
    const base = pal.gold;
    ctx.fillStyle = base;
    ctx.fillRect(x, y, w, h);
    const g = ctx.createRadialGradient(ox + T * 0.35, oy + T * 0.3, T * 0.05, ox + T * 0.5, oy + T * 0.5, T * 0.9);
    g.addColorStop(0, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = mix(base, '#ffffff', 0.62);
    const c = T / 3;
    for (let i = -1; i <= 4; i++) {
      for (let j = -1; j <= 4; j++) star(ctx, ox + (i + 0.5 + (j % 2 ? 0.5 : 0)) * c, oy + (j + 0.5) * c, c * 0.2);
    }
  },
};

const SIDE = {
  /** Gofret yanı: ince gofret yaprakları arasında krema çizgileri, kenarda hücre izleri. */
  [TYPE_WAFER](ctx, x, y, w, h, ox, by, T, B, pal, inner) {
    const base = inner ? mix(pal.wafer, '#ffffff', 0.22) : pal.wafer;
    ctx.fillStyle = base;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = inner ? mix(pal.cream, '#ffffff', 0.1) : pal.cream;
    const line = Math.max(1, B * (inner ? 0.16 : 0.1));
    ctx.fillRect(x, by + B * 0.3, w, line);
    ctx.fillRect(x, by + B * 0.64, w, line);
    ctx.fillStyle = mix(base, '#000000', 0.2);
    const c = T / 8;
    for (let px = ox - c * Math.ceil((ox - x) / c); px < x + w; px += c) ctx.fillRect(px, by, Math.max(1, c * 0.12), B);
    if (inner) {
      ctx.fillStyle = mix(base, '#000000', 0.12);
      for (let k = 0; k < 40; k++) ctx.fillRect(ox + hash(k, 4) * T, by + hash(k, 5) * B, B * 0.08, B * 0.08);
    }
    ctx.fillStyle = mix(base, '#000000', 0.25);
    ctx.fillRect(x, by + B * 0.92, w, B * 0.08 + (h - B));
  },
  /** Krema yanı: açık, üstte parlak çizgi. */
  [TYPE_CREAM](ctx, x, y, w, h, ox, by, T, B, pal, inner) {
    const base = inner ? mix(pal.cream, '#ffffff', 0.25) : pal.cream;
    ctx.fillStyle = base;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = mix(base, '#ffffff', 0.5);
    ctx.fillRect(x, y, w, by - y + B * 0.12);
    ctx.fillStyle = mix(base, '#000000', 0.1);
    ctx.fillRect(x, by + B * 0.88, w, B * 0.12 + (h - B));
    if (inner) {
      ctx.fillStyle = mix(base, '#000000', 0.06);
      for (let k = 0; k < 30; k++) ctx.fillRect(ox + hash(k, 6) * T, by + hash(k, 8) * B, B * 0.07, B * 0.07);
    }
  },
  /** Çikolata yanı: koyu, üstte parlak kenar. */
  [TYPE_CHOCOLATE](ctx, x, y, w, h, ox, by, T, B, pal, inner) {
    const base = inner ? mix(pal.chocolate, '#c08a5c', 0.35) : pal.chocolate;
    ctx.fillStyle = base;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = mix(base, '#ffffff', 0.28);
    ctx.fillRect(x, y, w, by - y + B * 0.12);
    ctx.fillStyle = mix(base, '#000000', 0.3);
    ctx.fillRect(x, by + B * 0.86, w, B * 0.14 + (h - B));
    if (inner) {
      ctx.fillStyle = mix(base, '#000000', 0.2);
      for (let k = 0; k < 36; k++) ctx.fillRect(ox + hash(k, 12) * T, by + hash(k, 14) * B, B * 0.08, B * 0.08);
    }
  },
  /** Yıldız Katı yanı: altın, parlak üst kenar, minik yıldızlar. */
  [TYPE_GOLD](ctx, x, y, w, h, ox, by, T, B, pal, inner) {
    const base = inner ? mix(pal.gold, '#ffffff', 0.25) : pal.gold;
    ctx.fillStyle = base;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = mix(base, '#ffffff', 0.55);
    ctx.fillRect(x, y, w, by - y + B * 0.14);
    ctx.fillStyle = mix(base, '#000000', 0.18);
    ctx.fillRect(x, by + B * 0.86, w, B * 0.14 + (h - B));
    ctx.fillStyle = mix(base, '#ffffff', 0.7);
    const c = T / 6;
    for (let px = ox - c * Math.ceil((ox - x) / c); px < x + w + c; px += c) star(ctx, px + c / 2, by + B * 0.5, B * 0.26);
  },
};
