/**
 * arena/engine/pointer.js — saf yardımcılar (segmentCircleHit, trailSpeed, detectSwipe, PointerTrail)
 * ve sahte öğe üzerinde Pointer Events izleyicisi.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PointerTrail,
  createPointerTracker,
  detectSwipe,
  segmentCircleHit,
  trailSpeed,
} from '../../engine/pointer.js';

const pts = (...list) => list.map(([x, y, t]) => ({ x, y, t }));

test('segmentCircleHit: geçen, teğet, kaçan ve nokta parçalar', () => {
  assert.equal(segmentCircleHit(0, 0, 100, 0, 50, 5, 10), true, 'içinden geçer');
  assert.equal(segmentCircleHit(0, 0, 100, 0, 50, 10, 10), true, 'teğet (sınır dahil)');
  assert.equal(segmentCircleHit(0, 0, 100, 0, 50, 10.001, 10), false, 'kıl payı kaçar');
  assert.equal(segmentCircleHit(0, 0, 30, 0, 50, 0, 10), false, 'parça daireden önce biter');
  assert.equal(segmentCircleHit(0, 0, 45, 0, 50, 0, 10), true, 'uç nokta dairenin içinde');
  assert.equal(segmentCircleHit(48, 2, 48, 2, 50, 0, 5), true, 'nokta parça içeride');
  assert.equal(segmentCircleHit(80, 80, 80, 80, 50, 0, 5), false, 'nokta parça dışarıda');
  assert.equal(segmentCircleHit(0, 100, 100, 0, 50, 50, 1), true, 'çapraz geçiş');
  assert.equal(segmentCircleHit(100, 0, 0, 0, 50, 5, 10), true, 'yön önemsiz');
});

test('trailSpeed: yol uzunluğu ÷ süre (birim/sn)', () => {
  assert.equal(trailSpeed(pts([0, 0, 0], [30, 40, 100])), 500);
  assert.equal(trailSpeed(pts([0, 0, 0], [100, 0, 100], [100, 100, 200])), 1000);
  assert.equal(trailSpeed(pts([0, 0, 0])), 0);
  assert.equal(trailSpeed(pts([0, 0, 5], [10, 0, 5])), 0, 'sıfır süre → 0');
  assert.equal(trailSpeed([]), 0);
  assert.equal(trailSpeed(null), 0);
});

test('detectSwipe: dört yön, eşikler ve baskın eksen', () => {
  assert.equal(detectSwipe(pts([0, 0, 0], [100, 10, 100])), 'right');
  assert.equal(detectSwipe(pts([200, 0, 0], [100, 20, 100])), 'left');
  assert.equal(detectSwipe(pts([0, 200, 0], [10, 100, 100])), 'up', 'y azalırsa yukarı');
  assert.equal(detectSwipe(pts([0, 0, 0], [-10, 100, 100])), 'down');
  assert.equal(detectSwipe(pts([0, 0, 0], [50, 0, 50])), null, 'varsayılan 60 birimden kısa');
  assert.equal(detectSwipe(pts([0, 0, 0], [100, 0, 1000])), null, 'yavaş (100 birim/sn)');
  assert.equal(detectSwipe(pts([0, 0, 0], [45, 0, 200]), { minDistance: 40, minSpeed: 150 }), 'right');
  assert.equal(detectSwipe(pts([0, 0, 0], [80, 80, 100])), 'right', 'eşitlikte yatay kazanır');
  assert.equal(detectSwipe(pts([0, 0, 7], [0, -90, 7])), 'up', 'sıfır süre hız koşulunu sağlar');
  assert.equal(detectSwipe(pts([0, 0, 0])), null);
  assert.equal(detectSwipe(null), null);
});

test('PointerTrail: halka tampon kapasitesi, zaman penceresi ve budama', () => {
  const trail = new PointerTrail(4, 120);
  for (let i = 0; i < 6; i++) trail.push(i * 10, i, i * 10);
  assert.equal(trail.length, 4);
  assert.deepEqual([trail.x(0), trail.x(3)], [20, 50], 'en eski düşer');
  assert.equal(trail.t(3), 50);

  const windowed = new PointerTrail(16, 120);
  windowed.push(0, 0, 0);
  windowed.push(1, 0, 50);
  windowed.push(2, 0, 100);
  windowed.push(3, 0, 200);
  assert.equal(windowed.length, 2, 'en yeni noktadan 120 ms eski noktalar atılır');
  assert.equal(windowed.t(0), 100);
  windowed.prune(400);
  assert.equal(windowed.length, 0);
  windowed.push(5, 5, 500);
  windowed.clear();
  assert.equal(windowed.length, 0);

  const swipe = new PointerTrail(16, 120);
  swipe.push(300, 100, 1000);
  swipe.push(250, 102, 1030);
  swipe.push(180, 104, 1060);
  assert.equal(detectSwipe(swipe), 'left');
  const expected = (Math.hypot(50, 2) + Math.hypot(70, 2)) / 0.06;
  assert.ok(Math.abs(trailSpeed(swipe) - expected) < 1e-9);
});

function createFakeElement({ left = 10, top = 20 } = {}) {
  const listeners = new Map();
  const styleMap = new Map([['touch-action', 'auto']]);
  const captured = new Set();
  const el = {
    styleMap,
    captured,
    style: {
      getPropertyValue: (p) => styleMap.get(p) ?? '',
      getPropertyPriority: () => '',
      setProperty: (p, v) => styleMap.set(p, v),
      removeProperty: (p) => styleMap.delete(p),
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    listenerCount() {
      let n = 0;
      for (const set of listeners.values()) n += set.size;
      return n;
    },
    setPointerCapture(id) {
      captured.add(id);
    },
    releasePointerCapture(id) {
      captured.delete(id);
    },
    hasPointerCapture(id) {
      return captured.has(id);
    },
    getBoundingClientRect: () => ({ left, top, width: 800, height: 600 }),
    contains(node) {
      return node === el || node?.owner === el;
    },
    dispatch(type, props = {}) {
      const e = makeEvent(type, props);
      for (const fn of [...(listeners.get(type) ?? [])]) fn(e);
      return e;
    },
  };
  return el;
}

function makeEvent(type, props) {
  const {
    pointerId = 1,
    clientX = 0,
    clientY = 0,
    timeStamp = 1,
    pointerType = 'touch',
    button = 0,
    isPrimary = true,
    coalesced = null,
    target = null,
  } = props;
  const e = {
    type,
    pointerId,
    clientX,
    clientY,
    timeStamp,
    pointerType,
    button,
    isPrimary,
    target,
    cancelable: true,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  if (coalesced) {
    e.getCoalescedEvents = () => coalesced.map((c) => ({ type, pointerId, pointerType, ...c }));
  }
  return e;
}

function track(el, extra = {}) {
  const log = [];
  let time = 0;
  const tracker = createPointerTracker(el, {
    onDown: (i) => log.push(['down', i.pointerId, i.x, i.y, i.t, i.prevX, i.prevY]),
    onMove: (i) => log.push(['move', i.pointerId, i.x, i.y, i.t, i.prevX, i.prevY]),
    onUp: (i) => log.push(['up', i.pointerId, i.x, i.y, i.t, i.cancelled]),
    now: () => time,
    ...extra,
  });
  return { tracker, log, setNow: (t) => (time = t) };
}

test('öğeye kiosk stillerini uygular; destroy geri alır ve dinleyicileri kaldırır', () => {
  const el = createFakeElement();
  const { tracker } = track(el);
  assert.equal(el.styleMap.get('touch-action'), 'none');
  assert.equal(el.styleMap.get('user-select'), 'none');
  assert.equal(el.styleMap.get('-webkit-user-select'), 'none');
  assert.equal(el.styleMap.get('-webkit-touch-callout'), 'none');
  assert.ok(el.listenerCount() >= 9);
  tracker.destroy();
  assert.equal(el.styleMap.get('touch-action'), 'auto', 'önceki değer geri yüklenir');
  assert.equal(el.styleMap.has('user-select'), false);
  assert.equal(el.styleMap.has('-webkit-touch-callout'), false);
  assert.equal(el.listenerCount(), 0);
  tracker.destroy();
});

test('contextmenu, dblclick ve gesture* olaylarının varsayılanı engellenir', () => {
  const el = createFakeElement();
  const { tracker } = track(el);
  for (const type of ['contextmenu', 'dblclick', 'gesturestart', 'gesturechange', 'gestureend']) {
    assert.equal(el.dispatch(type).defaultPrevented, true, type);
  }
  tracker.destroy();
  assert.equal(el.dispatch('contextmenu').defaultPrevented, false);
});

test('tek parmak: down/move/up, setPointerCapture, öğeye göre koordinat ve önceki nokta', () => {
  const el = createFakeElement({ left: 10, top: 20 });
  const { tracker, log } = track(el);
  const down = el.dispatch('pointerdown', { pointerId: 7, clientX: 110, clientY: 220, timeStamp: 1000 });
  assert.equal(down.defaultPrevented, true);
  assert.equal(el.captured.has(7), true);
  assert.deepEqual(log[0], ['down', 7, 100, 200, 1000, 100, 200]);
  assert.deepEqual([...tracker.activePointers()], [7]);

  el.dispatch('pointermove', { pointerId: 7, clientX: 140, clientY: 220, timeStamp: 1016 });
  assert.deepEqual(log[1], ['move', 7, 130, 200, 1016, 100, 200]);
  const trail = tracker.getTrail(7, 1016);
  assert.equal(trail.length, 2);
  assert.equal(trail.active, true);
  assert.equal(trail.pointerType, 'touch');

  el.dispatch('pointerup', { pointerId: 7, clientX: 170, clientY: 220, timeStamp: 1032 });
  assert.deepEqual(log[2], ['up', 7, 160, 200, 1032, false]);
  assert.equal(el.captured.has(7), false);
  assert.equal(tracker.activePointers().length, 0);
  const ended = tracker.getTrail(7, 1040);
  assert.equal(ended.active, false);
  assert.equal(ended.length, 3, 'bitmiş parmağın izi sönene dek okunur');
  assert.equal(tracker.getTrail(7, 2000).length, 0, 'pencere dışına çıkınca iz boşalır');
  assert.equal(tracker.getTrail(99), null);
  tracker.destroy();
});

test('getCoalescedEvents: her birleştirilmiş nokta ayrı onMove olarak gelir', () => {
  const el = createFakeElement({ left: 0, top: 0 });
  const { tracker, log } = track(el);
  el.dispatch('pointerdown', { pointerId: 2, clientX: 0, clientY: 0, timeStamp: 100 });
  el.dispatch('pointermove', {
    pointerId: 2,
    clientX: 30,
    clientY: 0,
    timeStamp: 116,
    coalesced: [
      { clientX: 10, clientY: 0, timeStamp: 105 },
      { clientX: 20, clientY: 0, timeStamp: 110 },
      { clientX: 30, clientY: 0, timeStamp: 116 },
    ],
  });
  const moves = log.filter((entry) => entry[0] === 'move');
  assert.equal(moves.length, 3);
  assert.deepEqual(moves.map((m) => [m[2], m[4], m[5]]), [
    [10, 105, 0],
    [20, 110, 10],
    [30, 116, 20],
  ]);
  assert.equal(tracker.getTrail(2, 116).length, 4);
  tracker.destroy();
});

test('çoklu dokunma: üç parmak ayrı izler; maxPointers üstü yok sayılır', () => {
  const el = createFakeElement({ left: 0, top: 0 });
  const { tracker, log } = track(el, { maxPointers: 3 });
  for (const id of [11, 12, 13]) el.dispatch('pointerdown', { pointerId: id, clientX: id, clientY: 0, timeStamp: 10 });
  el.dispatch('pointerdown', { pointerId: 14, clientX: 14, clientY: 0, timeStamp: 10 });
  assert.deepEqual([...tracker.activePointers()].sort(), [11, 12, 13]);
  assert.equal(log.filter((e) => e[0] === 'down').length, 3);

  el.dispatch('pointermove', { pointerId: 12, clientX: 50, clientY: 0, timeStamp: 20 });
  assert.equal(tracker.getTrail(12, 20).length, 2);
  assert.equal(tracker.getTrail(11, 20).length, 1);
  el.dispatch('pointerup', { pointerId: 11, clientX: 11, clientY: 0, timeStamp: 30 });
  assert.deepEqual([...tracker.activePointers()].sort(), [12, 13]);

  el.dispatch('pointerdown', { pointerId: 15, clientX: 15, clientY: 0, timeStamp: 40 });
  assert.deepEqual([...tracker.activePointers()].sort(), [12, 13, 15], 'boşalan yuva yeniden kullanılır');
  assert.equal(tracker.activePointers(), tracker.activePointers(), 'dönen dizi yeniden kullanılır');
  tracker.destroy();
  assert.equal(el.captured.size, 0, 'destroy yakalamaları bırakır');
});

test('mapPoint: out nesnesi doldurulur (sanal koordinat)', () => {
  const el = createFakeElement();
  const outs = new Set();
  const { tracker, log } = track(el, {
    mapPoint(cx, cy, out) {
      outs.add(out);
      out.x = cx * 2;
      out.y = cy * 2;
      return out;
    },
  });
  el.dispatch('pointerdown', { pointerId: 1, clientX: 5, clientY: 6, timeStamp: 1 });
  el.dispatch('pointermove', { pointerId: 1, clientX: 7, clientY: 8, timeStamp: 2 });
  assert.deepEqual(log[0].slice(2, 4), [10, 12]);
  assert.deepEqual(log[1].slice(2, 4), [14, 16]);
  assert.equal(outs.size, 1, 'tek bir ara nesne yeniden kullanılır');
  tracker.destroy();
});

test('PointerInfo nesnesi her çağrıda aynıdır (ayırmasız)', () => {
  const el = createFakeElement();
  const infos = new Set();
  const tracker = createPointerTracker(el, {
    onDown: (i) => infos.add(i),
    onMove: (i) => infos.add(i),
    onUp: (i) => infos.add(i),
    now: () => 0,
  });
  el.dispatch('pointerdown', { pointerId: 3, timeStamp: 1 });
  el.dispatch('pointermove', { pointerId: 3, clientX: 4, timeStamp: 2 });
  el.dispatch('pointerup', { pointerId: 3, clientX: 4, timeStamp: 3 });
  assert.equal(infos.size, 1);
  tracker.destroy();
});

test('fare sağ tıkı, basılı olmayan hareket ve düğmede başlayan dokunuş izlenmez', () => {
  const el = createFakeElement();
  const { tracker, log } = track(el);
  el.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 2, timeStamp: 1 });
  el.dispatch('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 50, timeStamp: 2 });
  assert.equal(log.length, 0);

  const button = { owner: el, closest: (selector) => (selector.includes('button') ? button : null) };
  const ignored = el.dispatch('pointerdown', { pointerId: 2, target: button, timeStamp: 3 });
  assert.equal(log.length, 0);
  assert.equal(ignored.defaultPrevented, false, 'düğmenin varsayılan davranışı korunur');
  assert.equal(el.captured.has(2), false);

  const canvasChild = { owner: el, closest: () => null };
  el.dispatch('pointerdown', { pointerId: 3, target: canvasChild, timeStamp: 4 });
  assert.equal(log.length, 1);
  tracker.destroy();
});

test('pointercancel onUp ile cancelled=true olarak gelir', () => {
  const el = createFakeElement();
  const { tracker, log } = track(el);
  el.dispatch('pointerdown', { pointerId: 4, clientX: 20, clientY: 30, timeStamp: 1 });
  el.dispatch('pointercancel', { pointerId: 4, clientX: 0, clientY: 0, timeStamp: 2 });
  assert.deepEqual(log.at(-1), ['up', 4, 10, 10, 2, true]);
  assert.equal(tracker.activePointers().length, 0);
  tracker.destroy();
});

test('kaydırma: parmak kalkmadan onMove içinde detectSwipe ile karar (Yıldız Koşusu kalıbı)', () => {
  const el = createFakeElement({ left: 0, top: 0 });
  const commands = [];
  const consumed = new Set();
  const tracker = createPointerTracker(el, {
    trailMs: 250,
    now: () => 0,
    onDown: (i) => consumed.delete(i.pointerId),
    onMove: (i) => {
      if (consumed.has(i.pointerId)) return;
      const dir = detectSwipe(i.trail, { minDistance: 40, minSpeed: 150 });
      if (dir) {
        commands.push(dir);
        consumed.add(i.pointerId);
      }
    },
  });
  el.dispatch('pointerdown', { pointerId: 1, clientX: 500, clientY: 500, timeStamp: 1000 });
  el.dispatch('pointermove', { pointerId: 1, clientX: 480, clientY: 502, timeStamp: 1030 });
  assert.deepEqual(commands, []);
  el.dispatch('pointermove', { pointerId: 1, clientX: 455, clientY: 503, timeStamp: 1060 });
  el.dispatch('pointermove', { pointerId: 1, clientX: 400, clientY: 505, timeStamp: 1090 });
  assert.deepEqual(commands, ['left'], 'bir dokunuşta tek komut');
  tracker.destroy();
});

test('forEachTrail etkin ve sönmekte olan izleri gezer, süresi dolanı atlar', () => {
  const el = createFakeElement({ left: 0, top: 0 });
  const { tracker } = track(el);
  el.dispatch('pointerdown', { pointerId: 1, clientX: 0, clientY: 0, timeStamp: 1000 });
  el.dispatch('pointerdown', { pointerId: 2, clientX: 0, clientY: 0, timeStamp: 1000 });
  el.dispatch('pointermove', { pointerId: 2, clientX: 9, clientY: 0, timeStamp: 1100 });
  el.dispatch('pointerup', { pointerId: 2, clientX: 9, clientY: 0, timeStamp: 1100 });
  const seen = [];
  tracker.forEachTrail((trail) => seen.push([trail.pointerId, trail.active]), 1150);
  assert.deepEqual(seen, [[2, false]], '1. parmağın tek noktası pencereden çıktı');
  const later = [];
  tracker.forEachTrail((trail) => later.push(trail.pointerId), 1300);
  assert.deepEqual(later, []);
  tracker.destroy();
});

test('geçersiz öğe TypeError verir', () => {
  assert.throws(() => createPointerTracker(null), TypeError);
  assert.throws(() => createPointerTracker({}), TypeError);
});
