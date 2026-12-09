/**
 * Oyun birim testleri için ortak sahteler (test dosyası değildir; Gofret Kulesi'nde yazıldı, PT-05 ile ortak).
 * - `fakeClock`: createLoop için sahte saat + rAF (Node'da gerçek zaman beklemeden, istenen kare hızında).
 * - `makeDocument`: en küçük sahte DOM (dinleyici / gözlemci sayımı, sahte 2D tuval bağlamı).
 * - `fakeStageFactory`: gerçek three sınıflarıyla, yalnız WebGLRenderer'ı sahte bir `createThreeStage` (Node'da WebGL yok).
 */
import { createThreeStage, loadThree } from '../../engine/three-stage.js';

export const DT = 1 / 120;

export function fakeClock() {
  let now = 0;
  let queue = [];
  let nextId = 1;
  return {
    now: () => now,
    raf: (cb) => {
      const id = nextId++;
      queue.push({ id, cb });
      return id;
    },
    caf: (id) => {
      queue = queue.filter((q) => q.id !== id);
    },
    /** Bir kare: saat `ms` ilerler, bekleyen rAF geri çağrıları koşar. */
    frame(ms) {
      now += ms;
      const run = queue;
      queue = [];
      for (const q of run) q.cb(now);
    },
    advance(ms) {
      now += ms;
    },
    get time() {
      return now;
    },
    get pending() {
      return queue.length;
    },
  };
}

/** Sayaçlar (her `makeDocument` çağrısında sıfırlanır). */
export const counts = { listeners: new Map(), observers: 0 };

/** Dinleyici sayan ve olay gönderebilen (`dispatch`) en küçük EventTarget. */
function track(target) {
  const handlers = new Map();
  return {
    addEventListener(type, fn) {
      const key = `${target}:${type}`;
      counts.listeners.set(key, (counts.listeners.get(key) || 0) + 1);
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      const key = `${target}:${type}`;
      counts.listeners.set(key, (counts.listeners.get(key) || 0) - 1);
      handlers.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      const ev = { type, target: this, cancelable: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event };
      for (const fn of [...(handlers.get(type) || [])]) fn(ev);
      return ev;
    },
  };
}

export const liveListeners = () => [...counts.listeners.entries()].filter(([, n]) => n > 0).map(([k, n]) => `${k}×${n}`);

/** Her yöntemi yutan 2D bağlam; gradyanlar addColorStop'u destekler. */
function fakeContext() {
  const gradient = { addColorStop() {} };
  const target = { canvas: null };
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => gradient;
      return () => {};
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
}

class FakeStyle {
  constructor() {
    this.map = new Map();
    this.cssText = '';
  }
  setProperty(k, v) {
    this.map.set(k, v);
  }
  getPropertyValue(k) {
    return this.map.get(k) || '';
  }
  getPropertyPriority() {
    return '';
  }
  removeProperty(k) {
    this.map.delete(k);
  }
}

/** En küçük sahte DOM: öğe ağacı, dinleyici sayımı, ResizeObserver sayımı, tuval 2D bağlamı. */
export function makeDocument({ width = 1920, height = 1080 } = {}) {
  counts.listeners = new Map();
  counts.observers = 0;
  let doc;
  let seq = 0;
  class FakeElement {
    constructor(tag) {
      this.tagName = String(tag);
      this.style = new FakeStyle();
      this.children = [];
      this.parentNode = null;
      this.ownerDocument = doc;
      this.dataset = {};
      this.clientWidth = width;
      this.clientHeight = height;
      this.width = 300;
      this.height = 150;
      this.hidden = false;
      this.textContent = '';
      this.className = '';
      Object.assign(this, track(`el#${seq++}`));
    }
    appendChild(c) {
      if (c.parentNode) c.parentNode.removeChild(c);
      c.parentNode = this;
      this.children.push(c);
      return c;
    }
    removeChild(c) {
      this.children = this.children.filter((x) => x !== c);
      c.parentNode = null;
      return c;
    }
    remove() {
      this.parentNode?.removeChild(this);
    }
    contains(other) {
      for (let n = other; n; n = n.parentNode) if (n === this) return true;
      return false;
    }
    setAttribute() {}
    getBoundingClientRect() {
      return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight, right: this.clientWidth, bottom: this.clientHeight };
    }
    getContext(kind) {
      if (kind !== '2d') return null;
      if (!this.ctx) {
        this.ctx = fakeContext();
        this.ctx.canvas = this;
      }
      return this.ctx;
    }
    setPointerCapture() {}
    releasePointerCapture() {}
    hasPointerCapture() {
      return false;
    }
    set innerHTML(v) {
      if (v === '') this.children = [];
    }
    get innerHTML() {
      return '';
    }
  }
  const win = {
    devicePixelRatio: 1,
    getComputedStyle: () => ({ getPropertyValue: () => '', position: 'relative' }),
    ResizeObserver: class {
      constructor() {
        counts.observers++;
      }
      observe() {}
      disconnect() {
        counts.observers--;
      }
    },
    performance: globalThis.performance,
    ...track('window'),
  };
  doc = { createElement: (t) => new FakeElement(t), defaultView: win, body: null };
  doc.body = new FakeElement('body');
  return { doc, win, FakeElement };
}

