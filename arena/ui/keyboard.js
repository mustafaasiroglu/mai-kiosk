/**
 * Arena ekran klavyesi — mevcut `.kbd / .kbd-row / .key` sınıflarıyla, spec 01 §3.2 düzeni:
 * rakam satırı + Türkçe Q (I ve İ ayrı tuş). ⌫ basılı tutulunca seri siler; fiziksel klavye de çalışır.
 */
import { T } from '../core/text.js';

export const ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', 'Ğ', 'Ü'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Ş', 'İ'],
  ['Z', 'X', 'C', 'V', 'B', 'N', 'M', 'Ö', 'Ç'],
];
export const DIGIT_ROWS = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['back', '0', 'go']];

const ALLOWED = /^[A-ZÇĞİÖŞÜ0-9]$/u;

/**
 * Bir tuşu isme uygular (saf fonksiyon; testlenir). Büyük harf `tr-TR`; baş boşluk ve çift boşluk yok;
 * boşluklar hariç en fazla `max`, en fazla `maxSpaces` boşluk.
 */
export function applyKey(value, key, { max = 12, maxSpaces = 2 } = {}) {
  if (key === 'back') return value.slice(0, -1);
  if (key === ' ') {
    if (!value || value.endsWith(' ') || (value.match(/ /g) || []).length >= maxSpaces) return value;
    return value + ' ';
  }
  const k = String(key).toLocaleUpperCase('tr-TR');
  if (!ALLOWED.test(k)) return value;
  if (value.replace(/ /g, '').length >= max) return value;
  return value + k;
}

export function keyboardHTML({ okLabel = T.name.ok } = {}) {
  const row = (keys) => `<div class="kbd-row">${keys.map((k) => `<button type="button" class="key" data-key="${k}" aria-label="${k}">${k}</button>`).join('')}</div>`;
  return `<div class="kbd arena-kbd" role="group" aria-label="Ekran klavyesi">${ROWS.map(row).join('')}
    <div class="kbd-row"><button type="button" class="key wide" data-key=" " aria-label="Boşluk">${T.name.space}</button>
    <button type="button" class="key act" data-key="back" aria-label="${T.name.erase}">${icon('backspace')} ${T.name.erase}</button>
    <button type="button" class="key go" data-key="go" aria-label="${okLabel}">${okLabel} ${icon('arrowRight')}</button></div></div>`;
}

export function digitPadHTML({ okLabel = 'Giriş' } = {}) {
  const label = (k) => (k === 'back' ? icon('backspace') : k === 'go' ? `${okLabel}` : k);
  const cls = (k) => (k === 'back' ? 'key act' : k === 'go' ? 'key go' : 'key');
  return `<div class="kbd arena-pad" role="group" aria-label="Rakam tuşları">${DIGIT_ROWS.map((r) => `<div class="kbd-row">${r.map((k) => `<button type="button" class="${cls(k)}" data-key="${k}" aria-label="${k === 'back' ? 'Sil' : k === 'go' ? okLabel : k}">${label(k)}</button>`).join('')}</div>`).join('')}</div>`;
}

/**
 * @param {HTMLElement} root `.kbd` kapsayıcısı
 * @param {{ timeout: Function, cleanup: Function }} ctx ekran bağlamı
 * @param {{ onKey: (k: string) => void, onSubmit: () => void, onBack?: () => void, sound?: () => void, physical?: boolean, digitsOnly?: boolean }} h
 * @returns {() => void} Klavyeyi ekran kapanmadan önce de devreden çıkarır.
 */
export function mountKeyboard(root, ctx, { onKey, onSubmit, onBack, sound, physical = true, digitsOnly = false }) {
  let repeat = null;
  const stopRepeat = () => { if (repeat) { clearTimeout(repeat.t); clearInterval(repeat.i); repeat = null; } };
  const press = (k) => (k === 'go' ? onSubmit() : onKey(k));
  const down = (e) => {
    const b = e.target.closest('[data-key]');
    if (!b || b.disabled) return;
    e.preventDefault();
    b.classList.add('is-press');
    setTimeout(() => b.classList.remove('is-press'), 130);
    sound?.();
    const k = b.dataset.key;
    press(k);
    if (k === 'back') {
      stopRepeat();
      repeat = { t: setTimeout(() => { repeat.i = setInterval(() => onKey('back'), 75); }, 420) };
    }
  };
  const click = (e) => {
    if (e.detail !== 0) return; // klavye ile odaklanmış tuş (Enter/Space)
    const b = e.target.closest('[data-key]');
    if (b && !b.disabled) press(b.dataset.key);
  };
  const noMenu = (e) => e.preventDefault();
  const onKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('#modal-root.is-open')) return;
    if (e.target?.closest?.('input, textarea, [contenteditable="true"]')) return;
    if (e.key === 'Enter') { e.preventDefault(); onSubmit(); }
    else if (e.key === 'Escape') { if (onBack) { e.preventDefault(); onBack(); } }
    else if (e.key === 'Backspace') { e.preventDefault(); onKey('back'); }
    else if (e.key === ' ' && !digitsOnly) { e.preventDefault(); onKey(' '); }
    else if (e.key.length === 1 && (digitsOnly ? /[0-9]/.test(e.key) : /[0-9a-zçğıöşüâîû]/i.test(e.key))) { e.preventDefault(); onKey(e.key.toLocaleUpperCase('tr-TR')); }
  };
  const listeners = [
    ['pointerdown', down], ['pointerup', stopRepeat], ['pointercancel', stopRepeat],
    ['pointerleave', stopRepeat], ['click', click], ['contextmenu', noMenu],
  ];
  listeners.forEach(([event, handler]) => root.addEventListener(event, handler));
  if (physical) window.addEventListener('keydown', onKeyDown);
  const dispose = () => {
    stopRepeat();
    listeners.forEach(([event, handler]) => root.removeEventListener(event, handler));
    if (physical) window.removeEventListener('keydown', onKeyDown);
  };
  ctx.cleanup(dispose);
  return dispose;
}
