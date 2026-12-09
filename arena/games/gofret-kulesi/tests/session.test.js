/**
 * Oyun oturumu (döngü + kule çekirdeği + oyun sonu) sahte saatle: ıskalamadan sonra oyun sonu anı oynar ve `onFinish`
 * TEK kez çağrılır; end('inactive' | 'exit'); pause/resume kaymayı tam dondurur; `durationMs` duvar saati (K-64);
 * tohum belirlenimliliği; 150 katlık uzun oyun ve en hızlı yasal oyuncu `maxPlausibleScore` içinde kalır.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, PER_MS, maxPlausibleScore } from '../defaults.js';
import { createRng } from '../../../engine/rng.js';
import { createSession } from '../session.js';
import { timeForOffset, AXIS_X } from '../stack.js';
import { fakeClock } from './util.js';

const FRAME = 1000 / 60;

function newSession(clock, extra = {}) {
  const finishes = [];
  const session = createSession({
    config: { ...DEFAULTS },
    seed: 2026,
    onFinish: (r) => finishes.push(r),
    loop: { now: clock.now, raf: clock.raf, caf: clock.caf, doc: null },
    wallNow: clock.now,
    ...extra,
  });
  return { session, finishes };
}

/** Oyun saati `t` olana dek kare kare ilerler; dokunuşun duvar saati zaman damgasını döndürür. */
function wallFor(session, clock, t) {
  while (session.timeAt(clock.time + FRAME) < t) clock.frame(FRAME);
  return clock.time + (t - session.timeAt(clock.time)) * 1000;
}

/** Kayan katmanı `offset` kaymasında durduran dokunuş. */
function tapOffset(session, clock, offset, pass = 0) {
  const st = session.stack;
  const t = st.bornAt + timeForOffset(offset, st.speed, st.side, st.range, pass);
  return session.input(wallFor(session, clock, t));
}

function runUntilFinished(session, clock, finishes, limit = 5000) {
  for (let i = 0; i < limit && finishes.length === 0; i++) clock.frame(FRAME);
}

test('tam oyun: kat dizilir → ıskalama → oyun sonu anı (oyun saatiyle 2,7 sn) → onFinish TEK kez, doğru sonuç', () => {
  const clock = fakeClock();
  clock.advance(10_000);
  const { session, finishes } = newSession(clock);
  session.start();
  assert.equal(session.state, 'running');
  // X kesme (0,9) · Z, X, Z mükemmel (seri 3: Z zaten 1,0) · X mükemmel (seri 4: X 0,9 → 0,94) · Z kesme · X mükemmel · Z kesme
  for (const d of [0.1, 0, 0.01, -0.02, 0, 0.2, 0, -0.3]) assert.notEqual(tapOffset(session, clock, d).kind, 'miss');
  const r = tapOffset(session, clock, 1.2);
  assert.equal(r.kind, 'miss');
  assert.equal(session.state, 'over');
  assert.equal(session.input(clock.time + 500), null, 'oyun sonu anında dokunuş yok sayılır');
  const missWall = clock.time;
  // Oyun sonu anı bitmeden onFinish yok
  for (let i = 0; i < 150; i++) clock.frame(FRAME);
  assert.equal(finishes.length, 0, '2,5 sn sonra henüz bitmedi');
  runUntilFinished(session, clock, finishes);
  assert.equal(finishes.length, 1);
  const moment = (clock.time - missWall) / 1000;
  assert.ok(moment >= 2.6 && moment <= 2.8, `oyun sonu anı ${moment} sn`);
  const res = finishes[0];
  assert.equal(res.score, 8);
  assert.equal(res.tieBreaker, 5, 'tieBreaker = mükemmel sayısı');
  assert.deepEqual(Object.keys(res.stats).sort(), ['floors', 'longestPerfectStreak', 'perfects', 'regrows', 'seed']);
  assert.equal(res.stats.floors, 8);
  assert.equal(res.stats.perfects, 5);
  assert.equal(res.stats.longestPerfectStreak, 4);
  assert.equal(res.stats.regrows, 1);
  assert.equal(res.stats.seed, session.seed);
  assert.equal(res.durationMs, Math.round(clock.time - 10_000), 'duvar saati: start → onFinish');
  assert.ok(res.score <= maxPlausibleScore(res.durationMs));
  // Tekrar bitmez
  session.end('inactive');
  for (let i = 0; i < 100; i++) clock.frame(FRAME);
  assert.equal(finishes.length, 1);
  assert.equal(session.finishCalls, 1);
});

