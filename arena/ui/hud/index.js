/**
 * Ortak HUD parçaları (spec 01 §7.3). Oyunlar `props.hud` üzerinden kullanır; stil platform tokenlarıyla (arena.css → .arena-hud-*).
 * Her parça `destroy()` ile tamamen temizlenir.
 */
const fmt = (n) => new Intl.NumberFormat('tr-TR').format(Math.round(n));

/** Sağ üst skor kutusu: count-up animasyonlu sayı + küçük birim. */
export function createScoreBox(parent, { unit = 'puan', label = 'Skor' } = {}) {
  const el = document.createElement('div');
  el.className = 'arena-hud-score';
  el.innerHTML = `<small>${label}</small><b>0</b><span>${unit}</span><em class="arena-hud-sub" hidden></em>`;
  parent.appendChild(el);
  const b = el.querySelector('b');
  const subLine = createSubLine(el.querySelector('.arena-hud-sub'));
  let shown = 0, target = 0, raf = 0;
  const step = () => {
    shown += (target - shown) * 0.25;
    if (Math.abs(target - shown) < 0.5) shown = target;
    b.textContent = fmt(shown);
    raf = shown === target ? 0 : requestAnimationFrame(step);
  };
  return {
    el,
    set(v) {
      if (v > target) { el.classList.remove('is-bump'); void el.offsetWidth; el.classList.add('is-bump'); }
      target = v;
      if (!raf) raf = requestAnimationFrame(step);
    },
    /** Skorun altındaki küçük satır ("×2 · SERİ 14", "⭐ 37 · 412 m"); `glow` → parlayıp büyüme. Boş metin gizler. */
    sub: subLine,
    destroy() { cancelAnimationFrame(raf); el.remove(); },
  };
}

function createSubLine(node) {
  return (text, { glow = false } = {}) => {
    if (!text) { node.hidden = true; return; }
    node.hidden = false;
    if (node.textContent !== text) node.textContent = text;
    if (glow) { node.classList.remove('is-glow'); void node.offsetWidth; node.classList.add('is-glow'); }
  };
}

