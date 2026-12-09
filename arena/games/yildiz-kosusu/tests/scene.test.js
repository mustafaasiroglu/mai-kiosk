/**
 * spec 03 §9, §13 (20 kez oyna-çık sızıntısız): Three sahnesi gerçek three sınıflarıyla, sahte WebGLRenderer ile
 * (`renderer.info.memory` sayımı). Uzun koşuda parçalar havuzdan gelip gittiği için GPU geometri / doku sayısı ve kare
 * başına çizim çağrısı sabit kalır; engeller / yıldızlar InstancedMesh (tür başına tek çizim); boşlukta yol deliği;
 * turboda FOV 65° → 78°; `dispose` her şeyi bırakır (0 / 0).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadThree } from '../../../engine/three-stage.js';
import { DEFAULTS } from '../defaults.js';
import { createRunScene } from '../scene.js';
import { createSim, RUNNING } from '../sim.js';
import { createBot } from '../bot.js';
import { readTokens } from '../palette.js';
import { TURBO, SHIELD, MAGNET } from '../world.js';
import { makeDocument, makeFakeRenderer, PRODUCTS, STEP } from './util.js';

const cfg = { ...DEFAULTS };

async function makeScene(extra = {}) {
  const THREE = await loadThree();
  const { doc } = makeDocument();
  const renderer = makeFakeRenderer(THREE, doc.createElement('canvas'));
  const scene = createRunScene(THREE, { renderer, aspect: 16 / 9, cfg, tokens: readTokens(null), doc, products: PRODUCTS, mascotColor: '#F43F5E', rng: { next: () => 0.5 }, ...extra });
  scene.resize(1080);
  return { THREE, scene, renderer };
}

/** Sahne grafiğindeki benzersiz geometri ve doku kümesi (oluşturulmuş kaynaklar). */
function resources(scene) {
  const geos = new Set();
  const texs = new Set();
  scene.scene.traverse((o) => {
    if (o.geometry) geos.add(o.geometry);
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) texs.add(m[k]);
      if (m.uniforms) for (const k of Object.keys(m.uniforms)) if (m.uniforms[k]?.value?.isTexture) texs.add(m.uniforms[k].value);
    }
  });
  return { geos, texs };
}

test('uzun koşu: parça havuzu + InstancedMesh → koşu boyunca yeni geometri / doku oluşmaz, GPU sayısı sınırlı; dispose → 0 / 0', async () => {
  const { scene, renderer } = await makeScene();
  scene.setMascotImage({ width: 256, height: 256 });
  scene.setProductImages(PRODUCTS.map(() => ({ width: 128, height: 128 })));
  const r0 = resources(scene);
  const sim = createSim(cfg, 777);
  const bot = createBot(cfg);
  const samples = [];
  let maxCalls = 0;
  let frames = 0;
  for (let i = 0; i < 100 * 120 && sim.phase === RUNNING; i++) {
    const c = bot.think(sim);
    if (c) sim.command(c);
    sim.step(STEP);
    sim.drainEvents((e) => scene.onEvent(e, sim));
    if (i % 4 === 3) {
      scene.render(1, sim, 1 / 30);
      frames++;
      const st = scene.stats();
      maxCalls = Math.max(maxCalls, st.drawCalls);
      if (sim.steps % 1200 === 0) samples.push({ t: sim.t, geo: st.memory.geometries, tex: st.memory.textures, obstacles: st.obstacles, stars: st.stars, road: st.road });
    }
  }
  assert.equal(sim.phase, RUNNING);
  assert.ok(frames > 2900 && samples.length >= 9);
  const r1 = resources(scene);
  assert.equal(r1.geos.size, r0.geos.size, 'koşu boyunca yeni geometri yok (havuz + paylaşılan geometri)');
  assert.equal(r1.texs.size, r0.texs.size, 'koşu boyunca yeni doku yok');
  assert.ok(samples.every((x) => x.geo <= r0.geos.size && x.tex <= r0.texs.size), `GPU sayıları sınırlı: ${samples.map((x) => `${x.geo}/${x.tex}`)}`);
  assert.ok(maxCalls <= 45, `kare başına çizim çağrısı en çok ${maxCalls}`);
  assert.ok(samples.every((x) => x.obstacles > 0 && x.stars > 0 && x.road >= 15), JSON.stringify(samples.slice(0, 3)));
  scene.dispose();
  assert.deepEqual([renderer.info.memory.geometries, renderer.info.memory.textures], [0, 0], 'tüm GPU kaynakları bırakıldı');
});

