/**
 * Gerçek oyun bileşeni (`game.js`) ve lobi önizlemesi (`attract.js`) — sahte, en küçük DOM ve gerçek three sınıflarıyla
 * sahte WebGL sahnesi: dokunuş (Pointer Events) ve Boşluk tuşu olayın zaman damgasıyla işlenir; MÜKEMMEL / lider / ilk oyuncu
 * HUD'u; oyun sonu anı → onFinish TEK kez; end('inactive' | 'exit'); WebGL bağlamı kaybı → onAbort('webgl');
 * destroy her dinleyiciyi, gözlemciyi, DOM düğümünü ve GPU kaynağını bırakır (renderer.info.memory → 0).
 * (Tarayıcıdaki karşılığı: e2e'de 20 kez oyna-çık + bağlam kaybı simülasyonu.)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../defaults.js';
import { createGame, TEXT } from '../game.js';
import { createAttract } from '../attract.js';
import { makeDocument, fakeStageFactory, fakeHud, PRODUCTS, tick, liveListeners, counts } from './util.js';

/** Hızlı test oyunu: en yüksek hızda başlar, oyun sonu anı kısa. */
const FAST = { ...DEFAULTS, speedBase: 2.6, gameOverZoomMs: 300, gameOverHoldMs: 100 };

function setup({ leader = null, config = FAST, fail = false } = {}) {
  const { doc, win } = makeDocument();
  win.ArenaBoot = { debug: {} };
  const container = doc.createElement('div');
  const factory = fakeStageFactory({ fail });
  const { hud, calls } = fakeHud();
  const finishes = [];
  const aborts = [];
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
    reportInput: () => { calls.inputs = (calls.inputs || 0) + 1; },
    leader,
    loadMascotImage: async () => { calls.mascotLoads = (calls.mascotLoads || 0) + 1; return { width: 256, height: 256 }; },
  };
  const game = createGame(container, props, { createStage: factory, onScene: (s) => { scene = s; } });
  return { doc, win, container, factory, calls, finishes, aborts, game, get scene() { return scene; }, dbg: () => win.ArenaBoot.debug.kule };
}

async function ready(ctx) {
  for (let i = 0; i < 200 && !ctx.scene; i++) await tick(10);
  assert.ok(ctx.scene, 'sahne hazır');
}

/** Oyun saati `target` olunca, tam o anın zaman damgasıyla dokunur (olay biraz geç teslim edilir). */
async function tapAt(ctx, target, via = 'pointer') {
  const dbg = ctx.dbg();
  for (let i = 0; i < 1000; i++) {
    const now = performance.now();
    const g = dbg.timeAt(now);
    if (g >= target) {
      const ts = now - (g - target) * 1000;
      if (via === 'pointer') ctx.container.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, isPrimary: true, clientX: 960, clientY: 600, timeStamp: ts, target: ctx.container });
      else ctx.win.dispatch('keydown', { key: ' ', code: 'Space', repeat: false, timeStamp: ts, target: ctx.doc.body });
      return;
    }
    await tick(Math.max(1, Math.min(40, (target - g) * 1000 - 3)));
  }
  throw new Error('zaman aşımı');
}

const nextPerfect = (ctx) => ctx.dbg().state().nextPerfectAt;
const atOffset = (ctx, d) => {
  const s = ctx.dbg().state();
  const L = s.layer;
  return L.bornAt + (L.range + d * L.side) / L.speed;
};

test('oyun seçili maskotu kule sahnesine yüklemez', async () => {
  const ctx = setup();
  try {
    await ready(ctx);
    await tick(20);
    assert.equal(ctx.calls.mascotLoads ?? 0, 0);
  } finally {
    ctx.game.destroy();
  }
});

function findText(node, text) {
  if (node.textContent === text) return true;
  return (node.children || []).some((c) => findText(c, text));
}

