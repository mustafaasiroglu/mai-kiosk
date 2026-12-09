/**
 * spec 04 §3, §8: Three sahnesi (gerçek three sınıfları, sahte WebGLRenderer) — 100+ katta görüşün altına inen katmanlar
 * gizlenir ve 10'luk bloklar tek geometride birleştirilir: kare başına çizim çağrısı ve canlı katman sayısı kule boyundan
 * bağımsız kalır. Kamera tepe katmanını ekranın ~%60 yüksekliğinde tutar ve hafifçe uzaklaşır; oyun sonunda tüm kule
 * görünür. Gökyüzü 10 / 20 / 30. katta değişir. Katman geometrisi: dışa bakan yüzler, atlas içinde UV. Ürün paleti → renkler.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadThree } from '../../../engine/three-stage.js';
import { DEFAULTS } from '../defaults.js';
import { createStack, timeForOffset } from '../stack.js';
import { createTowerScene } from '../scene.js';
import { atlasLayout, writeSlab, slabIndices, slabDesc, FACE_NX } from '../slab.js';
import { derivePalette, readTokens, skyBands, skyBandFor, luminance, contrastRatio } from '../palette.js';
import { makeDocument, makeFakeRenderer, PRODUCTS } from './util.js';

const DT = 1 / 120;

async function makeScene(extra = {}) {
  const THREE = await loadThree();
  const { doc } = makeDocument();
  const renderer = makeFakeRenderer(THREE, doc.createElement('canvas'));
  const tokens = readTokens(null);
  const scene = createTowerScene(THREE, { renderer, aspect: 16 / 9, cfg: { ...DEFAULTS }, palette: derivePalette(PRODUCTS, tokens), tokens, doc, rng: { next: () => 0.5 }, ...extra });
  scene.resize(1080);
  scene.addBase();
  return { THREE, scene, renderer };
}

/** Kat yerleştir + kameranın yerine oturmasını bekle (oyunda bir sonraki kata kadar geçen süre). */
function placeAndSettle(scene, stack, r, steps = 60) {
  scene.place(r);
  for (let i = 0; i < steps; i++) scene.update(DT, r.t + i * DT);
  scene.render(r.t + steps * DT, stack);
}

test('100+ kat: gizleme + 10\'luk blok birleştirme — çizim çağrısı ve canlı katman sayısı kule boyundan bağımsız', async () => {
  const { scene, renderer } = await makeScene();
  const stack = createStack(DEFAULTS);
  stack.begin(0);
  const at = {};
  for (let n = 1; n <= 130; n++) {
    const r = stack.tap(stack.nextPerfectAt(stack.bornAt));
    assert.equal(r.kind, 'perfect');
    placeAndSettle(scene, stack, r);
    if (n === 30 || n === 60 || n === 100 || n === 130) at[n] = scene.stats();
  }
  const s60 = at[60];
  const s130 = at[130];
  assert.ok(s130.chunks >= 8, `birleştirilmiş blok: ${s130.chunks}`);
  assert.equal(s130.visibleChunks, 0, 'birleştirilmiş bloklar görüş dışında gizli');
  // Kararlı durum: 60. ve 130. katta aynı sayıda ayrık katman, görünür katman, çizim çağrısı ve GPU geometrisi
  for (const k of ['liveLayers', 'visibleLayers', 'drawCalls']) assert.equal(s130[k], s60[k], `${k}: 60. kat ${s60[k]}, 130. kat ${s130[k]}`);
  assert.equal(s130.memory.geometries, s60.memory.geometries, 'birleştirilen ayrık geometriler bırakıldı');
  assert.ok(s130.liveLayers <= 55 && s130.visibleLayers <= 42, JSON.stringify(s130));
  assert.ok(s130.drawCalls < 50, `kare başına çizim çağrısı ${s130.drawCalls}`);
  assert.ok(at[100].drawCalls === s130.drawCalls);
  // Oyun sonu: tüm kule görünür, kamera hepsini sığdıracak kadar uzaklaşır (2 sn)
  const miss = stack.tap(stack.bornAt + 0.01);
  assert.equal(miss.kind, 'miss');
  scene.miss(miss);
  scene.startGameOver(miss.t);
  for (let i = 0; i < 2.1 / DT; i++) scene.update(DT, miss.t + i * DT);
  scene.render(miss.t + 2.1, stack);
  const end = scene.stats();
  assert.equal(end.allVisible, true);
  assert.equal(end.visibleChunks, end.chunks);
  assert.ok(end.viewH > s130.viewH * 3, `uzaklaşma ${s130.viewH} → ${end.viewH}`);
  assert.ok(end.drawCalls <= end.chunks + end.liveLayers + 12, `oyun sonu çizim çağrısı ${end.drawCalls} (blok ${end.chunks} + katman ${end.liveLayers})`);
  scene.dispose();
  assert.deepEqual([renderer.info.memory.geometries, renderer.info.memory.textures], [0, 0], 'tüm GPU kaynakları bırakıldı');
});