test("end('inactive'): oyun hemen mevcut katla biter (oyun sonu anında da); end('exit'): hiç onFinish yok", () => {
  const clock = fakeClock();
  const a = newSession(clock);
  a.session.start();
  tapOffset(a.session, clock, 0);
  tapOffset(a.session, clock, 0.2);
  a.session.end('inactive');
  assert.equal(a.finishes.length, 1);
  assert.equal(a.finishes[0].score, 2);
  assert.ok(a.finishes[0].durationMs >= 1000);
  a.session.end('inactive');
  assert.equal(a.finishes.length, 1);

  const b = newSession(clock);
  b.session.start();
  tapOffset(b.session, clock, 0);
  tapOffset(b.session, clock, -1.25);
  assert.equal(b.session.state, 'over');
  b.session.end('inactive');
  assert.equal(b.finishes.length, 1, 'oyun sonu anında hareketsizlik: hemen biter');
  assert.equal(b.finishes[0].score, 1);

  const c = newSession(clock);
  c.session.start();
  tapOffset(c.session, clock, 0);
  c.session.end('exit');
  for (let i = 0; i < 400; i++) clock.frame(FRAME);
  assert.equal(c.finishes.length, 0, "'exit' skor göndermez");
  assert.equal(c.session.state, 'ended');
  assert.equal(c.session.input(clock.time), null);
  assert.equal(c.session.loop.running, false);
});

test('pause/resume: kayma tam donar (sıçrama yok); duraklamadaki dokunuş yok sayılır; durationMs duraklamayı içerir', () => {
  const clock = fakeClock();
  const { session, finishes } = newSession(clock);
  session.start();
  const st = session.stack;
  // Kare arası (birikim > 0) bir anda duraklat
  for (let i = 0; i < 40; i++) clock.frame(FRAME);
  clock.advance(7);
  const before = session.now();
  const offBefore = st.offsetAt(before);
  session.pause();
  assert.equal(session.paused, true);
  clock.advance(12_000);
  for (let i = 0; i < 30; i++) clock.frame(FRAME);
  assert.equal(session.input(clock.time), null, 'duraklamada dokunuş yok');
  const during = session.now();
  assert.ok(Math.abs(during - before) < 1e-9, `duraklamada oyun saati akmaz (${before} → ${during})`);
  session.resume();
  const after = session.now();
  assert.ok(Math.abs(after - before) < 1e-6, `devamda oyun saati aynı yerden sürer (${before} → ${after})`);
  assert.ok(Math.abs(st.offsetAt(after) - offBefore) < 1e-6, 'konum sıçramaz');
  // Akış normal sürer
  clock.frame(FRAME);
  assert.ok(session.now() > after);
  // Tekrar tekrar duraklatma birikim kaybettirmez
  for (let k = 0; k < 5; k++) {
    clock.advance(5);
    const t0 = session.now();
    session.pause();
    clock.advance(3000);
    session.resume();
    assert.ok(Math.abs(session.now() - t0) < 1e-6, `duraklatma ${k}`);
    clock.frame(FRAME);
  }
  session.end('inactive');
  assert.equal(finishes.length, 1);
  assert.ok(finishes[0].durationMs >= 27_000, `durationMs duvar saati, duraklama dahil (${finishes[0].durationMs})`);
});

test('başlatmadan önce / iki kez destroy güvenli; destroy sonrası her şey etkisiz', () => {
  const clock = fakeClock();
  const { session, finishes } = newSession(clock);
  assert.equal(session.input(clock.time), null, 'başlamadan dokunuş yok');
  session.end('inactive');
  assert.equal(finishes.length, 0, 'başlamamış oyun skor göndermez');
  session.destroy();
  session.destroy();
  session.start();
  session.pause();
  session.resume();
  clock.frame(FRAME);
  assert.equal(finishes.length, 0);
  assert.equal(clock.pending, 0, 'bekleyen kare isteği yok');
});

test('süre start() anından ölçülür (sahne geç hazırlansa da; sunucunun ±5 sn denetimi, K-64)', () => {
  const clock = fakeClock();
  clock.advance(2000);
  const { session, finishes } = newSession(clock);
  const platformStart = clock.time;
  clock.advance(1800); // sahne 1,8 sn sonra hazır
  session.start(platformStart);
  for (let i = 0; i < 120; i++) clock.frame(FRAME);
  session.end('inactive');
  assert.equal(finishes[0].durationMs, Math.round(clock.time - platformStart));
});

