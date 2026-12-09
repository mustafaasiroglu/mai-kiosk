/**
 * spec 04 §8 madde 1: dokunuş anındaki konum `timeStamp` ile hesaplanır; yapay 30 FPS kısıtlamasında ve 60 FPS'te (ve
 * düzensiz kare aralıklarında) aynı dokunuş zamanları aynı sonucu verir. Karşılaştırma: aynı dokunuşlarda "son kareye
 * göre konum" yaklaşımı 30 ve 60 FPS'te farklı sonuç verir (testin boş olmadığını gösterir).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { createSession } from '../session.js';
import { createStack, timeForOffset } from '../stack.js';
import { fakeClock } from './util.js';

const START_MS = 5000;
/** İstenen kaymalar (tepe merkezine göre): mükemmel, sınırda mükemmel, küçük/büyük kesme, sonunda ıskalama. */
const OFFSETS = [0, 0.012, -0.024, 0.03, 0.2, -0.019, 0.0249, 0.08, -0.4, 0, 0.015, 0.022, -0.023, 0.31, 0.5, 0.02, -0.15, 0, 0, 0.011, 1.3];

/** Dokunuş zaman damgalarını (duvar saati, ms) saf çekirdekle önceden hesaplar: oyun saati 0 = START_MS. */
function schedule() {
  const st = createStack(DEFAULTS);
  st.begin(0);
  const out = [];
  for (let i = 0; i < OFFSETS.length && !st.over; i++) {
    const pass = i % 3 === 2 ? 1 : 0; // ara sıra dönüş geçişinde
    const t = st.bornAt + timeForOffset(OFFSETS[i], st.speed, st.side, st.range, pass);
    out.push(START_MS + t * 1000);
    st.tap(t);
  }
  return out;
}

/**
 * Oturumu sahte saatle `frameMs()` kare aralıklarıyla koşar; her dokunuş iki kare arasında gerçekleşir ve
 * `late` ise sonraki kareden SONRA (yük altındaki tarayıcı gibi), değilse kareden önce teslim edilir.
 */
function play(taps, frameMs, { late = false } = {}) {
  const clock = fakeClock();
  clock.advance(START_MS);
  const finishes = [];
  const session = createSession({ config: { ...DEFAULTS }, seed: 99, loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null }, wallNow: clock.now, onFinish: (r) => finishes.push(r) });
  session.start();
  const results = [];
  const naive = [];
  let frame = 0;
  for (const tap of taps) {
    // Dokunuştan önceki son kareye kadar ilerle
    for (;;) {
      const next = clock.time + frameMs(frame);
      if (next > tap) break;
      clock.frame(next - clock.time);
      frame++;
    }
    const nextFrame = clock.time + frameMs(frame);
    if (late) {
      clock.frame(nextFrame - clock.time);
      frame++;
    } else {
      clock.advance(tap - clock.time);
    }
    // "Son kareye göre" yaklaşımı: son çizilen karedeki konum
    naive.push(session.stack.offsetAt(session.loop.simTime));
    const r = session.input(tap);
    results.push(r ? { kind: r.kind, offset: r.offset, floors: r.floors, streak: r.streak, regrew: r.regrew, sx: r.sx, sz: r.sz } : null);
  }
  for (let i = 0; i < 2000 && finishes.length === 0; i++) clock.frame(frameMs(frame++));
  return { results, naive, finish: finishes[0], stats: session.stack.stats() };
}

function sameResults(a, b, label) {
  assert.equal(a.length, b.length, label);
  for (let i = 0; i < a.length; i++) {
    assert.equal(a[i].kind, b[i].kind, `${label} #${i} tür`);
    assert.equal(a[i].floors, b[i].floors, `${label} #${i} kat`);
    assert.equal(a[i].streak, b[i].streak, `${label} #${i} seri`);
    assert.equal(a[i].regrew, b[i].regrew, `${label} #${i} büyüme`);
    assert.ok(Math.abs(a[i].offset - b[i].offset) < 1e-9, `${label} #${i} kayma ${a[i].offset} ≠ ${b[i].offset}`);
    assert.ok(Math.abs(a[i].sx - b[i].sx) < 1e-9 && Math.abs(a[i].sz - b[i].sz) < 1e-9, `${label} #${i} boyut`);
  }
}

test('aynı dokunuş zaman damgaları: 30 FPS = 60 FPS = 144 FPS = düzensiz kareler (geç ya da erken teslim)', () => {
  const taps = schedule();
  assert.ok(taps.length >= 15);
  const at60 = play(taps, () => 1000 / 60);
  const at30 = play(taps, () => 1000 / 30);
  const at144 = play(taps, () => 1000 / 144);
  const at30late = play(taps, () => 1000 / 30, { late: true });
  const jitter = play(taps, (i) => [9, 41, 16, 27, 33, 12, 48, 20][i % 8], { late: true });
  for (const [name, run] of [['30', at30], ['144', at144], ['30 geç', at30late], ['düzensiz', jitter]]) {
    sameResults(at60.results, run.results, `60 ↔ ${name} FPS`);
    assert.deepEqual(run.stats, at60.stats, `${name}: istatistikler`);
    assert.equal(run.finish.score, at60.finish.score);
    assert.equal(run.finish.tieBreaker, at60.finish.tieBreaker);
  }
  // Beklenen sonuçlar gerçekten oluştu (mükemmel, kesme ve sonunda ıskalama)
  const kinds = at60.results.map((r) => r.kind);
  assert.ok(kinds.includes('perfect') && kinds.includes('cut'));
  assert.equal(kinds[kinds.length - 1], 'miss');
  assert.equal(at60.finish.score, at60.stats.floors);
});

test('karşılaştırma: "son kareye göre konum" 30 ve 60 FPS\'te farklı sonuç verirdi (adaletsiz)', () => {
  const taps = schedule();
  const at60 = play(taps, () => 1000 / 60, { late: true });
  const at30 = play(taps, () => 1000 / 30, { late: true });
  let maxDiff = 0;
  let flipped = 0;
  for (let i = 0; i < at60.naive.length; i++) {
    const a = at60.naive[i];
    const b = at30.naive[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    maxDiff = Math.max(maxDiff, Math.abs(a - b));
    const tol = DEFAULTS.perfectTolerance;
    if ((Math.abs(a) <= tol) !== (Math.abs(b) <= tol)) flipped++;
  }
  assert.ok(maxDiff > 0.005, `son kare konumları arasındaki fark ${maxDiff}`);
  assert.ok(flipped >= 1, 'en az bir dokunuşun mükemmel/kesme kararı kare hızına göre değişirdi');
});

test('dokunuş zaman damgası son kareden ÖNCE de olabilir (olay kareden sonra teslim): konum geriye dönük doğru', () => {
  const clock = fakeClock();
  clock.advance(1000);
  const session = createSession({ loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null }, wallNow: clock.now });
  session.start();
  const st = session.stack;
  const target = st.nextPerfectAt(0);
  // Mükemmel an geçtikten 70 ms sonra çizilen karede katman çoktan kaydı (≈ 0,08 birim)…
  while (clock.time < 1000 + target * 1000 + 70) clock.frame(1000 / 30);
  assert.ok(Math.abs(st.offsetAt(session.loop.simTime)) > 0.05);
  // …ama dokunuşun gerçek anı mükemmeldir
  const r = session.input(1000 + target * 1000);
  assert.equal(r.kind, 'perfect');
  assert.ok(Math.abs(r.offset) < 1e-9);
});
