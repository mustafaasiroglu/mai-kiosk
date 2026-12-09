/**
 * Arena illüstrasyonları — mevcut `personaGlyph` / kart görselleriyle aynı SVG dili
 * (radyal gradyan, parıltı yıldızları, `nextUid`, `starPath`, `shade`). Renkler config'teki
 * maskot / ürün / vurgu renklerinden türetilir; yeni renk uydurulmaz.
 */
const ACC1 = '#22D3EE', ACC2 = '#8B5CF6';
const BISCUIT = '#E8B56A', WAFER = '#C98A3F', CHOC = '#5A3221', STAR = '#FACC15', GOLD = '#FDB022';

const spark = (x, y, r, o = 1) => `<path d="${starPath(x, y, r)}" fill="#fff" opacity="${o}"/>`;
const svg120 = (body) => `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;

/** Yeni maskot glifleri: 'rocket' | 'crown' (küre içinde, 120×120). */
export function arenaGlyph(name, color) {
  const u = nextUid('ag');
  if (name === 'rocket') {
    const c = color || '#FB923C';
    return svg120(`<defs>
      <linearGradient id="${u}b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(c, 0.92)}"/><stop offset=".55" stop-color="${shade(c, 0.7)}"/><stop offset="1" stop-color="${shade(c, 0.3)}"/></linearGradient>
      <linearGradient id="${u}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(c, 0.25)}"/><stop offset="1" stop-color="${shade(c, -0.3)}"/></linearGradient>
      <radialGradient id="${u}w" cx="38%" cy="32%" r="72%"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="${ACC1}"/></radialGradient>
      <linearGradient id="${u}x" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${STAR}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient>
    </defs>
    <ellipse cx="60" cy="106" rx="26" ry="4.5" fill="#000" opacity=".18"/>
    <g transform="rotate(38 60 60)">
      <path d="M60 113C50 99 48 90 50 82h20c2 8 0 17-10 31Z" fill="url(#${u}x)"/>
      <path d="M45 64 32 79v13l16-11Z" fill="url(#${u}f)"/><path d="M75 64 88 79v13L72 81Z" fill="url(#${u}f)"/>
      <path d="M60 9c18 12 22 37 17 73H43C38 46 42 21 60 9Z" fill="url(#${u}b)"/>
      <path d="M47 82h26" stroke="${shade(c, -0.35)}" stroke-opacity=".5" stroke-width="3" stroke-linecap="round"/>
      <circle cx="60" cy="45" r="10.5" fill="url(#${u}w)" stroke="${shade(c, -0.35)}" stroke-opacity=".45" stroke-width="2.6"/>
      <path d="M50 26c3-5 7-9 10-11" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="3.2" stroke-linecap="round"/>
    </g>${spark(100, 20, 8)}${spark(18, 30, 4.5, 0.75)}`);
  }
  const c = color || STAR;
  return svg120(`<defs>
      <linearGradient id="${u}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(c, 0.75)}"/><stop offset=".5" stop-color="${c}"/><stop offset="1" stop-color="${shade(c, -0.28)}"/></linearGradient>
      <linearGradient id="${u}h" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${shade(c, -0.2)}"/><stop offset=".5" stop-color="${shade(c, 0.45)}"/><stop offset="1" stop-color="${shade(c, -0.2)}"/></linearGradient>
    </defs>
    <ellipse cx="60" cy="102" rx="31" ry="5" fill="#000" opacity=".2"/>
    <path d="M26 84 21 41l21 18 18-30 18 30 21-18-5 43Z" fill="url(#${u}g)" stroke="${shade(c, 0.8)}" stroke-opacity=".6" stroke-width="1.6" stroke-linejoin="round"/>
    <rect x="23" y="80" width="74" height="15" rx="5" fill="url(#${u}h)"/>
    <circle cx="21" cy="41" r="4.6" fill="${shade(c, 0.6)}"/><circle cx="60" cy="28" r="5.4" fill="${shade(c, 0.6)}"/><circle cx="99" cy="41" r="4.6" fill="${shade(c, 0.6)}"/>
    <circle cx="60" cy="87.5" r="4.8" fill="#F43F5E" stroke="#fff" stroke-opacity=".6" stroke-width="1.2"/>
    <circle cx="41" cy="87.5" r="3.6" fill="${ACC1}" stroke="#fff" stroke-opacity=".55"/><circle cx="79" cy="87.5" r="3.6" fill="${ACC2}" stroke="#fff" stroke-opacity=".55"/>
    <path d="M33 60 43 69" stroke="#fff" stroke-opacity=".55" stroke-width="3" stroke-linecap="round"/>
    ${spark(100, 18, 8)}${spark(16, 98, 5, 0.8)}`);
}

/* ---- Oyun vinyetleri (kart ve lobi görselleri için) ---- */
function biscuitCut(u, x, y, s = 1) {
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <path d="M-34 0a34 34 0 0 1 58-24L-6 8Z" fill="url(#${u}bk)" transform="translate(-9 -6) rotate(-8)"/>
    <path d="M24-24A34 34 0 0 1-10 28L-6 8Z" fill="url(#${u}bk)" transform="translate(9 6) rotate(-8)"/>
    ${[[-24, -10], [-10, -20], [16, 8], [4, 18], [22, -6]].map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="2.6" fill="${shade(BISCUIT, -0.35)}"/>`).join('')}
    <path d="M-56 40C-20 8 18-14 58-40" fill="none" stroke="url(#${u}trail)" stroke-width="5" stroke-linecap="round"/>
    <circle cx="-38" cy="34" r="2" fill="${BISCUIT}"/><circle cx="34" cy="-30" r="2.4" fill="${BISCUIT}"/>
  </g>`;
}
function starRoad(u, x, y, s = 1) {
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <path d="M-12-62h24l58 124h-140Z" fill="url(#${u}road)"/>
    <path d="M0-58v18m0 12v24m0 14v34" stroke="#fff" stroke-opacity=".55" stroke-width="3" stroke-linecap="round"/>
    <path d="${starPath(0, -36, 7)}" fill="${STAR}"/><path d="${starPath(-14, 2, 10)}" fill="${GOLD}"/><path d="${starPath(16, 36, 13)}" fill="${STAR}"/>
    <circle cx="16" cy="36" r="20" fill="url(#${u}glow)"/>
  </g>`;
}
function waferTower(u, x, y, s = 1) {
  const blocks = [[-30, 38, 60], [-27, 22, 56], [-31, 6, 58], [-26, -10, 54], [-28, -26, 56]];
  return `<g transform="translate(${x} ${y}) scale(${s})">
    ${blocks.map(([bx, by, w]) => `<rect x="${bx}" y="${by}" width="${w}" height="14" rx="3" fill="url(#${u}wf)"/>
      <path d="M${bx + 4} ${by + 7}h${w - 8}${Array.from({ length: Math.floor(w / 10) }, (_, k) => `M${bx + 8 + k * 10} ${by + 2}v10`).join('')}" stroke="${shade(WAFER, -0.35)}" stroke-opacity=".55" stroke-width="1.4"/>`).join('')}
    <path d="M0-26v-24" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><path d="M0-50 20-43 0-36Z" fill="${ACC1}"/>
  </g>`;
}
function defs(u) {
  return `<defs>
    <linearGradient id="${u}bk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(BISCUIT, 0.35)}"/><stop offset="1" stop-color="${shade(BISCUIT, -0.2)}"/></linearGradient>
    <linearGradient id="${u}trail" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="${ACC1}" stop-opacity="0"/><stop offset=".55" stop-color="${ACC1}"/><stop offset="1" stop-color="#fff"/></linearGradient>
    <linearGradient id="${u}road" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ACC2}" stop-opacity=".15"/><stop offset="1" stop-color="${ACC2}" stop-opacity=".75"/></linearGradient>
    <radialGradient id="${u}glow"><stop offset="0" stop-color="${STAR}" stop-opacity=".55"/><stop offset="1" stop-color="${STAR}" stop-opacity="0"/></radialGradient>
    <linearGradient id="${u}wf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(WAFER, 0.4)}"/><stop offset=".6" stop-color="${WAFER}"/><stop offset="1" stop-color="${shade(CHOC, 0.1)}"/></linearGradient>
  </defs>`;
}
const sparkles = (pts) => pts.map(([x, y, r, o]) => spark(x, y, r, o)).join('');

