/**
 * arena/engine/loop.js — sahte saat + sahte rAF + sahte belge ile sabit adımlı döngü testleri.
 * Adım 1/64 sn (15,625 ms) seçildi: ikili kayan noktada tam temsil edilir, sonuçlar kesin.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoop } from '../../engine/loop.js';

const STEP = 1 / 64;
const STEP_MS = 1000 / 64;

function createFakeClock(start = 1000) {
  let time = start;
  let nextId = 1;
  const queue = new Map();
  return {
    now: () => time,
    raf: (cb) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    },
    caf: (id) => {
      queue.delete(id);
    },
    advance(ms) {
      time += ms;
    },
    /** Saati ilerletir ve bekleyen kare geri çağrılarını çalıştırır; çalışan geri çağrı sayısını döndürür. */
    frame(ms) {
      time += ms;
      const callbacks = [...queue.values()];
      queue.clear();
      for (const cb of callbacks) cb(time);
      return callbacks.length;
    },
    get pending() {
      return queue.size;
    },
    get time() {
      return time;
    },
  };
}

function createFakeDoc() {
  const listeners = new Map();
  return {
    hidden: false,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
    setHidden(value) {
      this.hidden = value;
      for (const fn of [...(listeners.get('visibilitychange') ?? [])]) fn({ type: 'visibilitychange' });
    },
  };
}

function setup(extra = {}) {
  const clock = createFakeClock();
  const doc = createFakeDoc();
  const calls = { updates: [], renders: [] };
  const loop = createLoop({
    step: STEP,
    now: clock.now,
    raf: clock.raf,
    caf: clock.caf,
    doc,
    update(dt, sim) {
      calls.updates.push([dt, sim]);
    },
    render(alpha, nowMs) {
      calls.renders.push([alpha, nowMs]);
    },
    ...extra,
  });
  return { clock, doc, calls, loop };
}

test('sabit adım: biriken süre kadar update, kalan oran render alpha olarak gelir', () => {
  const { clock, calls, loop } = setup();
  loop.start();
  assert.equal(clock.pending, 1);
  assert.equal(loop.running, true);

  clock.frame(2 * STEP_MS);
  assert.equal(calls.updates.length, 2);
  assert.deepEqual(calls.renders.at(-1), [0, clock.time]);

  clock.frame(1.5 * STEP_MS);
  assert.equal(calls.updates.length, 3);
  assert.equal(calls.renders.at(-1)[0], 0.5);

  clock.frame(0.5 * STEP_MS);
  assert.equal(calls.updates.length, 4);
  assert.equal(calls.renders.at(-1)[0], 0);

  assert.equal(calls.renders.length, 3, 'render kare başına bir kez');
  for (const [dt] of calls.updates) assert.equal(dt, STEP, 'update her zaman sabit dt alır');
  assert.deepEqual(
    calls.updates.map(([, sim]) => sim),
    [STEP, 2 * STEP, 3 * STEP, 4 * STEP],
  );
  assert.equal(loop.simTime, 4 * STEP);
  assert.equal(loop.step, STEP);
});

test('adım süresinden kısa karelerde update çağrılmaz ama render çağrılır', () => {
  const { clock, calls, loop } = setup();
  loop.start();
  clock.frame(0.25 * STEP_MS);
  clock.frame(0.25 * STEP_MS);
  assert.equal(calls.updates.length, 0);
  assert.equal(calls.renders.length, 2);
  assert.equal(calls.renders[1][0], 0.5);
  clock.frame(0.5 * STEP_MS);
  assert.equal(calls.updates.length, 1);
});

test('maxFrameSec kırpması: uzun takılmada en fazla maxFrameSec kadar simüle edilir', () => {
  const { clock, calls, loop } = setup({ maxFrameSec: 0.25 });
  loop.start();
  clock.frame(1000);
  assert.equal(calls.updates.length, 0.25 / STEP);
  assert.equal(loop.simTime, 0.25);
  clock.frame(2 * STEP_MS);
  assert.equal(calls.updates.length, 0.25 / STEP + 2);
});

