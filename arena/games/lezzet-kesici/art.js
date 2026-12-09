/**
 * Lezzet Kesici — önceden çizilen sprite'lar (spec 02 §6). Parlamalar, bulut, kuyruklu yıldız, kırıntı ve parıltılar
 * bir kez küçük tuvallere çizilir; kare başına gradyan / gölge hesaplanmaz. Ölçek (sanal px → cihaz px) değişince yeniden
 * üretilir. Tüm görseller bu dosyada özgün olarak çizilir; ürün görselleri yalnız platformun `loadProductImage`'ından
 * (Lezzet Lab "Temel" illüstrasyonları) gelir.
 */

const TAU = Math.PI * 2;

/** Platform tasarım tokenları (spec 01 §6: oyun HUD'u ve çizimi platform tokenlarını kullanır). */
export function readTokens(el) {
  const win = el.ownerDocument?.defaultView || globalThis;
  let cs = null;
  try {
    cs = win.getComputedStyle(el);
  } catch {
    cs = null;
  }
  const v = (name, fallback) => (cs && cs.getPropertyValue(name).trim()) || fallback;
  return {
    acc1: v('--acc1', '#22D3EE'),
    acc2: v('--acc2', '#8B5CF6'),
    gold: v('--arena-gold', '#FDB022'),
    red: '#F43F5E',
    font: v('--font-display', '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif'),
  };
}

/**
 * Ürün görseli: yalnız platformun `loadProductImage`'ı (Lezzet Lab "Temel" illüstrasyonları). Lab SVG'lerindeki CSS
 * değişkenlerini platform çözer (PT-01; K-65'teki geçici çözüm kaldırıldı).
 * @param {{ image: string }} product
 * @param {(p: object) => Promise<HTMLImageElement>} loadProductImage
 * @returns {Promise<HTMLImageElement | null>}
 */
export async function loadProductArt(product, loadProductImage) {
  return typeof loadProductImage === 'function' ? loadProductImage(product) : null;
}

/** '#RRGGBB' → [r, g, b]; geçersizse beyaz. */
export function hexRgb(hex) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(String(hex || '').trim());
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [255, 255, 255];
}

export const rgba = (hex, a) => {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
};

