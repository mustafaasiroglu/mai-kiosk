/**
 * Yıldız Arena — sabit adımlı oyun döngüsü (spec 01 §6: "1/120 sn mantık + interpolasyonlu render").
 *
 * - Mantık `update(step)` ile her zaman AYNI adım süresiyle ilerler; kare hızı (30 / 60 / 144 FPS)
 *   oyun sonucunu değiştirmez.
 * - `render(alpha)` kare başına bir kez çağrılır; `alpha ∈ [0, 1)` son iki mantık durumu arasındaki orandır.
 * - Tek karede işlenecek süre `maxFrameSec` ile kırpılır (takılmadan sonra "ölüm sarmalı" olmaz).
 * - Sekme gizlenince (`visibilitychange`) döngü kendiliğinden duraklar; görünür olunca gizli kalınan
 *   süre simüle EDİLMEDEN devam eder.
 * - Döngü içinde kare başına nesne/dizi ayrılmaz (yalnız sayılar).
 *
 * Modül, tarayıcı API'lerine yalnız fonksiyonlar çağrıldığında dokunur; import anında yan etkisi yoktur.
 */

/** Kayan nokta yuvarlamasını tolere eden pay (sn); 60 Hz karede 1/120 adımla tam 2 adım çalışır. */
const EPS = 1e-9;

function noop() {}

function defaultNow() {
  return globalThis.performance.now();
}

/**
 * @typedef {object} LoopOptions
 * @property {number} [step=1/120] Mantık adımı (sn).
 * @property {number} [maxFrameSec=0.25] Tek karede simüle edilecek en uzun süre (sn); `step`ten küçük olamaz.
 * @property {(dtSec: number, simTimeSec: number) => void} update Sabit adım mantığı. `dtSec` her zaman `step`tir;
 *   `simTimeSec` bu adım dahil toplam simüle edilmiş süredir.
 * @property {(alpha: number, nowMs: number) => void} [render] Kare başına bir kez. `nowMs` döngü saatinin bu kare
 *   için okunan değeri (varsayılan saat `performance.now()`; FPS izleyicisine doğrudan verilebilir).
 * @property {() => number} [now] Saat (ms). Varsayılan `performance.now()`.
 * @property {(cb: (ts: number) => void) => any} [raf] Kare isteği. Varsayılan `requestAnimationFrame`
 *   (yoksa ~60 Hz `setTimeout`).
 * @property {(id: any) => void} [caf] Kare iptali. Varsayılan `cancelAnimationFrame` (yoksa `clearTimeout`).
 * @property {{ hidden?: boolean, addEventListener: Function, removeEventListener: Function } | null} [doc]
 *   `visibilitychange` için belge. Verilmezse `globalThis.document`; `null` → görünürlük izlenmez.
 * @property {(error: unknown) => void} [onError] `update`/`render` hata fırlatırsa döngü durur ve bu çağrılır.
 *   Verilmezse döngü durur ve hata yeniden fırlatılır.
 * @property {number} [maxFps=0] Kare hızı üst sınırı (0 = sınırsız). Attract modları için 30 (spec 02 §8,
 *   03 §11, 04 §6): aradaki rAF kareleri atlanır, mantık yine sabit adımla ilerler.
 */

/**
 * @typedef {object} GameLoop
 * @property {() => void} start Döngüyü başlatır (çalışıyorsa ya da yok edildiyse etkisizdir).
 *   Biriktirici sıfırlanır; `simTime` korunur.
 * @property {() => void} stop Durdurur; bekleyen kareyi ve `visibilitychange` dinleyicisini kaldırır.
 * @property {() => void} pause Kullanıcı duraklatması (ör. "Çık" onay diyaloğu). Kare istenmez, CPU harcanmaz.
 * @property {() => void} resume Duraklatmadan zaman sıçraması olmadan devam eder.
 * @property {() => void} destroy `stop()` + geri çağrı referanslarını bırakır; sonrasında `start()` etkisizdir.
 * @property {(timestampMs: number) => number} simTimeAt Saat değerini (ör. `PointerEvent.timeStamp`) oyun
 *   saatine (sn) çevirir. Gofret Kulesi'nin "dokunuşun gerçek anı" kuralı için (spec 04 §1).
 * @property {boolean} running Başlatılmış ve durdurulmamış mı (duraklatılmış olsa bile `true`).
 * @property {boolean} paused Kullanıcı ya da sekme gizlenmesi nedeniyle duraklatılmış mı.
 * @property {number} simTime Toplam simüle edilmiş süre (sn) = adım sayısı × `step`.
 * @property {number} step Mantık adımı (sn).
 */

/**
 * Sabit adımlı biriktirici + interpolasyonlu render döngüsü oluşturur.
 * @param {LoopOptions} options
 * @returns {GameLoop}
 */