test('kamera: tepe yüzeyi ekranın ~%60 yüksekliğinde (alttan); kule yükseldikçe en fazla %18 uzaklaşır', async () => {
  const { THREE, scene } = await makeScene();
  const stack = createStack(DEFAULTS);
  stack.begin(0);
  const v = new THREE.Vector3();
  for (let n = 1; n <= 70; n++) {
    const r = stack.tap(stack.nextPerfectAt(stack.bornAt));
    placeAndSettle(scene, stack, r, 240);
    if (n === 5 || n === 40 || n === 70) {
      scene.camera.updateMatrixWorld();
      v.set(stack.topCx, (n + 1) * DEFAULTS.layerHeight, stack.topCz).project(scene.camera);
      const fromBottom = (v.y + 1) / 2;
      assert.ok(Math.abs(fromBottom - 0.6) < 0.01, `${n}. kat: tepe ekranın %${(fromBottom * 100).toFixed(1)} yüksekliğinde`);
    }
  }
  const h = scene.stats().viewH;
  assert.ok(Math.abs(h - DEFAULTS.viewHalfHeight * 1.18) < 0.01, `görüş yarı yüksekliği ${h}`);
  scene.dispose();
});

test('gökyüzü yolculuğu: 0–9 gün, 10–19 gün batımı, 20–29 gece, 30+ uzay (yıldızlı); bantlar kiosk tokenlarından', async () => {
  assert.deepEqual([0, 9, 10, 19, 20, 29, 30, 99, 150].map((n) => skyBandFor(n)), [0, 0, 1, 1, 2, 2, 3, 3, 3]);
  const bands = skyBands({ acc1: '#22D3EE', acc2: '#8B5CF6', gold: '#FDB022' });
  assert.equal(bands.length, 4);
  assert.ok(luminance(bands[0].bottom) > 0.6, 'gün ufku pastel ve açık');
  assert.ok(luminance(bands[0].bottom) > luminance(bands[1].bottom) && luminance(bands[1].mid) > luminance(bands[2].mid), 'gün → gün batımı → gece kararır');
  assert.ok(luminance(bands[2].top) < 0.1 && luminance(bands[3].top) < 0.1, 'gece / uzay koyu');
  // Üst ortadaki beyaz kat sayacı her bantta okunur: büyük metin için WCAG ≥ 3:1 (06 §H)
  for (const b of bands) assert.ok(contrastRatio('#ffffff', b.top) >= 3, `beyaz / ${b.top} kontrastı ${contrastRatio('#ffffff', b.top).toFixed(2)}`);
  assert.equal(bands[0].stars, 0);
  assert.equal(bands[3].stars, 1, 'uzayda yıldızlar');
  const { scene } = await makeScene();
  const stack = createStack(DEFAULTS);
  stack.begin(0);
  const seen = [];
  for (let n = 1; n <= 31; n++) {
    placeAndSettle(scene, stack, stack.tap(stack.nextPerfectAt(stack.bornAt)), 10);
    seen.push(scene.stats().band);
  }
  assert.equal(seen[8], 0);
  assert.equal(seen[9], 1, '10. kat: gün batımı');
  assert.equal(seen[19], 2, '20. kat: gece');
  assert.equal(seen[29], 3, '30. kat: uzay');
  scene.dispose();
});