/**
 * Sahte WebGLRenderer: gerçek three sahnesi kurulur ama çizilmez. `info.memory` render sırasında yüklenen
 * geometri / doku sayısını gerçek renderer gibi tutar (ilk çizimde +1, `dispose` olayında −1).
 */
export function makeFakeRenderer(THREE, canvas) {
  const geometries = new Set();
  const textures = new Set();
  const info = { memory: { geometries: 0, textures: 0 }, render: { calls: 0, triangles: 0 }, programs: [] };
  const onGeoDispose = (e) => {
    if (geometries.delete(e.target)) info.memory.geometries--;
  };
  const onTexDispose = (e) => {
    if (textures.delete(e.target)) info.memory.textures--;
  };
  const useTexture = (tex) => {
    if (!tex || !tex.isTexture || textures.has(tex)) return;
    textures.add(tex);
    info.memory.textures++;
    tex.addEventListener('dispose', onTexDispose);
  };
  const renderer = {
    domElement: canvas,
    capabilities: { getMaxAnisotropy: () => 8 },
    info,
    renders: 0,
    setPixelRatio() {},
    setSize() {},
    dispose() {
      this.disposed = true;
    },
    forceContextLoss() {
      this.lost = true;
    },
    render(scene) {
      this.renders++;
      info.render.calls = 0;
      scene.updateMatrixWorld();
      scene.traverseVisible((o) => {
        if (!o.isMesh) return;
        info.render.calls++;
        const g = o.geometry;
        if (g && !geometries.has(g)) {
          geometries.add(g);
          info.memory.geometries++;
          g.addEventListener('dispose', onGeoDispose);
        }
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) for (const k of Object.keys(m || {})) if (m[k] && m[k].isTexture) useTexture(m[k]);
      });
    },
  };
  return renderer;
}

/**
 * `createThreeStage` ile aynı sözleşmede sahte sahne fabrikası. Dönen `created` dizisi kurulan sahneleri tutar.
 * @param {{ fail?: boolean }} [opts]
 */
export function fakeStageFactory(opts = {}) {
  const created = [];
  const factory = async (container, options = {}) => {
    if (opts.fail) throw new Error('WebGL yok (test)');
    const REAL = await loadThree();
    const doc = container.ownerDocument;
    let renderer = null;
    const THREE = {
      ...REAL,
      WebGLRenderer: function FakeWebGLRenderer() {
        renderer = makeFakeRenderer(REAL, doc.createElement('canvas'));
        return renderer;
      },
    };
    const stage = await createThreeStage(container, { ...options, THREE });
    created.push({ stage, renderer, options });
    return stage;
  };
  factory.created = created;
  return factory;
}

/** Test HUD'u: parçalar çağrıları kaydeder. */
export function fakeHud() {
  const calls = { floats: [], destroyed: 0, counter: [], sub: [], box: [], banner: [] };
  const part = (name) => ({
    el: { getBoundingClientRect: () => ({ left: 1600, top: 20, width: 260, height: 120, bottom: 140 }) },
    set(v) {
      calls[name === 'counter' ? 'counter' : 'box'].push(v);
    },
    sub(text, o) {
      calls.sub.push([name, text, !!o?.glow]);
    },
    show(text) {
      calls.banner.push(['show', text]);
    },
    hide() {
      calls.banner.push(['hide']);
    },
    progress() {},
    pulse() {},
    destroy() {
      calls.destroyed++;
    },
  });
  const hud = {
    layer: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1920, height: 1080, bottom: 1080 }) },
    counter: (o) => Object.assign(part('counter'), { opts: o }),
    scoreBox: (o) => {
      calls.boxOpts = o;
      return part('box');
    },
    banner: (o) => {
      calls.bannerOpts = o;
      return part('banner');
    },
    float: (x, y, text, o) => calls.floats.push({ x, y, text, kind: o?.kind }),
    FLOAT_STYLE: {},
  };
  return { hud, calls };
}

export const PRODUCTS = [
  { id: 'biskuvi', label: 'Bisküvi', color: '#E8B56A', image: 'lab-base:biskuvi' },
  { id: 'gofret', label: 'Gofret', color: '#C98A3F', image: 'lab-base:gofret' },
  { id: 'cikolata', label: 'Çikolata Bar', color: '#5A3221', image: 'lab-base:bar' },
  { id: 'kek', label: 'Kek', color: '#F2D27A', image: 'lab-base:kek' },
];

export const tick = (ms) => new Promise((r) => setTimeout(r, ms));