/** Algısal parlaklık (0–1). */
export function luminance(hex) {
  const [r, g, b] = hexRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** İki rengin karışımı (k = 0 → a, 1 → b), '#rrggbb'. */
export function mix(a, b, k) {
  const x = hexRgb(a);
  const y = hexRgb(b);
  const c = (i) => Math.round(x[i] + (y[i] - x[i]) * k).toString(16).padStart(2, '0');
  return `#${c(0)}${c(1)}${c(2)}`;
}

/**
 * @typedef {{ canvas: HTMLCanvasElement, w: number, h: number }} Sprite  w/h: sanal px cinsinden çizim boyutu
 */

/**
 * @param {Document} doc
 * @param {{ productColors: string[], tokens: { acc1: string, acc2: string, gold: string, red: string },
 *   productRadius: number, cloudRadius: number, cometRadius: number, U: number }} opts
 */
export function createArt(doc, opts) {
  const U = opts.U;
  const tokens = opts.tokens;
  const colors = opts.productColors;
  /** @type {(HTMLImageElement | null)[]} */
  let images = [];
  let k = 0;
  /** @type {HTMLCanvasElement[]} */
  const canvases = [];

  const sprites = {
    /** @type {(Sprite | null)[]} */ product: [],
    /** @type {Sprite[]} */ glow: [],
    /** @type {Sprite[]} */ crumb: [],
    /** @type {Sprite | null} */ sparkle: null,
    /** @type {Sprite[]} */ bokeh: [],
    /** @type {Sprite | null} */ cloud: null,
    /** @type {Sprite | null} */ cloudRim: null,
    /** @type {Sprite | null} */ bolt: null,
    /** @type {Sprite | null} */ cometHead: null,
    /** @type {Sprite | null} */ cometTail: null,
    /** @type {Sprite | null} */ missGlow: null,
    /** @type {Sprite | null} */ dust: null,
  };

  function canvas(w, h) {
    const c = doc.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w * k));
    c.height = Math.max(1, Math.ceil(h * k));
    canvases.push(c);
    const ctx = c.getContext('2d');
    ctx.setTransform(c.width / w, 0, 0, c.height / h, 0, 0);
    return { c, ctx };
  }

  function release() {
    for (const c of canvases) {
      c.width = 0;
      c.height = 0;
    }
    canvases.length = 0;
  }

  /** Ürün görseli: kare kutuya (2,7 R) en-boy korunarak sığdırılır. */
  function productSprite(i) {
    const img = images[i];
    if (!img) return null;
    const R = opts.productRadius * U;
    const box = R * 2.7;
    const iw = img.naturalWidth || img.width || 200;
    const ih = img.naturalHeight || img.height || 140;
    const s = Math.min(box / iw, box / ih);
    const w = iw * s;
    const h = ih * s;
    const { c, ctx } = canvas(w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return { canvas: c, w, h };
  }

  function radial(size, stops) {
    const { c, ctx } = canvas(size, size);
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [o, col] of stops) g.addColorStop(o, col);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return { canvas: c, w: size, h: size };
  }

  function crumb(color) {
    const size = 32;
    const { c, ctx } = canvas(size, size);
    ctx.fillStyle = mix(color, '#000000', 0.25);
    ctx.beginPath();
    ctx.ellipse(16, 17, 12, 10.5, 0.4, 0, TAU);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(15.5, 15.5, 10.5, 9, 0.4, 0, TAU);
    ctx.fill();
    ctx.fillStyle = rgba('#ffffff', 0.45);
    ctx.beginPath();
    ctx.ellipse(12, 11.5, 3.6, 2.4, -0.5, 0, TAU);
    ctx.fill();
    return { canvas: c, w: size, h: size };
  }

  function sparkle() {
    const size = 64;
    const { c, ctx } = canvas(size, size);
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, rgba(tokens.gold, 0.85));
    g.addColorStop(0.35, rgba(tokens.gold, 0.28));
    g.addColorStop(1, rgba(tokens.gold, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU - Math.PI / 2;
      const r = i % 2 === 0 ? 30 : 5;
      const x = 32 + Math.cos(a) * r;
      const y = 32 + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    return { canvas: c, w: size, h: size };
  }

  /** Bulut gövdesi: daire birleşimi (koyu gri-mor dikey gradyan), alt gölge ve üst ışık. */
  function cloudPath(ctx, R, cx, cy) {
    const puffs = [[-0.58, 0.12, 0.42], [-0.18, -0.22, 0.52], [0.3, -0.14, 0.48], [0.66, 0.14, 0.36], [0.05, 0.2, 0.46]];
    ctx.beginPath();
    for (const [x, y, r] of puffs) {
      ctx.moveTo(cx + (x + r) * R, cy + y * R);
      ctx.arc(cx + x * R, cy + y * R, r * R, 0, TAU);
    }
    // Düzleşen alt kenar
    ctx.moveTo(cx + 0.95 * R, cy + 0.3 * R);
    ctx.ellipse(cx + 0.02 * R, cy + 0.3 * R, 0.93 * R, 0.27 * R, 0, 0, TAU);
  }

  function cloudSprites() {
    const R = opts.cloudRadius * U;
    const w = R * 2.6;
    const h = R * 2.0;
    const cx = w / 2;
    const cy = h / 2;
    // Gövde
    const body = canvas(w, h);
    let ctx = body.ctx;
    const grad = ctx.createLinearGradient(0, cy - R * 0.8, 0, cy + R * 0.6);
    grad.addColorStop(0, '#77708f');
    grad.addColorStop(0.55, '#4a4462');
    grad.addColorStop(1, '#2a2440');
    cloudPath(ctx, R, cx, cy);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.save();
    cloudPath(ctx, R, cx, cy);
    ctx.clip();
    ctx.fillStyle = 'rgba(10, 6, 24, 0.35)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + R * 0.62, R * 1.1, R * 0.32, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.ellipse(cx - R * 0.2, cy - R * 0.5, R * 0.55, R * 0.2, -0.15, 0, TAU);
    ctx.fill();
    ctx.restore();
    // Kızıl kenar (titreyen parlama): dolu siluetin gölgesi, iç kısım silinir
    const rim = canvas(w, h);
    ctx = rim.ctx;
    ctx.shadowColor = rgba(tokens.red, 0.95);
    ctx.shadowBlur = R * 0.28 * k;
    ctx.fillStyle = rgba(tokens.red, 0.9);
    cloudPath(ctx, R * 1.02, cx, cy);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'destination-out';
    cloudPath(ctx, R * 0.97, cx, cy);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    // Şimşek
    const bw = R * 0.62;
    const bh = R * 0.9;
    const bolt = canvas(bw, bh);
    ctx = bolt.ctx;
    const pts = [[0.58, 0], [0.12, 0.55], [0.46, 0.55], [0.3, 1], [0.9, 0.4], [0.55, 0.4], [0.78, 0]];
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * bw, y * bh) : ctx.moveTo(x * bw, y * bh)));
    ctx.closePath();
    ctx.shadowColor = rgba(tokens.gold, 0.9);
    ctx.shadowBlur = R * 0.12 * k;
    ctx.fillStyle = '#FACC15';
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = R * 0.04;
    ctx.strokeStyle = '#FFF7CC';
    ctx.stroke();
    return {
      cloud: { canvas: body.c, w, h },
      cloudRim: { canvas: rim.c, w, h },
      bolt: { canvas: bolt.c, w: bw, h: bh },
    };
  }

  function cometSprites() {
    const R = opts.cometRadius * U;
    // Baş: beyaz-sarı parlama + yıldız
    const size = R * 3.2;
    const head = canvas(size, size);
    let ctx = head.ctx;
    const c = size / 2;
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,250,220,0.95)');
    g.addColorStop(0.42, rgba(tokens.gold, 0.45));
    g.addColorStop(1, rgba(tokens.gold, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU - Math.PI / 2;
      const r = (i % 2 === 0 ? 0.95 : 0.42) * R;
      ctx.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fillStyle = '#FFFDF2';
    ctx.fill();
    ctx.lineWidth = R * 0.08;
    ctx.strokeStyle = '#FDE68A';
    ctx.stroke();
    // Kuyruk: başta geniş, uca doğru incelen ışık
    const L = 0.62 * U;
    const T = R * 1.5;
    const tail = canvas(L, T);
    ctx = tail.ctx;
    const lg = ctx.createLinearGradient(0, 0, L, 0);
    lg.addColorStop(0, 'rgba(255,252,235,0.95)');
    lg.addColorStop(0.25, rgba(tokens.gold, 0.55));
    lg.addColorStop(0.65, rgba(tokens.acc1, 0.16));
    lg.addColorStop(1, rgba(tokens.acc1, 0));
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(0, T * 0.08);
    ctx.quadraticCurveTo(L * 0.3, T * 0.0, L, T / 2);
    ctx.quadraticCurveTo(L * 0.3, T * 1.0, 0, T * 0.92);
    ctx.closePath();
    ctx.fill();
    const core = ctx.createLinearGradient(0, 0, L * 0.6, 0);
    core.addColorStop(0, 'rgba(255,255,255,0.9)');
    core.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.moveTo(0, T * 0.42);
    ctx.quadraticCurveTo(L * 0.3, T * 0.47, L * 0.6, T / 2);
    ctx.quadraticCurveTo(L * 0.3, T * 0.53, 0, T * 0.58);
    ctx.closePath();
    ctx.fill();
    return { cometHead: { canvas: head.c, w: size, h: size }, cometTail: { canvas: tail.c, w: L, h: T } };
  }

  function build() {
    release();
    sprites.product = colors.map((_, i) => productSprite(i));
    const R = opts.productRadius * U;
    // Koyu ürünlerin (çikolata) parlaması koyu zeminde görünmez: rengi sıcak bir açık tona karıştırılır.
    sprites.glow = colors.map((col) => {
      const c = luminance(col) < 0.42 ? mix(col, '#ffd9a0', 0.55) : col;
      return radial(R * 2.9, [[0, rgba(c, 0.62)], [0.45, rgba(c, 0.22)], [1, rgba(c, 0)]]);
    });
    sprites.crumb = colors.map((col) => crumb(col));
    sprites.sparkle = sparkle();
    sprites.bokeh = [tokens.acc1, tokens.acc2, '#ffffff'].map((col) => radial(128, [[0, rgba(col, 0.9)], [0.35, rgba(col, 0.35)], [1, rgba(col, 0)]]));
    Object.assign(sprites, cloudSprites(), cometSprites());
    sprites.missGlow = radial(R * 2.4, [[0, rgba(tokens.red, 0.75)], [0.5, rgba(tokens.red, 0.25)], [1, rgba(tokens.red, 0)]]);
    sprites.dust = crumb('#8c86a6');
  }

  return {
    sprites,
    /** Ölçeği ayarlar (cihaz px / sanal px); değiştiyse sprite'lar yeniden çizilir. */
    setScale(scale) {
      const next = Math.max(0.05, scale);
      if (k > 0 && Math.abs(next - k) / k < 0.02) return false;
      k = next;
      build();
      return true;
    },
    /** Ürün görselleri yüklenince (sırası props.products ile aynı). */
    setImages(list) {
      images = list.slice();
      if (k > 0) sprites.product = images.map((_, i) => productSprite(i));
    },
    get ready() {
      return sprites.product.some(Boolean);
    },
    destroy() {
      release();
      images = [];
      sprites.product = [];
    },
  };
}
