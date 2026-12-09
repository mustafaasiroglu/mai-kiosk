/**
 * Gofret Kulesi — Three.js sahnesi (oyun ve lobi önizlemesi ortak; spec 04 §3, §8). Kurallar `stack.js`'te; bu modül
 * yalnız gösterir. three `createThreeStage` ile tembel yüklenir; `THREE` parametre olarak gelir.
 *
 * - Ortografik izometrik kamera; tepe katmanı ekran yüksekliğinin ~%60'ında (alttan) kalacak biçimde yumuşak yükselir,
 *   kule yükseldikçe çok hafif uzaklaşır. Oyun sonunda 2 sn'de tüm kuleyi gösterir.
 * - Katmanlar tek doku atlası + tek MeshLambertMaterial (gofret / krema / çikolata dönüşümlü, her 10. kat Yıldız Katı);
 *   hemisphere + directional ışık, gerçek gölge yok.
 * - 100+ kat (spec 04 §8): görüşün altına inen katmanlar gizlenir; 10 katlık bloklar tamamen gizlenince TEK geometride
 *   birleştirilir (tek draw call) ve ayrık geometriler bırakılır. Kare başına çizilen nesne sayısı kule boyundan bağımsız.
 * - Düşen parçalar, mükemmel halkaları ve konfeti havuzlu; kare başına nesne/dizi ayrılmaz.
 * - Gökyüzü yolculuğu: 0–9 gün (pastel) → 10–19 gün batımı → 20–29 gece → 30+ uzay (Arena moru + yıldızlar).
 */
import { disposeObject3D } from '../../engine/three-stage.js';
import { atlasLayout, writeSlab, slabIndices, slabDesc, SLAB_VERTS, FACE_NX, FACE_PX, FACE_NZ, FACE_PZ } from './slab.js';
import { drawAtlas } from './atlas.js';
import { AXIS_X, layerType } from './stack.js';
import { skyBands, skyBandFor, mix, KIOSK } from './palette.js';
import { createCanvasTexture, createGradientSky, createConfetti, projectToCss, memorySnapshot } from '../../engine/three-kit.js';

/** Kamera yönü (+x, +y, −z köşesinden bakar): kayan katmanlar arkadaki iki kenardan (−X ve +Z) girer. */
const OFF = [20, 20, -20];
/** Kameranın dünya uzayındaki "yukarı" vektörü (ekran y'si = nokta · UP). */
const UPX = -1 / Math.sqrt(6);
const UPY = 2 / Math.sqrt(6);
const UPZ = 1 / Math.sqrt(6);
/** Bir katmanın ekranda görünebileceği en geniş taşma (birim): gizleme kararı için emniyet payı. */
const SCREEN_PAD = 0.9;
const CHUNK = 10;
const RING_SEC = 0.55;
const GROW_SEC = 0.3;
const SKY_SEC = 1.8;

const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const clamp01 = (k) => (k < 0 ? 0 : k > 1 ? 1 : k);

/**
 * @param {any} THREE
 * @param {object} opts
 * @param {any} opts.renderer
 * @param {number} opts.aspect
 * @param {Record<string, number>} opts.cfg
 * @param {{ wafer: string, cream: string, chocolate: string, gold: string }} opts.palette
 * @param {{ acc1: string, acc2: string, gold: string }} opts.tokens
 * @param {Document} opts.doc
 * @param {boolean} [opts.perfMode]
 * @param {boolean} [opts.attract]      lobi önizlemesi: küçük atlas, kısa oyun sonu
 * @param {number} [opts.viewHalfHeight]
 * @param {number} [opts.topFrac]
 * @param {{ next: () => number }} [opts.rng]   görsel rastgelelik (oyun mantığını etkilemez)
 * @param {{ canvas: HTMLCanvasElement, width: number, height: number }} [opts.stage]  HUD izdüşümü için
 */