export function createLoop(options) {
  const opts = options || /** @type {LoopOptions} */ ({});
  const step = opts.step === undefined ? 1 / 120 : opts.step;
  const maxFrameSec = opts.maxFrameSec === undefined ? 0.25 : opts.maxFrameSec;
  if (typeof opts.update !== 'function') {
    throw new TypeError('createLoop: update(dtSec) fonksiyonu zorunlu.');
  }
  if (!(step > 0) || !Number.isFinite(step)) {
    throw new RangeError('createLoop: step pozitif ve sonlu bir sayı olmalı.');
  }
  if (!(maxFrameSec >= step) || !Number.isFinite(maxFrameSec)) {
    throw new RangeError('createLoop: maxFrameSec sonlu olmalı ve step değerinden küçük olmamalı.');
  }

  // 2 ms pay: 60 Hz ekranda 30 FPS sınırı rAF titremesine rağmen her ikinci karede çizer.
  const minFrameMs = opts.maxFps > 0 ? Math.max(0, 1000 / opts.maxFps - 2) : 0;
  let update = opts.update;
  let render = typeof opts.render === 'function' ? opts.render : noop;
  let onError = typeof opts.onError === 'function' ? opts.onError : null;
  const now = typeof opts.now === 'function' ? opts.now : defaultNow;

  const g = /** @type {any} */ (globalThis);
  let requestFrame = opts.raf;
  let cancelFrameFn = opts.caf;
  if (typeof requestFrame !== 'function') {
    if (typeof g.requestAnimationFrame === 'function') {
      requestFrame = g.requestAnimationFrame.bind(g);
      cancelFrameFn = typeof cancelFrameFn === 'function' ? cancelFrameFn : g.cancelAnimationFrame.bind(g);
    } else {
      requestFrame = (cb) => setTimeout(cb, 16, now());
      cancelFrameFn = typeof cancelFrameFn === 'function' ? cancelFrameFn : clearTimeout;
    }
  }
  if (typeof cancelFrameFn !== 'function') cancelFrameFn = noop;
  const doc = opts.doc === undefined ? (g.document || null) : opts.doc;

  let running = false;
  let userPaused = false;
  let hiddenPaused = false;
  let destroyed = false;
  let listening = false;
  let hasFrame = false;
  /** @type {any} */
  let frameId = 0;
  let last = 0;
  let acc = 0;
  /** Adım sayacı: simTime = steps × step (toplama yerine çarpım → uzun oyunda kayma birikmez). */
  let steps = 0;
  let simTime = 0;

  function schedule() {
    if (hasFrame) return;
    hasFrame = true;
    frameId = requestFrame(tick);
  }

  function cancelFrame() {
    if (!hasFrame) return;
    hasFrame = false;
    cancelFrameFn(frameId);
  }

  /** Zaman sıçraması olmadan (yeniden) başla: saat referansı şimdi, biriktirici boş. */
  function restartClock() {
    last = now();
    acc = 0;
    schedule();
  }

  function onVisibility() {
    if (!running || !doc) return;
    if (doc.hidden) {
      if (!hiddenPaused) {
        hiddenPaused = true;
        cancelFrame();
      }
    } else if (hiddenPaused) {
      hiddenPaused = false;
      if (!userPaused) restartClock();
    }
  }

  function listen() {
    if (listening || !doc || typeof doc.addEventListener !== 'function') return;
    doc.addEventListener('visibilitychange', onVisibility);
    listening = true;
  }

  function unlisten() {
    if (!listening) return;
    listening = false;
    doc.removeEventListener('visibilitychange', onVisibility);
  }

  function halt() {
    running = false;
    userPaused = false;
    hiddenPaused = false;
    cancelFrame();
    unlisten();
  }

  function tick() {
    hasFrame = false;
    if (!running || userPaused || hiddenPaused) return;
    const t = now();
    if (minFrameMs > 0 && t - last < minFrameMs) {
      schedule();
      return;
    }
    let frame = (t - last) / 1000;
    last = t;
    if (!(frame > 0)) frame = 0;
    else if (frame > maxFrameSec) frame = maxFrameSec;
    acc += frame;
    // Sonraki kare önce istenir; update/render içinde stop()/pause() çağrılırsa iptal edilir.
    schedule();
    try {
      while (acc + EPS >= step) {
        acc -= step;
        simTime = ++steps * step;
        update(step, simTime);
        if (!running || userPaused || hiddenPaused) return;
      }
      render(acc > 0 ? acc / step : 0, t);
    } catch (error) {
      halt();
      if (onError) onError(error);
      else throw error;
    }
  }

  return {
    start() {
      if (destroyed || running) return;
      running = true;
      userPaused = false;
      listen();
      hiddenPaused = !!(doc && doc.hidden);
      if (hiddenPaused) acc = 0;
      else restartClock();
    },
    stop() {
      if (!running) return;
      halt();
    },
    pause() {
      if (!running || userPaused) return;
      userPaused = true;
      cancelFrame();
    },
    resume() {
      if (!running || !userPaused) return;
      userPaused = false;
      if (!hiddenPaused) restartClock();
    },
    destroy() {
      halt();
      destroyed = true;
      update = noop;
      render = noop;
      onError = null;
    },
    simTimeAt(timestampMs) {
      const pending = acc > 0 ? acc : 0;
      if (!running || userPaused || hiddenPaused) return simTime + pending;
      let ahead = (timestampMs - last) / 1000;
      if (ahead > maxFrameSec) ahead = maxFrameSec;
      return simTime + pending + ahead;
    },
    get running() {
      return running;
    },
    get paused() {
      return running && (userPaused || hiddenPaused);
    },
    get simTime() {
      return simTime;
    },
    get step() {
      return step;
    },
  };
}