test('yol: boşluk olan şeritte delik (şerit parçası bölünür) + kıvılcımlı kenar; engeller tür başına tek InstancedMesh', async () => {
  const { scene } = await makeScene();
  const row = (z, o, gap = 4) => ({ z, o, gap });
  const opening = [{ id: 'a', rows: [], stars: [], hints: [] }, { id: 'b', rows: [row(10, '.G.', 5), row(30, 'L.W')], stars: [], hints: [] }];
  const sim = createSim({ ...cfg, powerMinSec: 1e6, powerMaxSec: 1e6 + 1 }, 1, { opening, patterns: [] });
  scene.render(1, sim, 0);
  const st = scene.stats();
  // Görünür parçalar × 3 şerit + boşluklu şeritte 1 fazla parça
  let chunks = 0;
  sim.forEachChunk((c) => {
    if (c.z0 < sim.dist + 215) chunks++;
  });
  assert.equal(st.road, chunks * 3 + 1, `${st.road} yol parçası (${chunks} parça)`);
  assert.equal(st.obstacles, 2, 'alçak + duvar (boşluk yol deliğidir)');
  const instanced = [];
  scene.scene.traverse((o) => {
    if (o.isInstancedMesh) instanced.push(o.count);
  });
  assert.ok(instanced.length >= 8, 'yol, kenar, 4 engel türü, yıldız, parıltı, kıymık, hız çizgisi, konfeti → InstancedMesh');
  scene.dispose();
});

test('turbo: FOV 65° → 78° ve hız çizgileri; kalkan balonu ve mıknatıs halkası güç açıkken görünür', async () => {
  const { scene } = await makeScene();
  const sim = createSim({ ...cfg, powerMinSec: 1e6, powerMaxSec: 1e6 + 1 }, 2, { opening: [{ id: 'a', rows: [], stars: [], hints: [] }], patterns: [] });
  for (let i = 0; i < 30; i++) {
    sim.step(STEP);
    scene.render(1, sim, 1 / 60);
  }
  assert.equal(scene.stats().fov, cfg.fovBase);
  sim.force(TURBO, 5);
  sim.force(SHIELD, 5);
  sim.force(MAGNET, 5);
  for (let i = 0; i < 240; i++) {
    sim.step(STEP);
    if (i % 2) scene.render(1, sim, 1 / 60);
  }
  const st = scene.stats();
  assert.ok(Math.abs(st.fov - cfg.fovTurbo) < 0.5, `turbo FOV ${st.fov}`);
  assert.equal(st.streaks, true);
  assert.equal(st.shield, true);
  assert.equal(st.magnet, true);
  for (let i = 0; i < 600; i++) {
    sim.step(STEP);
    if (i % 2) scene.render(1, sim, 1 / 60);
  }
  const after = scene.stats();
  assert.ok(Math.abs(after.fov - cfg.fovBase) < 0.5, `turbo bitince FOV ${after.fov}`);
  assert.equal(after.streaks, false);
  scene.dispose();
});

test('çarpışma: küre parçalanır (havuzlu kıymıklar), parıltı katmanı açılıp kapanır, performans koruması parçacıkları azaltır', async () => {
  const { scene } = await makeScene();
  const row = (z, o) => ({ z, o, gap: 4 });
  const sim = createSim({ ...cfg, powerMinSec: 1e6, powerMaxSec: 1e6 + 1 }, 3, { opening: [{ id: 'a', rows: [row(30, '.W.')], stars: [], hints: [] }], patterns: [] });
  scene.setGlow(true);
  for (let i = 0; i < 120 * 4 && !scene.stats().crashed; i++) {
    sim.step(STEP);
    sim.drainEvents((e) => scene.onEvent(e, sim));
    if (i % 2) scene.render(1, sim, 1 / 60);
  }
  scene.render(1, sim, 1 / 60);
  const st = scene.stats();
  assert.equal(st.crashed, true);
  assert.ok(st.shards >= 20, `kıymık ${st.shards}`);
  assert.ok(st.glow > 0.3, `parıltı katmanı ${st.glow}`);
  scene.degrade();
  assert.equal(scene.stats().lowFx, true);
  scene.setGlow(false);
  for (let i = 0; i < 200; i++) {
    sim.step(STEP);
    if (i % 2) scene.render(1, sim, 1 / 60);
  }
  assert.ok(scene.stats().glow < 0.05);
  assert.equal(scene.stats().shards, 0, 'kıymıklar söndü');
  scene.reset();
  assert.equal(scene.stats().crashed, false);
  scene.dispose();
});

test('dispose: three\'nin paylaşılan DFG LUT dokusu (MeshStandardMaterial) da bırakılır → renderer.info.memory 0 ve kapanan renderer dinleyiciyle tutulmaz', async () => {
  const { THREE, scene, renderer } = await makeScene();
  // Gerçek WebGLRenderer standart malzemeyi çizince LUT'u malzemenin program uniform'larına koyar (modül düzeyinde tek doku)
  const lut = new THREE.DataTexture(new Uint8Array(16 * 16 * 4), 16, 16);
  let released = 0;
  lut.addEventListener('dispose', () => released++);
  const real = renderer.properties;
  renderer.properties = { get: (m) => (m && m.isMeshStandardMaterial ? { uniforms: { dfgLUT: { value: lut } } } : {}) };
  scene.render(1, createSim(cfg, 5), 1 / 60);
  scene.dispose();
  renderer.properties = real;
  assert.equal(released, 1, 'paylaşılan LUT bir kez bırakıldı');
  assert.deepEqual([renderer.info.memory.geometries, renderer.info.memory.textures], [0, 0]);
});