export function createTowerScene(THREE, opts) {
  const { renderer, cfg, palette, tokens, doc } = opts;
  const aspect = opts.aspect || 16 / 9;
  const attract = !!opts.attract;
  let lowFx = !!opts.perfMode;
  const next = opts.rng && typeof opts.rng.next === 'function' ? opts.rng.next : Math.random;
  const T = cfg.layerHeight;
  const H0 = opts.viewHalfHeight || cfg.viewHalfHeight;
  const topFrac = opts.topFrac || cfg.cameraTopFrac;
  const zoomSec = (attract ? 1600 : cfg.gameOverZoomMs) / 1000;

  // ---------- Doku atlası + katman malzemesi ----------
  const L = atlasLayout(lowFx || attract ? 128 : 256);
  const maxAniso = typeof renderer?.capabilities?.getMaxAnisotropy === 'function' ? renderer.capabilities.getMaxAnisotropy() : 1;
  const atlas = createCanvasTexture(THREE, doc, L.width, L.height, (ctx) => drawAtlas(ctx, L, palette), {
    flipY: false,
    anisotropy: lowFx || attract ? 1 : Math.min(4, maxAniso),
  });
  const layerMat = new THREE.MeshLambertMaterial({ map: atlas });

  const scene = new THREE.Scene();
  const tower = new THREE.Group();
  scene.add(tower);

  // ---------- Gökyüzü ----------
  const bands = skyBands(tokens);
  const sky = createGradientSky(THREE, { aspect });
  scene.add(sky.mesh);
  const skyNow = [new THREE.Color(), new THREE.Color(), new THREE.Color()];
  const skyFrom = [new THREE.Color(), new THREE.Color(), new THREE.Color()];
  const skyTo = [new THREE.Color(), new THREE.Color(), new THREE.Color()];
  let skyBand = 0;
  let skyK = 1;
  let starsFrom = 0;
  let starsTo = 0;
  let starsNow = 0;
  function setSkyTarget(band, instant) {
    skyBand = band;
    const b = bands[band];
    for (let i = 0; i < 3; i++) skyFrom[i].copy(skyNow[i]);
    skyTo[0].set(b.bottom);
    skyTo[1].set(b.mid);
    skyTo[2].set(b.top);
    starsFrom = starsNow;
    starsTo = b.stars;
    skyK = instant ? 1 : 0;
    if (instant) applySky(1);
  }
  function applySky(k) {
    const e = easeInOut(k);
    for (let i = 0; i < 3; i++) skyNow[i].copy(skyFrom[i]).lerp(skyTo[i], e);
    starsNow = starsFrom + (starsTo - starsFrom) * e;
    sky.setColors(skyNow[0], skyNow[1], skyNow[2]);
    sky.setStars(starsNow);
  }
  setSkyTarget(0, true);

  // ---------- Işık (gerçek gölge yok; lambert alt yüzleri koyultur) ----------
  const hemi = new THREE.HemisphereLight(0xffffff, new THREE.Color(mix(tokens.acc2, KIOSK.ground, 0.25)), 1.8);
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(2.0, 5.0, -1.2);
  scene.add(hemi, sun);

  // ---------- Servis tabağı (kare) + ayak ----------
  const plateMat = new THREE.MeshLambertMaterial({ color: KIOSK.porcelain });
  const plate = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.07, 1.5), plateMat);
  plate.position.y = -0.035;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.42, 5, 28), plateMat);
  stem.position.y = -0.07 - 2.5;
  scene.add(plate, stem);

  // ---------- Kamera ----------
  const camera = new THREE.OrthographicCamera(-aspect, aspect, 1, -1, 0.1, 200);
  camera.position.set(OFF[0], OFF[1], OFF[2]);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  let viewH = H0;
  let viewY = 0;
  let targetH = H0;
  let targetY = 0;
  let overStart = NaN;
  let overFromH = H0;
  let overFromY = 0;
  let overToH = H0;
  let overToY = 0;
  function applyView() {
    camera.left = -aspect * viewH;
    camera.right = aspect * viewH;
    camera.top = viewH;
    camera.bottom = -viewH;
    camera.updateProjectionMatrix();
    camera.position.set(OFF[0], OFF[1] + viewY, OFF[2]);
  }
  /** Tepe yüzeyinin merkezini ekranın `topFrac` yüksekliğinde tutan bakış yüksekliği. */
  function viewYFor(topY, cx, cz, h) {
    return topY + (UPX * cx + UPZ * cz - h * (2 * topFrac - 1)) / UPY;
  }
  function zoomFor(floors) {
    return H0 * (1 + cfg.zoomOutMax * Math.min(1, Math.max(0, floors) / Math.max(1, cfg.zoomOutFloors)));
  }

  // ---------- Katmanlar ----------
  /** @type {({ mesh: any, desc: any } | null)[]} */
  const layers = [];
  /** @type {any[]} */
  const chunks = [];
  let shownFrom = 0;
  let allVisible = false;
  const top = { index: 0, cx: 0, cz: 0 };

  function slabGeometry(n) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * SLAB_VERTS * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * SLAB_VERTS * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * SLAB_VERTS * 2), 2));
    g.setIndex(new THREE.BufferAttribute(slabIndices(n), 1));
    return g;
  }
  function writeInto(g, desc, v = 0) {
    return writeSlab(g.attributes.position.array, g.attributes.normal.array, g.attributes.uv.array, v, desc, L);
  }
  function markDirty(g) {
    g.attributes.position.needsUpdate = true;
    g.attributes.normal.needsUpdate = true;
    g.attributes.uv.needsUpdate = true;
  }

  function addLayer(index, cx, cz, sx, sz, ax, az) {
    const desc = slabDesc(cx, index * T, cz, sx, T, sz, layerType(index, cfg), ax, az, -1, {});
    const g = slabGeometry(1);
    writeInto(g, desc);
    const mesh = new THREE.Mesh(g, layerMat);
    mesh.matrixAutoUpdate = false;
    mesh.visible = allVisible || index >= shownFrom;
    tower.add(mesh);
    layers[index] = { mesh, desc };
    top.index = index;
    top.cx = cx;
    top.cz = cz;
  }

  function setLayerVisible(i, on) {
    const l = layers[i];
    if (l) l.mesh.visible = on;
  }

  /** Görüşün altına inen katmanları gizle; 10'luk blok tamamen gizlenince birleştir. */
  function updateVisibility() {
    if (allVisible) return;
    const cut = viewY - (viewH + SCREEN_PAD) / UPY;
    const from = Math.max(0, Math.ceil(cut / T) - 1);
    if (from > shownFrom) for (let i = shownFrom; i < from; i++) setLayerVisible(i, false);
    else if (from < shownFrom) for (let i = from; i < shownFrom; i++) setLayerVisible(i, true);
    if (from !== shownFrom) {
      shownFrom = from;
      for (let c = 0; c < chunks.length; c++) chunks[c].visible = (c + 1) * CHUNK - 1 >= shownFrom;
      mergeHidden();
    }
  }

  function mergeHidden() {
    for (;;) {
      const c = chunks.length;
      const last = (c + 1) * CHUNK - 1;
      if (last >= shownFrom - 4 || !layers[last]) return;
      const g = slabGeometry(CHUNK);
      let v = 0;
      for (let i = c * CHUNK; i <= last; i++) {
        const l = layers[i];
        if (!l) return; // olmamalı
        v = writeInto(g, l.desc, v);
      }
      const mesh = new THREE.Mesh(g, layerMat);
      mesh.matrixAutoUpdate = false;
      mesh.visible = allVisible;
      tower.add(mesh);
      chunks.push(mesh);
      for (let i = c * CHUNK; i <= last; i++) {
        const l = layers[i];
        tower.remove(l.mesh);
        l.mesh.geometry.dispose();
        layers[i] = null;
      }
    }
  }

  // ---------- Kayan katman (geometrisi yerinde yeniden yazılır) ----------
  const movingGeo = slabGeometry(1);
  for (const k of ['position', 'normal', 'uv']) movingGeo.attributes[k].setUsage(THREE.DynamicDrawUsage);
  const movingMesh = new THREE.Mesh(movingGeo, layerMat);
  movingMesh.frustumCulled = false;
  movingMesh.visible = false;
  scene.add(movingMesh);
  let movingIndex = -1;
  const scratchDesc = {};

  // ---------- Düşen parçalar (havuz) ----------
  const PIECES = lowFx ? 5 : 8;
  /** @type {{ mesh: any, vx: number, vy: number, vz: number, wx: number, wz: number, age: number, on: boolean }[]} */
  const pieces = [];
  for (let i = 0; i < PIECES; i++) {
    const g = slabGeometry(1);
    for (const k of ['position', 'normal', 'uv']) g.attributes[k].setUsage(THREE.DynamicDrawUsage);
    const mat = layerMat.clone();
    mat.transparent = true;
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    pieces.push({ mesh, vx: 0, vy: 0, vz: 0, wx: 0, wz: 0, age: 0, on: false });
  }

  function spawnPiece(px, py, pz, sx, sz, type, ax, az, inner, axis, dir, whole) {
    let p = null;
    for (const q of pieces) if (!q.on) { p = q; break; }
    if (!p) for (const q of pieces) if (!p || q.age > p.age) p = q;
    slabDesc(0, -T / 2, 0, sx, T, sz, type, ax - px, az - pz, inner, scratchDesc);
    writeInto(p.mesh.geometry, scratchDesc);
    markDirty(p.mesh.geometry);
    p.mesh.position.set(px, py, pz);
    p.mesh.rotation.set(0, 0, 0);
    p.mesh.material.opacity = 1;
    p.mesh.visible = true;
    const push = whole ? 0.35 : 0.7;
    p.vx = axis === AXIS_X ? dir * push : 0;
    p.vz = axis === AXIS_X ? 0 : dir * push;
    p.vy = whole ? 0.2 : 0.45;
    // Kenardan dışarı devrilir: X ekseninde z etrafında, Z ekseninde x etrafında
    p.wz = axis === AXIS_X ? -dir * (whole ? 1.6 : 2.6) : 0;
    p.wx = axis === AXIS_X ? 0 : dir * (whole ? 1.6 : 2.6);
    p.age = 0;
    p.on = true;
  }

  function updatePieces(dt) {
    const fade = cfg.pieceFadeSec;
    for (const p of pieces) {
      if (!p.on) continue;
      p.age += dt;
      if (p.age >= fade) {
        p.on = false;
        p.mesh.visible = false;
        continue;
      }
      p.vy -= cfg.pieceGravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.wx * dt;
      p.mesh.rotation.z += p.wz * dt;
      p.mesh.material.opacity = p.age < 0.55 ? 1 : 1 - (p.age - 0.55) / (fade - 0.55);
    }
  }

  // ---------- Mükemmel halkası (katman kenarından yayılan ışık) ----------
  const ringTex = createCanvasTexture(THREE, doc, 128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff';
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 10;
    ctx.lineWidth = 5;
    ctx.strokeRect(w * 0.1, h * 0.1, w * 0.8, h * 0.8);
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2;
    ctx.strokeRect(w * 0.1, h * 0.1, w * 0.8, h * 0.8);
  }, { mipmaps: false });
  const ringGeo = new THREE.PlaneGeometry(1, 1);
  ringGeo.rotateX(-Math.PI / 2);
  const rings = [];
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const mesh = new THREE.Mesh(ringGeo, mat);
    mesh.visible = false;
    mesh.renderOrder = 4;
    scene.add(mesh);
    rings.push({ mesh, sx: 1, sz: 1, age: 0, delay: 0, on: false });
  }
  function ring(x, y, z, sx, sz, color, delay = 0) {
    let r = null;
    for (const q of rings) if (!q.on) { r = q; break; }
    if (!r) r = rings[0];
    r.mesh.position.set(x, y + 0.004, z);
    r.mesh.material.color.set(color);
    r.sx = sx;
    r.sz = sz;
    r.age = -delay;
    r.on = true;
    r.mesh.visible = false;
  }
  function updateRings(dt) {
    for (const r of rings) {
      if (!r.on) continue;
      r.age += dt;
      if (r.age < 0) continue;
      const k = r.age / RING_SEC;
      if (k >= 1) {
        r.on = false;
        r.mesh.visible = false;
        continue;
      }
      const s = 1 + 0.45 * (1 - (1 - k) * (1 - k));
      r.mesh.visible = true;
      r.mesh.scale.set((r.sx / 0.8) * s, 1, (r.sz / 0.8) * s);
      r.mesh.material.opacity = 0.95 * (1 - k);
    }
  }

  // ---------- Büyüme animasyonu ----------
  let grow = null;
  function startGrow(index, axis, fromScale) {
    const l = layers[index];
    if (!l) return;
    if (grow) finishGrow();
    grow = { mesh: l.mesh, axis, from: fromScale, age: 0, cx: (l.desc.x0 + l.desc.x1) / 2, cz: (l.desc.z0 + l.desc.z1) / 2 };
    l.mesh.matrixAutoUpdate = true;
    applyGrow(0);
  }
  function applyGrow(k) {
    const e = 1 - Math.pow(1 - k, 3);
    const s = grow.from + (1 - grow.from) * e + Math.sin(k * Math.PI) * 0.06;
    const m = grow.mesh;
    if (grow.axis === AXIS_X) {
      m.scale.set(s, 1, 1);
      m.position.set(grow.cx * (1 - s), 0, 0);
    } else {
      m.scale.set(1, 1, s);
      m.position.set(0, 0, grow.cz * (1 - s));
    }
  }
  function finishGrow() {
    const m = grow.mesh;
    m.scale.set(1, 1, 1);
    m.position.set(0, 0, 0);
    m.updateMatrix();
    m.matrixAutoUpdate = false;
    grow = null;
  }

  // ---------- Konfeti (kilometre taşı) ----------
  const confettiColors = [tokens.acc1, tokens.acc2, tokens.gold, KIOSK.white, palette.wafer, KIOSK.aiPink];
  const confetti = createConfetti(THREE, { count: cfg.confettiCount, colors: confettiColors, next });
  if (lowFx) confetti.setBudget(cfg.confettiCount / 2);
  scene.add(confetti.mesh);

  const v3 = new THREE.Vector3();
  const css = { x: 0, y: 0 };
  let renderMs = 0;

  const api = {
    scene,
    camera,
    /** Taban katmanı (0) + kamera başlangıcı. */
    addBase() {
      addLayer(0, 0, 0, cfg.layerSize, cfg.layerSize, -0.5, -0.5);
      targetH = H0;
      targetY = viewYFor(T, 0, 0, targetH);
      viewH = targetH;
      viewY = targetY;
      applyView();
    },
    /** Kayan katman değiştiyse geometrisini yeniden yazar (boyut = tepe, tür = sırası). */
    syncMoving(stack) {
      if (!stack.active || stack.index === movingIndex) return;
      movingIndex = stack.index;
      slabDesc(0, -T / 2, 0, stack.topSx, T, stack.topSz, layerType(stack.index, cfg), -0.5, -0.5, -1, scratchDesc);
      writeInto(movingGeo, scratchDesc);
      markDirty(movingGeo);
    },
    /**
     * Yerleşen katman (perfect / cut): yeni tepe, taşan parça, halka, büyüme, kamera, gökyüzü.
     * @param {import('./stack.js').TapResult} r
     */
    place(r) {
      const perfect = r.kind === 'perfect';
      const ax = (perfect ? r.cx : r.mx) - 0.5;
      const az = (perfect ? r.cz : r.mz) - 0.5;
      addLayer(r.index, r.cx, r.cz, r.sx, r.sz, ax, az);
      const type = layerType(r.index, cfg);
      const yTop = (r.index + 1) * T;
      if (r.kind === 'cut') {
        const inner = r.axis === AXIS_X ? (r.pdir > 0 ? FACE_NX : FACE_PX) : r.pdir > 0 ? FACE_NZ : FACE_PZ;
        spawnPiece(r.px, (r.index + 0.5) * T, r.pz, r.psx, r.psz, type, ax, az, inner, r.axis, r.pdir, false);
      }
      if (perfect) ring(r.cx, yTop, r.cz, r.sx, r.sz, tokens.gold);
      if (r.regrew) {
        startGrow(r.index, r.axis, r.grownFrom / (r.axis === AXIS_X ? r.sx : r.sz));
        ring(r.cx, yTop, r.cz, r.sx, r.sz, tokens.acc1, 0.16);
      }
      targetH = zoomFor(r.floors);
      targetY = viewYFor(yTop, r.cx, r.cz, targetH);
      const band = skyBandFor(r.floors, cfg.skyBandFloors);
      if (band !== skyBand) setSkyTarget(band, false);
    },
    /** Iskalama: kayan katmanın tamamı düşer. */
    miss(r) {
      movingMesh.visible = false;
      spawnPiece(r.px, (r.index + 0.5) * T, r.pz, r.psx, r.psz, layerType(r.index, cfg), r.mx - 0.5, r.mz - 0.5, -1, r.axis, r.pdir, true);
    },
    /** Oyun sonu anı: kamera `zoomSec`'te tüm kuleyi (tabaktan tepeye) gösterecek kadar uzaklaşır. */
    startGameOver(t0) {
      overStart = t0;
      overFromH = viewH;
      overFromY = viewY;
      const yTop = (top.index + 1) * T;
      // Kule kutusunun (tabak dahil) ekrandaki dikey yayılımı
      const lo = -(0.75 * -UPX + 0.75 * UPZ) + UPY * -0.1;
      const hi = 0.75 * -UPX + 0.75 * UPZ + UPY * yTop;
      overToH = Math.max(viewH, ((hi - lo) / 2) * 1.14);
      overToY = ((hi + lo) / 2 + 0.12 * overToH) / UPY;
      allVisible = true;
      for (const l of layers) if (l) l.mesh.visible = true;
      for (const c of chunks) c.visible = true;
    },
    /** Kilometre taşı konfetisi (tepe katmanından). */
    confetti() {
      confetti.burst(top.cx, (top.index + 1) * T + 0.1, top.cz, { spread: attract ? 1.0 : 1.4, up: attract ? 2.6 : 3.4 });
    },
    /**
     * Sabit adım: efektler, kamera, gökyüzü, gizleme.
     * @param {number} dt
     * @param {number} t   oyun saati
     */
    update(dt, t) {
      updatePieces(dt);
      updateRings(dt);
      confetti.update(dt);
      if (grow) {
        grow.age += dt;
        const k = grow.age / GROW_SEC;
        if (k >= 1) finishGrow();
        else applyGrow(k);
      }
      if (Number.isFinite(overStart)) {
        const e = easeInOut(clamp01((t - overStart) / zoomSec));
        viewH = overFromH + (overToH - overFromH) * e;
        viewY = overFromY + (overToY - overFromY) * e;
      } else {
        const a = 1 - Math.exp(-dt * 6);
        viewY += (targetY - viewY) * a;
        viewH += (targetH - viewH) * (1 - Math.exp(-dt * 3));
      }
      if (skyK < 1) {
        skyK = Math.min(1, skyK + dt / SKY_SEC);
        applySky(skyK);
      }
      updateVisibility();
    },
    /**
     * Kare: kayan katmanın analitik konumu (`stack.offsetAt(t)`) + çizim.
     * @param {number} t
     * @param {ReturnType<typeof import('./stack.js').createStack>} stack
     */
    render(t, stack) {
      const t0 = globalThis.performance ? globalThis.performance.now() : 0;
      if (stack && stack.active && t >= stack.bornAt) {
        api.syncMoving(stack);
        const d = stack.offsetAt(t);
        const onX = stack.axis === AXIS_X;
        movingMesh.position.set(stack.topCx + (onX ? d : 0), (stack.index + 0.5) * T, stack.topCz + (onX ? 0 : d));
        movingMesh.visible = true;
      } else {
        movingMesh.visible = false;
      }
      if (starsNow > 0.001) sky.setTime(t);
      applyView();
      renderer.render(scene, camera);
      const t1 = globalThis.performance ? globalThis.performance.now() : 0;
      renderMs = renderMs * 0.9 + (t1 - t0) * 0.1;
    },
    /** Tepe yüzeyinin merkezi → kapsayıcıda CSS pikseli (HUD açılır yazıları). `out` yeniden kullanılır. */
    topScreen(out = css) {
      if (!opts.stage) {
        out.x = 0;
        out.y = 0;
        return out;
      }
      v3.set(top.cx, (top.index + 1) * T, top.cz);
      return projectToCss(camera, opts.stage, v3, out);
    },
    /** Tuval boyutu değişince yıldız ızgarası. */
    resize(heightPx) {
      sky.setSize(aspect, heightPx);
    },
    /** Otomatik performans koruması: konfeti yarıya. */
    degrade() {
      lowFx = true;
      confetti.setBudget(Math.ceil(confetti.budget / 2));
    },
    /** Önizleme yeniden başlarken: kule, efektler, kamera, gökyüzü sıfırlanır (paylaşılan kaynaklar kalır). */
    reset() {
      for (let i = 0; i < layers.length; i++) {
        const l = layers[i];
        if (!l) continue;
        tower.remove(l.mesh);
        l.mesh.geometry.dispose();
      }
      layers.length = 0;
      for (const c of chunks) {
        tower.remove(c);
        c.geometry.dispose();
      }
      chunks.length = 0;
      grow = null;
      for (const p of pieces) {
        p.on = false;
        p.mesh.visible = false;
      }
      for (const r of rings) {
        r.on = false;
        r.mesh.visible = false;
      }
      confetti.stop();
      shownFrom = 0;
      allVisible = false;
      overStart = NaN;
      movingIndex = -1;
      movingMesh.visible = false;
      top.index = 0;
      top.cx = 0;
      top.cz = 0;
      setSkyTarget(0, true);
    },
    /** Hata ayıklama / e2e için özet (kare başına çağrılmaz). */
    stats() {
      let live = 0;
      let visible = 0;
      for (const l of layers) {
        if (!l) continue;
        live++;
        if (l.mesh.visible) visible++;
      }
      let activePieces = 0;
      for (const p of pieces) if (p.on) activePieces++;
      const info = renderer?.info;
      return {
        band: skyBand,
        viewH: Math.round(viewH * 1000) / 1000,
        viewY: Math.round(viewY * 1000) / 1000,
        topIndex: top.index,
        liveLayers: live,
        visibleLayers: visible,
        chunks: chunks.length,
        visibleChunks: chunks.filter((c) => c.visible).length,
        shownFrom,
        allVisible,
        overZoom: Number.isFinite(overStart),
        pieces: activePieces,
        confetti: confetti.active,
        drawCalls: info?.render?.calls ?? -1,
        triangles: info?.render?.triangles ?? -1,
        memory: memorySnapshot(renderer),
        renderMs: Math.round(renderMs * 100) / 100,
        lowFx,
      };
    },
    /** Tüm sahne kaynaklarını bırakır (renderer'ı değil). */
    dispose() {
      disposeObject3D(scene);
      scene.clear();
      atlas.dispose();
      ringTex.dispose();
      layers.length = 0;
      chunks.length = 0;
    },
  };
  return api;
}
