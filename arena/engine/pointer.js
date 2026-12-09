/**
 * Yıldız Arena — dokunma / fare / kalem girdisi (spec 01 §8, 02 §4, 03 §3, 04 §1).
 *
 * `createPointerTracker` Pointer Events ile çoklu dokunmayı izler ve her parmak için kısa bir iz
 * (halka tampon, ayırmasız) tutar. Saf yardımcılar (`segmentCircleHit`, `trailSpeed`, `detectSwipe`)
 * DOM'a bağlı değildir ve hem `PointerTrail` hem `{x, y, t}[]` dizileriyle çalışır.
 *
 * Zaman birimi milisaniyedir (`PointerEvent.timeStamp`, `performance.now()` ile aynı taban).
 * Modül, DOM'a yalnız fonksiyonlar çağrıldığında dokunur; import anında yan etkisi yoktur.
 */

/** Bu öğelerde başlayan dokunuşlar izlenmez (HUD'daki "Çık" gibi düğmeler normal çalışsın). */
const DEFAULT_IGNORE = 'button, a[href], input, select, textarea, [data-pointer-ignore]';

/** Oyun alanına uygulanan satır içi stiller; `destroy()` önceki değerleri geri yükler. */
const GAME_STYLES = [
  ['touch-action', 'none'],
  ['user-select', 'none'],
  ['-webkit-user-select', 'none'],
  ['-webkit-touch-callout', 'none'],
  ['-webkit-tap-highlight-color', 'transparent'],
];

/** Varsayılan davranışı engellenen olaylar (uzun basma menüsü, çift tık, Safari kıstırma jestleri). */
const BLOCKED_EVENTS = ['contextmenu', 'dblclick', 'gesturestart', 'gesturechange', 'gestureend'];

/**
 * Sabit kapasiteli iz halka tamponu. Noktalar eskiden yeniye `0 … length-1` indeksleriyle okunur.
 * Yeni nokta eklendiğinde en yeni noktadan `windowMs` daha eski noktalar atılır; kapasite dolunca en eski düşer.
 * Bellek yalnız oluşturulurken ayrılır. Attract modu botları da aynı sınıfla iz çizebilir.
 */
export class PointerTrail {
  /**
   * @param {number} [capacity=16] En fazla nokta sayısı.
   * @param {number} [windowMs=120] İz penceresi (ms).
   */
  constructor(capacity = 16, windowMs = 120) {
    const cap = Math.max(2, Math.floor(capacity) || 2);
    /** @readonly */
    this.capacity = cap;
    /** İz penceresi (ms). */
    this.windowMs = windowMs > 0 ? windowMs : 120;
    /** @private */
    this._xs = new Float64Array(cap);
    /** @private */
    this._ys = new Float64Array(cap);
    /** @private */
    this._ts = new Float64Array(cap);
    /** @private */
    this._start = 0;
    /** Saklanan nokta sayısı. */
    this.length = 0;
    /** İzin ait olduğu `pointerId` (izleyici doldurur; yoksa -1). */
    this.pointerId = -1;
    /** `'touch' | 'mouse' | 'pen'` ya da boş. */
    this.pointerType = '';
    /** Parmak hâlâ ekranda mı. */
    this.active = false;
  }

  /** @param {number} i 0 = en eski */
  x(i) {
    return this._xs[(this._start + i) % this.capacity];
  }

  /** @param {number} i 0 = en eski */
  y(i) {
    return this._ys[(this._start + i) % this.capacity];
  }

  /** @param {number} i 0 = en eski */
  t(i) {
    return this._ts[(this._start + i) % this.capacity];
  }

  /**
   * Nokta ekler ve pencere dışına düşen eski noktaları atar.
   * @param {number} x
   * @param {number} y
   * @param {number} t ms
   */
  push(x, y, t) {
    const cap = this.capacity;
    if (this.length === cap) {
      this._start = (this._start + 1) % cap;
      this.length--;
    }
    const idx = (this._start + this.length) % cap;
    this._xs[idx] = x;
    this._ys[idx] = y;
    this._ts[idx] = t;
    this.length++;
    this.prune(t);
  }

