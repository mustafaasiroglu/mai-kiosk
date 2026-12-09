/**
 * spec 04 §1–§2, §8: kule çekirdeği formüllere birebir uyar — üçgen dalga konumu, mükemmel toleransı (|kayma| ≤ 0,025),
 * kesme, art arda 3. mükemmelden itibaren +0,04 büyüme (en fazla 1,0), örtüşme ≤ 0 → oyun biter, X/Z eksenleri ve
 * başlangıç tarafı sırayla değişir, hız s(n) = min(1,15 + 0,035·n, 2,6), 120 ms debounce, 150 ms sonra yeni katman.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { createStack, slideOffset, timeForOffset, speedFor, layerType, AXIS_X, AXIS_Z, TYPE_GOLD, TYPE_WAFER, TYPE_CREAM, TYPE_CHOCOLATE } from '../stack.js';

const R = DEFAULTS.slideRange;
const close = (a, b, eps = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} ≠ ${b}`);

/** Kayan katmanı tepe merkezine göre `offset` kadar kaymış olduğu ilk anda (oyun saati) durdurur. */
function tapAtOffset(stack, offset, pass = 0) {
  const t = stack.bornAt + timeForOffset(offset, stack.speed, stack.side, stack.range, pass);
  return stack.tap(t);
}

test('üçgen dalga: t=0\'da −1,4·side, merkezden ±1,4 aralığında ping-pong; periyot 5,6/s; kayma birikmez', () => {
  for (const side of [1, -1]) {
    for (const s of [1.15, 1.85, 2.6]) {
      close(slideOffset(0, s, side, R), -R * side, 1e-12, 'başlangıç');
      close(slideOffset(R / s, s, side, R), 0, 1e-12, 'merkez');
      close(slideOffset((2 * R) / s, s, side, R), R * side, 1e-12, 'karşı uç');
      close(slideOffset((3 * R) / s, s, side, R), 0, 1e-12, 'dönüşte merkez');
      close(slideOffset((4 * R) / s, s, side, R), -R * side, 1e-12, 'periyot');
      // Formül birebir: side · (1,4 − |((t·s) mod 5,6) − 2,8|)
      for (let t = 0; t < 30; t += 0.137) {
        const spec = side * (1.4 - Math.abs(((t * s) % 5.6) - 2.8));
        close(slideOffset(t, s, side, R), spec, 1e-9, `t=${t}`);
        assert.ok(Math.abs(slideOffset(t, s, side, R)) <= R + 1e-12);
      }
    }
  }
  // Uzun süre sonra da analitik: 1000 sn'de kare kare toplanmış bir konum değil, formülün kendisi
  close(slideOffset(1000, 1.15, 1, R), 1 * (1.4 - Math.abs(((1000 * 1.15) % 5.6) - 2.8)), 1e-9);
  // Ters fonksiyon
  for (const d of [-1.2, -0.3, 0, 0.02, 0.9]) {
    for (const pass of [0, 1, 2, 3]) close(slideOffset(timeForOffset(d, 1.6, -1, R, pass), 1.6, -1, R), d, 1e-9, `ters ${d}/${pass}`);
  }
});

test('hız: s(n) = min(1,15 + 0,035 · n, 2,6)', () => {
  const cases = [[0, 1.15], [1, 1.185], [10, 1.5], [20, 1.85], [30, 2.2], [41, 2.585], [42, 2.6], [50, 2.6], [100, 2.6], [500, 2.6]];
  for (const [n, v] of cases) close(speedFor(n), v, 1e-12, `s(${n})`);
  // Her yeni katman o ana dek yerleşmiş kat sayısının hızıyla doğar
  const st = createStack();
  st.begin(0);
  for (let n = 0; n < 50; n++) {
    close(st.speed, Math.min(1.15 + 0.035 * n, 2.6), 1e-12, `katman ${n + 1}`);
    tapAtOffset(st, 0);
  }
});

