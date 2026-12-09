/**
 * Yıldız Koşusu — renkler (DOM'suz yardımcılar + token okuma). Yeni renk uydurulmaz (spec 00 §1): Arena vurgusu
 * (`--acc1`, `--acc2`, `--arena-gold`), kioskun `--ai` gradyan durakları (#4f8cff · #8b5cf6 · #ec4899 · #ff9a3c), Arena oyun
 * ekranı zemini (#0b1230 · #170c2c), kiosk zemini (#05050d), platform HUD kırmızısı (#F43F5E), roket maskotunun turuncusu
 * (#FB923C), maskot ve ürün renkleri (config).
 * Engel dili (spec 03 §4): alçak engel turuncu kristal, kiriş macenta neon, duvar kırmızı, boşluk kenarı altın kıvılcım,
 * gezgin blok turuncu küp (şekil ve ok desenleriyle ayrışır).
 */

export function hexRgb(hex, fallback = [255, 255, 255]) {
  const s = String(hex || '').trim();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (!m) return fallback.slice();
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbHex([r, g, b]) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** İki rengin karışımı (sRGB). */
export function mix(a, b, k) {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return rgbHex([x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k]);
}

/** Algısal parlaklık (0–1). */
export function luminance(hex) {
  const [r, g, b] = hexRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export const KIOSK = Object.freeze({
  aiBlue: '#4f8cff',
  aiPurple: '#8b5cf6',
  aiPink: '#ec4899',
  aiOrange: '#ff9a3c',
  arenaNight: '#0b1230',
  arenaDusk: '#170c2c',
  ground: '#05050d',
  danger: '#F43F5E',
  rocket: '#FB923C',
  white: '#ffffff',
});

/** CSS tokenları (Arena ekranında `--acc1/--acc2` Arena vurgusudur). Okunamazsa Arena varsayılanları. */
export function readTokens(el) {
  const win = el?.ownerDocument?.defaultView || globalThis;
  let cs = null;
  try {
    cs = el && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(el) : null;
  } catch {
    cs = null;
  }
  const v = (name, fallback) => {
    const raw = cs && typeof cs.getPropertyValue === 'function' ? String(cs.getPropertyValue(name) || '').trim() : '';
    return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw) ? raw : fallback;
  };
  return { acc1: v('--acc1', '#22D3EE'), acc2: v('--acc2', '#8B5CF6'), gold: v('--arena-gold', '#FDB022') };
}

/** Koyu ürün renginin parlaması sıcak açık tona karıştırılır (Kesici'deki gibi): aura / dalga / chip için. */
export function glowColor(hex, gold = '#FDB022') {
  const c = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(hex || '').trim()) ? rgbHex(hexRgb(hex)) : gold;
  const l = luminance(c);
  return l < 0.4 ? mix(c, gold, 0.6) : c;
}

/**
 * Sahne paleti.
 * @param {{ acc1: string, acc2: string, gold: string }} tokens
 * @param {{ color?: string }[]} products  config sırası = güç yuvası (0 Mıknatıs, 1 Kalkan, 2 Turbo, 3 Çift Puan)
 * @param {string} [mascotColor]
 */
export function scenePalette(tokens, products, mascotColor) {
  const t = tokens || { acc1: '#22D3EE', acc2: '#8B5CF6', gold: '#FDB022' };
  const list = Array.isArray(products) ? products : [];
  const power = [0, 1, 2, 3].map((i) => glowColor(list[i]?.color || [KIOSK.aiOrange, t.acc1, KIOSK.aiPink, t.gold][i], t.gold));
  return {
    acc1: t.acc1,
    acc2: t.acc2,
    gold: t.gold,
    skyBottom: mix(t.acc2, KIOSK.arenaNight, 0.55),
    skyMid: mix(t.acc2, KIOSK.arenaDusk, 0.62),
    skyTop: mix(KIOSK.arenaNight, KIOSK.ground, 0.4),
    fog: mix(t.acc2, KIOSK.arenaNight, 0.68),
    road: mix(t.acc2, KIOSK.arenaNight, 0.5),
    roadDeep: mix(KIOSK.aiBlue, KIOSK.arenaNight, 0.72),
    low: KIOSK.aiOrange,
    beam: KIOSK.aiPink,
    wall: KIOSK.danger,
    gap: t.gold,
    mover: KIOSK.rocket,
    star: t.gold,
    mascot: /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(mascotColor || '')) ? rgbHex(hexRgb(mascotColor)) : t.acc1,
    power,
    planets: [
      { body: mix(KIOSK.aiBlue, KIOSK.arenaNight, 0.35), ring: t.acc1 },
      { body: mix(KIOSK.aiPink, KIOSK.arenaDusk, 0.4), ring: t.gold },
      { body: mix(t.acc2, KIOSK.arenaNight, 0.25), ring: KIOSK.aiPink },
    ],
    nebula: [KIOSK.aiPink, t.acc2, t.acc1],
    white: KIOSK.white,
  };
}
