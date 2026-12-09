/**
 * Yıldız Arena — Three.js sahne başlatıcı (Gofret Kulesi ve Yıldız Koşusu için).
 *
 * - three.js `arena/vendor/three/` altındaki sabit kopyadan (0.186.1, karar K-12) TEMBEL yüklenir;
 *   Arena açılmadıkça ve 3D oyun başlamadıkça indirilmez (spec 01 §12, karar K-05).
 * - Tuval sabit en-boy oranıyla kapsayıcıya sığar (letterbox); kamera `aspect` değeri sabit kalır.
 * - `devicePixelRatio` en fazla `maxDpr` (performans modunda 1).
 * - `webglcontextlost` yakalanır (`preventDefault` + `onContextLost`) → oyun düzgünce sonlanır (spec 03 §9).
 * - `destroy()`: renderer.dispose() + forceContextLoss(), tuval DOM'dan çıkar, gözlemciler kalkar.
 *
 * Modülün import anında yan etkisi yoktur; three yalnız `loadThree()` / `createThreeStage()` çağrılınca yüklenir.
 */

import { ensurePositioned, fitContain } from './canvas2d.js';

/** @type {Promise<any> | null} */
let threePromise = null;

/**
 * three.js modülünü bir kez yükler; sonraki çağrılar aynı Promise'i döndürür.
 * Yükleme başarısız olursa bir sonraki çağrı yeniden dener.
 * @returns {Promise<any>} `import * as THREE` ile aynı ad alanı.
 */
export function loadThree() {
  if (!threePromise) {
    threePromise = import('../vendor/three/three.module.js').catch((error) => {
      threePromise = null;
      throw error;
    });
  }
  return threePromise;
}

/**
 * Bir Object3D ağacındaki (kök dahil) tüm geometry, material ve texture kaynaklarını `dispose()` eder.
 * Paylaşılan kaynaklar bir kez bırakılır. Sahne grafiğini değiştirmez (gerekirse ardından `scene.clear()`).
 * `dispose()` metodu olan nesneler (InstancedMesh, ışıklar) de bırakılır; sahnenin `background` /
 * `environment` dokuları dahildir.
 * @param {any} root
 */
export function disposeObject3D(root) {
  if (!root) return;
  const seen = new Set();

  const disposeTexture = (tex) => {
    if (!tex || !tex.isTexture || seen.has(tex)) return;
    seen.add(tex);
    if (typeof tex.dispose === 'function') tex.dispose();
  };

  const disposeMaterial = (mat) => {
    if (!mat || seen.has(mat)) return;
    seen.add(mat);
    for (const key of Object.keys(mat)) {
      const value = mat[key];
      if (value && value.isTexture) disposeTexture(value);
    }
    if (mat.uniforms && typeof mat.uniforms === 'object') {
      for (const key of Object.keys(mat.uniforms)) {
        const uniform = mat.uniforms[key];
        const value = uniform && uniform.value;
        if (value && value.isTexture) disposeTexture(value);
        else if (Array.isArray(value)) value.forEach(disposeTexture);
      }
    }
    if (typeof mat.dispose === 'function') mat.dispose();
  };

  const visit = (obj) => {
    if (!obj) return;
    const geometry = obj.geometry;
    if (geometry && !seen.has(geometry)) {
      seen.add(geometry);
      if (typeof geometry.dispose === 'function') geometry.dispose();
    }
    const material = obj.material;
    if (Array.isArray(material)) material.forEach(disposeMaterial);
    else disposeMaterial(material);
    if (obj.isScene) {
      disposeTexture(obj.background);
      disposeTexture(obj.environment);
    }
    if (typeof obj.dispose === 'function' && !seen.has(obj)) {
      seen.add(obj);
      obj.dispose();
    }
  };

  if (typeof root.traverse === 'function') root.traverse(visit);
  else visit(root);
}

/**
 * @typedef {object} ThreeStageOptions
 * @property {number} [aspect=16/9] Sabit en-boy oranı (kamera `aspect`i bununla aynı tutulur).
 * @property {number} [maxDpr=2] En yüksek cihaz piksel oranı.
 * @property {boolean} [perfMode=false] Performans modu: DPR = 1 ve (verilmezse) antialias kapalı.
 * @property {boolean} [antialias] Varsayılan `!perfMode`.
 * @property {(event: Event) => void} [onContextLost] WebGL bağlamı kaybolunca (oyun bitirilmeli).
 * @property {(event: Event) => void} [onContextRestored] Bağlam geri gelince.
 * @property {(stage: ThreeStage) => void} [onResize] Boyut değişince.
 * @property {Record<string, unknown>} [rendererParams] WebGLRenderer'a ek parametreler.
 * @property {any} [THREE] Önceden yüklenmiş three ad alanı (test / ileri kullanım); verilmezse `loadThree()`.
 */