test('başlatmadan destroy (iki kez) her şeyi bırakır; sahne geç hazırlanırsa da bırakılır', async () => {
  const ctx = setup({ leader: { score: 5, name: 'MERT', isMe: false, scope: 'today' } });
  assert.ok(liveListeners().length > 0);
  ctx.game.destroy(); // sahne daha hazır değil
  ctx.game.destroy();
  await tick(300);
  const st = ctx.factory.created[0];
  assert.ok(st && st.renderer.disposed && st.renderer.lost, 'geç hazırlanan WebGL sahnesi bırakıldı (dispose + forceContextLoss)');
  assert.deepEqual(liveListeners(), [], 'dinleyici kalmadı');
  assert.equal(counts.observers, 0, 'ResizeObserver kapandı');
  assert.equal(ctx.container.children.length, 0, 'DOM düğümü kalmadı');
  assert.equal(ctx.calls.destroyed, 3, 'HUD parçaları (sayaç, lider kutusu, bant) bırakıldı');
  assert.equal(ctx.win.ArenaBoot.debug.kule, undefined, 'hata ayıklama kancası kaldırıldı');
  ctx.game.start();
  ctx.game.end('inactive');
  await tick(30);
  assert.equal(ctx.finishes.length, 0, 'destroy sonrası start/end etkisiz');
});

test('oyun: dokunuş + Boşluk zaman damgasıyla; MÜKEMMEL, seri, LİDERİ GEÇTİN; ıskalama → oyun sonu anı → onFinish TEK kez', async () => {
  const ctx = setup({ leader: { score: 2, name: 'MERT', isMe: false, scope: 'today' } });
  await ready(ctx);
  assert.deepEqual(ctx.calls.boxOpts, { unit: 'kat', label: 'Lider' });
  assert.deepEqual(ctx.calls.box, [2], '"Lider: 2 kat"');
  assert.ok(ctx.calls.sub.some(([n, t]) => n === 'box' && t === 'MERT'));
  assert.equal(ctx.dbg().state().phase, 'ready', 'geri sayımda oyun başlamadı');
  ctx.game.start();
  await tapAt(ctx, nextPerfect(ctx), 'pointer');
  let s = ctx.dbg().state();
  assert.equal(s.floors, 1);
  assert.equal(s.lastTap.kind, 'perfect');
  assert.ok(Math.abs(s.lastTap.offset) < 1e-6, `kayma ${s.lastTap.offset}`);
  assert.ok(ctx.calls.floats.some((f) => f.text === TEXT.perfect && f.kind === 'perfect'), 'MÜKEMMEL! yazısı');
  await tapAt(ctx, nextPerfect(ctx), 'key');
  s = ctx.dbg().state();
  assert.equal(s.floors, 2, 'Boşluk tuşu da yerleştirir');
  assert.ok(ctx.calls.sub.some(([n, t, g]) => n === 'counter' && t === '✨ mükemmel serisi ×2' && g), 'seri satırı');
  // Kesme: 3. kat lideri geçer
  await tapAt(ctx, atOffset(ctx, 0.2), 'pointer');
  s = ctx.dbg().state();
  assert.equal(s.lastTap.kind, 'cut');
  assert.equal(s.floors, 3);
  assert.ok(ctx.calls.floats.some((f) => f.text === TEXT.passLeader), 'LİDERİ GEÇTİN!');
  assert.ok(ctx.calls.sub.some(([n, t, g]) => n === 'box' && t === TEXT.passed && g));
  assert.equal(s.leader.passed, true);
  assert.deepEqual(ctx.calls.counter, [0, 1, 2, 3], 'sayaç her katta');
  assert.ok(ctx.calls.inputs >= 3, 'reportInput her girdide');
  assert.equal(s.scene.pieces >= 1, true, 'kesilen parça düşüyor');
  // Iskalama: kayan katman kuleye ulaşmadan durdurulur
  const missAt = ctx.dbg().state().layer.bornAt + 0.02;
  await tapAt(ctx, missAt, 'pointer');
  s = ctx.dbg().state();
  assert.equal(s.phase, 'over');
  assert.equal(s.scene.overZoom, true, 'kamera tüm kuleyi göstermek için uzaklaşıyor');
  assert.equal(s.scene.allVisible, true);
  assert.ok(findText(ctx.container, '3 KAT'), 'kat sayısı büyük yazıldı');
  assert.equal(ctx.finishes.length, 0, 'oyun sonu anı bitmeden onFinish yok');
  for (let i = 0; i < 100 && ctx.finishes.length === 0; i++) await tick(20);
  assert.equal(ctx.finishes.length, 1);
  const r = ctx.finishes[0];
  assert.equal(r.score, 3);
  assert.equal(r.tieBreaker, 2);
  assert.deepEqual(Object.keys(r.stats).sort(), ['floors', 'longestPerfectStreak', 'perfects', 'regrows', 'seed']);
  assert.equal(r.stats.longestPerfectStreak, 2);
  assert.equal(r.stats.seed, 42);
  ctx.game.end('inactive');
  await tick(50);
  assert.equal(ctx.finishes.length, 1, 'tek kez');
  ctx.game.destroy();
  const td = ctx.win.ArenaBoot.debug.kuleTeardown;
  assert.ok(td.before.geometries > 0 && td.before.textures > 0, JSON.stringify(td));
  assert.deepEqual([td.after.geometries, td.after.textures], [0, 0], 'GPU geometri / doku sayısı sıfıra döndü');
  assert.ok(ctx.factory.created[0].renderer.disposed && ctx.factory.created[0].renderer.lost);
  assert.deepEqual(liveListeners(), []);
  assert.equal(counts.observers, 0);
  assert.equal(ctx.container.children.length, 0);
});