/** Hub kartı görseli (480×240, mevcut kart görselleriyle aynı oran ve kırpma). */
export function arenaCardArt() {
  const u = nextUid('acard');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${defs(u)}
    <g stroke="#fff" stroke-opacity=".06">${Array.from({ length: 9 }, (_, i) => `<path d="M${i * 60} 0v240"/>`).join('')}${Array.from({ length: 5 }, (_, i) => `<path d="M0 ${i * 60}h480"/>`).join('')}</g>
    ${biscuitCut(u, 92, 122, 1.05)}${starRoad(u, 240, 150, 1)}${waferTower(u, 386, 132, 1.05)}
    ${sparkles([[150, 40, 7, 1], [318, 58, 5, 0.8], [440, 34, 6, 0.9], [36, 200, 4, 0.7]])}
  </svg>`;
}

/** Lobi / tanıtım oyun görseli (480×240). */
export function gameArt(gameId) {
  const u = nextUid('agame');
  const open = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${defs(u)}`;
  const scene = {
    'lezzet-kesici': biscuitCut(u, 240, 124, 2),
    'yildiz-kosusu': starRoad(u, 240, 128, 1.7),
    'gofret-kulesi': waferTower(u, 240, 128, 1.8),
    _test: `<circle cx="240" cy="120" r="70" fill="url(#${u}glow)"/><circle cx="240" cy="120" r="40" fill="none" stroke="${ACC1}" stroke-width="5"/><circle cx="240" cy="120" r="16" fill="${ACC2}"/>`,
  }[gameId] || '';
  return `${open}${scene}${sparkles([[70, 50, 7, 0.9], [410, 64, 6, 0.8], [380, 196, 4, 0.7]])}</svg>`;
}

/** Nasıl oynanır kartı ikonları (24×24 çizgi ikon dili). */
export const HOWTO_ICONS = {
  swipe: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17c5-1 10-6 16-12"/><path d="M15 5h5v5"/></svg>',
  tap: null,
  star: null,
  stack: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="15" width="14" height="4" rx="1"/><rect x="6" y="10" width="12" height="4" rx="1"/><rect x="7" y="5" width="10" height="4" rx="1"/></svg>',
  combo: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7Z"/></svg>',
};