test('mükemmel toleransı: |kayma| ≤ 0,025 → MÜKEMMEL (kesim yok, tam üstüne oturur); 0,026 → kesme', () => {
  for (const d of [0, 0.01, -0.02, 0.025, -0.025, 0.0249999]) {
    const st = createStack();
    st.begin(0);
    const r = tapAtOffset(st, d);
    assert.equal(r.kind, 'perfect', `kayma ${d}`);
    close(r.offset, d, 1e-9);
    assert.equal(r.floors, 1);
    // Tam üstüne oturur: merkez ve boyut değişmez
    assert.equal(r.cx, 0);
    assert.equal(r.cz, 0);
    assert.equal(r.sx, 1);
    assert.equal(r.sz, 1);
    assert.equal(r.psx, 0, 'düşen parça yok');
  }
  for (const d of [0.026, -0.026, 0.03]) {
    const st = createStack();
    st.begin(0);
    const r = tapAtOffset(st, d);
    assert.equal(r.kind, 'cut', `kayma ${d}`);
  }
});

test('kesme: örtüşen kısım yeni tepe olur (merkez + kayma/2), taşan kısım düşer', () => {
  const st = createStack();
  st.begin(0);
  // 1. kat X ekseninde, +0,3 kayma
  let r = tapAtOffset(st, 0.3);
  assert.equal(r.kind, 'cut');
  assert.equal(r.axis, AXIS_X);
  close(r.overlap, 0.7, 1e-9);
  close(r.sx, 0.7, 1e-9, 'yeni boy');
  assert.equal(r.sz, 1);
  close(r.cx, 0.15, 1e-9, 'yeni merkez');
  close(r.psx, 0.3, 1e-9, 'parça boyu');
  close(r.px, 0.15 + 0.5, 1e-9, 'parça merkezi');
  assert.equal(r.pdir, 1);
  close(r.mx, 0.3, 1e-9, 'kayan katmanın merkezi');
  // 2. kat Z ekseninde, −0,4 kayma (boyutlar önceki katmandan: 0,7 × 1)
  assert.equal(st.axis, AXIS_Z);
  r = tapAtOffset(st, -0.4);
  assert.equal(r.kind, 'cut');
  assert.equal(r.axis, AXIS_Z);
  close(r.msx, 0.7, 1e-9, 'yeni katman önceki katmanın boyutlarıyla doğar');
  close(r.sz, 0.6, 1e-9);
  close(r.sx, 0.7, 1e-9);
  close(r.cz, -0.2, 1e-9);
  close(r.cx, 0.15, 1e-9);
  close(r.psz, 0.4, 1e-9);
  close(r.pz, -0.2 - 0.5, 1e-9);
  assert.equal(r.pdir, -1);
  assert.equal(r.floors, 2);
  // Kayma hep tepe merkezine göredir (K-71): bir sonraki mükemmel, yeni merkezde
  r = tapAtOffset(st, 0);
  assert.equal(r.kind, 'perfect');
  close(r.cx, 0.15, 1e-9);
  close(r.mx, 0.15, 1e-9);
});

