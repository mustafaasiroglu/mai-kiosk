/**
 * Gerçek oyun bileşeni (`game.js`) ve lobi önizlemesi (`attract.js`) — sahte, en küçük DOM ile yaşam döngüsü:
 * başlatmadan önce ve iki kez `destroy` güvenli; `destroy` her dinleyiciyi, gözlemciyi, zamanlayıcıyı ve DOM düğümünü bırakır;
 * `end('inactive')` onFinish'i bir kez çağırır, `end('exit')` hiç çağırmaz. (Tarayıcıdaki karşılığı: e2e'de 20 kez oyna-çık.)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';

const listeners = new Map();
let observers = 0;

function track(target) {
  return {
    addEventListener(type, fn) {
      const key = `${target}:${type}`;
      listeners.set(key, (listeners.get(key) || 0) + 1);
    },
    removeEventListener(type) {
      const key = `${target}:${type}`;
      listeners.set(key, (listeners.get(key) || 0) - 1);
    },
  };
}
const liveListeners = () => [...listeners.entries()].filter(([, n]) => n > 0).map(([k, n]) => `${k}×${n}`);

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
  constructor() { this.map = new Map(); this.cssText = ''; }
  setProperty(k, v) { this.map.set(k, v); }
  getPropertyValue(k) { return this.map.get(k) || ''; }
  getPropertyPriority() { return ''; }
  removeProperty(k) { this.map.delete(k); }
}

function makeDocument() {
  let doc;
  class FakeElement {
    constructor(tag) {
      this.tagName = tag;
      this.style = new FakeStyle();
      this.children = [];
      this.parentNode = null;
      this.ownerDocument = doc;
      this.dataset = {};
      this.clientWidth = 1920;
      this.clientHeight = 1080;
      this.clientLeft = 0;
      this.clientTop = 0;
      this.width = 300;
      this.height = 150;
      Object.assign(this, track(`el#${FakeElement.seq++}`));
    }
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
    remove() { this.parentNode?.removeChild(this); }
    setAttribute() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
    getContext() { if (!this.ctx) { this.ctx = fakeContext(); this.ctx.canvas = this; } return this.ctx; }
    setPointerCapture() {}
    releasePointerCapture() {}
    hasPointerCapture() { return false; }
    set innerHTML(v) { if (v === '') this.children = []; }
  }
  FakeElement.seq = 0;
  const win = {
    devicePixelRatio: 1,
    getComputedStyle: () => ({ getPropertyValue: () => '', position: 'relative' }),
    ResizeObserver: class { constructor() { observers++; } observe() {} disconnect() { observers--; } },
    performance: globalThis.performance,
    ...track('window'),
  };
  doc = { createElement: (t) => new FakeElement(t), defaultView: win };
  return { doc, FakeElement };
}

function fakeHud() {
  const calls = { float: 0, destroyed: 0 };
  const part = () => ({ set() {}, sub() {}, pulse() {}, show() {}, hide() {}, progress() {}, destroy() { calls.destroyed++; } });
  return { calls, hud: { scoreBox: part, timerRing: part, banner: part, float: () => { calls.float++; }, FLOAT_STYLE: {} } };
}

const products = [
  { id: 'biskuvi', color: '#E8B56A', image: 'lab-base:biskuvi' },
  { id: 'gofret', color: '#C98A3F', image: 'lab-base:gofret' },
  { id: 'cikolata', color: '#5A3221', image: 'lab-base:bar' },
  { id: 'kek', color: '#F2D27A', image: 'lab-base:kek' },
];
const loadProductImage = async () => ({ naturalWidth: 200, naturalHeight: 140 });
const tick = (ms) => new Promise((r) => setTimeout(r, ms));

function props(extra = {}) {
  const finishes = [];
  const { hud, calls } = fakeHud();
  return {
    finishes,
    calls,
    props: {
      player: { id: 'p1', name: 'KEMAL', mascot: { id: 'kalp', color: '#F43F5E' } },
      products, config: { ...DEFAULTS }, perfMode: false, muted: true, seed: 42, hud,
      onScore() {}, onFinish: (r) => finishes.push(r), onExit() {}, loadProductImage, reportInput() {}, leader: null, ...extra,
    },
  };
}

test('oyun bileşeni: başlatmadan destroy (iki kez) her şeyi bırakır', async () => {
  const { default: Game } = await import('../game.js');
  const { doc } = makeDocument();
  const container = doc.createElement('div');
  const { props: p, calls, finishes } = props();
  const inst = Game.mount(container, p);
  assert.ok(container.children.length >= 2, 'arka plan + tuval');
  assert.ok(liveListeners().length > 0);
  inst.destroy();
  inst.destroy();
  await tick(30);
  assert.deepEqual(liveListeners(), [], 'dinleyici kalmadı');
  assert.equal(observers, 0, 'ResizeObserver kapandı');
  assert.equal(container.children.length, 0, 'DOM düğümü kalmadı');
  assert.equal(calls.destroyed, 3, 'HUD parçaları (skor, halka, bant) bırakıldı');
  inst.start();
  inst.end('inactive');
  await tick(30);
  assert.equal(finishes.length, 0, 'destroy sonrası start/end etkisiz');
});

test("oyun bileşeni: start → end('inactive') onFinish bir kez; end('exit') hiç; destroy sonrası zamanlayıcı yok", async () => {
  const { default: Game } = await import('../game.js');
  const { doc } = makeDocument();
  const a = props();
  const inst = Game.mount(doc.createElement('div'), a.props);
  inst.start();
  await tick(250);
  inst.pause();
  inst.resume();
  inst.end('inactive');
  inst.end('inactive');
  await tick(50);
  assert.equal(a.finishes.length, 1);
  const r = a.finishes[0];
  assert.ok(Number.isInteger(r.score) && r.score >= 0 && r.durationMs >= 1000);
  assert.deepEqual(Object.keys(r.stats).sort(), ['cloudsHit', 'halleys', 'longestStreak', 'maxCombo', 'missed', 'seed', 'sliced']);
  inst.destroy();

  const b = props();
  const inst2 = Game.mount(doc.createElement('div'), b.props);
  inst2.start();
  await tick(120);
  inst2.end('exit');
  await tick(120);
  inst2.destroy();
  assert.equal(b.finishes.length, 0, "'exit' skor göndermez");
  assert.deepEqual(liveListeners(), []);
  assert.equal(observers, 0);
});

test('lobi önizlemesi: sessiz başlar, duraklar, destroy her şeyi bırakır', async () => {
  const { default: Attract } = await import('../attract.js');
  const { doc } = makeDocument();
  const host = doc.createElement('div');
  host.clientWidth = 582;
  host.clientHeight = 196;
  const inst = Attract.mount(host, { attract: true, maxFps: 30, muted: true, perfMode: false, products, config: { ...DEFAULTS }, seed: 7, loadProductImage });
  inst.start();
  await tick(150);
  inst.pause();
  inst.resume();
  inst.destroy();
  inst.destroy();
  await tick(30);
  assert.deepEqual(liveListeners(), []);
  assert.equal(observers, 0);
  assert.equal(host.children.length, 0);
});
