/**
 * arena/engine/canvas2d.js — letterbox hesabı, DPR sınırı, toVirtual (ofset dahil), ResizeObserver
 * ve destroy temizliği; sahte kapsayıcı / pencere ile.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvasStage, fitContain } from '../../engine/canvas2d.js';

const close = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < eps, `beklenen ${expected}, gelen ${actual}`);

test('fitContain: tam oturma, yanlardan ve üstten-alttan boşluk, boş kapsayıcı', () => {
  assert.deepEqual(fitContain(1920, 1080, 1920, 1080), { width: 1920, height: 1080, left: 0, top: 0, scale: 1 });
  assert.deepEqual(fitContain(2560, 1080, 1920, 1080), { width: 1920, height: 1080, left: 320, top: 0, scale: 1 });
  assert.deepEqual(fitContain(1920, 1440, 1920, 1080), { width: 1920, height: 1080, left: 0, top: 180, scale: 1 });
  const small = fitContain(1366, 768, 1920, 1080);
  close(small.scale, 768 / 1080);
  close(small.height, 768);
  close(small.left, (1366 - (1920 * 768) / 1080) / 2);
  const out = { width: 0, height: 0, left: 0, top: 0, scale: 0 };
  assert.equal(fitContain(3840, 2160, 1920, 1080, out), out);
  assert.equal(out.scale, 2);
  assert.deepEqual(fitContain(0, 500, 1920, 1080), { width: 0, height: 0, left: 0, top: 0, scale: 0 });
});

function createFakeDom({ width, height, left = 0, top = 0, dpr = 1, position = 'static', withRO = true, border = 0 }) {
  const ctxCalls = [];
  const ctx = {
    setTransform: (...args) => ctxCalls.push(args),
  };
  const canvas = {
    width: 300,
    height: 150,
    style: {},
    parentNode: null,
    getContext: (type, opts) => {
      canvas.contextArgs = [type, opts];
      return ctx;
    },
  };
  const winListeners = new Map();
  const observers = [];
  class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(target) {
      this.targets.push(target);
    }
    disconnect() {
      this.disconnected = true;
    }
    fire() {
      if (!this.disconnected) this.cb([]);
    }
  }
  const win = {
    devicePixelRatio: dpr,
    getComputedStyle: (el) => ({ position: el.style.position || position }),
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    ResizeObserver: withRO ? FakeResizeObserver : undefined,
  };
  const doc = { defaultView: win, createElement: (tag) => (tag === 'canvas' ? canvas : null) };
  const children = [];
  const container = {
    ownerDocument: doc,
    clientWidth: width,
    clientHeight: height,
    clientLeft: border,
    clientTop: border,
    style: { position: '' },
    children,
    rect: { left, top },
    getBoundingClientRect() {
      return { left: this.rect.left, top: this.rect.top, width: this.clientWidth, height: this.clientHeight };
    },
    appendChild(child) {
      children.push(child);
      child.parentNode = container;
      return child;
    },
    removeChild(child) {
      children.splice(children.indexOf(child), 1);
      child.parentNode = null;
      return child;
    },
  };
  const listenerCount = () => [...winListeners.values()].reduce((n, set) => n + set.size, 0);
  return { container, canvas, ctxCalls, win, observers, listenerCount };
}

test('geniş kapsayıcı: yanlardan letterbox, DPR, tuval boyutu ve dönüşüm', () => {
  const dom = createFakeDom({ width: 2560, height: 1080, left: 100, top: 50, dpr: 1.5 });
  const stage = createCanvasStage(dom.container);
  assert.equal(dom.container.children[0], dom.canvas);
  assert.equal(stage.canvas, dom.canvas);
  assert.equal(stage.width, 1920);
  assert.equal(stage.height, 1080);
  assert.equal(stage.dpr, 1.5);
  assert.equal(stage.scale, 1);
  assert.equal(dom.canvas.width, 2880);
  assert.equal(dom.canvas.height, 1620);
  assert.equal(dom.canvas.style.left, '320px');
  assert.equal(dom.canvas.style.top, '0px');
  assert.equal(dom.canvas.style.width, '1920px');
  assert.equal(dom.canvas.style.position, 'absolute');
  assert.deepEqual(dom.ctxCalls.at(-1), [1.5, 0, 0, 1.5, 0, 0]);
  assert.deepEqual(dom.canvas.contextArgs, ['2d', { alpha: true }]);

  assert.deepEqual(stage.toVirtual(100 + 320 + 960, 50 + 540), { x: 960, y: 540 });
  assert.deepEqual(stage.toVirtual(100 + 320, 50), { x: 0, y: 0 });
  assert.deepEqual(stage.toVirtual(100 + 320 + 1920, 50 + 1080), { x: 1920, y: 1080 });
  assert.deepEqual(stage.toVirtual(100 + 10, 50), { x: -310, y: 0 }, 'letterbox şeridi sahne dışına düşer');
  const out = { x: 0, y: 0 };
  assert.equal(stage.toVirtual(500, 500, out), out, 'out verilirse ayırma yok');
  stage.destroy();
});

test('yüksek kapsayıcı: üstten-alttan letterbox, maxDpr sınırı', () => {
  const dom = createFakeDom({ width: 1920, height: 1440, dpr: 3 });
  const stage = createCanvasStage(dom.container, { maxDpr: 2 });
  assert.equal(stage.dpr, 2);
  assert.equal(dom.canvas.width, 3840);
  assert.equal(dom.canvas.height, 2160);
  assert.equal(dom.canvas.style.top, '180px');
  assert.deepEqual(stage.toVirtual(960, 180 + 540), { x: 960, y: 540 });
  assert.deepEqual(stage.toVirtual(960, 0), { x: 960, y: -180 });
  stage.destroy();
});

test('küçültülmüş sahne ve kenarlık ofseti; performans modunda DPR 1', () => {
  const dom = createFakeDom({ width: 960, height: 540, left: 40, top: 30, dpr: 2, border: 5 });
  const stage = createCanvasStage(dom.container, { perfMode: true });
  assert.equal(stage.dpr, 1);
  assert.equal(stage.scale, 0.5);
  assert.equal(dom.canvas.width, 960);
  assert.deepEqual(stage.toVirtual(40 + 5 + 480, 30 + 5 + 270), { x: 960, y: 540 });
  stage.setPerfMode(false);
  assert.equal(stage.dpr, 2);
  assert.equal(dom.canvas.width, 1920);
  stage.destroy();
});

test('1366×768 ve 3840×2160: en-boy oranı korunur', () => {
  for (const [w, h] of [
    [1366, 768],
    [3840, 2160],
  ]) {
    const dom = createFakeDom({ width: w, height: h, dpr: 1 });
    const stage = createCanvasStage(dom.container);
    const cssW = parseFloat(dom.canvas.style.width);
    const cssH = parseFloat(dom.canvas.style.height);
    close(cssW / cssH, 16 / 9, 1e-6);
    assert.ok(cssW <= w + 1e-9 && cssH <= h + 1e-9);
    const center = stage.toVirtual(w / 2, h / 2);
    close(center.x, 960, 1e-6);
    close(center.y, 540, 1e-6);
    stage.destroy();
  }
});

test('ResizeObserver: boyut değişince yeniden hesaplar ve onResize çağrılır', () => {
  const dom = createFakeDom({ width: 1920, height: 1080 });
  const seen = [];
  const stage = createCanvasStage(dom.container, { onResize: (s) => seen.push(s.scale) });
  assert.equal(dom.observers.length, 1);
  assert.deepEqual(dom.observers[0].targets, [dom.container]);
  dom.container.clientWidth = 960;
  dom.container.clientHeight = 1080;
  dom.observers[0].fire();
  assert.equal(stage.scale, 0.5);
  assert.equal(dom.canvas.style.top, '270px');
  assert.deepEqual(seen, [1, 0.5]);
  assert.deepEqual(stage.toVirtual(480, 270 + 270), { x: 960, y: 540 });
  dom.container.rect = { left: 7, top: 3 };
  stage.resize();
  assert.deepEqual(stage.toVirtual(7 + 480, 3 + 540), { x: 960, y: 540 }, 'konum değişimi resize ile okunur');
  stage.destroy();
});

test('static kapsayıcı relative yapılır; destroy her şeyi geri alır', () => {
  const dom = createFakeDom({ width: 800, height: 450 });
  const stage = createCanvasStage(dom.container);
  assert.equal(dom.container.style.position, 'relative');
  assert.equal(dom.listenerCount(), 2);
  stage.destroy();
  assert.equal(dom.container.children.length, 0, 'tuval DOM\'dan çıkar');
  assert.equal(dom.observers[0].disconnected, true);
  assert.equal(dom.listenerCount(), 0);
  assert.equal(dom.container.style.position, '', 'konum stili geri yüklenir');
  assert.equal(dom.canvas.width, 0, 'tuval belleği bırakılır');
  dom.observers[0].fire();
  stage.destroy();

  const positioned = createFakeDom({ width: 800, height: 450, position: 'absolute' });
  createCanvasStage(positioned.container).destroy();
  assert.equal(positioned.container.style.position, '');
});

test('ResizeObserver yoksa pencere resize olayıyla çalışır; boş kapsayıcıda NaN üretmez', () => {
  const dom = createFakeDom({ width: 0, height: 0, withRO: false });
  const stage = createCanvasStage(dom.container);
  assert.deepEqual(stage.toVirtual(10, 10), { x: 0, y: 0 });
  assert.equal(dom.canvas.width, 1);
  stage.destroy();
  assert.throws(() => createCanvasStage(null), TypeError);
});
