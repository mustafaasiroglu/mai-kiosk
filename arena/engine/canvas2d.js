/**
 * Yıldız Arena — Canvas 2D sahnesi (Lezzet Kesici ve 2D oyunlar için).
 *
 * Oyun her zaman SANAL birimle (varsayılan 1920×1080) çizer; sahne en-boy oranını koruyarak
 * kapsayıcıya sığar (letterbox). Boşta kalan şeritlerde kapsayıcının kendi arka planı (tema gradyanı)
 * görünür (spec 01 §8). `devicePixelRatio` en fazla `maxDpr` (performans modunda 1) ile sınırlanır (spec 01 §12).
 *
 * Modül, DOM'a yalnız fonksiyonlar çağrıldığında dokunur; import anında yan etkisi yoktur.
 */

/**
 * @typedef {{ width: number, height: number, left: number, top: number, scale: number }} FitRect
 */

/**
 * Saf letterbox hesabı: `w×h` boyutlu içeriği `cw×ch` kapsayıcıya en-boy oranını koruyarak ortalar.
 * @param {number} cw Kapsayıcı genişliği (CSS px).
 * @param {number} ch Kapsayıcı yüksekliği (CSS px).
 * @param {number} w İçerik (sanal) genişliği.
 * @param {number} h İçerik (sanal) yüksekliği.
 * @param {FitRect} [out] Ayırmasız kullanım için doldurulacak nesne.
 * @returns {FitRect} `scale` = CSS px / sanal birim; kapsayıcı boşsa her şey 0.
 */
export function fitContain(cw, ch, w, h, out) {
  const r = out || { width: 0, height: 0, left: 0, top: 0, scale: 0 };
  if (!(cw > 0) || !(ch > 0) || !(w > 0) || !(h > 0)) {
    r.width = 0;
    r.height = 0;
    r.left = 0;
    r.top = 0;
    r.scale = 0;
    return r;
  }
  const scale = Math.min(cw / w, ch / h);
  r.scale = scale;
  r.width = w * scale;
  r.height = h * scale;
  r.left = (cw - r.width) / 2;
  r.top = (ch - r.height) / 2;
  return r;
}

/**
 * Sahne tuvalinin mutlak konumlanabilmesi için kapsayıcı `static` ise `relative` yapar.
 * @param {any} container
 * @param {any} win
 * @returns {(() => void) | null} Geri alma fonksiyonu (değişiklik yapılmadıysa `null`).
 */
export function ensurePositioned(container, win) {
  if (!win || typeof win.getComputedStyle !== 'function' || !container.style) return null;
  let position = '';
  try {
    position = win.getComputedStyle(container).position;
  } catch {
    return null;
  }
  if (position && position !== 'static') return null;
  const previous = container.style.position;
  container.style.position = 'relative';
  return () => {
    container.style.position = previous;
  };
}

/**
 * @typedef {object} CanvasStageOptions
 * @property {number} [width=1920] Sanal genişlik.
 * @property {number} [height=1080] Sanal yükseklik.
 * @property {number} [maxDpr=2] En yüksek cihaz piksel oranı.
 * @property {boolean} [perfMode=false] Performans modu: DPR = 1.
 * @property {boolean} [alpha=true] Saydam tuval (kapsayıcı arka planı görünsün).
 * @property {(stage: CanvasStage) => void} [onResize] Boyut değişince (tuval temizlenmiş olur; duraklatılmış
 *   oyun burada bir kez yeniden çizebilir).
 */

/**
 * @typedef {object} CanvasStage
 * @property {HTMLCanvasElement} canvas
 * @property {CanvasRenderingContext2D} ctx Dönüşümü ayarlı: (0,0)–(width,height) sanal birim.
 * @property {number} width Sanal genişlik.
 * @property {number} height Sanal yükseklik.
 * @property {number} dpr Kullanılan cihaz piksel oranı.
 * @property {number} scale CSS pikseli / sanal birim (cihaz pikseli için × `dpr`).
 * @property {(clientX: number, clientY: number, out?: { x: number, y: number }) => { x: number, y: number }} toVirtual
 *   İstemci (ekran) koordinatını sanal birime çevirir; letterbox şeridindeki noktalar 0–width/height dışına düşer.
 *   `out` verilirse ayırma yapılmaz (pointer izleyicinin `mapPoint`i olarak doğrudan kullanılabilir).
 * @property {() => void} resize Ölçüleri yeniden hesaplar (ResizeObserver kendiliğinden çağırır).
 * @property {(on: boolean) => void} setPerfMode Performans modunu değiştirir ve yeniden boyutlar.
 * @property {() => void} destroy Gözlemcileri ve dinleyicileri kaldırır, tuvali DOM'dan çıkarır, belleği bırakır.
 */

