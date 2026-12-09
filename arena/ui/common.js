/** Arena ekranları için ortak HTML parçaları ve kiosk köprüsü (kiosk-engine.js global'leri: App, Sound, icon, msLogo, personaGlyph, shade…). */
import { T } from '../core/text.js?v=5';
import { escapeHtml as esc, formatNumber } from '../core/util.js';
import { arenaGlyph, HOWTO_ICONS } from './glyphs.js';

export { esc, formatNumber };

/** Arena sesi: kioskun genel ses ayarı + Arena yönetici ayarı. */
export function sfx(app, name) {
  if (!app.status().audio) return;
  try { Sound[name]?.(); } catch { /* ses isteğe bağlı */ }
}

export const go = (view, params = {}) => App.go(`arena.${view}`, params);

/** Header'daki deneyim adı: "Yıldız Arena · {Oyun}". */
export function setHeaderTitle(text) {
  const b = document.querySelector('#topbar .tb-exp b');
  if (b) b.textContent = text;
}

export const copilotChip = (i = 9) => `<div class="chip arena-copilot rise" style="--i:${i}">${msLogo()}<span>${T.copilotChip}</span></div>`;

export function mascotGlyph(m) {
  const [kind, id] = String(m?.image || '').split(':');
  return kind === 'persona' ? personaGlyph(id) : arenaGlyph(id, m?.color);
}

export function orbVars(m) {
  const [p0, p1] = m?.orb || [m?.color || '#22D3EE', shade(m?.color || '#22D3EE', -0.35)];
  return `--p0:${p0};--p1:${p1}`;
}

export const mascotOrb = (m, cls = '') => `<div class="persona-orb arena-orb ${cls}" style="${orbVars(m)}">${mascotGlyph(m)}</div>`;
export const miniOrb = (m) => `<span class="arena-mini-orb" style="${orbVars(m)}">${mascotGlyph(m)}</span>`;

export function scrHead({ eyebrow, title, lead = '', center = false, extra = '' }) {
  return `<div class="scr-head${center ? ' center' : ''}">
    <div class="eyebrow acc rise">${esc(eyebrow)}</div>
    <h2 class="rise" style="--i:1">${esc(title)}</h2>
    ${lead ? `<p class="lead rise" style="--i:2">${esc(lead)}</p>` : ''}${extra}
  </div>`;
}

export function howtoIcon(name) {
  return HOWTO_ICONS[name] || icon(name === 'star' ? 'star' : name === 'tap' ? 'tap' : name === 'timer' ? 'clock' : name);
}

/** Bir oyunun görünen bilgileri: kayıtlı tanım > config. */
export function gameInfo(app, id) {
  const def = app.registry.get(id);
  const meta = app.config.games[id] || {};
  return {
    id,
    title: def?.title || meta.title || id,
    tagline: def?.tagline || meta.tagline || '',
    durationLabel: def?.durationLabel || meta.durationLabel || '',
    scoreUnit: def?.scoreUnit || meta.scoreUnit || 'puan',
    def,
    available: !!def && app.status().games[id] !== false,
  };
}

/** "Biliyor muydun?" bandı — mevcut içerik havuzu ve kaydırma (tipsFor / tipsHTML / mountTips). */
export function tipsBand(i = 6) {
  const list = tipsFor('arena');
  return {
    html: `<div class="tips arena-tips rise" style="--i:${i}">
      <div class="tips-head">${icon('bulb')}<b>Biliyor muydun?</b><span>Copilot ile bunları da yapabilirsin</span></div>
      <div class="tips-window"><div class="tips-track">${tipsHTML(list)}</div></div>
    </div>`,
    mount(el, ctx) { mountTips(el, ctx, list.length); },
  };
}

/** Sayıyı yumuşakça artırır (count-up). */
export function countUp(ctx, node, to, { from = 0, ms = 900 } = {}) {
  const t0 = performance.now();
  ctx.raf((t) => {
    const k = Math.min(1, (t - t0) / ms);
    const v = from + (to - from) * (1 - Math.pow(1 - k, 3));
    node.textContent = formatNumber(v);
    return k < 1;
  });
}

/** Arena kalıcı ayarları (cihazda): kioskId. */
export function kioskId(app) {
  try { return localStorage.getItem('arena.kioskId') || app.config.kioskId; } catch { return app.config.kioskId; }
}