test('büyüme: art arda 3. ve sonraki her mükemmelde hareket ekseninde +0,04 (en fazla 1,0); kesme seriyi sıfırlar', () => {
  const st = createStack();
  st.begin(0);
  tapAtOffset(st, 0.2); // X: 0,8
  tapAtOffset(st, 0.2); // Z: 0,8
  assert.equal(st.streak, 0);
  const sizes = [];
  for (let i = 0; i < 12; i++) {
    const r = tapAtOffset(st, 0.01);
    assert.equal(r.kind, 'perfect');
    assert.equal(r.streak, i + 1);
    assert.equal(r.regrew, i + 1 >= 3, `seri ${i + 1}`);
    sizes.push([r.axis, r.axis === AXIS_X ? r.sx : r.sz, r.grownFrom]);
  }
  // seri 1, 2: büyüme yok; 3'ten itibaren hareket ekseninde +0,04
  close(sizes[0][1], 0.8, 1e-9);
  close(sizes[1][1], 0.8, 1e-9);
  close(sizes[2][1], 0.84, 1e-9);
  close(sizes[2][2], 0.8, 1e-9, 'büyümeden önceki boy');
  // Eksenler sırayla büyür ve 1,0'da durur
  const last = st.stats();
  close(st.topSx, 1.0, 1e-9, 'X en fazla 1,0');
  close(st.topSz, 1.0, 1e-9, 'Z en fazla 1,0');
  assert.equal(last.regrows, 10, '3.–12. mükemmeller');
  // 1,0'dayken mükemmel büyüme saymaz
  const r = tapAtOffset(st, 0);
  assert.equal(r.kind, 'perfect');
  assert.equal(r.regrew, false);
  assert.equal(st.stats().regrows, 10);
  assert.ok(st.topSx <= 1 && st.topSz <= 1);
  // Kesme seriyi sıfırlar; yeniden 3 mükemmel gerekir. Büyüme yalnız hareket ekseninde: kesilen eksen (A) 0,9'a iner,
  // seri 3'teki katman öbür eksende (B = 1,0) olduğundan büyümez; seri 4 yeniden A ekseninde → 0,94
  const cut = tapAtOffset(st, 0.1);
  const cutAxis = cut.axis;
  assert.equal(st.streak, 0);
  assert.equal(tapAtOffset(st, 0).regrew, false, 'seri 1');
  assert.equal(tapAtOffset(st, 0).regrew, false, 'seri 2');
  const s3 = tapAtOffset(st, 0);
  assert.notEqual(s3.axis, cutAxis);
  assert.equal(s3.regrew, false, 'seri 3: öbür eksen zaten 1,0');
  const s4 = tapAtOffset(st, 0);
  assert.equal(s4.axis, cutAxis);
  assert.equal(s4.regrew, true, 'seri 4: kesilen eksen büyür');
  close(s4.axis === AXIS_X ? s4.sx : s4.sz, 0.94, 1e-9);
  assert.equal(st.longestStreak, 13);
});

test('büyüme kısmi olabilir: 0,98 → 1,0 (+0,02) büyüme sayılır, 1,0\'ı asla aşmaz', () => {
  const st = createStack({ regrowAmount: 0.04 });
  st.begin(0);
  tapAtOffset(st, 0.02 + 0.006); // X kesme: 0,974
  tapAtOffset(st, 0); // Z
  tapAtOffset(st, 0); // X
  const r = tapAtOffset(st, 0); // Z (seri 3, Z zaten 1,0 → büyüme yok)
  assert.equal(r.regrew, false);
  const r2 = tapAtOffset(st, 0); // X (seri 4): 0,974 → 1,0
  assert.equal(r2.regrew, true);
  close(r2.sx, 1.0, 1e-12);
  close(r2.grownFrom, 0.974, 1e-9);
});

test('örtüşme ≤ 0 → katman tamamen düşer, oyun biter; sonraki dokunuşlar yok sayılır', () => {
  for (const d of [1.0, -1.0, 1.05, -1.3, 1.4]) {
    const st = createStack();
    st.begin(0);
    const r = tapAtOffset(st, d);
    assert.equal(r.kind, 'miss', `kayma ${d}`);
    assert.ok(r.overlap <= 0);
    assert.equal(r.floors, 0, 'kat sayılmaz');
    assert.equal(st.over, true);
    assert.equal(st.active, false);
    close(r.psx, 1, 1e-12, 'katmanın tamamı düşer');
    close(r.px, r.mx, 1e-12);
    assert.ok(Number.isNaN(r.nextAt));
    assert.equal(st.tap(st.lastTapAt + 1).reason, 'over');
  }
  // Küçülmüş katmanda: örtüşme = boy − |kayma|
  const st = createStack();
  st.begin(0);
  tapAtOffset(st, 0.6); // X: 0,4
  tapAtOffset(st, 0); // Z
  const ok = tapAtOffset(st, 0.39);
  assert.equal(ok.kind, 'cut');
  close(ok.sx, 0.01, 1e-9);
  tapAtOffset(st, 0); // Z
  assert.equal(tapAtOffset(st, 0.0101).kind, 'miss', 'örtüşme ≤ 0 (boy 0,01)');
});