test('kilometre taşı: "N KAT!" büyük yazısı + konfeti + fanfar; hız arttıysa HIZLANIYOR bandı (seri satırı o sırada gizli)', async () => {
  // Hızlı deneme: kilometre taşı her 2 katta, hız 2,4'ten artıyor
  const ctx = setup({ config: { ...FAST, milestoneEvery: 2, speedBase: 2.4 } });
  await ready(ctx);
  ctx.game.start();
  await tapAt(ctx, nextPerfect(ctx));
  await tapAt(ctx, nextPerfect(ctx));
  const s = ctx.dbg().state();
  assert.equal(s.floors, 2);
  assert.ok(findText(ctx.container, '2 KAT!'), 'büyük yazı');
  assert.ok(s.scene.confetti > 0, 'konfeti');
  assert.deepEqual(ctx.calls.bannerOpts, { kind: 'accent' });
  assert.deepEqual(ctx.calls.banner.at(-1), ['show', TEXT.faster]);
  const subs = ctx.calls.sub.filter(([n]) => n === 'counter').map(([, t]) => t);
  assert.equal(subs.at(-1), '', 'bant açıkken seri satırı gizli (aynı yer)');
  await tick(1900);
  assert.deepEqual(ctx.calls.banner.at(-1), ['hide'], 'bant 1,6 sn sonra kapandı');
  assert.equal(ctx.calls.sub.filter(([n]) => n === 'counter').at(-1)[1], '✨ mükemmel serisi ×2', 'seri satırı geri geldi');
  ctx.game.destroy();
});

test("kendi rekoru 'Rekorun' olarak gösterilir; lider yoksa kutu yok, 'İlk yıldız sen ol!' notu", async () => {
  const mine = setup({ leader: { score: 1, name: 'KEMAL', isMe: true, scope: 'today' } });
  await ready(mine);
  assert.deepEqual(mine.calls.boxOpts, { unit: 'kat', label: 'Rekorun' });
  mine.game.start();
  await tapAt(mine, nextPerfect(mine));
  await tapAt(mine, nextPerfect(mine));
  assert.ok(mine.calls.floats.some((f) => f.text === TEXT.passMine), 'REKORUNU GEÇTİN!');
  mine.game.destroy();

  for (const leader of [null, { score: 0, name: 'ONUR', isMe: false, scope: 'today' }]) {
    const first = setup({ leader });
    await ready(first);
    assert.equal(first.calls.boxOpts, undefined, 'lider kutusu yok (tablo boş ya da lider 0 kat)');
    assert.ok(findText(first.container, TEXT.first), 'İlk yıldız sen ol!');
    first.game.destroy();
    assert.equal(first.container.children.length, 0);
  }
});

