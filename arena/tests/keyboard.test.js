import test from 'node:test';
import assert from 'node:assert/strict';
import { applyKey, mountKeyboard, ROWS } from '../ui/keyboard.js';

const type = (keys, opts) => keys.reduce((v, k) => applyKey(v, k, opts), '');

test('Türkçe Q düzeni: rakam satırı, I ve İ ayrı tuş (spec 01 §3.2, 06 §C)', () => {
  assert.deepEqual(ROWS[0], ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);
  assert.ok(ROWS[1].includes('I') && ROWS[2].includes('İ'));
  assert.ok(['Ğ', 'Ü', 'Ş', 'Ö', 'Ç'].every((k) => ROWS.flat().includes(k)));
});

test('tr-TR büyük harf: i → İ, ı → I', () => {
  assert.equal(type(['m', 'i', 'r', 's', 'a', 't']), 'MİRSAT');
  assert.equal(type(['ı', 'ş', 'ı', 'k']), 'IŞIK');
});

test('boşluk kuralları ve uzunluk sınırları', () => {
  assert.equal(type([' ', 'A']), 'A', 'baştaki boşluk yok');
  assert.equal(type(['A', ' ', ' ', 'B']), 'A B', 'çift boşluk yok');
  assert.equal(type(['A', ' ', 'B', ' ', 'C', ' ', 'D']), 'A B CD', 'en fazla 2 boşluk');
  assert.equal(type('ABCDEFGHIJKLMN'.split('')), 'ABCDEFGHIJKL', 'boşluk hariç 12');
  assert.equal(type(['A', '😀', '#', '.', 'B']), 'AB', 'emoji / sembol girilemez');
  assert.equal(type(['A', 'B', 'back']), 'A');
});

test('PIN klavyesi kapanınca rakam, silme ve Enter yalnızca moderasyon klavyesine gider', (t) => {
  const win = new EventTarget();
  for (const [name, value] of [['window', win], ['document', { querySelector: () => null }]]) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  const cleanups = [];
  const ctx = { cleanup: fn => cleanups.push(fn) };
  const pinKeys = [], nameKeys = [];
  const press = key => win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key }));
  const stopPin = mountKeyboard(new EventTarget(), ctx, {
    digitsOnly: true, onKey: key => pinKeys.push(key), onSubmit: () => pinKeys.push('submit'),
  });
  press('2');
  press('Enter');
  stopPin();
  mountKeyboard(new EventTarget(), ctx, { onKey: key => nameKeys.push(key), onSubmit: () => nameKeys.push('submit') });
  press('7');
  press('Backspace');
  press('Enter');
  assert.deepEqual(pinKeys, ['2', 'submit']);
  assert.deepEqual(nameKeys, ['7', 'back', 'submit']);
  cleanups.forEach(fn => fn());
  assert.equal(press('Enter'), true);
});