test('eksenler sırayla X, Z ve başlangıç tarafı her yeni katmanda değişir; katman t=0\'da dışarıda (−1,4·side)', () => {
  const st = createStack();
  st.begin(0);
  const seen = [];
  for (let i = 0; i < 8; i++) {
    seen.push([st.axis, st.side]);
    close(st.offsetAt(st.bornAt), -R * st.side, 1e-12, 'doğduğu an dışarıda');
    assert.ok(Number.isNaN(st.offsetAt(st.bornAt - 0.001)), 'doğmadan önce yok');
    tapAtOffset(st, 0);
  }
  assert.deepEqual(seen.map(([a]) => a), [AXIS_X, AXIS_Z, AXIS_X, AXIS_Z, AXIS_X, AXIS_Z, AXIS_X, AXIS_Z]);
  assert.deepEqual(seen.map(([, s]) => s), [1, -1, 1, -1, 1, -1, 1, -1]);
});

test('debounce: kabul edilen dokunuştan sonraki 120 ms içindeki dokunuşlar yok sayılır', () => {
  // Doğum gecikmesi 0: yalnız debounce kuralı ölçülür
  const st = createStack({ spawnDelayMs: 0 });
  st.begin(0);
  const r1 = tapAtOffset(st, 0);
  const t1 = r1.t;
  assert.equal(r1.kind, 'perfect');
  assert.equal(st.tap(t1 + 0.05).reason, 'debounce');
  assert.equal(st.tap(t1 + 0.119).reason, 'debounce');
  assert.equal(st.floors, 1, 'çift dokunma kazası kat eklemez');
  assert.equal(st.tap(t1 - 0.01).reason, 'debounce', 'geçmişe ait dokunuş');
  const r2 = st.tap(t1 + 0.121);
  assert.notEqual(r2.kind, 'ignored');
  // Debounce yok sayılan dokunuşla uzamaz (önceki KABUL edilen dokunuştan ölçülür)
  const st2 = createStack({ spawnDelayMs: 0 });
  st2.begin(0);
  const a = tapAtOffset(st2, 0).t;
  st2.tap(a + 0.1);
  assert.notEqual(st2.tap(a + 0.125).kind, 'ignored');
});

test('yeni katman 150 ms sonra doğar; o arada (debounce sonrası) dokunuş yok sayılır', () => {
  const st = createStack();
  st.begin(0);
  const r = tapAtOffset(st, 0);
  close(r.nextAt, r.t + 0.15, 1e-12);
  close(st.bornAt, r.t + 0.15, 1e-12);
  assert.equal(st.tap(r.t + 0.13).reason, 'early');
  assert.equal(st.floors, 1);
  // Doğduğu anda katman 1,4 dışarıda: hemen dokunmak ıskalamadır
  assert.equal(st.tap(r.t + 0.15).kind, 'miss');
});

test('başlamadan dokunuş yok sayılır; nextPerfectAt mükemmel anları verir', () => {
  const st = createStack();
  assert.equal(st.tap(1).reason, 'idle');
  st.begin(2);
  const first = st.nextPerfectAt(0);
  close(first, 2 + R / 1.15, 1e-12);
  close(st.nextPerfectAt(first + 0.001), first + (2 * R) / 1.15, 1e-9);
  close(st.offsetAt(st.nextPerfectAt(7.3)), 0, 1e-9);
});

test('katman türü: her 10. kat Yıldız Katı (altın), diğerleri gofret / krema / çikolata dönüşümlü', () => {
  assert.equal(layerType(0), TYPE_WAFER);
  assert.equal(layerType(1), TYPE_CREAM);
  assert.equal(layerType(2), TYPE_CHOCOLATE);
  assert.equal(layerType(3), TYPE_WAFER);
  for (const n of [10, 20, 30, 100]) assert.equal(layerType(n), TYPE_GOLD);
  assert.notEqual(layerType(11), TYPE_GOLD);
});

test('kilometre taşı her 10 katta; HIZLANIYOR yalnız hız gerçekten arttıysa (2,6 sınırından sonra yok, K-74)', () => {
  const st = createStack();
  st.begin(0);
  const marks = [];
  for (let i = 0; i < 70; i++) {
    const r = tapAtOffset(st, 0);
    if (r.milestone) marks.push([r.floors, r.speedUp]);
  }
  assert.deepEqual(marks, [[10, true], [20, true], [30, true], [40, true], [50, true], [60, false], [70, false]]);
});
