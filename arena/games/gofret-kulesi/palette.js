/**
 * Gofret Kulesi — renkler (DOM'suz yardımcılar + token okuma). Yeni renk uydurulmaz (spec 00 §1):
 * - Katman renkleri config'teki ürün paletinden türetilir (spec 04 §3, K-72): en koyu ürün → çikolata, en açık → krema
 *   (beyaza doğru açılır), "gofret" ürünü (yoksa ortanca parlaklık) → gofret. Yıldız Katı → `--arena-gold`.
 * - Gökyüzü yolculuğu (spec 04 §3) kioskun mevcut tokenlarından: `--ai` gradyanının durakları (#4f8cff · #8b5cf6 ·
 *   #ec4899 · #ff9a3c), Arena vurgusu (`--acc1`, `--acc2`), `--arena-gold`, Arena oyun ekranı zemini (#0b1230 · #170c2c)
 *   ve kiosk zemini (#05050d). Pastel gün ufku = bu renklerin beyaza karışımı.
 */

/** '#RGB' / '#RRGGBB' → [r, g, b] (0–255); geçersizse `fallback`. */
export function hexRgb(hex, fallback = [255, 255, 255]) {
  const s = String(hex || '').trim();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (!m) return fallback.slice();
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** [r, g, b] → '#rrggbb' */
export function rgbHex([r, g, b]) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** İki rengin karışımı (`k` = 0 → a, 1 → b), sRGB uzayında. */
export function mix(a, b, k) {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return rgbHex([x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k]);
}

/** Algısal parlaklık (0–1, gama uzayında; palet sıralaması için). */
export function luminance(hex) {
  const [r, g, b] = hexRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** WCAG bağıl parlaklığı (doğrusallaştırılmış sRGB). */
export function relativeLuminance(hex) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const [r, g, b] = hexRgb(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG kontrast oranı (1–21). */
export function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Kioskun mevcut renkleri (CSS tokenları ve sabit gradyan durakları). */
export const KIOSK = Object.freeze({
  aiBlue: '#4f8cff',
  aiPurple: '#8b5cf6',
  aiPink: '#ec4899',
  aiOrange: '#ff9a3c',
  arenaNight: '#0b1230',
  arenaDusk: '#170c2c',
  ground: '#05050d',
  porcelain: '#f7f4ef', // kiosk-theme.css --cp-bg (servis tabağı)
  white: '#ffffff',
});

/**
 * CSS tokenları (Arena ekranında `--acc1/--acc2` Arena vurgusudur). Okunamazsa Arena varsayılanları.
 * @param {Element} [el]
 */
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
  return {
    acc1: v('--acc1', '#22D3EE'),
    acc2: v('--acc2', '#8B5CF6'),
    gold: v('--arena-gold', '#FDB022'),
  };
}

/**
 * Katman renkleri ürün paletinden (K-72).
 * @param {{ id?: string, label?: string, color?: string }[]} products
 * @param {{ gold: string }} tokens
 */
export function derivePalette(products, tokens) {
  const list = (Array.isArray(products) ? products : []).filter((p) => p && /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(p.color || '').trim()));
  const colors = list.map((p) => rgbHex(hexRgb(p.color)));
  if (!colors.length) colors.push('#c98a3f', '#5a3221', '#f2d27a');
  const sorted = colors.slice().sort((a, b) => luminance(a) - luminance(b));
  const darkest = sorted[0];
  const lightest = sorted[sorted.length - 1];
  const named = list.find((p) => /gofret|wafer/.test(`${p.id || ''} ${p.label || ''}`.toLocaleLowerCase('tr-TR')));
  const wafer = named ? rgbHex(hexRgb(named.color)) : sorted[Math.floor((sorted.length - 1) / 2)];
  const chocolate = luminance(darkest) < 0.35 ? darkest : mix(darkest, '#2a1408', 0.55);
  return {
    wafer,
    cream: mix(lightest, KIOSK.white, 0.5),
    chocolate,
    gold: tokens?.gold || '#FDB022',
  };
}

/**
 * Gökyüzü bantları (spec 04 §3): 0 gün (pastel ufuk, yukarı doğru derinleşen mavi) · 1 gün batımı · 2 gece · 3 uzay
 * (Arena moru + yıldızlar). Her bandın üst rengi koyu tutulur: üst ortadaki beyaz kat sayacı her bantta okunur
 * (06 §H, büyük metin için WCAG ≥ 3:1; K-76).
 * @param {{ acc1: string, acc2: string, gold: string }} tokens
 * @returns {{ bottom: string, mid: string, top: string, stars: number }[]}
 */
export function skyBands(tokens) {
  const t = tokens || { acc1: '#22D3EE', acc2: '#8B5CF6', gold: '#FDB022' };
  return [
    { bottom: mix(t.gold, KIOSK.white, 0.55), mid: mix(t.acc1, KIOSK.aiBlue, 0.5), top: mix(KIOSK.aiBlue, KIOSK.arenaNight, 0.25), stars: 0 },
    { bottom: KIOSK.aiOrange, mid: KIOSK.aiPink, top: mix(KIOSK.aiPurple, KIOSK.arenaDusk, 0.45), stars: 0.15 },
    { bottom: mix(KIOSK.aiPurple, KIOSK.arenaNight, 0.7), mid: KIOSK.arenaNight, top: KIOSK.ground, stars: 0.6 },
    { bottom: mix(t.acc2, KIOSK.arenaDusk, 0.3), mid: KIOSK.arenaDusk, top: KIOSK.ground, stars: 1 },
  ];
}

/** Kat sayısından gökyüzü bandı (0–3). */
export function skyBandFor(floors, every = 10) {
  return Math.max(0, Math.min(3, Math.floor(Math.max(0, floors) / Math.max(1, every))));
}
