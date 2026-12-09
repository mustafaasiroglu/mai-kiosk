/**
 * spec 04 §6: lobi önizlemesinin botu %70 mükemmel, %30 küçük hata ile dizer; 25–35 kat sonra bilerek ıskalar ve
 * önizleme yeniden başlar. Bot tohumla belirlenimlidir; hata payı küçüktür (önizleme erken bitmez).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { createStack } from '../stack.js';
import { createKuleBot } from '../bot.js';
import { createRng } from '../../../engine/rng.js';

/** Bir önizleme turunu saf çekirdekle oynatır. */
function playCycle(seed) {
  const stack = createStack(DEFAULTS);
  const bot = createKuleBot(createRng(seed).fork('bot:0'), DEFAULTS);
  stack.begin(0);
  const taps = [];
  let minSize = 1;
  while (!stack.over && taps.length < 200) {
    const plan = bot.plan(stack);
    const r = stack.tap(plan.t);
    taps.push({ intent: plan.intent, kind: r.kind, offset: r.offset });
    minSize = Math.min(minSize, stack.topSx, stack.topSz);
  }
  return { bot, stack, taps, minSize };
}

test('her tur 25–35 kat dizip bilerek ıskalar; ıskalama tam planlanan katta (erken bitmez)', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 300; seed++) {
    const { bot, stack, taps, minSize } = playCycle(seed);
    assert.ok(bot.missAt >= 25 && bot.missAt <= 35, `missAt ${bot.missAt}`);
    assert.equal(stack.over, true);
    assert.equal(stack.floors, bot.missAt, `tohum ${seed}: ${stack.floors} katta bitti, plan ${bot.missAt}`);
    const last = taps[taps.length - 1];
    assert.equal(last.intent, 'miss');
    assert.equal(last.kind, 'miss');
    assert.ok(taps.slice(0, -1).every((t) => t.kind !== 'miss' && t.kind !== 'ignored'));
    assert.ok(minSize > 0.25, `tohum ${seed}: katman ${minSize}'e kadar küçüldü`);
    seen.add(bot.missAt);
  }
  assert.ok(seen.size >= 8, 'ıskalama katı turdan tura değişir');
  assert.ok(seen.has(25) && seen.has(35), 'aralığın iki ucu da çıkar');
});

test('%70 mükemmel, %30 küçük hata (gerçek kesim, toleransın üstünde ama küçük)', () => {
  let perfect = 0;
  let errors = 0;
  let maxError = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const { taps } = playCycle(seed);
    for (const t of taps) {
      if (t.intent === 'perfect') {
        perfect++;
        assert.equal(t.kind, 'perfect');
      } else if (t.intent === 'error') {
        errors++;
        assert.equal(t.kind, 'cut');
        assert.ok(Math.abs(t.offset) > DEFAULTS.perfectTolerance);
        maxError = Math.max(maxError, Math.abs(t.offset));
      }
    }
  }
  const ratio = perfect / (perfect + errors);
  assert.ok(ratio > 0.67 && ratio < 0.73, `mükemmel oranı ${ratio}`);
  assert.ok(maxError <= 0.11 + 1e-9, `en büyük hata ${maxError}`);
});

test('bot tohumla belirlenimli: aynı tohum aynı turu, farklı tohum farklı turu oynar', () => {
  const a = playCycle(4242);
  const b = playCycle(4242);
  assert.deepEqual(a.taps, b.taps);
  assert.equal(a.bot.missAt, b.bot.missAt);
  const c = playCycle(4243);
  assert.notDeepEqual(c.taps, a.taps);
});
