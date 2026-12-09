/**
 * Yıldız Koşusu — girdi bağdaştırıcısı (spec 03 §3).
 * - Dokunmatik / fare kaydırma: parmak başladığı noktadan 40 px uzaklaşınca karar verilir (bırakmayı beklemez); baskın
 *   eksen yönü belirler (eşitlikte yatay); bir dokunuşta tek komut. Pointer Events + `setPointerCapture` (motorun
 *   `createPointerTracker`'ı: touch-action:none, kıstırma / uzun basma engeli).
 * - Klavye: ← → / A D şerit, ↑ / W / Boşluk zıpla, ↓ / S kay (tuş basılı tutulunca tekrar etmez).
 * - Komut, olayın zaman damgasıyla (`event.timeStamp`) bildirilir; oturum bunu oyun saatine çevirir.
 * Kare başına ve dokunuş başına ayırma yok (sabit parmak yuvaları).
 */
import { createPointerTracker } from '../../engine/pointer.js';

/** Klavye eşlemi (KeyboardEvent.code; düzenden bağımsız konum). */
export const KEY_CODES = Object.freeze({
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'up',
  KeyW: 'up',
  Space: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
});
/** `code` yoksa `key` ile (eski tarayıcı / sanal klavye). */
const KEY_NAMES = Object.freeze({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', ' ': 'up', Spacebar: 'up', a: 'left', A: 'left', d: 'right', D: 'right', w: 'up', W: 'up', s: 'down', S: 'down' });

/** Bu öğelerde (ve diyaloglarda) klavye oyuna gitmez. */
const KEY_IGNORE = 'button, a[href], input, textarea, select, [contenteditable="true"], [role="dialog"]';

/**
 * Saf karar: başlangıçtan yer değiştirme (dx, dy; ekran pikseli, y aşağı) eşiği geçti mi? Baskın eksenin yönü.
 * @returns {'left' | 'right' | 'up' | 'down' | null}
 */
export function decideSwipe(dx, dy, threshold = 40) {
  if (!(Math.hypot(dx, dy) >= threshold)) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'left' : 'right';
  return dy < 0 ? 'up' : 'down';
}

/** KeyboardEvent → komut ya da null. */
export function keyCommand(e) {
  return KEY_CODES[e.code] || KEY_NAMES[e.key] || null;
}

const SLOTS = 10;

/**
 * @param {HTMLElement} element  oyun alanı
 * @param {object} opts
 * @param {(cmd: 'left' | 'right' | 'up' | 'down', tMs: number, source: 'touch' | 'key') => void} opts.onCommand
 * @param {(pointer: boolean) => void} [opts.onActivity]  her girdide (platformun 20 sn hareketsizlik sayacı)
 * @param {() => boolean} [opts.enabled]   klavye yalnız oyun koşarken yakalanır (sayfa kaydırması engellenir)
 * @param {number} [opts.threshold=40]
 */
export function createInput(element, opts) {
  const threshold = opts.threshold > 0 ? opts.threshold : 40;
  const doc = element.ownerDocument;
  const win = (doc && doc.defaultView) || globalThis;
  const enabled = typeof opts.enabled === 'function' ? opts.enabled : () => true;
  let onCommand = opts.onCommand;
  let onActivity = typeof opts.onActivity === 'function' ? opts.onActivity : null;
  const slots = [];
  for (let i = 0; i < SLOTS; i++) slots.push({ id: -1, x0: 0, y0: 0, used: false, on: false });
  let destroyed = false;
  let swipes = 0;
  let keys = 0;

  function slotOf(id, create) {
    for (const s of slots) if (s.on && s.id === id) return s;
    if (!create) return null;
    for (const s of slots) if (!s.on) return s;
    return null;
  }

  const pointer = createPointerTracker(element, {
    trailMs: 250,
    onDown(i) {
      if (destroyed) return;
      onActivity?.(true);
      const s = slotOf(i.pointerId, true);
      if (!s) return;
      s.on = true;
      s.id = i.pointerId;
      s.x0 = i.x;
      s.y0 = i.y;
      s.used = false;
    },
    onMove(i) {
      if (destroyed) return;
      const s = slotOf(i.pointerId, false);
      if (!s) return;
      onActivity?.(true);
      if (s.used) return; // bir dokunuşta tek komut
      const cmd = decideSwipe(i.x - s.x0, i.y - s.y0, threshold);
      if (!cmd) return;
      s.used = true;
      swipes++;
      onCommand?.(cmd, i.t, 'touch');
    },
    onUp(i) {
      const s = slotOf(i.pointerId, false);
      if (s) s.on = false;
    },
  });

  const onKey = (e) => {
    if (destroyed) return;
    const cmd = keyCommand(e);
    if (!cmd) return;
    const target = e.target;
    if (target && target !== doc.body && typeof target.closest === 'function' && target.closest(KEY_IGNORE)) return;
    if (!enabled()) return;
    if (typeof e.preventDefault === 'function') e.preventDefault();
    onActivity?.(false);
    if (e.repeat) return;
    keys++;
    onCommand?.(cmd, e.timeStamp > 0 ? e.timeStamp : win.performance.now(), 'key');
  };
  win.addEventListener('keydown', onKey);

  return {
    /** Karar verilmiş kaydırma sayısı (dokunuş başına en çok bir). */
    get swipes() {
      return swipes;
    },
    /** Oyuna giden klavye komutu sayısı (tekrar eden tuş hariç). */
    get keys() {
      return keys;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      pointer.destroy();
      win.removeEventListener('keydown', onKey);
      onCommand = null;
      onActivity = null;
    },
  };
}