/** Üst orta süre halkası (mevcut .gen-meter halka dili). `lowMs` altında kırmızı; `pulse()` halka nabzı (son saniyeler). */
export function createTimerRing(parent, { totalMs, lowMs = 5000 }) {
  const C = 339.3;
  const el = document.createElement('div');
  el.className = 'arena-hud-timer';
  el.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="ring-bg" cx="60" cy="60" r="54"/><circle class="ring-fg" cx="60" cy="60" r="54" style="stroke-dasharray:${C};stroke-dashoffset:0"/></svg><b>${Math.ceil(totalMs / 1000)}</b>`;
  parent.appendChild(el);
  const fg = el.querySelector('.ring-fg'), b = el.querySelector('b');
  return {
    el,
    set(remainingMs) {
      const k = Math.max(0, Math.min(1, remainingMs / totalMs));
      fg.style.strokeDashoffset = String(C * (1 - k));
      const s = Math.ceil(remainingMs / 1000);
      if (b.textContent !== String(s)) b.textContent = String(Math.max(0, s));
      el.classList.toggle('is-low', remainingMs <= lowMs);
    },
    pulse() { el.classList.remove('is-pulse'); void el.offsetWidth; el.classList.add('is-pulse'); },
    destroy() { el.remove(); },
  };
}

/** Üst orta büyük sayaç (ör. Gofret Kulesi kat sayacı): artınca zıplar; altında küçük satır (`sub`). */
export function createCounter(parent, { unit = 'kat' } = {}) {
  const el = document.createElement('div');
  el.className = 'arena-hud-counter';
  el.innerHTML = `<b>0</b><span>${unit}</span><em class="arena-hud-sub" hidden></em>`;
  parent.appendChild(el);
  const b = el.querySelector('b');
  let value = 0;
  return {
    el,
    set(v) {
      if (v > value) { el.classList.remove('is-bump'); void el.offsetWidth; el.classList.add('is-bump'); }
      value = v;
      b.textContent = fmt(v);
    },
    sub: createSubLine(el.querySelector('.arena-hud-sub')),
    destroy() { el.remove(); },
  };
}

/**
 * Süre halkasının (ya da sayacın) altındaki bant: "YILDIZ YAĞMURU ×2" + kalan süre çubuğu + isteğe bağlı küçük bilgi notu.
 * `show(text, { note })`, `progress(0..1)`, `hide()`.
 */
export function createBanner(parent, { kind = 'gold' } = {}) {
  const el = document.createElement('div');
  el.className = `arena-hud-banner is-${kind}`;
  el.hidden = true;
  el.innerHTML = '<b></b><i><s></s></i><small hidden></small>';
  parent.appendChild(el);
  const title = el.querySelector('b'), bar = el.querySelector('s'), note = el.querySelector('small');
  return {
    el,
    show(text, { note: info = '' } = {}) {
      title.textContent = text;
      note.textContent = info;
      note.hidden = !info;
      bar.style.transform = 'scaleX(1)';
      el.hidden = false;
      el.classList.remove('is-in'); void el.offsetWidth; el.classList.add('is-in');
    },
    progress(k) { bar.style.transform = `scaleX(${Math.max(0, Math.min(1, k))})`; },
    hide() { el.hidden = true; },
    destroy() { el.remove(); },
  };
}

/** Üst orta güç chip'leri: ikon + dairesel kalan süre + küçük etiket. `set(id, { icon, label, k })`, `remove(id)`. */
export function createPowerChips(parent) {
  const C = 100.5;
  const el = document.createElement('div');
  el.className = 'arena-hud-powers';
  parent.appendChild(el);
  const chips = new Map();
  return {
    el,
    set(id, { icon: iconName = 'star', label = '', k = 1 } = {}) {
      let c = chips.get(id);
      if (!c) {
        const node = document.createElement('span');
        node.className = 'arena-hud-power';
        node.dataset.power = id;
        node.innerHTML = `<svg viewBox="0 0 36 36" aria-hidden="true"><circle class="pw-bg" cx="18" cy="18" r="16"/><circle class="pw-fg" cx="18" cy="18" r="16" style="stroke-dasharray:${C}"/></svg><i>${typeof icon === 'function' ? icon(iconName) : ''}</i><small></small>`;
        el.appendChild(node);
        c = { node, fg: node.querySelector('.pw-fg'), small: node.querySelector('small') };
        chips.set(id, c);
      }
      if (c.small.textContent !== label) c.small.textContent = label;
      c.fg.style.strokeDashoffset = String(C * (1 - Math.max(0, Math.min(1, k))));
    },
    remove(id) { const c = chips.get(id); if (c) { c.node.remove(); chips.delete(id); } },
    clear() { chips.forEach((c) => c.node.remove()); chips.clear(); },
    destroy() { chips.clear(); el.remove(); },
  };
}

/** "+10", "KOMBO x4!", "MÜKEMMEL!" gibi açılır yazılar (DOM; oyun alanı koordinatıyla). */
export function floatText(parent, x, y, text, { kind = 'score', color } = {}) {
  const el = document.createElement('div');
  el.className = `arena-float is-${kind}`;
  el.textContent = text;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  if (color) el.style.color = color;
  parent.appendChild(el);
  el.addEventListener('animationend', () => el.remove(), { once: true });
  setTimeout(() => el.remove(), 1600);
  return el;
}

/** Canvas içinde çizen oyunlar için FloatingText stil tokenları (aynı görsel dil). */
export const FLOAT_STYLE = Object.freeze({
  font: '800 {size}px "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif',
  score: '#ffffff',
  combo: '#22D3EE',
  perfect: '#FACC15',
  miss: '#F43F5E',
  shadow: 'rgba(0, 0, 0, .45)',
  riseMs: 900,
});

/**
 * Kısa duyuru chip'i (PT-07): koyu cam zeminli `.chip` dili, ikon + metin; `ms` sonra kendiliğinden gizlenir
 * (açık gökyüzü gibi açık zeminlerde de okunur). Konum: üst orta, sayaç/halkanın altı. `show(text, { icon, ms, kind })`.
 */
export function createNotice(parent) {
  const el = document.createElement('div');
  el.className = 'arena-hud-notice';
  el.hidden = true;
  el.setAttribute('role', 'status');
  parent.appendChild(el);
  let timer = 0;
  return {
    el,
    show(text, { icon: iconName = '', ms = 1600, kind = 'accent' } = {}) {
      clearTimeout(timer);
      el.className = `arena-hud-notice is-${kind}`;
      el.innerHTML = `${iconName && typeof icon === 'function' ? icon(iconName) : ''}<b></b>`;
      el.querySelector('b').textContent = text;
      el.hidden = false;
      el.classList.remove('is-in'); void el.offsetWidth; el.classList.add('is-in');
      if (ms > 0) timer = setTimeout(() => { el.hidden = true; }, ms);
    },
    hide() { clearTimeout(timer); el.hidden = true; },
    destroy() { clearTimeout(timer); el.remove(); },
  };
}

/**
 * Ekranın ortasında büyük duyuru ("TURBO!", "ÇARPTIN!", "10 KAT!"): `show(text, { sub, kind, ms, hold })`.
 * `kind`: 'gold' | 'accent' | 'danger' | renk adı değil, token ailesi. `hold: true` → `hide()` çağrılana dek kalır.
 */
export function createShout(parent) {
  const el = document.createElement('div');
  el.className = 'arena-hud-shout';
  el.hidden = true;
  el.setAttribute('aria-live', 'polite');
  el.innerHTML = '<b></b><small hidden></small>';
  parent.appendChild(el);
  const title = el.querySelector('b'), sub = el.querySelector('small');
  let timer = 0;
  return {
    el,
    show(text, { sub: subText = '', kind = 'gold', ms = 900, hold = false } = {}) {
      clearTimeout(timer);
      title.textContent = text;
      sub.textContent = subText;
      sub.hidden = !subText;
      el.className = `arena-hud-shout is-${kind}`;
      el.hidden = false;
      el.classList.remove('is-in'); void el.offsetWidth; el.classList.add('is-in');
      if (!hold) timer = setTimeout(() => { el.hidden = true; }, ms);
    },
    hide() { clearTimeout(timer); el.hidden = true; },
    destroy() { clearTimeout(timer); el.remove(); },
  };
}

/** Platformun oyuna verdiği HUD fabrikası. */
export function createHud(root) {
  const layer = document.createElement('div');
  layer.className = 'arena-hud';
  root.appendChild(layer);
  const parts = new Set();
  const track = (p) => { parts.add(p); return p; };
  return {
    layer,
    scoreBox: (opts) => track(createScoreBox(layer, opts)),
    timerRing: (opts) => track(createTimerRing(layer, opts)),
    counter: (opts) => track(createCounter(layer, opts)),
    banner: (opts) => track(createBanner(layer, opts)),
    powerChips: () => track(createPowerChips(layer)),
    notice: () => track(createNotice(layer)),
    shout: () => track(createShout(layer)),
    float: (x, y, text, opts) => floatText(layer, x, y, text, opts),
    FLOAT_STYLE,
    destroy() { parts.forEach((p) => p.destroy()); parts.clear(); layer.remove(); },
  };
}