  /**
   * `nowMs - windowMs`'den eski noktaları atar.
   * @param {number} nowMs
   */
  prune(nowMs) {
    const minT = nowMs - this.windowMs;
    const cap = this.capacity;
    while (this.length > 0 && this._ts[this._start] < minT) {
      this._start = (this._start + 1) % cap;
      this.length--;
    }
  }

  /** Tüm noktaları siler. */
  clear() {
    this._start = 0;
    this.length = 0;
  }
}

/**
 * @typedef {PointerTrail | ReadonlyArray<{ x: number, y: number, t: number }>} TrailLike
 */

function trailX(trail, i) {
  return typeof trail.x === 'function' ? trail.x(i) : trail[i].x;
}
function trailY(trail, i) {
  return typeof trail.y === 'function' ? trail.y(i) : trail[i].y;
}
function trailT(trail, i) {
  return typeof trail.t === 'function' ? trail.t(i) : trail[i].t;
}

/**
 * Doğru parçası (x1,y1)→(x2,y2) ile merkezi (cx,cy), yarıçapı r olan daire kesişiyor mu (sınır dahil)?
 * Kesici'nin "segment–daire kesişimi" çarpışması için (spec 02 §4). Nokta parçada (x1=x2, y1=y2) da çalışır.
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @param {number} cx
 * @param {number} cy
 * @param {number} r
 * @returns {boolean}
 */
export function segmentCircleHit(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let u = len2 > 0 ? ((cx - x1) * dx + (cy - y1) * dy) / len2 : 0;
  if (u < 0) u = 0;
  else if (u > 1) u = 1;
  const px = x1 + dx * u - cx;
  const py = y1 + dy * u - cy;
  return px * px + py * py <= r * r;
}

/**
 * İzin ortalama hızı (birim/sn): toplam yol uzunluğu ÷ ilk ve son nokta arasındaki süre.
 * 2'den az nokta ya da sıfır süre → 0.
 * @param {TrailLike | null | undefined} trail
 * @returns {number}
 */
export function trailSpeed(trail) {
  const n = trail ? trail.length : 0;
  if (n < 2) return 0;
  const dt = trailT(trail, n - 1) - trailT(trail, 0);
  if (!(dt > 0)) return 0;
  let dist = 0;
  let px = trailX(trail, 0);
  let py = trailY(trail, 0);
  for (let i = 1; i < n; i++) {
    const x = trailX(trail, i);
    const y = trailY(trail, i);
    dist += Math.hypot(x - px, y - py);
    px = x;
    py = y;
  }
  return dist / (dt / 1000);
}

/**
 * İzden kaydırma yönü. İlk ve son nokta arasındaki yer değiştirme `minDistance`tan, ortalama hız
 * `minSpeed`ten (birim/sn) küçük değilse baskın eksenin yönünü döndürür (eşitlikte yatay kazanır).
 * Ekran koordinatı: y aşağı doğru artar ("up" = y azalır). Süre 0 ise hız koşulu sağlanmış sayılır.
 * @param {TrailLike | null | undefined} trail
 * @param {{ minDistance?: number, minSpeed?: number }} [options]
 * @returns {'left' | 'right' | 'up' | 'down' | null}
 */
export function detectSwipe(trail, options) {
  const minDistance = options && options.minDistance !== undefined ? options.minDistance : 60;
  const minSpeed = options && options.minSpeed !== undefined ? options.minSpeed : 400;
  const n = trail ? trail.length : 0;
  if (n < 2) return null;
  const dx = trailX(trail, n - 1) - trailX(trail, 0);
  const dy = trailY(trail, n - 1) - trailY(trail, 0);
  const dist = Math.hypot(dx, dy);
  if (!(dist > 0) || dist < minDistance) return null;
  const dt = trailT(trail, n - 1) - trailT(trail, 0);
  const speed = dt > 0 ? dist / (dt / 1000) : Infinity;
  if (speed < minSpeed) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'left' : 'right';
  return dy < 0 ? 'up' : 'down';
}

