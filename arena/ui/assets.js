import { mascotGlyph } from './common.js';

/**
 * Oyun ve lobi önizlemesinin paylaştığı yardımcılar: ürün görseli yükleme (spec 01 §6 "Ürünler") ve performans modu.
 * `baseArt`, `svgToImage`, `loadImage`, `PRODUCT_IMAGES` kioskun genel (classic script) fonksiyonlarıdır (K-13, K-14).
 */

/** @param {import('../games/contract.js').ProductDef} product @returns {Promise<HTMLImageElement>} */
export async function loadProductImage(product) {
  const [kind, id] = String(product?.image || '').split(':');
  if (kind === 'lab-base') return svgToImage(resolveCssVars(baseArt(id)));
  if (kind === 'product' && PRODUCT_IMAGES[id]) return loadImage(PRODUCT_IMAGES[id]);
  return loadImage(product.image);
}

/**
 * Lab "Temel" SVG'leri sayfanın CSS değişkenlerini (`var(--cp-chocolate-*)` vb.) kullanır; data-URL `<img>` bunları
 * göremediği için Çikolata Bar simsiyah çıkıyordu (PT-01). Değişkenler `:root` değerleriyle (yoksa yedek değerle) çözülür.
 */
export function resolveCssVars(svg) {
  const text = String(svg);
  if (!text.includes('var(--')) return text;
  const cs = getComputedStyle(document.documentElement);
  return text.replace(/var\((--[\w-]+)(?:\s*,\s*([^()]*))?\)/g, (m, name, fallback) => cs.getPropertyValue(name).trim() || (fallback ? fallback.trim() : m));
}

/** Yönetimden "Açık/Kapalı/Otomatik" + kioskun kendi `lite` sınıfı (otomatik modda). */
export function perfModeOn(app) {
  const status = app.status();
  return status.perfMode === 'on' || (status.perfMode !== 'off' && document.body.classList.contains('lite'));
}

/** Oyunun ayar sabitleri: tanımdaki varsayılanlar + config'teki `games.<id>.settings`. */
export function gameSettings(app, def) {
  return { ...(def?.defaults || {}), ...(app.config.games[def?.id]?.settings || {}) };
}

/**
 * Maskot görseli (Three sprite'ı, tuval çizimi için; K-70): mevcut karakter glifi + maskot renginde küre, tek SVG → `<img>`.
 * @param {import('../games/contract.js').MascotDef} mascot
 * @param {{ size?: number, orb?: boolean }} [opts]  `orb: false` → yalnız glif (saydam zemin)
 * @returns {Promise<HTMLImageElement>}
 */
export function loadMascotImage(mascot, { size = 256, orb = true } = {}) {
  const color = mascot?.color || '#22D3EE';
  const [p0, p1] = mascot?.orb || [color, typeof shade === 'function' ? shade(color, -0.35) : color];
  const light = typeof shade === 'function' ? shade(p0, 0.45) : p0;
  const glyph = String(mascotGlyph(mascot)).replace('<svg ', '<svg x="0" y="0" width="120" height="120" ');
  const ball = orb
    ? `<defs><radialGradient id="mo" cx="36%" cy="30%" r="78%"><stop offset="0" stop-color="${light}"/><stop offset=".3" stop-color="${p0}"/><stop offset="1" stop-color="${p1}"/></radialGradient></defs><circle cx="60" cy="60" r="58" fill="url(#mo)"/><circle cx="60" cy="60" r="57" fill="none" stroke="#ffffff" stroke-opacity=".35" stroke-width="2"/>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="${size}" height="${size}">${ball}${glyph}</svg>`;
  return svgToImage(resolveCssVars(svg));
}