/**
 * Kapsayıcının içine sanal çözünürlüklü, letterbox'lı bir Canvas 2D sahnesi kurar.
 * @param {HTMLElement} container
 * @param {CanvasStageOptions} [options]
 * @returns {CanvasStage}
 */
export function createCanvasStage(container, options) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('createCanvasStage: geçerli bir kapsayıcı öğe gerekli.');
  }
  const opts = options || {};
  const width = opts.width > 0 ? opts.width : 1920;
  const height = opts.height > 0 ? opts.height : 1080;
  const maxDpr = opts.maxDpr > 0 ? opts.maxDpr : 2;
  let perfMode = !!opts.perfMode;
  let onResize = typeof opts.onResize === 'function' ? opts.onResize : null;

  const doc = container.ownerDocument || /** @type {any} */ (globalThis).document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('createCanvasStage: belge (document) bulunamadı.');
  }
  const win = doc.defaultView || globalThis;
  const canvas = doc.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: opts.alpha !== false });
  if (!ctx) throw new Error('createCanvasStage: 2D çizim bağlamı alınamadı.');

  canvas.style.position = 'absolute';
  canvas.style.display = 'block';
  canvas.style.left = '0px';
  canvas.style.top = '0px';

  const restorePosition = ensurePositioned(container, win);
  container.appendChild(canvas);

  const fit = { width: 0, height: 0, left: 0, top: 0, scale: 0 };
  let dpr = 1;
  let originLeft = 0;
  let originTop = 0;
  let originDirty = true;
  let destroyed = false;
  /** @type {any} */
  let observer = null;

  function markDirty() {
    originDirty = true;
  }

  function refreshOrigin() {
    originDirty = false;
    let left = 0;
    let top = 0;
    if (typeof container.getBoundingClientRect === 'function') {
      const rect = container.getBoundingClientRect();
      left = rect.left;
      top = rect.top;
    }
    originLeft = left + (container.clientLeft || 0) + fit.left;
    originTop = top + (container.clientTop || 0) + fit.top;
  }

  function resize() {
    if (destroyed) return;
    const raw = perfMode ? 1 : Number(win.devicePixelRatio) || 1;
    dpr = Math.min(maxDpr, raw > 0 ? raw : 1);
    fitContain(container.clientWidth || 0, container.clientHeight || 0, width, height, fit);
    const bw = Math.max(1, Math.round(fit.width * dpr));
    const bh = Math.max(1, Math.round(fit.height * dpr));
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    canvas.style.width = `${fit.width}px`;
    canvas.style.height = `${fit.height}px`;
    canvas.style.left = `${fit.left}px`;
    canvas.style.top = `${fit.top}px`;
    ctx.setTransform(bw / width, 0, 0, bh / height, 0, 0);
    originDirty = true;
    if (onResize) onResize(stage);
  }

  function onWindowResize() {
    resize();
  }

  /** @type {CanvasStage} */
  const stage = {
    canvas,
    ctx,
    width,
    height,
    get dpr() {
      return dpr;
    },
    get scale() {
      return fit.scale;
    },
    toVirtual(clientX, clientY, out) {
      const o = out || { x: 0, y: 0 };
      if (originDirty) refreshOrigin();
      if (fit.scale > 0) {
        o.x = (clientX - originLeft) / fit.scale;
        o.y = (clientY - originTop) / fit.scale;
      } else {
        o.x = 0;
        o.y = 0;
      }
      return o;
    },
    resize,
    setPerfMode(on) {
      perfMode = !!on;
      resize();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (observer) observer.disconnect();
      observer = null;
      if (typeof win.removeEventListener === 'function') {
        win.removeEventListener('resize', onWindowResize);
        win.removeEventListener('scroll', markDirty, true);
      }
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvas.width = 0;
      canvas.height = 0;
      if (restorePosition) restorePosition();
      onResize = null;
    },
  };

  const RO = win.ResizeObserver;
  if (typeof RO === 'function') {
    observer = new RO(() => resize());
    observer.observe(container);
  }
  if (typeof win.addEventListener === 'function') {
    win.addEventListener('resize', onWindowResize);
    win.addEventListener('scroll', markDirty, { capture: true, passive: true });
  }
  resize();
  return stage;
}