test('varsayılan 1/120 adım: 60 Hz karelerle 1 saniyede tam 120 update', () => {
  const clock = createFakeClock();
  let updates = 0;
  let lastDt = 0;
  const loop = createLoop({
    now: clock.now,
    raf: clock.raf,
    caf: clock.caf,
    doc: null,
    update(dt) {
      updates++;
      lastDt = dt;
    },
  });
  loop.start();
  for (let i = 0; i < 60; i++) clock.frame(1000 / 60);
  assert.equal(updates, 120);
  assert.equal(lastDt, 1 / 120);
});

test('uzun oyunda simTime kaymaz: 60 Hz × 60 sn → tam 7200 adım, simTime === 60', () => {
  const clock = createFakeClock();
  let updates = 0;
  const loop = createLoop({ now: clock.now, raf: clock.raf, caf: clock.caf, doc: null, update: () => updates++ });
  loop.start();
  for (let i = 0; i < 3600; i++) clock.frame(1000 / 60);
  assert.equal(updates, 7200);
  assert.equal(loop.simTime, 60);
});

test('sekme gizlenince duraklar, görününce zaman sıçraması olmadan devam eder', () => {
  const { clock, doc, calls, loop } = setup();
  loop.start();
  assert.equal(doc.listenerCount('visibilitychange'), 1);
  clock.frame(2 * STEP_MS);
  assert.equal(calls.updates.length, 2);

  doc.setHidden(true);
  assert.equal(clock.pending, 0, 'gizliyken kare istenmez');
  assert.equal(loop.paused, true);
  assert.equal(loop.running, true);
  clock.advance(10_000);
  assert.equal(clock.frame(STEP_MS), 0);
  assert.equal(calls.updates.length, 2);

  doc.setHidden(false);
  assert.equal(loop.paused, false);
  assert.equal(clock.pending, 1);
  clock.frame(2 * STEP_MS);
  assert.equal(calls.updates.length, 4, 'gizli kalınan 10 sn simüle edilmez');
  assert.equal(loop.simTime, 4 * STEP);
});

test('gizli belgede start kare istemez; görünür olunca başlar', () => {
  const { clock, doc, calls, loop } = setup();
  doc.hidden = true;
  loop.start();
  assert.equal(clock.pending, 0);
  assert.equal(loop.paused, true);
  clock.advance(5000);
  doc.setHidden(false);
  clock.frame(STEP_MS);
  assert.equal(calls.updates.length, 1);
});

test('pause/resume: duraklatmada kare istenmez, devamda sıçrama yok', () => {
  const { clock, calls, loop } = setup();
  loop.start();
  clock.frame(2 * STEP_MS);
  loop.pause();
  assert.equal(loop.paused, true);
  assert.equal(clock.pending, 0);
  clock.advance(5000);
  loop.resume();
  assert.equal(loop.paused, false);
  assert.equal(clock.pending, 1);
  clock.frame(STEP_MS);
  assert.equal(calls.updates.length, 3);
});

test('kullanıcı duraklatması sekme görünür olunca kendiliğinden kalkmaz', () => {
  const { clock, doc, loop } = setup();
  loop.start();
  loop.pause();
  doc.setHidden(true);
  doc.setHidden(false);
  assert.equal(loop.paused, true);
  assert.equal(clock.pending, 0);
  loop.resume();
  assert.equal(clock.pending, 1);
});

test('stop dinleyiciyi ve bekleyen kareyi kaldırır; start yeniden başlatır', () => {
  const { clock, doc, calls, loop } = setup();
  loop.start();
  loop.start();
  assert.equal(clock.pending, 1, 'ikinci start etkisiz');
  loop.stop();
  assert.equal(loop.running, false);
  assert.equal(loop.paused, false);
  assert.equal(clock.pending, 0);
  assert.equal(doc.listenerCount('visibilitychange'), 0);
  clock.advance(3000);
  loop.start();
  assert.equal(doc.listenerCount('visibilitychange'), 1);
  clock.frame(STEP_MS);
  assert.equal(calls.updates.length, 1, 'durdurulan süre simüle edilmez');
});

test('destroy tüm dinleyicileri ve rAF\'ı temizler; sonrasında start etkisiz', () => {
  const { clock, doc, calls, loop } = setup();
  loop.start();
  loop.destroy();
  assert.equal(clock.pending, 0);
  assert.equal(doc.listenerCount('visibilitychange'), 0);
  assert.equal(loop.running, false);
  loop.start();
  assert.equal(clock.pending, 0);
  assert.equal(doc.listenerCount('visibilitychange'), 0);
  clock.frame(100);
  assert.equal(calls.updates.length, 0);
  loop.destroy();
});