/**
 * Geri çağrılara verilen bilgi nesnesi. **Aynı nesne her çağrıda yeniden kullanılır**; saklamayın, kopyalayın.
 * @typedef {object} PointerInfo
 * @property {number} pointerId
 * @property {string} pointerType `'touch' | 'mouse' | 'pen'`
 * @property {boolean} isPrimary
 * @property {number} x Eşlenmiş (oyun) koordinatı.
 * @property {number} y
 * @property {number} t Olay zamanı (ms, `PointerEvent.timeStamp`).
 * @property {number} prevX Aynı parmağın bir önceki noktası (onDown'da noktanın kendisi).
 * @property {number} prevY
 * @property {number} prevT
 * @property {boolean} cancelled `pointercancel` ile bittiyse `true` (yalnız onUp).
 * @property {PointerTrail} trail Bu parmağın izi.
 * @property {any} event Kaynak olay (getCoalescedEvents parçası olabilir).
 */

/**
 * @typedef {object} PointerTrackerOptions
 * @property {(info: PointerInfo) => void} [onDown]
 * @property {(info: PointerInfo) => void} [onMove] Her nokta için (birleştirilmiş olayların her biri dahil).
 * @property {(info: PointerInfo) => void} [onUp] `pointerup` ya da `pointercancel`.
 * @property {(clientX: number, clientY: number, out: { x: number, y: number }) => { x: number, y: number }} [mapPoint]
 *   İstemci koordinatını oyun koordinatına çevirir (ör. `stage.toVirtual`). `out` doldurulup döndürülürse
 *   ayırma olmaz. Verilmezse öğeye göre CSS pikseli (öğe konumu her `pointerdown`'da okunur).
 * @property {number} [trailMs=120] İz penceresi (ms).
 * @property {number} [maxTrail=16] İz başına en fazla nokta.
 * @property {number} [maxPointers=10] Aynı anda izlenecek en fazla parmak; fazlası yok sayılır.
 * @property {string} [ignoreSelector] Bu seçiciye uyan öğelerde başlayan dokunuşlar izlenmez.
 * @property {boolean} [capture=true] `setPointerCapture` kullanılsın mı.
 * @property {() => number} [now] Saat (ms), `getTrail`/`forEachTrail` budaması için. Varsayılan `performance.now()`.
 */

/**
 * @typedef {object} PointerTracker
 * @property {(pointerId: number, nowMs?: number) => PointerTrail | null} getTrail Parmağın izi (bitmiş parmaklar
 *   için de iz sönene dek döner); `nowMs - trailMs`ten eski noktalar budanır.
 * @property {(fn: (trail: PointerTrail) => void, nowMs?: number) => void} forEachTrail Boş olmayan tüm izleri
 *   (etkin + sönmekte olan) gezer; bıçak izi çizimi için.
 * @property {() => number[]} activePointers Ekrandaki parmakların kimlikleri. **Dönen dizi yeniden kullanılır.**
 * @property {() => void} destroy Tüm dinleyicileri, yakalamaları ve stilleri geri alır.
 */

/**
 * Bir öğe (oyun alanı) üzerinde Pointer Events izleyicisi kurar: fare + dokunma + kalem, çoklu dokunma,
 * `setPointerCapture`, `getCoalescedEvents()`; `touch-action:none`, `user-select:none`,
 * `-webkit-touch-callout:none` uygular; `contextmenu`, `dblclick` ve `gesture*` olaylarını engeller.
 * @param {HTMLElement} element
 * @param {PointerTrackerOptions} [options]
 * @returns {PointerTracker}
 */
