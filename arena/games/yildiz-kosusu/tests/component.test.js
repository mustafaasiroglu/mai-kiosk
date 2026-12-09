/**
 * Gerçek oyun bileşeni (`game.js`) ve lobi önizlemesi (`attract.js`) — sahte, en küçük DOM ve gerçek three sınıflarıyla
 * sahte WebGL sahnesi: kaydırma (Pointer Events, 40 px, parmak kalkmadan) ve klavye; ortak HUD (skor + "⭐ n · m m", güç
 * chip'leri, "MIKNATIS!" / "ÇİFT PUAN!" / "ÇARPTIN!"); çarpışma → oyun sonu anı → onFinish TEK kez; end('inactive' | 'exit');
 * pause/resume; WebGL bağlamı kaybı → onAbort('webgl'); destroy her dinleyiciyi, gözlemciyi, DOM düğümünü ve GPU kaynağını
 * bırakır (renderer.info.memory → 0); 20 kez kur-boz döngüsünde kaynak büyümez. (Tarayıcı karşılığı: e2e.)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { createGame, TEXT, POWER_ICONS, subLine } from '../game.js';
import { createAttract } from '../attract.js';
import { MAGNET, DOUBLE } from '../world.js';
import { makeDocument, fakeStageFactory, kosuHud, PRODUCTS, tick, liveListeners, counts } from './util.js';

const FAST = { ...DEFAULTS, speedBase: 30, speedPerSec: 0, speedMax: 30, powerMinSec: 1e6, powerMaxSec: 1e6 + 1, crashHoldSec: 0.3 };
const row = (z, o, gap = 4) => ({ z, o, gap });
const line = (lane, z, n, step) => ({ kind: 'line', lane, z, n, step });

function setup({ config = FAST, world = null, fail = false, mascot = true } = {}) {
  const { doc, win } = makeDocument();
  win.ArenaBoot = { debug: {} };
  const container = doc.createElement('div');
  const parent = doc.createElement('div');
  parent.appendChild(container);
  const factory = fakeStageFactory({ fail });
  const { hud, calls } = kosuHud();
  const finishes = [];
  const aborts = [];
  let inputs = 0;
  let scene = null;
  const props = {
    player: { id: 'p1', name: 'KEMAL', mascot: { id: 'kalp', color: '#F43F5E' } },
    products: PRODUCTS,
    config: { ...config },
    perfMode: false,
    muted: true,
    seed: 42,
    hud,
    onScore() {},
    onFinish: (r) => finishes.push(r),
    onExit() {},
    onAbort: (r) => aborts.push(r),
    reportInput: () => { inputs++; },
    leader: null,
    loadMascotImage: mascot ? async () => ({ width: 256, height: 256 }) : undefined,
    loadProductImage: async () => ({ width: 128, height: 128 }),
  };
  const game = createGame(container, props, { createStage: factory, onScene: (s) => { scene = s; }, world: world ? { opening: world.map((c, i) => ({ id: `c${i}`, rows: c.rows || [], stars: c.stars || [], hints: [], power: c.power })), patterns: [] } : undefined });
  return {
    doc, win, container, factory, calls, finishes, aborts, game, get inputs() { return inputs; }, get scene() { return scene; },
    dbg: () => win.ArenaBoot.debug.kosu,
    pointer: (type, id, x, y) => container.dispatch(type, { pointerId: id, pointerType: 'touch', button: 0, isPrimary: true, clientX: x, clientY: y, timeStamp: performance.now(), target: container }),
    key: (code, key) => win.dispatch('keydown', { code, key, repeat: false, timeStamp: performance.now(), target: doc.body }),
  };
}

async function ready(ctx) {
  for (let i = 0; i < 200 && !ctx.scene; i++) await tick(10);
  assert.ok(ctx.scene, 'sahne hazır');
}
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await tick(15);
  }
  return false;
}

test('başlatmadan destroy (iki kez) her şeyi bırakır; sahne geç hazırlanırsa da bırakılır', async () => {
  const ctx = setup();
  assert.ok(liveListeners().length > 0);
  ctx.game.destroy();
  ctx.game.destroy();
  await tick(300);
  const st = ctx.factory.created[0];
  assert.ok(st && st.renderer.disposed && st.renderer.lost, 'geç hazırlanan WebGL sahnesi bırakıldı (dispose + forceContextLoss)');
  assert.deepEqual(liveListeners(), [], 'dinleyici kalmadı');
  assert.equal(counts.observers, 0, 'ResizeObserver kapandı');
  assert.equal(ctx.container.children.length, 0, 'DOM düğümü kalmadı');
  assert.equal(ctx.calls.destroyed, 3, 'HUD parçaları (skor, güç chip\'leri, duyuru) bırakıldı');
  assert.equal(ctx.win.ArenaBoot.debug.kosu, undefined, 'hata ayıklama kancası kaldırıldı');
  ctx.game.start();
  ctx.game.end('inactive');
  await tick(30);
  assert.equal(ctx.finishes.length, 0, 'destroy sonrası start/end etkisiz');
});

test('oyun: güçler (ÇİFT PUAN!, MIKNATIS!) chip + duyuru; skor alt satırı; çarpışma → ÇARPTIN! → oyun sonu anı → onFinish TEK kez; tam temizlik', async () => {
  const ctx = setup({
    world: [
      { power: { lane: 1, z: 8, slot: DOUBLE } },
      { power: { lane: 1, z: 8, slot: MAGNET }, stars: [line(0, 20, 5, 3), line(2, 20, 5, 3)] },
      { rows: [row(25, '.W.')] },
    ],
  });
  await ready(ctx);
  assert.deepEqual(ctx.calls.boxOpts, { unit: 'puan' });
  assert.deepEqual(ctx.calls.sub[0], [subLine(0, 0), false], '"⭐ 0 · 0 m"');
  assert.equal(subLine(1234, 5678), '⭐ 1.234 · 5.678 m', 'tr-TR binlik ayırıcı');
  assert.equal(ctx.dbg().state().phase, 'ready', 'geri sayımda oyun başlamadı');
  ctx.game.start();
  assert.ok(await until(() => ctx.calls.shouts.some((s) => s.text === TEXT.powers[MAGNET])), 'mıknatıs alındı');
  const shoutDouble = ctx.calls.shouts.find((s) => s.text === 'ÇİFT PUAN!');
  assert.ok(shoutDouble && shoutDouble.ms === 800, 'güç adı ekranın ortasında 0,8 sn');
  assert.ok(ctx.calls.shouts.some((s) => s.text === 'MIKNATIS!'));
  await tick(150);
  assert.ok(ctx.calls.chips.has('double') && ctx.calls.chips.has('magnet'), `aynı anda iki chip: ${[...ctx.calls.chips.keys()]}`);
  const chip = ctx.calls.chips.get('magnet');
  assert.equal(chip.label, 'Mıknatıs');
  assert.equal(chip.icon, POWER_ICONS[MAGNET]);
  assert.ok(chip.k > 0.5 && chip.k <= 1, `dairesel kalan süre ${chip.k}`);
  assert.ok(ctx.calls.floats.some((f) => f.text === '+25') && ctx.calls.floats.some((f) => f.text === '+50'), 'güç puanı (+25, çift puanda +50)');
  // Mıknatıs yan şeritlerdeki yıldızları çeker
  assert.ok(await until(() => ctx.dbg().state().stars >= 10), `yıldız ${ctx.dbg().state().stars}`);
  assert.ok(ctx.calls.sub.some(([t]) => /^⭐ 10 · \d+ m$/.test(t)), 'alt satır yıldız + metre');
  // Duvar: çarpışma
  assert.ok(await until(() => ctx.dbg().state().simPhase === 'crashed'), 'duvara çarptı');
  const crash = ctx.calls.shouts.find((s) => s.text === TEXT.crash);
  assert.ok(crash && crash.kind === 'danger' && crash.hold, '"ÇARPTIN!"');
  assert.equal(ctx.finishes.length, 0, 'oyun sonu anı bitmeden onFinish yok');
  assert.ok(ctx.calls.chips.size === 0, 'çarpınca chip\'ler kalkar');
  assert.ok(await until(() => ctx.finishes.length === 1, 4000));
  const r = ctx.finishes[0];
  assert.deepEqual(Object.keys(r.stats).sort(), ['distance', 'powerups', 'seed', 'shieldsUsed', 'stars', 'turboSmashes']);
  assert.equal(r.stats.powerups, 2);
  assert.equal(r.tieBreaker, r.stats.stars);
  assert.equal(r.stats.seed, 42);
  assert.ok(r.score >= r.stats.distance * 2, 'çift puan uygulandı');
  ctx.game.end('inactive');
  await tick(60);
  assert.equal(ctx.finishes.length, 1, 'tek kez');
  ctx.game.destroy();
  const td = ctx.win.ArenaBoot.debug.kosuTeardown;
  assert.ok(td.before.geometries > 10 && td.before.textures > 3, JSON.stringify(td));
  assert.deepEqual([td.after.geometries, td.after.textures], [0, 0], 'GPU geometri / doku sayısı sıfıra döndü');
  assert.ok(ctx.factory.created[0].renderer.disposed && ctx.factory.created[0].renderer.lost);
  assert.deepEqual(liveListeners(), []);
  assert.equal(counts.observers, 0);
  assert.equal(ctx.container.children.length, 0);
});

test('girdi: kaydırma 40 px\'te (parmak kalkmadan) şerit değiştirir; klavye ← → ↑ ↓; her girdi reportInput', async () => {
  const ctx = setup({ world: [{}, {}, {}] });
  await ready(ctx);
  ctx.game.start();
  await tick(100);
  ctx.pointer('pointerdown', 1, 900, 600);
  ctx.pointer('pointermove', 1, 880, 602);
  await tick(40);
  assert.equal(ctx.dbg().state().player.lane, 1, '20 px: karar yok');
  ctx.pointer('pointermove', 1, 855, 604);
  await tick(60);
  assert.equal(ctx.dbg().state().player.lane, 0, 'parmak ekranda, 45 px: sola geçti');
  ctx.pointer('pointermove', 1, 700, 604);
  await tick(60);
  assert.equal(ctx.dbg().state().player.lane, 0, 'aynı dokunuşta tek komut');
  ctx.pointer('pointerup', 1, 700, 604);
  ctx.key('ArrowRight', 'ArrowRight');
  ctx.key('KeyD', 'd');
  await tick(60);
  assert.equal(ctx.dbg().state().player.lane, 2);
  ctx.key('Space', ' ');
  await tick(60);
  assert.equal(ctx.dbg().state().player.state, 'jump');
  await tick(650);
  ctx.key('ArrowDown', 'ArrowDown');
  await tick(60);
  assert.equal(ctx.dbg().state().player.state, 'slide');
  const s = ctx.dbg().state();
  assert.equal(s.swipes, 1);
  assert.ok(s.applied >= 5, `uygulanan zamanlı komut ${s.applied}`);
  assert.ok(ctx.inputs >= 7, `reportInput ${ctx.inputs}`);
  ctx.game.destroy();
  assert.deepEqual(liveListeners(), []);
});

test('üst sınırda kutlama: "YILDIZ YOLU TAMAMLANDI!" (iki satır, ekrana sığar) + konfeti → onFinish kendiliğinden', async () => {
  const ctx = setup({ config: { ...FAST, maxDurationSec: 1.5, completeHoldSec: 0.5 }, world: [{}, {}, {}, {}] });
  await ready(ctx);
  ctx.game.start();
  assert.ok(await until(() => ctx.dbg().state().complete), 'süre doldu');
  await tick(60);
  const s = ctx.dbg().state();
  assert.match(s.celebration, /^YILDIZ YOLU TAMAMLANDI! ⭐ \d+ · \d+ m$/, s.celebration);
  assert.equal(s.celebrationLines, 2, 'iki satır: "YILDIZ YOLU" / "TAMAMLANDI!"');
  assert.equal(TEXT.complete, 'YILDIZ YOLU TAMAMLANDI!');
  assert.ok(s.scene.celebrate && s.scene.confetti > 0, 'konfeti');
  assert.equal(ctx.finishes.length, 0, 'kutlama bitmeden onFinish yok');
  assert.ok(await until(() => ctx.finishes.length === 1, 3000));
  assert.equal(ctx.finishes[0].score, s.score, 'kutlamada puan artmaz');
  ctx.game.destroy();
  assert.equal(ctx.container.children.length, 0, 'kutlama katmanı kaldırıldı');
});

test("end('inactive') hemen mevcut skorla biter; end('exit') onFinish çağırmaz; pause/resume oyunu dondurur", async () => {
  const a = setup({ world: [{}, {}, {}] });
  await ready(a);
  a.game.start();
  await tick(300);
  a.game.pause();
  const frozen = a.dbg().state().gameTime;
  assert.equal(a.dbg().state().paused, true);
  await tick(200);
  assert.equal(a.dbg().state().gameTime, frozen, 'duraklamada oyun saati akmaz');
  a.key('ArrowLeft', 'ArrowLeft');
  await tick(30);
  assert.equal(a.dbg().state().player.lane, 1, 'duraklamada girdi yok');
  a.game.resume();
  await tick(100);
  assert.ok(a.dbg().state().gameTime > frozen);
  a.game.end('inactive');
  a.game.end('inactive');
  await tick(30);
  assert.equal(a.finishes.length, 1);
  assert.ok(a.finishes[0].score > 0 && a.finishes[0].durationMs >= 1000);
  a.game.destroy();

  const b = setup({ world: [{}, {}, {}] });
  await ready(b);
  b.game.start();
  await tick(150);
  b.game.end('exit');
  await tick(200);
  b.game.destroy();
  assert.equal(b.finishes.length, 0, "'exit' skor göndermez");
  assert.deepEqual(liveListeners(), []);
});

test('WebGL bağlamı kaybı → onAbort("webgl") bir kez, skor yok; WebGL hiç yoksa da onAbort', async () => {
  const ctx = setup({ world: [{}, {}, {}] });
  await ready(ctx);
  ctx.game.start();
  await tick(150);
  const canvas = ctx.factory.created[0].stage.canvas;
  canvas.dispatch('webglcontextlost', { target: canvas });
  canvas.dispatch('webglcontextlost', { target: canvas });
  assert.deepEqual(ctx.aborts, ['webgl']);
  ctx.game.end('inactive');
  await tick(50);
  assert.equal(ctx.finishes.length, 0, 'bağlam kaybında skor kaydedilmez');
  ctx.game.destroy();
  assert.deepEqual(liveListeners(), []);

  const warn = console.warn;
  console.warn = () => {};
  const none = setup({ fail: true });
  await tick(100);
  console.warn = warn;
  assert.deepEqual(none.aborts, ['webgl']);
  none.game.destroy();
  assert.equal(none.container.children.length, 0);
});

test('20 kez kur-oyna-boz: her seferinde GPU geometri / doku 0\'a döner, tepe değer sabit, dinleyici / DOM kalmaz', async () => {
  const peaks = new Set();
  for (let i = 0; i < 20; i++) {
    const ctx = setup({ world: [{}, {}, {}] });
    await ready(ctx);
    ctx.game.start();
    await tick(40);
    ctx.game.end('exit');
    ctx.game.destroy();
    const td = ctx.win.ArenaBoot.debug.kosuTeardown;
    peaks.add(`${td.before.geometries}/${td.before.textures}`);
    assert.deepEqual([td.after.geometries, td.after.textures], [0, 0], `tur ${i + 1}`);
    assert.deepEqual(liveListeners(), []);
    assert.equal(ctx.container.children.length, 0);
  }
  assert.ok(peaks.size <= 2, `tepe değerler: ${[...peaks]}`);
});

test('lobi önizlemesi: bot koşar (30 m okur), en fazla 30 FPS + DPR 1, duraklar, destroy WebGL bağlamını bırakır; bağlam kaybında kendini kapatır', async () => {
  const { doc, win } = makeDocument({ width: 582, height: 196 });
  win.ArenaBoot = { debug: {} };
  const host = doc.createElement('div');
  const factory = fakeStageFactory();
  const inst = createAttract(host, { attract: true, maxFps: 30, muted: true, perfMode: false, products: PRODUCTS, config: { ...DEFAULTS }, seed: 7, mascot: { id: 'gunes', color: '#FDB022' }, loadMascotImage: async () => ({ width: 128, height: 128 }), loadProductImage: async () => ({ width: 64, height: 64 }) }, { createStage: factory });
  inst.start();
  for (let i = 0; i < 100 && !win.ArenaBoot.debug.kosuOnizleme?.state().scene; i++) await tick(10);
  const st0 = win.ArenaBoot.debug.kosuOnizleme.state();
  assert.ok(st0.meters > 50, `ısınma: ${st0.meters} m`);
  assert.equal(factory.created[0].options.maxDpr, 1, 'düşük DPR');
  await tick(1200);
  const st1 = win.ArenaBoot.debug.kosuOnizleme.state();
  assert.ok(st1.frames > 10 && st1.frames < 45, `çiziyor (≤ 30 FPS): ${st1.frames} kare`);
  assert.ok(st1.meters > st0.meters, `koşuyor (${st0.meters} → ${st1.meters} m)`);
  assert.equal(st1.scene.glow, 0, 'parıltı katmanı (bloom karşılığı) kapalı');
  inst.pause();
  const paused = win.ArenaBoot.debug.kosuOnizleme.state().frames;
  await tick(200);
  assert.equal(win.ArenaBoot.debug.kosuOnizleme.state().frames, paused, 'duraklayınca çizmez');
  inst.resume();
  inst.destroy();
  inst.destroy();
  const r = factory.created[0].renderer;
  assert.ok(r.disposed && r.lost, 'WebGL bağlamı bırakıldı');
  assert.deepEqual([r.info.memory.geometries, r.info.memory.textures], [0, 0]);
  assert.deepEqual(liveListeners(), []);
  assert.equal(counts.observers, 0);
  assert.equal(host.children.length, 0);
  assert.equal(win.ArenaBoot.debug.kosuOnizleme, undefined);

  const host2 = doc.createElement('div');
  const f2 = fakeStageFactory();
  const inst2 = createAttract(host2, { attract: true, maxFps: 30, muted: true, perfMode: false, products: PRODUCTS, config: { ...DEFAULTS }, seed: 8 }, { createStage: f2 });
  inst2.start();
  for (let i = 0; i < 100 && !f2.created.length; i++) await tick(10);
  await tick(50);
  const canvas = f2.created[0].stage.canvas;
  canvas.dispatch('webglcontextlost', { target: canvas });
  assert.ok(f2.created[0].renderer.disposed, 'kendini kapattı');
  assert.equal(host2.children.length, 0);
  inst2.destroy();
});