test('update içinde stop çağrılırsa kalan adımlar ve render çalışmaz', () => {
  let loop;
  const clock = createFakeClock();
  let updates = 0;
  let renders = 0;
  loop = createLoop({
    step: STEP,
    now: clock.now,
    raf: clock.raf,
    caf: clock.caf,
    doc: null,
    update() {
      updates++;
      if (updates === 2) loop.stop();
    },
    render() {
      renders++;
    },
  });
  loop.start();
  clock.frame(1000);
  assert.equal(updates, 2);
  assert.equal(renders, 0);
  assert.equal(clock.pending, 0);
  assert.equal(loop.running, false);
});

test('hata: döngü durur ve onError çağrılır; onError yoksa hata yeniden fırlatılır', () => {
  const clock = createFakeClock();
  const errors = [];
  const loop = createLoop({
    step: STEP,
    now: clock.now,
    raf: clock.raf,
    caf: clock.caf,
    doc: null,
    update() {
      throw new Error('bozuk adım');
    },
    onError: (error) => errors.push(error),
  });
  loop.start();
  clock.frame(STEP_MS);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, 'bozuk adım');
  assert.equal(loop.running, false);
  assert.equal(clock.pending, 0);

  const clock2 = createFakeClock();
  const loop2 = createLoop({
    step: STEP,
    now: clock2.now,
    raf: clock2.raf,
    caf: clock2.caf,
    doc: null,
    update() {},
    render() {
      throw new Error('bozuk çizim');
    },
  });
  loop2.start();
  assert.throws(() => clock2.frame(STEP_MS), /bozuk çizim/);
  assert.equal(loop2.running, false);
  assert.equal(clock2.pending, 0);
});

test('simTimeAt: olay zamanı kare hızından bağımsız olarak aynı oyun saatine çevrilir', () => {
  const results = [];
  for (const fps of [30, 60, 144]) {
    const clock = createFakeClock(5000);
    const loop = createLoop({ now: clock.now, raf: clock.raf, caf: clock.caf, doc: null, update() {} });
    loop.start();
    const eventAt = 5000 + 1234.5;
    while (clock.time + 1000 / fps <= eventAt) clock.frame(1000 / fps);
    results.push(loop.simTimeAt(eventAt));
  }
  for (const value of results) assert.ok(Math.abs(value - 1.2345) < 1e-9, `beklenen 1.2345, gelen ${value}`);
});

test('simTimeAt duraklatmada donar', () => {
  const { clock, loop } = setup();
  loop.start();
  clock.frame(2 * STEP_MS);
  loop.pause();
  const frozen = loop.simTimeAt(clock.time + 500);
  assert.equal(frozen, 2 * STEP);
  assert.equal(loop.simTimeAt(clock.time + 5000), frozen);
});

test('maxFps: attract modu için kare hızı sınırlanır, mantık süresi korunur', () => {
  for (const [hz, minRenders, maxRenders] of [
    [60, 30, 30],
    [144, 28, 30],
    [30, 30, 30],
  ]) {
    const clock = createFakeClock();
    let updates = 0;
    let renders = 0;
    const loop = createLoop({
      maxFps: 30,
      now: clock.now,
      raf: clock.raf,
      caf: clock.caf,
      doc: null,
      update() {
        updates++;
      },
      render() {
        renders++;
      },
    });
    loop.start();
    for (let i = 0; i < hz; i++) clock.frame(1000 / hz);
    assert.ok(renders >= minRenders && renders <= maxRenders, `${hz} Hz: ${renders} kare çizildi`);
    assert.ok(Math.abs(updates - 120) <= 4, `${hz} Hz: ${updates} adım (≈120 beklenir)`);
    assert.equal(clock.pending, 1, 'atlanan karede de sonraki kare istenir');
    loop.destroy();
  }
});

test('geçersiz seçenekler anlaşılır hata verir', () => {
  assert.throws(() => createLoop({}), TypeError);
  assert.throws(() => createLoop({ update() {}, step: 0 }), RangeError);
  assert.throws(() => createLoop({ update() {}, step: 1 / 60, maxFrameSec: 1 / 120 }), RangeError);
});