test('uzun oyun: 150 kat mükemmel bot → skor = 150 ≤ maxPlausibleScore(durationMs); katman hep 1,0', () => {
  const clock = fakeClock();
  const { session, finishes } = newSession(clock);
  session.start();
  const st = session.stack;
  while (st.floors < 150) {
    const r = session.input(wallFor(session, clock, st.nextPerfectAt(session.now())));
    assert.equal(r.kind, 'perfect');
  }
  assert.equal(st.topSx, 1);
  assert.equal(st.topSz, 1);
  tapOffset(session, clock, 1.3);
  runUntilFinished(session, clock, finishes);
  const res = finishes[0];
  assert.equal(res.score, 150);
  assert.equal(res.tieBreaker, 150);
  assert.equal(res.stats.longestPerfectStreak, 150);
  assert.ok(res.score <= maxPlausibleScore(res.durationMs), `${res.score} ≤ ${maxPlausibleScore(res.durationMs)} (${res.durationMs} ms)`);
});

test('kat aralığı alt sınırı > 300 ms: en erken yasal dokunuşlar ve rastgele bot da maxPlausibleScore içinde kalır', () => {
  // Analitik: kat aralığı ≥ doğum gecikmesi + (1,4 − en büyük boy) / en yüksek hız = 0,15 + 0,4 / 2,6 ≈ 0,304 sn
  const bound = DEFAULTS.spawnDelayMs / 1000 + (DEFAULTS.slideRange - DEFAULTS.maxSize) / DEFAULTS.speedMax;
  assert.ok(bound > PER_MS / 1000, `${bound} > ${PER_MS / 1000}`);
  // Simülasyon: tohumlu bot her katmanda (ilk geçişte) rastgele yasal bir anda dokunur; yarısı mümkün olan en erken an
  const clock = fakeClock();
  const { session, finishes } = newSession(clock);
  session.start();
  const st = session.stack;
  const rng = createRng(77);
  let last = -Infinity;
  let minGap = Infinity;
  for (let i = 0; i < 400 && !st.over; i++) {
    const size = st.axis === AXIS_X ? st.topSx : st.topSz;
    const early = rng.chance(0.5);
    const d = early ? -st.side * (size - 0.0005) : rng.float(-0.98, 0.98) * size;
    const r = tapOffset(session, clock, d);
    if (r.kind === 'miss') break;
    minGap = Math.min(minGap, r.t - last);
    last = r.t;
    // Katman çok küçülürse mükemmellerle büyüt (oyun uzun sürsün)
    while (!st.over && Math.min(st.topSx, st.topSz) < 0.6) session.input(wallFor(session, clock, st.nextPerfectAt(session.now())));
  }
  session.end('inactive');
  const res = finishes[0];
  assert.ok(res.score >= 100, `skor ${res.score}`);
  assert.ok(minGap > PER_MS / 1000, `en kısa kat aralığı ${minGap}`);
  assert.ok(res.score <= maxPlausibleScore(res.durationMs), `${res.score} ≤ ${maxPlausibleScore(res.durationMs)} (${res.durationMs} ms)`);
});

test('tohum belirlenimliliği: aynı tohum + aynı dokunuşlar → aynı sonuç; tohum oyunu değiştirmez (adil), yalnız kaydedilir', () => {
  const offsets = [0, 0.02, 0.13, -0.05, 0, 0, 0, 0.3, -0.01, 1.2];
  function run(seed) {
    const clock = fakeClock();
    const { session, finishes } = newSession(clock, { seed });
    session.start();
    const kinds = offsets.map((d) => tapOffset(session, clock, d)?.kind);
    runUntilFinished(session, clock, finishes);
    return { kinds, result: finishes[0], seed: session.seed };
  }
  const a = run(12345);
  const b = run(12345);
  assert.deepEqual(a, b);
  assert.equal(a.result.stats.seed, 12345);
  const c = run('başka-tohum');
  assert.deepEqual(c.kinds, a.kinds, 'kurallar rastgelelik içermez');
  assert.equal(c.result.score, a.result.score);
  assert.notEqual(c.result.stats.seed, a.result.stats.seed);
});
