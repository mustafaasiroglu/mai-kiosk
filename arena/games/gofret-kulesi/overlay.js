/**
 * Gofret Kulesi — oyun alanının üstünde küçük DOM katmanı (platform tokenlarıyla, satır içi stil; CSS dosyası değişmez):
 * - büyük yazı: kilometre taşı "10 KAT!" ve oyun sonu "42 KAT" (spec 04 §3);
 * - ilk oyuncu notu: tabloda henüz lider yoksa sağ üstte mevcut `.chip` bileşeniyle "İlk yıldız sen ol!" (K-73).
 * Animasyonlar Web Animations API ile (zamanlayıcı yok); `destroy()` katmanı tamamen kaldırır.
 */

const CENTER = 'translate(-50%, -50%)';

/** @param {HTMLElement} container */
export function createOverlay(container) {
  const doc = container.ownerDocument;
  const win = doc.defaultView || globalThis;
  const root = doc.createElement('div');
  root.setAttribute('aria-hidden', 'true');
  root.style.cssText = 'position:absolute;inset:0;z-index:1;pointer-events:none;overflow:hidden;user-select:none;-webkit-user-select:none';
  const big = doc.createElement('div');
  big.style.cssText = [
    'position:absolute', 'left:50%', 'top:27%', `transform:${CENTER}`, 'display:grid', 'justify-items:center', 'gap:1.2vmin', 'opacity:0',
    'white-space:nowrap', 'text-align:center',
  ].join(';');
  const bigText = doc.createElement('b');
  bigText.style.cssText = [
    'font:800 calc(var(--u, 1vmin) * 13)/1 var(--font-display, system-ui, sans-serif)', 'letter-spacing:-.02em',
    'color:var(--arena-gold, #FDB022)', '-webkit-text-stroke:.45vmin rgba(10, 12, 30, .8)', 'paint-order:stroke fill',
    'text-shadow:0 .8vmin 3.4vmin rgba(0, 0, 0, .55), 0 0 4vmin rgba(253, 176, 34, .35)',
  ].join(';');
  const bigSub = doc.createElement('small');
  bigSub.style.cssText = 'font:700 var(--fs-h3, 3vmin)/1.1 var(--font-display, system-ui, sans-serif);color:#fff;-webkit-text-stroke:.25vmin rgba(10, 12, 30, .8);paint-order:stroke fill;text-shadow:0 .5vmin 2vmin rgba(0, 0, 0, .55)';
  big.appendChild(bigText);
  big.appendChild(bigSub);
  root.appendChild(big);
  container.appendChild(root);
  /** @type {any} */
  let anim = null;
  /** @type {HTMLElement | null} */
  let chip = null;

  return {
    root,
    /**
     * Büyük yazı. `hold` → kalır (oyun sonu); değilse `ms` sonra söner.
     * @param {string} text
     * @param {{ sub?: string, hold?: boolean, ms?: number, delay?: number, top?: string }} [opts]
     */
    showBig(text, { sub = '', hold = false, ms = 1500, delay = 0, top = '27%' } = {}) {
      big.style.top = top;
      bigText.textContent = text;
      bigSub.textContent = sub;
      bigSub.hidden = !sub;
      if (anim) anim.cancel();
      anim = null;
      if (typeof big.animate !== 'function') {
        big.style.opacity = '1';
        return;
      }
      const frames = [
        { opacity: 0, transform: `${CENTER} scale(.55)` },
        { opacity: 1, transform: `${CENTER} scale(1.1)`, offset: hold ? 0.55 : 0.16 },
        { opacity: 1, transform: `${CENTER} scale(1)`, offset: hold ? 1 : 0.28 },
      ];
      if (!hold) frames.push({ opacity: 1, transform: `${CENTER} scale(1)`, offset: 0.8 }, { opacity: 0, transform: `${CENTER} scale(1.06)` });
      anim = big.animate(frames, { duration: hold ? 600 : ms, delay, fill: 'forwards', easing: 'cubic-bezier(.2, .8, .2, 1)' });
    },
    hideBig() {
      if (anim) anim.cancel();
      anim = null;
      big.style.opacity = '0';
    },
    /** Sağ üstte mevcut `.chip` bileşeniyle kısa not (ör. "İlk yıldız sen ol!"). */
    chip(text) {
      if (!chip) {
        chip = doc.createElement('div');
        chip.className = 'chip arena-kule-chip';
        // Mevcut `.chip`; zemin HUD skor kutusunun koyu camı (açık gökyüzünde de okunur, 06 §H)
        chip.style.cssText = 'position:absolute;top:2.4vmin;right:2.4vmin;gap:1vmin;padding:1.2vmin 2.2vmin;color:#fff;background:rgba(10, 12, 30, .55);border-color:var(--line2);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)';
        root.appendChild(chip);
      }
      chip.innerHTML = typeof win.icon === 'function' ? win.icon('star') : '';
      const span = doc.createElement('span');
      span.textContent = text;
      chip.appendChild(span);
    },
    get bigText() {
      return bigText.textContent;
    },
    destroy() {
      if (anim) anim.cancel();
      anim = null;
      root.remove();
    },
  };
}