export function createPointerTracker(element, options) {
  if (!element || typeof element.addEventListener !== 'function') {
    throw new TypeError('createPointerTracker: geçerli bir öğe gerekli.');
  }
  const opts = options || {};
  let onDown = typeof opts.onDown === 'function' ? opts.onDown : null;
  let onMove = typeof opts.onMove === 'function' ? opts.onMove : null;
  let onUp = typeof opts.onUp === 'function' ? opts.onUp : null;
  const mapPoint = typeof opts.mapPoint === 'function' ? opts.mapPoint : null;
  const trailMs = opts.trailMs > 0 ? opts.trailMs : 120;
  const maxTrail = opts.maxTrail > 1 ? Math.floor(opts.maxTrail) : 16;
  const maxPointers = opts.maxPointers > 0 ? Math.floor(opts.maxPointers) : 10;
  const ignoreSelector = typeof opts.ignoreSelector === 'string' ? opts.ignoreSelector : DEFAULT_IGNORE;
  const capture = opts.capture !== false;
  const now = typeof opts.now === 'function' ? opts.now : () => globalThis.performance.now();

  /**
   * @typedef {{ trail: PointerTrail, pointerId: number, active: boolean, endedAt: number,
   *   lastX: number, lastY: number, lastT: number }} Slot
   */
  /** @type {Slot[]} */
  const slots = [];
  /** @type {number[]} */
  const activeIds = [];
  /** @type {PointerInfo} */
  const info = {
    pointerId: 0,
    pointerType: '',
    isPrimary: false,
    x: 0,
    y: 0,
    t: 0,
    prevX: 0,
    prevY: 0,
    prevT: 0,
    cancelled: false,
    trail: /** @type {any} */ (null),
    event: null,
  };
  const scratch = { x: 0, y: 0 };
  let originX = 0;
  let originY = 0;
  let destroyed = false;

  const style = element.style;
  /** @type {Array<[string, string, string]>} */
  const savedStyles = [];
  if (style && typeof style.setProperty === 'function') {
    for (const [prop, value] of GAME_STYLES) {
      savedStyles.push([prop, style.getPropertyValue(prop), style.getPropertyPriority(prop)]);
      style.setProperty(prop, value);
    }
  }

  function cacheOrigin() {
    if (typeof element.getBoundingClientRect !== 'function') return;
    const rect = element.getBoundingClientRect();
    originX = rect.left;
    originY = rect.top;
  }

  /** İstemci koordinatını `scratch`a eşler. */
  function map(clientX, clientY) {
    if (mapPoint) {
      const p = mapPoint(clientX, clientY, scratch);
      if (p && p !== scratch) {
        scratch.x = p.x;
        scratch.y = p.y;
      }
    } else {
      scratch.x = clientX - originX;
      scratch.y = clientY - originY;
    }
  }

  function shouldIgnore(e) {
    if (!ignoreSelector) return false;
    const target = e.target;
    if (!target || target === element || typeof target.closest !== 'function') return false;
    const hit = target.closest(ignoreSelector);
    if (!hit || hit === element) return false;
    return typeof element.contains === 'function' ? element.contains(hit) : true;
  }

  function findActive(pointerId) {
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (s.active && s.pointerId === pointerId) return s;
    }
    return null;
  }

  function acquireSlot(pointerId) {
    const existing = findActive(pointerId);
    if (existing) return existing;
    /** @type {Slot | null} */
    let best = null;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s.active && (!best || s.endedAt < best.endedAt)) best = s;
    }
    if (best) return best;
    if (slots.length >= maxPointers) return null;
    const slot = {
      trail: new PointerTrail(maxTrail, trailMs),
      pointerId: -1,
      active: false,
      endedAt: -Infinity,
      lastX: 0,
      lastY: 0,
      lastT: 0,
    };
    slots.push(slot);
    return slot;
  }

  function fillInfo(slot, e, x, y, t) {
    info.pointerId = slot.pointerId;
    info.pointerType = slot.trail.pointerType;
    info.isPrimary = !!e.isPrimary;
    info.x = x;
    info.y = y;
    info.t = t;
    info.prevX = slot.lastX;
    info.prevY = slot.lastY;
    info.prevT = slot.lastT;
    info.cancelled = false;
    info.trail = slot.trail;
    info.event = e;
  }

  function eventTime(ev, fallback) {
    const t = ev && ev.timeStamp;
    return t > 0 ? t : fallback;
  }

  function handleDown(e) {
    if (destroyed || shouldIgnore(e)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const slot = acquireSlot(e.pointerId);
    if (!slot) return;
    if (e.cancelable && typeof e.preventDefault === 'function') e.preventDefault();
    if (capture && typeof element.setPointerCapture === 'function') {
      try {
        element.setPointerCapture(e.pointerId);
      } catch {
        // Yapay olaylarda yakalama başarısız olabilir; izleme yine çalışır.
      }
    }
    if (!mapPoint) cacheOrigin();
    map(e.clientX, e.clientY);
    const t = eventTime(e, now());
    const trail = slot.trail;
    trail.clear();
    trail.pointerId = e.pointerId;
    trail.pointerType = e.pointerType || '';
    trail.active = true;
    slot.pointerId = e.pointerId;
    slot.active = true;
    slot.lastX = scratch.x;
    slot.lastY = scratch.y;
    slot.lastT = t;
    trail.push(scratch.x, scratch.y, t);
    if (onDown) {
      fillInfo(slot, e, scratch.x, scratch.y, t);
      onDown(info);
    }
  }

  function addPoint(slot, ev, parentTime) {
    map(ev.clientX, ev.clientY);
    const t = eventTime(ev, parentTime);
    slot.trail.push(scratch.x, scratch.y, t);
    if (onMove) {
      fillInfo(slot, ev, scratch.x, scratch.y, t);
      onMove(info);
    }
    slot.lastX = scratch.x;
    slot.lastY = scratch.y;
    slot.lastT = t;
  }

  function handleMove(e) {
    if (destroyed) return;
    const slot = findActive(e.pointerId);
    if (!slot) return;
    const parentTime = eventTime(e, now());
    const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    if (list && list.length > 0) {
      for (let i = 0; i < list.length; i++) addPoint(slot, list[i], parentTime);
    } else {
      addPoint(slot, e, parentTime);
    }
  }

  function handleUp(e) {
    if (destroyed) return;
    const slot = findActive(e.pointerId);
    if (!slot) return;
    const cancelled = e.type === 'pointercancel';
    const t = eventTime(e, now());
    let x = slot.lastX;
    let y = slot.lastY;
    if (!cancelled && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
      map(e.clientX, e.clientY);
      x = scratch.x;
      y = scratch.y;
      if (x !== slot.lastX || y !== slot.lastY) slot.trail.push(x, y, t);
    }
    slot.active = false;
    slot.trail.active = false;
    slot.endedAt = t;
    if (capture && typeof element.releasePointerCapture === 'function') {
      try {
        if (typeof element.hasPointerCapture !== 'function' || element.hasPointerCapture(e.pointerId)) {
          element.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Yakalama zaten bırakılmış olabilir.
      }
    }
    if (onUp) {
      fillInfo(slot, e, x, y, t);
      info.cancelled = cancelled;
      onUp(info);
    }
    slot.lastX = x;
    slot.lastY = y;
    slot.lastT = t;
  }

  function block(e) {
    if (e.cancelable !== false && typeof e.preventDefault === 'function') e.preventDefault();
  }

  const listeners = /** @type {Array<[string, (e: any) => void, any]>} */ ([
    ['pointerdown', handleDown, { passive: false }],
    ['pointermove', handleMove, { passive: true }],
    ['pointerup', handleUp, { passive: true }],
    ['pointercancel', handleUp, { passive: true }],
  ]);
  for (const type of BLOCKED_EVENTS) listeners.push([type, block, { passive: false }]);
  for (const [type, fn, listenerOptions] of listeners) element.addEventListener(type, fn, listenerOptions);

  return {
    getTrail(pointerId, nowMs) {
      /** @type {Slot | null} */
      let found = findActive(pointerId);
      if (!found) {
        for (let i = 0; i < slots.length; i++) {
          const s = slots[i];
          if (s.pointerId === pointerId && (!found || s.endedAt > found.endedAt)) found = s;
        }
      }
      if (!found) return null;
      found.trail.prune(nowMs === undefined ? now() : nowMs);
      return found.trail;
    },
    forEachTrail(fn, nowMs) {
      const t = nowMs === undefined ? now() : nowMs;
      for (let i = 0; i < slots.length; i++) {
        const trail = slots[i].trail;
        trail.prune(t);
        if (trail.length > 0) fn(trail);
      }
    },
    activePointers() {
      let n = 0;
      for (let i = 0; i < slots.length; i++) {
        if (slots[i].active) activeIds[n++] = slots[i].pointerId;
      }
      if (activeIds.length !== n) activeIds.length = n;
      return activeIds;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const [type, fn, listenerOptions] of listeners) element.removeEventListener(type, fn, listenerOptions);
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        if (s.active && capture && typeof element.releasePointerCapture === 'function') {
          try {
            element.releasePointerCapture(s.pointerId);
          } catch {
            // Yakalama zaten bırakılmış olabilir.
          }
        }
      }
      slots.length = 0;
      activeIds.length = 0;
      if (style && typeof style.setProperty === 'function') {
        for (const [prop, value, priority] of savedStyles) {
          if (value) style.setProperty(prop, value, priority);
          else style.removeProperty(prop);
        }
      }
      onDown = null;
      onMove = null;
      onUp = null;
      info.trail = /** @type {any} */ (null);
      info.event = null;
    },
  };
}