test('ürün paleti → katman renkleri: en koyu çikolata, en açık krema, "gofret" ürünü gofret; Yıldız Katı altın token', () => {
  const pal = derivePalette(PRODUCTS, { gold: '#FDB022' });
  assert.equal(pal.wafer, '#c98a3f');
  assert.equal(pal.chocolate, '#5a3221');
  assert.ok(luminance(pal.cream) > luminance('#F2D27A'), 'krema en açık üründen de açık');
  assert.equal(pal.gold, '#FDB022');
  // Resmi ürünler gelirse (gofret adı yoksa ortanca parlaklık) ve hiç ürün yoksa da çalışır
  const other = derivePalette([{ id: 'a', color: '#111111' }, { id: 'b', color: '#888888' }, { id: 'c', color: '#eeeeee' }], { gold: '#FDB022' });
  assert.equal(other.wafer, '#888888');
  assert.ok(derivePalette([], {}).wafer.startsWith('#'));
});

test('levha geometrisi: 6 yüz dışa bakar, UV\'ler atlas bölgesinde; kesik yüz ayrı bant', () => {
  const L = atlasLayout(256);
  const pos = new Float32Array(72);
  const nrm = new Float32Array(72);
  const uv = new Float32Array(48);
  // Kesilen bir parça (çapa kayan katmandan): desen sürekli, UV atlas sınırları içinde
  writeSlab(pos, nrm, uv, 0, slabDesc(0.65, 0.48, 0, 0.3, 0.12, 1, 2, 0.3 - 0.5, -0.5, FACE_NX, {}), L);
  const idx = slabIndices(1);
  for (let t = 0; t < 12; t++) {
    const [a, b, c] = [idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]];
    const p = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const e1 = p(b).map((x, k) => x - p(a)[k]);
    const e2 = p(c).map((x, k) => x - p(a)[k]);
    const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const dot = cross[0] * nrm[a * 3] + cross[1] * nrm[a * 3 + 1] + cross[2] * nrm[a * 3 + 2];
    assert.ok(dot > 0, `üçgen ${t} dışa bakmıyor`);
  }
  const col = 2;
  const u0 = (col * L.pitch) / L.width;
  const u1 = ((col + 1) * L.pitch) / L.width;
  for (let i = 0; i < 24; i++) {
    assert.ok(uv[i * 2] >= u0 && uv[i * 2] <= u1, `u ${uv[i * 2]} sütun dışında`);
    assert.ok(uv[i * 2 + 1] >= 0 && uv[i * 2 + 1] <= 1);
  }
  // −X yüzü (kesik yüz) iç bantta, +X yüzü yan bantta
  const vOf = (face) => uv[(face * 4) * 2 + 1] * L.height;
  assert.ok(vOf(FACE_NX) >= L.innerY && vOf(FACE_NX) <= L.innerY + L.band);
  assert.ok(vOf(0) >= L.sideY && vOf(0) <= L.sideY + L.band);
  assert.ok(L.width === 4 * L.pitch && L.height > L.innerY + L.band);
});

test('düşen parçalar havuzlu (kesme başına yeni mesh / geometri yok); 1,5 sn\'de kaybolur', async () => {
  const { scene } = await makeScene();
  const stack = createStack(DEFAULTS);
  stack.begin(0);
  const meshes = () => {
    let n = 0;
    scene.scene.traverse((o) => {
      if (o.isMesh) n++;
    });
    return n;
  };
  const m0 = meshes();
  let t = 0;
  for (let n = 0; n < 12; n++) {
    t = stack.bornAt + timeForOffset(0.1 * (n % 2 ? 1 : -1), stack.speed, stack.side, stack.range, 0);
    const r = stack.tap(t);
    assert.equal(r.kind, 'cut');
    scene.place(r);
    scene.render(t, stack);
  }
  assert.equal(meshes(), m0 + 12, 'yalnız yerleşen katmanlar eklendi; parçalar havuzdan');
  assert.ok(scene.stats().pieces <= 8, `aynı anda en fazla 8 parça (${scene.stats().pieces})`);
  for (let i = 0; i < 1.6 / DT; i++) scene.update(DT, t + i * DT);
  assert.equal(scene.stats().pieces, 0, '1,5 sn sonra hepsi kayboldu');
  assert.equal(meshes(), m0 + 12);
  scene.dispose();
});