test("end('inactive') hemen mevcut katla biter; end('exit') hiç onFinish çağırmaz; pause/resume dokunuşu dondurur", async () => {
  const a = setup();
  await ready(a);
  a.game.start();
  await tapAt(a, nextPerfect(a));
  a.game.pause();
  assert.equal(a.dbg().state().paused, true);
  const frozen = a.dbg().state().gameTime;
  await tick(120);
  assert.ok(Math.abs(a.dbg().state().gameTime - frozen) < 1e-9, 'duraklamada oyun saati akmaz');
  a.container.dispatch('pointerdown', { pointerId: 2, pointerType: 'mouse', button: 0, timeStamp: performance.now(), target: a.container });
  assert.equal(a.dbg().state().floors, 1, 'duraklamada dokunuş yok sayılır');
  a.game.resume();
  a.game.end('inactive');
  a.game.end('inactive');
  await tick(30);
  assert.equal(a.finishes.length, 1);
  assert.equal(a.finishes[0].score, 1);
  a.game.destroy();

  const b = setup();
  await ready(b);
  b.game.start();
  await tick(100);
  b.game.end('exit');
  await tick(400);
  b.game.destroy();
  assert.equal(b.finishes.length, 0, "'exit' skor göndermez");
  assert.deepEqual(liveListeners(), []);
});

test('WebGL bağlamı kaybı → onAbort("webgl") bir kez, skor yok; WebGL hiç yoksa da onAbort', async () => {
  const ctx = setup();
  await ready(ctx);
  ctx.game.start();
  await tapAt(ctx, nextPerfect(ctx));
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
  console.warn = () => {}; // beklenen uyarı: "WebGL başlatılamadı"
  const none = setup({ fail: true });
  await tick(100);
  console.warn = warn;
  assert.deepEqual(none.aborts, ['webgl']);
  none.game.destroy();
  assert.equal(none.container.children.length, 0);
});

test('lobi önizlemesi: bot kendiliğinden dizer, duraklar, destroy WebGL bağlamını ve her şeyi bırakır; bağlam kaybında kendini kapatır', async () => {
  const { doc, win } = makeDocument({ width: 582, height: 196 });
  win.ArenaBoot = { debug: {} };
  const host = doc.createElement('div');
  const factory = fakeStageFactory();
  let mascotLoads = 0;
  const inst = createAttract(host, { attract: true, maxFps: 30, muted: true, perfMode: false, products: PRODUCTS, config: { ...DEFAULTS }, seed: 7, mascot: { id: 'gunes', color: '#FDB022' }, loadMascotImage: async () => { mascotLoads++; return { width: 128, height: 128 }; } }, { createStage: factory });
  inst.start();
  for (let i = 0; i < 100 && !win.ArenaBoot.debug.kuleOnizleme?.state().scene; i++) await tick(10);
  const st0 = win.ArenaBoot.debug.kuleOnizleme.state();
  assert.ok(st0.floors >= 4, `ısınma katları (${st0.floors})`);
  assert.equal(factory.created[0].options.maxDpr, 1, 'düşük DPR');
  await tick(1500);
  const st1 = win.ArenaBoot.debug.kuleOnizleme.state();
  assert.equal(mascotLoads, 0, 'önizleme maskotu yüklemez');
  assert.ok(st1.frames > 5, `çiziyor (${st1.frames} kare)`);
  assert.ok(st1.floors > st0.floors, `bot dizmeye devam ediyor (${st0.floors} → ${st1.floors})`);
  inst.pause();
  const paused = win.ArenaBoot.debug.kuleOnizleme.state().frames;
  await tick(200);
  assert.equal(win.ArenaBoot.debug.kuleOnizleme.state().frames, paused, 'duraklayınca çizmez');
  inst.resume();
  inst.destroy();
  inst.destroy();
  const r = factory.created[0].renderer;
  assert.ok(r.disposed && r.lost, 'WebGL bağlamı bırakıldı');
  assert.deepEqual(liveListeners(), []);
  assert.equal(counts.observers, 0);
  assert.equal(host.children.length, 0);
  assert.equal(win.ArenaBoot.debug.kuleOnizleme, undefined);

  // Bağlam kaybı: önizleme kendini sessizce kapatır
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