/**
 * @typedef {object} ThreeStage
 * @property {any} THREE three ad alanı.
 * @property {any} renderer `THREE.WebGLRenderer`.
 * @property {HTMLCanvasElement} canvas `renderer.domElement`.
 * @property {number} aspect Sabit en-boy oranı.
 * @property {number} width Tuvalin CSS genişliği (px).
 * @property {number} height Tuvalin CSS yüksekliği (px).
 * @property {number} dpr Kullanılan cihaz piksel oranı.
 * @property {boolean} contextLost WebGL bağlamı şu an kayıp mı.
 * @property {() => void} resize Ölçüleri yeniden hesaplar (ResizeObserver kendiliğinden çağırır).
 * @property {(on: boolean) => void} setPerfMode DPR'ı performans moduna göre değiştirir.
 * @property {() => void} destroy Tüm kaynakları bırakır (sahnedeki nesneler için ayrıca `disposeObject3D`).
 */

/**
 * Kapsayıcının içine letterbox'lı bir WebGLRenderer kurar. WebGL yoksa Promise reddedilir.
 * @param {HTMLElement} container
 * @param {ThreeStageOptions} [options]
 * @returns {Promise<ThreeStage>}
 */
export async function createThreeStage(container, options) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('createThreeStage: geçerli bir kapsayıcı öğe gerekli.');
  }
  const opts = options || {};
  const aspect = opts.aspect > 0 ? opts.aspect : 16 / 9;
  const maxDpr = opts.maxDpr > 0 ? opts.maxDpr : 2;
  let perfMode = !!opts.perfMode;
  const antialias = opts.antialias === undefined ? !perfMode : !!opts.antialias;
  let onContextLost = typeof opts.onContextLost === 'function' ? opts.onContextLost : null;
  let onContextRestored = typeof opts.onContextRestored === 'function' ? opts.onContextRestored : null;
  let onResize = typeof opts.onResize === 'function' ? opts.onResize : null;

  const THREE = opts.THREE || (await loadThree());
  const doc = container.ownerDocument || /** @type {any} */ (globalThis).document;
  const win = (doc && doc.defaultView) || globalThis;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias,
      alpha: true,
      powerPreference: 'high-performance',
      ...(opts.rendererParams || {}),
    });
  } catch (error) {
    throw new Error('createThreeStage: WebGL başlatılamadı.', { cause: error });
  }

  const canvas = renderer.domElement;
  canvas.style.position = 'absolute';
  canvas.style.display = 'block';
  canvas.style.left = '0px';
  canvas.style.top = '0px';
  const restorePosition = ensurePositioned(container, win);
  container.appendChild(canvas);

  const fit = { width: 0, height: 0, left: 0, top: 0, scale: 0 };
  let dpr = 1;
  let contextLost = false;
  let destroyed = false;
  /** @type {any} */
  let observer = null;

  function handleLost(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    contextLost = true;
    if (onContextLost) onContextLost(event);
  }

  function handleRestored(event) {
    contextLost = false;
    if (onContextRestored) onContextRestored(event);
  }

  function resize() {
    if (destroyed) return;
    const raw = perfMode ? 1 : Number(win.devicePixelRatio) || 1;
    dpr = Math.min(maxDpr, raw > 0 ? raw : 1);
    fitContain(container.clientWidth || 0, container.clientHeight || 0, aspect, 1, fit);
    if (fit.width > 0 && fit.height > 0) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(fit.width, fit.height, true);
    }
    canvas.style.left = `${fit.left}px`;
    canvas.style.top = `${fit.top}px`;
    if (onResize) onResize(stage);
  }

  function onWindowResize() {
    resize();
  }

  /** @type {ThreeStage} */
  const stage = {
    THREE,
    renderer,
    canvas,
    aspect,
    get width() {
      return fit.width;
    },
    get height() {
      return fit.height;
    },
    get dpr() {
      return dpr;
    },
    get contextLost() {
      return contextLost;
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
      if (typeof win.removeEventListener === 'function') win.removeEventListener('resize', onWindowResize);
      // Kendi dinleyicilerimiz forceContextLoss'tan ÖNCE kalkar: bilinçli kapatma "bağlam kaybı" sayılmaz.
      canvas.removeEventListener('webglcontextlost', handleLost, false);
      canvas.removeEventListener('webglcontextrestored', handleRestored, false);
      try {
        renderer.dispose();
      } catch {
        // Yok sayılır.
      }
      try {
        renderer.forceContextLoss();
      } catch {
        // Bağlam zaten kayıp olabilir.
      }
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      if (restorePosition) restorePosition();
      onContextLost = null;
      onContextRestored = null;
      onResize = null;
    },
  };

  canvas.addEventListener('webglcontextlost', handleLost, false);
  canvas.addEventListener('webglcontextrestored', handleRestored, false);
  const RO = win.ResizeObserver;
  if (typeof RO === 'function') {
    observer = new RO(() => resize());
    observer.observe(container);
  }
  if (typeof win.addEventListener === 'function') win.addEventListener('resize', onWindowResize);
  resize();
  return stage;
}
