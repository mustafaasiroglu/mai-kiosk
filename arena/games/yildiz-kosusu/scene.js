/**
 * Yıldız Koşusu — Three.js sahnesi (oyun ve lobi önizlemesi ortak; spec 03 §1, §2, §5, §9). Kurallar `sim.js`'te; bu
 * modül yalnız gösterir. three `createThreeStage` ile tembel yüklenir; `THREE` parametre olarak gelir.
 *
 * - Yıldız Yolu: 3 şeritli, yarı saydam parlak yol (InstancedMesh şerit parçaları, boşluklarda delik). Tek gölgelendirici:
 *   dünya-kilitli karo dikişleri, Arena vurgusunda neon şerit / kenar çizgileri, hız hissi veren akan ışık deseni, mor sis.
 * - Arka plan: nebula gradyanı (`createGradientSky`), yıldız alanı (Points), emissive halkalı 2–3 gezegen, parallax ile
 *   geçen dev, soluk (%15) ürün siluetleri (billboard), bulutsu lekeleri.
 * - Oyuncu: maskot renginde parlayan küre + kameraya bakan maskot sprite'ı, hale, kısa parçacık izi, sahte gölge diski;
 *   şerit değiştirirken yatma, kayarken basılma; kalkan balonu (altıgen katmanlı), mıknatıs halkası, Çift Puan'da altın hale.
 * - Engeller türe göre tek renk + şekil dili (InstancedMesh, paylaşılan geometri); yıldızlar dönen altın yıldızlar
 *   (InstancedMesh); güçler ürün görseli + ürün renginde aura. Parçalanma / kıvılcım / iz havuzlu; kare başına ayırma yok.
 * - Turbo: FOV 65° → 78°, hız çizgileri, hafif kamera titreşimi. Çarpışma: küre parçalanır, sarsıntı (ağır çekim sim'de).
 * - Bloom yok (K-59): parlama emissive malzeme + toplamalı sprite'larla; "parıltı katmanı" (hale dörtgenleri) ilk 3 sn
 *   ortalaması ≥ 55 FPS ise ve performans modu kapalıyken açılır (spec 03 §9'daki bloom kuralının karşılığı, K-86).
 * - MeshStandardMaterial (emissive), 1 hemisphere + 1 directional ışık, gerçek zamanlı gölge yok.
 */
import { disposeObject3D } from '../../engine/three-stage.js';
import { createCanvasTexture, createGradientSky, createConfetti, projectToCss, memorySnapshot } from '../../engine/three-kit.js';
import { LOW, BEAM, WALL, GAP, MOVER, OBSTACLE, POWER_Y, MAGNET, SHIELD, TURBO, DOUBLE, moverX } from './world.js';
import {
  ST_SLIDE, ST_JUMP, ST_FALL, COMPLETE, BY_MAGNET,
  EV_STAR, EV_POWER, EV_SMASH, EV_SHIELD, EV_CRASH, EV_COMPLETE, EV_JUMP, EV_LAND,
} from './sim.js';
import { scenePalette, mix } from './palette.js';
import { drawGlow, drawShadow, drawHex, drawCrystal, drawChevrons, drawBar, drawStreak, drawNebula, drawHint } from './art.js';
import { HINT_TEXTS } from './patterns.js';

const VIEW_AHEAD = 215;
const VIEW_BEHIND = 14;
const ROAD_CAP = 72;
const OBS_CAP = 30;
const STAR_CAP = 128;
const GAP_CAP = 16;
const SHARD_CAP = 120;
const STREAKS = 26;
const POWER_POOL = 3;
const MAGNET_FLY = 0.28;
const POP = 0.2;

const ROAD_VERT = /* glsl */ `
varying vec3 vWorld;
varying float vU;
varying float vDepth;
void main() {
  vec4 local = vec4(position, 1.0);
  #ifdef USE_INSTANCING
  local = instanceMatrix * local;
  #endif
  vU = position.x + 0.5;
  vec4 world = modelMatrix * local;
  vWorld = world.xyz;
  vec4 mv = viewMatrix * world;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const ROAD_FRAG = /* glsl */ `
uniform vec3 uBase;
uniform vec3 uDeep;
uniform vec3 uLine;
uniform vec3 uEdge;
uniform vec3 uFog;
uniform float uDist;
uniform float uTime;
uniform float uLaneW;
uniform float uRoadHalf;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFlow;
uniform float uGlow;
varying vec3 vWorld;
varying float vU;
varying float vDepth;
void main() {
  float trackZ = uDist - vWorld.z;
  // Karo dikişleri (4 m) ve şerit ortası ince desen
  float tz = fract(trackZ / 4.0);
  float seam = 1.0 - smoothstep(0.0, 0.035, min(tz, 1.0 - tz));
  // Şerit kenarı: en yakın kenara uzaklık (m)
  float ex = min(vU, 1.0 - vU) * uLaneW;
  float edgeX = vWorld.x + (vU < 0.5 ? -vU : (1.0 - vU)) * uLaneW;
  float outer = step(uRoadHalf - 0.2, abs(edgeX));
  vec3 lineCol = mix(uLine, uEdge, outer);
  float core = exp(-ex / 0.045);
  float halo = exp(-ex / 0.42) * (0.32 + 0.25 * uGlow);
  // Akan ışık deseni (hız hissi): öne doğru açılan oklar, yoldan hızlı akar
  float chev = fract((trackZ + abs(vU - 0.5) * 2.6 + uTime * uFlow) / 9.0);
  float band = smoothstep(0.0, 0.08, chev) * (1.0 - smoothstep(0.08, 0.28, chev));
  float shimmer = 0.5 + 0.5 * sin(trackZ * 0.9 + vU * 6.0 + uTime * 2.0);
  vec3 col = mix(uDeep, uBase, 0.55 + 0.25 * shimmer);
  col += lineCol * (core * 1.25 + halo);
  col += uLine * band * 0.22;
  col += vec3(1.0) * seam * 0.06;
  float alpha = 0.72 + core * 0.28 + band * 0.08;
  float f = smoothstep(uFogNear, uFogFar, vDepth);
  col = mix(col, uFog, f);
  alpha *= 1.0 - smoothstep(uFogFar * 0.86, uFogFar, vDepth);
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}`;

const FX_VERT = /* glsl */ `
attribute float size;
attribute float alpha;
attribute vec3 tint;
uniform float uScale;
varying vec3 vTint;
varying float vAlpha;
void main() {
  vTint = tint;
  vAlpha = alpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = max(1.0, size * uScale / max(0.1, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;

const FX_FRAG = /* glsl */ `
varying vec3 vTint;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = (1.0 - smoothstep(0.1, 0.5, d)) * vAlpha;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vTint, a);
  #include <colorspace_fragment>
}`;

const clamp01 = (k) => (k < 0 ? 0 : k > 1 ? 1 : k);

/**
 * @param {any} THREE
 * @param {object} opts
 * @param {any} opts.renderer
 * @param {number} opts.aspect
 * @param {Record<string, number>} opts.cfg
 * @param {{ acc1: string, acc2: string, gold: string }} opts.tokens
 * @param {Document} opts.doc
 * @param {{ color?: string }[]} [opts.products]
 * @param {string} [opts.mascotColor]
 * @param {boolean} [opts.perfMode]
 * @param {boolean} [opts.attract]
 * @param {{ next: () => number }} [opts.rng]   görsel rastgelelik (oyun mantığını etkilemez)
 * @param {{ canvas: HTMLCanvasElement, width: number, height: number }} [opts.stage]
 */
export function createRunScene(THREE, opts) {
  const { renderer, cfg, tokens, doc } = opts;
  const aspect = opts.aspect || 16 / 9;
  const attract = !!opts.attract;
  let lowFx = !!opts.perfMode || attract;
  const next = opts.rng && typeof opts.rng.next === 'function' ? opts.rng.next : Math.random;
  const pal = scenePalette(tokens, opts.products, opts.mascotColor);
  const W = cfg.laneWidth;
  const R = cfg.playerRadius;
  const laneX = (lx) => (lx - 1) * W;
  const fogNear = attract ? 55 : 70;
  const fogFar = attract ? 170 : 205;
  let particleBudget = opts.perfMode ? 0.5 : attract ? 0.45 : 1;
  let glowTarget = 0;
  let glow = 0;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(pal.fog, fogNear, fogFar);

  // ---------- Dokular (bir kez çizilir) ----------
  const tex = {
    glow: createCanvasTexture(THREE, doc, 64, 64, drawGlow, { mipmaps: false }),
    shadow: createCanvasTexture(THREE, doc, 64, 64, drawShadow, { mipmaps: false }),
    hex: createCanvasTexture(THREE, doc, 256, 128, drawHex),
    crystal: createCanvasTexture(THREE, doc, 128, 128, drawCrystal),
    chevron: createCanvasTexture(THREE, doc, 128, 128, drawChevrons),
    bar: createCanvasTexture(THREE, doc, 128, 32, drawBar, { mipmaps: false }),
    streak: createCanvasTexture(THREE, doc, 16, 128, drawStreak, { mipmaps: false }),
    nebula: createCanvasTexture(THREE, doc, 256, 256, (ctx, w, h) => drawNebula(ctx, w, h, next), { mipmaps: false }),
  };
  tex.hex.wrapS = tex.hex.wrapT = THREE.RepeatWrapping;

  const additive = (map, color, extra = {}) => new THREE.MeshBasicMaterial({ map, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, ...extra });

  // ---------- Gökyüzü, yıldız alanı, gezegenler, bulutsu, ürün siluetleri ----------
  const sky = createGradientSky(THREE, { aspect });
  sky.setColors(pal.skyBottom, pal.skyMid, pal.skyTop);
  sky.setStars(attract ? 0.35 : 0.55);
  scene.add(sky.mesh);

  const starCount = opts.perfMode || attract ? 260 : 520;
  const starPos = new Float32Array(starCount * 3);
  const starCol = new Float32Array(starCount * 3);
  const tint = new THREE.Color();
  const whiteC = new THREE.Color(pal.white);
  for (let i = 0; i < starCount; i++) {
    const a = next() * Math.PI * 2;
    const e = -0.05 + next() * 0.75;
    const r = 300 + next() * 140;
    starPos[i * 3] = Math.cos(a) * Math.cos(e) * r;
    starPos[i * 3 + 1] = Math.sin(e) * r + 20;
    starPos[i * 3 + 2] = Math.sin(a) * Math.cos(e) * r - 120;
    tint.set(next() < 0.2 ? pal.acc1 : next() < 0.3 ? pal.gold : pal.white).lerp(whiteC, 0.4);
    starCol[i * 3] = tint.r;
    starCol[i * 3 + 1] = tint.g;
    starCol[i * 3 + 2] = tint.b;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
  const starField = new THREE.Points(starGeo, new THREE.PointsMaterial({ size: attract ? 1.4 : 1.8, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false, fog: false }));
  starField.frustumCulled = false;
  scene.add(starField);

  const nebulas = [];
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.nebula, color: pal.nebula[i], transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    m.position.set([-170, 140, 10][i], [55, 35, 115][i], [-430, -470, -500][i]);
    m.scale.setScalar([260, 300, 220][i]);
    m.renderOrder = -900;
    scene.add(m);
    nebulas.push(m);
  }

  const planetGeo = new THREE.SphereGeometry(1, attract ? 20 : 32, attract ? 14 : 24);
  const ringGeo = new THREE.RingGeometry(1.45, 2.25, attract ? 40 : 72);
  const planets = [];
  const planetDefs = [
    { x: -150, y: 62, z: -360, r: 26, tilt: 0.42 },
    { x: 175, y: 34, z: -420, r: 17, tilt: -0.3 },
    { x: 46, y: 118, z: -470, r: 11, tilt: 0.7 },
  ];
  planetDefs.forEach((d, i) => {
    const group = new THREE.Group();
    const body = new THREE.Mesh(planetGeo, new THREE.MeshStandardMaterial({ color: pal.planets[i].body, emissive: pal.planets[i].body, emissiveIntensity: 0.35, roughness: 0.8, metalness: 0.1, fog: false }));
    const ring = new THREE.Mesh(ringGeo, additive(null, pal.planets[i].ring, { side: THREE.DoubleSide, opacity: 0.55, fog: false }));
    ring.rotation.x = Math.PI / 2 + d.tilt;
    group.add(body, ring);
    group.position.set(d.x, d.y, d.z);
    group.scale.setScalar(d.r);
    scene.add(group);
    planets.push({ group, body, ring });
  });

  const silhouettes = [];
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, opacity: 0.15, depthWrite: false, fog: false }));
    s.visible = false;
    s.renderOrder = -800;
    s.userData = { x: [-210, 230, -120, 160][i], y: [70, 95, 40, 55][i], z: -280 - i * 70, size: [80, 95, 70, 85][i] };
    scene.add(s);
    silhouettes.push(s);
  }

  // ---------- Işık ----------
  const hemi = new THREE.HemisphereLight(mix(pal.acc1, pal.white, 0.55), pal.acc2, 1.25);
  const sun = new THREE.DirectionalLight('#ffffff', 1.6);
  sun.position.set(-3, 8, 6);
  scene.add(hemi, sun);

  // ---------- Yol ----------
  const roadGeo = new THREE.PlaneGeometry(1, 1);
  roadGeo.rotateX(-Math.PI / 2);
  const roadUniforms = {
    uBase: { value: new THREE.Color(pal.road) },
    uDeep: { value: new THREE.Color(pal.roadDeep) },
    uLine: { value: new THREE.Color(pal.acc1) },
    uEdge: { value: new THREE.Color(pal.acc2) },
    uFog: { value: new THREE.Color(pal.fog) },
    uDist: { value: 0 },
    uTime: { value: 0 },
    uLaneW: { value: W },
    uRoadHalf: { value: 1.5 * W },
    uFogNear: { value: fogNear },
    uFogFar: { value: fogFar },
    uFlow: { value: 9 },
    uGlow: { value: 0 },
  };
  const roadMat = new THREE.ShaderMaterial({ uniforms: roadUniforms, vertexShader: ROAD_VERT, fragmentShader: ROAD_FRAG, transparent: true, depthWrite: false });
  const road = new THREE.InstancedMesh(roadGeo, roadMat, ROAD_CAP);
  road.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  road.frustumCulled = false;
  road.count = 0;
  road.renderOrder = -10;
  scene.add(road);

  // Boşluk kenarı (altın parıltı çubuğu)
  const flatGeo = new THREE.PlaneGeometry(1, 1);
  flatGeo.rotateX(-Math.PI / 2);
  const gapEdges = new THREE.InstancedMesh(flatGeo, additive(tex.bar, pal.gap, { opacity: 0.95 }), GAP_CAP * 2);
  gapEdges.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  gapEdges.frustumCulled = false;
  gapEdges.count = 0;
  scene.add(gapEdges);

  // ---------- Engeller (tür başına tek InstancedMesh) ----------
  function prism(profile, width) {
    const shape = new THREE.Shape();
    profile.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
    g.rotateY(Math.PI / 2);
    g.translate(-width / 2, 0, 0);
    return g;
  }
  const lowD = OBSTACLE[LOW];
  const lowW = lowD.hw * 2 * W;
  const lowGeo = prism([[-0.45, 0], [0.45, 0], [0.45, 0.36], [0.24, 0.6], [-0.24, 0.6], [-0.45, 0.36]], lowW);
  const lowMat = new THREE.MeshStandardMaterial({ color: pal.low, emissive: pal.low, emissiveIntensity: 0.6, roughness: 0.25, metalness: 0.15, flatShading: true });
  const beamD = OBSTACLE[BEAM];
  const beamGeo = new THREE.CylinderGeometry(0.18, 0.18, beamD.hw * 2 * W, 14);
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.translate(0, (beamD.y0 + beamD.y1) / 2, 0);
  const beamMat = new THREE.MeshStandardMaterial({ color: pal.beam, emissive: pal.beam, emissiveIntensity: 1.25, roughness: 0.3, metalness: 0.1 });
  const wallD = OBSTACLE[WALL];
  const wallGeo = new THREE.BoxGeometry(wallD.hw * 2 * W, wallD.y1, wallD.len);
  wallGeo.translate(0, wallD.y1 / 2, 0);
  const wallMat = new THREE.MeshStandardMaterial({ color: pal.wall, map: tex.crystal, emissive: pal.wall, emissiveMap: tex.crystal, emissiveIntensity: 0.75, roughness: 0.3, metalness: 0.1 });
  const moverD = OBSTACLE[MOVER];
  const moverGeo = new THREE.BoxGeometry(moverD.hw * 2 * W, moverD.y1, moverD.len);
  moverGeo.translate(0, moverD.y1 / 2, 0);
  const moverMat = new THREE.MeshStandardMaterial({ color: pal.mover, map: tex.chevron, emissive: pal.mover, emissiveMap: tex.chevron, emissiveIntensity: 0.8, roughness: 0.35, metalness: 0.1 });
  const obsMesh = {};
  for (const [type, geo, mat] of [[LOW, lowGeo, lowMat], [BEAM, beamGeo, beamMat], [WALL, wallGeo, wallMat], [MOVER, moverGeo, moverMat]]) {
    const m = new THREE.InstancedMesh(geo, mat, OBS_CAP);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.count = 0;
    scene.add(m);
    obsMesh[type] = m;
  }
  const beamHalo = new THREE.InstancedMesh(new THREE.PlaneGeometry(beamD.hw * 2 * W + 0.9, 1.1), additive(tex.bar, pal.beam, { opacity: 0.7 }), OBS_CAP);
  beamHalo.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  beamHalo.frustumCulled = false;
  beamHalo.count = 0;
  scene.add(beamHalo);

  // ---------- Yıldızlar ----------
  const starShape = new THREE.Shape();
  for (let k = 0; k < 10; k++) {
    const a = Math.PI / 2 + (k * Math.PI) / 5;
    const r = k % 2 ? 0.14 : 0.32;
    if (k) starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const collectGeo = new THREE.ExtrudeGeometry(starShape, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 1 });
  collectGeo.center();
  const collectMat = new THREE.MeshStandardMaterial({ color: pal.star, emissive: pal.star, emissiveIntensity: 0.75, roughness: 0.3, metalness: 0.45 });
  const collectibles = new THREE.InstancedMesh(collectGeo, collectMat, STAR_CAP);
  collectibles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  collectibles.frustumCulled = false;
  collectibles.count = 0;
  scene.add(collectibles);
  const starGlow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), additive(tex.glow, pal.star, { opacity: 0.55 }), STAR_CAP);
  starGlow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  starGlow.frustumCulled = false;
  starGlow.count = 0;
  scene.add(starGlow);

  // ---------- Güçler (ürün görseli + aura) ----------
  const powerGeo = new THREE.PlaneGeometry(1.3, 1.3);
  const powerMats = [0, 1, 2, 3].map((i) => new THREE.MeshBasicMaterial({ color: pal.power[i], transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false, opacity: 0.9 }));
  const auraMats = [0, 1, 2, 3].map((i) => new THREE.SpriteMaterial({ map: tex.glow, color: pal.power[i], transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.9 }));
  const powerPool = [];
  for (let i = 0; i < POWER_POOL; i++) {
    const item = new THREE.Mesh(powerGeo, powerMats[0]);
    const aura = new THREE.Sprite(auraMats[0]);
    aura.scale.setScalar(2.6);
    item.visible = false;
    aura.visible = false;
    item.renderOrder = 6;
    aura.renderOrder = 5;
    scene.add(item, aura);
    powerPool.push({ item, aura });
  }
  let powerImages = false;

  // ---------- İpucu glifleri ----------
  const hintMeshes = HINT_TEXTS.map((text) => {
    const t = createCanvasTexture(THREE, doc, 512, 128, (ctx, w, h) => drawHint(ctx, w, h, text, pal), { anisotropy: 4 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 1.35), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false, opacity: 0 }));
    m.visible = false;
    m.renderOrder = 8;
    scene.add(m);
    return m;
  });

  // ---------- Oyuncu ----------
  const playerGroup = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(R, attract ? 24 : 32, attract ? 16 : 24), new THREE.MeshStandardMaterial({ color: pal.mascot, emissive: pal.mascot, emissiveIntensity: 0.55, roughness: 0.28, metalness: 0.15 }));
  playerGroup.add(body);
  const glyph = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, toneMapped: false }));
  glyph.scale.setScalar(R * 1.55);
  glyph.position.set(0, 0, R * 1.02);
  glyph.visible = false;
  glyph.renderOrder = 4;
  playerGroup.add(glyph);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.glow, color: pal.mascot, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.75 }));
  halo.scale.setScalar(R * 4.4);
  halo.position.z = -0.15;
  halo.renderOrder = 2;
  playerGroup.add(halo);
  const shieldBubble = new THREE.Mesh(new THREE.SphereGeometry(R * 1.62, 24, 16), additive(tex.hex, pal.power[SHIELD], { opacity: 0.6, side: THREE.DoubleSide }));
  shieldBubble.visible = false;
  shieldBubble.renderOrder = 7;
  playerGroup.add(shieldBubble);
  const magnetRing = new THREE.Mesh(new THREE.TorusGeometry(R * 1.9, 0.045, 8, 48), additive(null, pal.power[MAGNET], { opacity: 0.85 }));
  magnetRing.rotation.x = Math.PI / 2;
  magnetRing.visible = false;
  playerGroup.add(magnetRing);
  scene.add(playerGroup);
  const shadow = new THREE.Mesh(flatGeo, new THREE.MeshBasicMaterial({ map: tex.shadow, transparent: true, depthWrite: false, opacity: 0.85 }));
  shadow.scale.set(R * 2.8, 1, R * 2.8);
  shadow.renderOrder = -5;
  scene.add(shadow);
  // Kalkan patlaması (genişleyip sönen balon)
  const burst = new THREE.Mesh(shieldBubble.geometry, additive(tex.hex, pal.power[SHIELD], { opacity: 0, side: THREE.DoubleSide }));
  burst.visible = false;
  scene.add(burst);
  let burstAge = 9;

  // ---------- Parçacıklar (kıvılcım, iz, toplama parıltısı) ----------
  const FX_CAP = opts.perfMode ? 220 : attract ? 160 : 420;
  const fxPos = new Float32Array(FX_CAP * 3);
  const fxTint = new Float32Array(FX_CAP * 3);
  const fxSize = new Float32Array(FX_CAP);
  const fxAlpha = new Float32Array(FX_CAP);
  const fxVel = new Float32Array(FX_CAP * 3);
  const fxLife = new Float32Array(FX_CAP);
  const fxMax = new Float32Array(FX_CAP);
  const fxSize0 = new Float32Array(FX_CAP);
  let fxCursor = 0;
  let fxLive = 0;
  const fxGeo = new THREE.BufferGeometry();
  const fxPosAttr = new THREE.BufferAttribute(fxPos, 3).setUsage(THREE.DynamicDrawUsage);
  const fxTintAttr = new THREE.BufferAttribute(fxTint, 3).setUsage(THREE.DynamicDrawUsage);
  const fxSizeAttr = new THREE.BufferAttribute(fxSize, 1).setUsage(THREE.DynamicDrawUsage);
  const fxAlphaAttr = new THREE.BufferAttribute(fxAlpha, 1).setUsage(THREE.DynamicDrawUsage);
  fxGeo.setAttribute('position', fxPosAttr);
  fxGeo.setAttribute('tint', fxTintAttr);
  fxGeo.setAttribute('size', fxSizeAttr);
  fxGeo.setAttribute('alpha', fxAlphaAttr);
  const fxMat = new THREE.ShaderMaterial({ uniforms: { uScale: { value: 600 } }, vertexShader: FX_VERT, fragmentShader: FX_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const fx = new THREE.Points(fxGeo, fxMat);
  fx.frustumCulled = false;
  fx.renderOrder = 9;
  scene.add(fx);
  const fxColor = new THREE.Color();

  function emit(x, y, z, vx, vy, vz, life, size, color, alpha = 1) {
    if (particleBudget < 1 && next() > particleBudget) return;
    const i = fxCursor;
    fxCursor = (fxCursor + 1) % FX_CAP;
    fxPos[i * 3] = x;
    fxPos[i * 3 + 1] = y;
    fxPos[i * 3 + 2] = z;
    fxVel[i * 3] = vx;
    fxVel[i * 3 + 1] = vy;
    fxVel[i * 3 + 2] = vz;
    fxLife[i] = life;
    fxMax[i] = life;
    fxSize0[i] = size;
    fxColor.set(color);
    fxTint[i * 3] = fxColor.r;
    fxTint[i * 3 + 1] = fxColor.g;
    fxTint[i * 3 + 2] = fxColor.b;
    fxAlpha[i] = alpha;
    fxSize[i] = size;
  }

  function updateFx(dt, worldDz) {
    let live = 0;
    for (let i = 0; i < FX_CAP; i++) {
      if (fxLife[i] <= 0) {
        if (fxAlpha[i] !== 0) {
          fxAlpha[i] = 0;
          fxSize[i] = 0;
        }
        continue;
      }
      fxLife[i] -= dt;
      const k = clamp01(fxLife[i] / fxMax[i]);
      fxVel[i * 3 + 1] -= 3.2 * dt;
      fxPos[i * 3] += fxVel[i * 3] * dt;
      fxPos[i * 3 + 1] += fxVel[i * 3 + 1] * dt;
      fxPos[i * 3 + 2] += fxVel[i * 3 + 2] * dt + worldDz;
      fxAlpha[i] = k;
      fxSize[i] = fxSize0[i] * (0.4 + 0.6 * k);
      live++;
    }
    fxLive = live;
    fxPosAttr.needsUpdate = true;
    fxTintAttr.needsUpdate = true;
    fxSizeAttr.needsUpdate = true;
    fxAlphaAttr.needsUpdate = true;
  }

  // ---------- Parçalanma (InstancedMesh kıymıklar) ----------
  const shardGeo = new THREE.TetrahedronGeometry(0.17);
  const shardMat = new THREE.MeshBasicMaterial({ toneMapped: false });
  const shards = new THREE.InstancedMesh(shardGeo, shardMat, SHARD_CAP);
  shards.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shards.frustumCulled = false;
  shards.count = 0;
  const shardColor = new THREE.Color();
  for (let i = 0; i < SHARD_CAP; i++) shards.setColorAt(i, shardColor.set(pal.white));
  scene.add(shards);
  const SH = new Float32Array(SHARD_CAP * 10); // px py pz vx vy vz rx ry life max
  let shardCursor = 0;
  let shardsLive = 0;

  function spawnShards(x, y, z, color, n, speed, up) {
    const count = Math.max(4, Math.round(n * (lowFx ? 0.6 : 1)));
    for (let k = 0; k < count; k++) {
      const i = shardCursor;
      shardCursor = (shardCursor + 1) % SHARD_CAP;
      const o = i * 10;
      const a = next() * Math.PI * 2;
      const s = speed * (0.35 + next() * 0.65);
      SH[o] = x;
      SH[o + 1] = y;
      SH[o + 2] = z;
      SH[o + 3] = Math.cos(a) * s;
      SH[o + 4] = up * (0.4 + next() * 0.8);
      SH[o + 5] = Math.sin(a) * s * 0.7 + 1.5;
      SH[o + 6] = next() * 6.28;
      SH[o + 7] = next() * 6.28;
      SH[o + 8] = 0.9 + next() * 0.5;
      SH[o + 9] = SH[o + 8];
      shards.setColorAt(i, shardColor.set(color).lerp(fxColor.set(pal.white), next() * 0.35));
    }
    if (shards.instanceColor) shards.instanceColor.needsUpdate = true;
  }

  const m4 = new THREE.Matrix4();
  const v3 = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e3 = new THREE.Euler();
  const s3 = new THREE.Vector3();

  function updateShards(dt, worldDz) {
    let n = 0;
    for (let i = 0; i < SHARD_CAP; i++) {
      const o = i * 10;
      if (SH[o + 8] <= 0) continue;
      SH[o + 8] -= dt;
      SH[o + 4] -= 9 * dt;
      SH[o] += SH[o + 3] * dt;
      SH[o + 1] += SH[o + 4] * dt;
      SH[o + 2] += SH[o + 5] * dt + worldDz;
      SH[o + 6] += 7 * dt;
      SH[o + 7] += 5 * dt;
      const k = clamp01(SH[o + 8] / SH[o + 9]);
      v3.set(SH[o], SH[o + 1], SH[o + 2]);
      e3.set(SH[o + 6], SH[o + 7], 0);
      q.setFromEuler(e3);
      s3.setScalar(0.3 + 0.7 * k);
      m4.compose(v3, q, s3);
      shards.setMatrixAt(n, m4);
      if (n !== i) {
        shards.getColorAt(i, shardColor);
        shards.setColorAt(n, shardColor);
      }
      n++;
    }
    // Sıkıştırma: canlı kıymıklar başa taşınır (renkler birlikte); ölüler sonda
    if (n) {
      let w = 0;
      for (let i = 0; i < SHARD_CAP; i++) {
        const o = i * 10;
        if (SH[o + 8] <= 0) continue;
        if (w !== i) {
          for (let k = 0; k < 10; k++) SH[w * 10 + k] = SH[o + k];
          SH[o + 8] = 0;
        }
        w++;
      }
      shardCursor = w % SHARD_CAP;
      shards.instanceMatrix.needsUpdate = true;
      if (shards.instanceColor) shards.instanceColor.needsUpdate = true;
    }
    shards.count = n;
    shardsLive = n;
  }

  // ---------- Turbo hız çizgileri ----------
  const streaks = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.07, 6), additive(tex.streak, pal.white, { opacity: 0 }), STREAKS);
  streaks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  streaks.frustumCulled = false;
  streaks.visible = false;
  const streakState = new Float32Array(STREAKS * 3);
  for (let i = 0; i < STREAKS; i++) {
    const a = (i / STREAKS) * Math.PI * 2 + next() * 0.2;
    streakState[i * 3] = Math.cos(a) * (3.2 + next() * 4);
    streakState[i * 3 + 1] = 1.4 + Math.sin(a) * (2.2 + next() * 2.6);
    streakState[i * 3 + 2] = -next() * 40;
  }
  scene.add(streaks);

  // ---------- Kutlama konfetisi (180 sn) ----------
  const confetti = createConfetti(THREE, { count: attract ? 8 : opts.perfMode ? 48 : 96, colors: [pal.acc1, pal.acc2, pal.gold, pal.white, pal.beam], next, gravity: 4.5, life: 2.6, size: 0.12 });
  scene.add(confetti.mesh);

  // ---------- Kamera ----------
  const camera = new THREE.PerspectiveCamera(attract ? 58 : cfg.fovBase, aspect, 0.1, 700);
  const camBase = attract ? { y: 3.6, z: 6.8, lookY: 0.4, lookZ: -16 } : { y: 3.25, z: 6.4, lookY: 0.6, lookZ: -14 };
  camera.position.set(0, camBase.y, camBase.z);
  camera.lookAt(0, camBase.lookY, camBase.lookZ);
  let camX = 0;
  let fov = camera.fov;
  let shake = 0;
  let shakeT = 0;
  let heightPx = 1080;
  function updateFxScale() {
    fxMat.uniforms.uScale.value = (heightPx * renderer.getPixelRatio?.() || heightPx) / (2 * Math.tan((camera.fov * Math.PI) / 360));
  }

  // ---------- Durum ----------
  let lastDistR = NaN;
  let renderMs = 0;
  let visible = { obstacles: 0, stars: 0, road: 0, powers: 0 };
  let crashed = false;
  let crashAt = 0;
  let celebrate = false;
  let trailAcc = 0;
  let gapSparkAcc = 0;
  let lastFrameT = NaN;
  const lean = { v: 0 };

  /** Kayan orijin: parça z'si → sahne z'si (oyuncu z = 0, ileri −z). */
  const zOf = (trackZ, distR) => -(trackZ - distR);

  function playerPos(out, sim, alpha) {
    const p = sim.player;
    const lx = p.lxPrev + (p.lx - p.lxPrev) * alpha;
    const y = p.yPrev + (p.y - p.yPrev) * alpha;
    out.set(laneX(lx), y, 0);
    return out;
  }

  // ---------- Kare ----------
  const pp = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const quatId = new THREE.Quaternion();

  function drawRoad(sim, distR) {
    let n = 0;
    let g = 0;
    const lo = distR - VIEW_BEHIND;
    const hi = distR + VIEW_AHEAD;
    for (let ci = 0; ci < sim.chunkCount; ci++) {
      const ch = sim.chunk(ci);
      const a0 = Math.max(lo, ch.z0);
      const a1 = Math.min(hi, ch.z0 + cfg.chunkLength);
      if (a1 <= a0) continue;
      for (let lane = 0; lane < 3; lane++) {
        let from = a0;
        // Bu şeritteki boşluklar (parça içinde z sırasıyla)
        for (let i = 0; i < ch.nObs; i++) {
          const o = ch.obs[i];
          if (o.type !== GAP || o.lane !== lane) continue;
          const g0 = Math.max(a0, o.z);
          const g1 = Math.min(a1, o.z + o.len);
          if (g1 <= a0 || g0 >= a1) continue;
          if (g0 > from && n < ROAD_CAP) {
            m4.makeScale(W, 1, g0 - from);
            m4.setPosition(laneX(lane), 0, zOf((from + g0) / 2, distR));
            road.setMatrixAt(n++, m4);
          }
          from = Math.max(from, g1);
          if (g < GAP_CAP * 2 - 1) {
            if (o.z >= lo && o.z <= hi) g = gapEdge(g, lane, o.z, distR);
            if (o.z + o.len >= lo && o.z + o.len <= hi) g = gapEdge(g, lane, o.z + o.len, distR);
          }
        }
        if (a1 > from && n < ROAD_CAP) {
          m4.makeScale(W, 1, a1 - from);
          m4.setPosition(laneX(lane), 0, zOf((from + a1) / 2, distR));
          road.setMatrixAt(n++, m4);
        }
      }
    }
    road.count = n;
    road.instanceMatrix.needsUpdate = true;
    gapEdges.count = g;
    gapEdges.instanceMatrix.needsUpdate = true;
    visible.road = n;
  }

  function gapEdge(g, lane, edge, distR) {
    m4.makeScale(W * 0.96, 1, 0.55);
    m4.setPosition(laneX(lane), 0.03, zOf(edge, distR));
    gapEdges.setMatrixAt(g, m4);
    return g + 1;
  }

  const counts = { [LOW]: 0, [BEAM]: 0, [WALL]: 0, [MOVER]: 0 };
  const SOLID = [LOW, BEAM, WALL, MOVER];
  function drawObstacles(sim, distR, tR) {
    counts[LOW] = counts[BEAM] = counts[WALL] = counts[MOVER] = 0;
    let halos = 0;
    const lo = distR - VIEW_BEHIND;
    const hi = distR + VIEW_AHEAD;
    for (let ci = 0; ci < sim.chunkCount; ci++) {
      const ch = sim.chunk(ci);
      if (ch.z0 > hi || ch.z0 + cfg.chunkLength + 6 < lo) continue;
      for (let i = 0; i < ch.nObs; i++) {
        const o = ch.obs[i];
        if (o.type === GAP || o.smashed || o.z > hi || o.z + o.len < lo) continue;
        const mesh = obsMesh[o.type];
        const n = counts[o.type];
        if (n >= OBS_CAP) continue;
        const x = laneX(o.type === MOVER ? moverX(o, tR) : o.lane);
        const z = zOf(o.z + o.len / 2, distR);
        m4.makeTranslation(x, 0, z);
        mesh.setMatrixAt(n, m4);
        counts[o.type] = n + 1;
        if (o.type === BEAM && glow > 0.01 && halos < OBS_CAP) {
          m4.makeTranslation(x, (OBSTACLE[BEAM].y0 + OBSTACLE[BEAM].y1) / 2, z + 0.05);
          beamHalo.setMatrixAt(halos++, m4);
        }
      }
    }
    let total = 0;
    for (let k = 0; k < SOLID.length; k++) {
      const type = SOLID[k];
      obsMesh[type].count = counts[type];
      obsMesh[type].instanceMatrix.needsUpdate = true;
      total += counts[type];
    }
    beamHalo.count = halos;
    beamHalo.visible = halos > 0;
    beamHalo.material.opacity = 0.7 * glow;
    beamHalo.instanceMatrix.needsUpdate = true;
    visible.obstacles = total;
  }

  function drawStars(sim, distR, tR, player) {
    let n = 0;
    const lo = distR - 4;
    const hi = distR + VIEW_AHEAD;
    const useGlow = glow > 0.01;
    for (let ci = 0; ci < sim.chunkCount; ci++) {
      const ch = sim.chunk(ci);
      if (ch.z0 > hi || ch.z0 + cfg.chunkLength < lo) continue;
      for (let i = 0; i < ch.nStars && n < STAR_CAP; i++) {
        const s = ch.stars[i];
        if (s.z > hi || s.z < lo) continue;
        let x = laneX(s.lane);
        let y = s.y;
        let z = zOf(s.z, distR);
        let sc = 1;
        if (s.taken) {
          const age = tR - s.takenT;
          if (s.by === BY_MAGNET) {
            const k = clamp01(age / MAGNET_FLY);
            if (k >= 1) continue;
            const e = k * k;
            x += (player.x - x) * e;
            y += (player.y + R - y) * e;
            z += (0 - z) * e;
            sc = 1 - 0.55 * k;
          } else {
            const k = clamp01(age / POP);
            if (k >= 1) continue;
            sc = (1 + 0.9 * k) * (1 - k);
            y += 0.35 * k;
          }
        }
        e3.set(0, tR * 3.2 + s.id * 0.9, 0);
        q.setFromEuler(e3);
        v3.set(x, y, z);
        s3.setScalar(sc);
        m4.compose(v3, q, s3);
        collectibles.setMatrixAt(n, m4);
        if (useGlow) {
          s3.setScalar(sc * 1.25);
          m4.compose(v3, quatId, s3);
          starGlow.setMatrixAt(n, m4);
        }
        n++;
      }
    }
    collectibles.count = n;
    collectibles.instanceMatrix.needsUpdate = true;
    starGlow.count = useGlow ? n : 0;
    starGlow.visible = useGlow && n > 0;
    starGlow.material.opacity = 0.55 * glow;
    if (useGlow) starGlow.instanceMatrix.needsUpdate = true;
    visible.stars = n;
  }

  function drawPowers(sim, distR, tR) {
    let n = 0;
    for (let ci = 0; ci < sim.chunkCount; ci++) {
      const ch = sim.chunk(ci);
      if (!ch.hasPower || n >= POWER_POOL) continue;
      const p = ch.power;
      if (p.z > distR + VIEW_AHEAD || p.z < distR - 4) continue;
      let sc = 1;
      if (p.taken) {
        const k = clamp01((tR - p.takenT) / 0.3);
        if (k >= 1) continue;
        sc = 1 + 1.2 * k;
      }
      const slot = Math.max(0, Math.min(3, p.slot));
      const { item, aura } = powerPool[n++];
      const bob = Math.sin(tR * 2.6 + p.id) * 0.14;
      item.material = powerMats[slot];
      aura.material = auraMats[slot];
      item.position.set(laneX(p.lane), POWER_Y + bob, zOf(p.z, distR));
      item.rotation.set(0, Math.sin(tR * 1.4 + p.id) * 0.55, 0);
      item.scale.setScalar(sc);
      aura.position.set(item.position.x, item.position.y, item.position.z - 0.1);
      aura.scale.setScalar((2.4 + 0.25 * Math.sin(tR * 4 + p.id)) * sc);
      powerMats[slot].opacity = p.taken ? 0.9 * (2.2 - sc) : 0.95;
      item.visible = true;
      aura.visible = true;
    }
    for (let i = n; i < POWER_POOL; i++) {
      powerPool[i].item.visible = false;
      powerPool[i].aura.visible = false;
    }
    visible.powers = n;
  }

  function drawHints(sim, distR) {
    for (let k = 0; k < hintMeshes.length; k++) hintMeshes[k].visible = false;
    for (let ci = 0; ci < sim.chunkCount; ci++) {
      const ch = sim.chunk(ci);
      for (let i = 0; i < ch.nHints; i++) {
        const h = ch.hints[i];
        const d = h.z - distR;
        if (d < 3 || d > 95) continue;
        const m = hintMeshes[h.id];
        if (!m) continue;
        // Sırayla belirir: 95 → 62 m arasında görünür olur; oyuncuya 12 m kala sönmeye başlar (kamerayı kapatmasın)
        const a = clamp01((95 - d) / 33) * clamp01((d - 3) / 9);
        m.material.opacity = a;
        m.position.set(0, 2.45, zOf(h.z, distR));
        m.rotation.set(-0.12, 0, 0);
        m.visible = a > 0.01;
      }
    }
  }

  function drawPlayer(sim, alpha, tR, dtR) {
    const p = sim.player;
    playerPos(pp, sim, alpha);
    const sliding = p.state === ST_SLIDE;
    // Kayma: dikeyde %50 basılma; zıplarken hafif uzama; şerit değişiminde yatma
    const slideK = sliding ? clamp01((tR - p.slideT0) / 0.08) * clamp01((p.slideUntil - tR) / 0.08) : 0;
    const sy = 1 - 0.5 * slideK;
    const sxz = 1 + 0.22 * slideK;
    const airK = p.state === ST_JUMP || p.state === ST_FALL ? 0.06 : 0;
    const lx = p.lxPrev + (p.lx - p.lxPrev) * alpha;
    const latV = dtR > 0 ? (lx - lean.v) / Math.max(1e-3, dtR) : 0;
    lean.v = lx;
    const tilt = Math.max(-0.4, Math.min(0.4, -latV * 0.055));
    playerGroup.position.set(pp.x, pp.y + R * sy, 0);
    body.scale.set(sxz - airK * 0.5, sy + airK, sxz - airK * 0.5);
    playerGroup.rotation.z += (tilt - playerGroup.rotation.z) * Math.min(1, dtR * 18);
    glyph.position.y = 0;
    glyph.scale.set(R * 1.55 * sxz, R * 1.55 * sy, 1);
    // Güç görselleri
    const shieldOn = sim.shieldOn;
    shieldBubble.visible = shieldOn && !crashed;
    if (shieldOn) {
      shieldBubble.rotation.y = tR * 0.9;
      shieldBubble.material.opacity = 0.45 + 0.15 * Math.sin(tR * 5);
      const rem = sim.remaining(SHIELD);
      if (rem < 2) shieldBubble.visible = Math.sin(tR * 22) > -0.2;
    }
    const magnet = sim.active(MAGNET);
    magnetRing.visible = magnet && !crashed;
    if (magnet) {
      const k = (tR * 1.6) % 1;
      magnetRing.scale.setScalar(0.8 + 0.5 * k);
      magnetRing.material.opacity = 0.85 * (1 - k);
    }
    const dbl = sim.active(DOUBLE);
    halo.material.color.set(dbl ? pal.gold : pal.mascot);
    halo.material.opacity = (dbl ? 0.95 : 0.7) + 0.08 * Math.sin(tR * 6);
    // Dokunulmazlık: yanıp sönme (turbo hariç)
    const blink = !sim.active(TURBO) && sim.invulnerable && sim.phase !== COMPLETE;
    playerGroup.visible = !crashed && (!blink || Math.sin(tR * 38) > -0.35);
    // Gölge
    const h = pp.y;
    shadow.position.set(pp.x, 0.02, 0);
    const ss = R * 2.8 * (1 / (1 + h * 0.45));
    shadow.scale.set(ss * sxz, 1, ss);
    shadow.material.opacity = crashed ? 0 : 0.85 / (1 + h * 0.8);
    // İz parçacıkları
    if (!crashed && dtR > 0) {
      trailAcc += dtR * (lowFx ? 26 : 55);
      while (trailAcc >= 1) {
        trailAcc -= 1;
        emit(pp.x + (next() - 0.5) * R * 0.9, pp.y + R * sy + (next() - 0.5) * R * 0.8 * sy, 0.35, (next() - 0.5) * 0.4, 0.6 + next() * 0.5, 0, 0.34, 0.5 + next() * 0.3, sim.active(TURBO) ? pal.power[TURBO] : pal.mascot, 0.9);
      }
    }
  }

  function drawBackground(tR, worldDz) {
    starField.rotation.y = tR * 0.004;
    for (let i = 0; i < planets.length; i++) planets[i].body.rotation.y = tR * (0.05 + i * 0.02);
    for (const s of silhouettes) {
      if (!s.visible) continue;
      const u = s.userData;
      u.z += worldDz * 0.05;
      if (u.z > -250) u.z -= 300;
      s.position.set(u.x, u.y, u.z);
    }
  }

  function drawCamera(sim, dtR, tR) {
    const target = (sim.player.lx - 1) * W * 0.55;
    camX += (target - camX) * Math.min(1, dtR * 7);
    const turboK = sim.turboK;
    const wantFov = attract ? 58 : cfg.fovBase + (cfg.fovTurbo - cfg.fovBase) * turboK;
    if (Math.abs(wantFov - fov) > 0.01) {
      fov += (wantFov - fov) * Math.min(1, dtR * 6);
      camera.fov = fov;
      camera.updateProjectionMatrix();
      updateFxScale();
    }
    shake = Math.max(shake * Math.exp(-dtR * 3.2), turboK * 0.045);
    shakeT += dtR;
    const sx = shake ? Math.sin(shakeT * 47) * shake : 0;
    const sy = shake ? Math.cos(shakeT * 39) * shake * 0.7 : 0;
    camera.position.set(camX + sx, camBase.y + sy, camBase.z);
    camera.lookAt(camX * 1.25 + sx * 0.5, camBase.lookY, camBase.lookZ);
    // Hız çizgileri
    streaks.visible = turboK > 0.02 && !attract;
    if (streaks.visible) {
      streaks.material.opacity = 0.55 * turboK;
      const sp = sim.speed * 1.6;
      for (let i = 0; i < STREAKS; i++) {
        let z = streakState[i * 3 + 2] + sp * dtR;
        if (z > 8) z -= 48;
        streakState[i * 3 + 2] = z;
        e3.set(Math.PI / 2, 0, 0);
        q.setFromEuler(e3);
        v3.set(camera.position.x + streakState[i * 3], streakState[i * 3 + 1], z);
        m4.compose(v3, q, one);
        streaks.setMatrixAt(i, m4);
      }
      streaks.instanceMatrix.needsUpdate = true;
    }
  }

  function gapSparks(sim, distR, dtR) {
    if (lowFx && next() < 0.5) return;
    gapSparkAcc += dtR * 14;
    if (gapSparkAcc < 1) return;
    gapSparkAcc -= 1;
    for (let ci = 0; ci < sim.chunkCount; ci++) {
      const ch = sim.chunk(ci);
      for (let i = 0; i < ch.nObs; i++) {
        const o = ch.obs[i];
        if (o.type !== GAP) continue;
        const d = o.z - distR;
        if (d < -4 || d > 70) continue;
        const edge = next() < 0.5 ? o.z : o.z + o.len;
        emit(laneX(o.lane) + (next() - 0.5) * W * 0.9, 0.05, zOf(edge, distR), (next() - 0.5) * 0.8, 1.2 + next() * 1.6, 0, 0.5, 0.45 + next() * 0.25, next() < 0.5 ? pal.gap : pal.white, 1);
      }
    }
  }

  const api = {
    scene,
    camera,
    /**
     * Kare: interpolasyonlu çizim. `frameDt` gerçek kare süresi (görsel animasyonlar; oyun mantığı değil).
     * @param {number} alpha
     * @param {any} sim
     * @param {number} [frameDt]
     */
    render(alpha, sim, frameDt = 0) {
      const t0 = globalThis.performance ? globalThis.performance.now() : 0;
      const step = 1 / 120;
      const tR = Math.max(0, sim.t - (1 - alpha) * step);
      const distR = sim.distPrev + (sim.dist - sim.distPrev) * alpha;
      const ts = sim.timeScale;
      const dtR = Math.min(0.1, Math.max(0, frameDt)) * ts;
      const worldDz = Number.isFinite(lastDistR) ? Math.max(0, distR - lastDistR) : 0;
      lastDistR = distR;
      glow += (glowTarget - glow) * Math.min(1, dtR * 2.5);
      roadUniforms.uDist.value = distR;
      roadUniforms.uTime.value = tR;
      roadUniforms.uGlow.value = glow;
      drawRoad(sim, distR);
      drawObstacles(sim, distR, tR);
      drawPlayer(sim, alpha, tR, dtR);
      drawStars(sim, distR, tR, pp);
      drawPowers(sim, distR, tR);
      drawHints(sim, distR);
      gapSparks(sim, distR, dtR);
      updateFx(dtR, worldDz);
      updateShards(dtR, worldDz);
      if (burstAge < 0.45) {
        burstAge += dtR;
        const k = clamp01(burstAge / 0.45);
        burst.visible = k < 1;
        burst.position.copy(playerGroup.position);
        burst.scale.setScalar(1 + 1.1 * k);
        burst.material.opacity = 0.85 * (1 - k);
      } else burst.visible = false;
      confetti.update(dtR);
      drawBackground(tR, worldDz);
      drawCamera(sim, dtR, tR);
      if (sky.uniforms.uStars.value > 0.001) sky.setTime(tR);
      renderer.render(scene, camera);
      const t1 = globalThis.performance ? globalThis.performance.now() : 0;
      renderMs = renderMs * 0.9 + (t1 - t0) * 0.1;
      lastFrameT = tR;
    },
    /**
     * Simülasyon olayı → efekt (parçalanma, kıvılcım, sarsıntı, kutlama). Olay nesnesi yeniden kullanılır.
     * @param {{ type: number, a: number, b: number, o: any }} e
     * @param {any} sim
     */
    onEvent(e, sim) {
      const distR = sim.dist;
      if (e.type === EV_STAR) {
        const s = e.o;
        const x = laneX(s.lane);
        const z = zOf(s.z, distR);
        const n = lowFx ? 3 : 6;
        for (let k = 0; k < n; k++) emit(e.b === BY_MAGNET ? laneX(sim.player.lx) : x, e.b === BY_MAGNET ? sim.player.y + R : s.y, e.b === BY_MAGNET ? 0 : z, (next() - 0.5) * 3, 1 + next() * 2.4, (next() - 0.5) * 2, 0.4, 0.42, k % 2 ? pal.gold : pal.white, 1);
      } else if (e.type === EV_POWER) {
        const p = e.o;
        const color = pal.power[Math.max(0, Math.min(3, p.slot))];
        for (let k = 0; k < (lowFx ? 10 : 22); k++) {
          const a = next() * Math.PI * 2;
          emit(laneX(p.lane), POWER_Y, zOf(p.z, distR), Math.cos(a) * 4, Math.sin(a) * 3 + 1.5, (next() - 0.5) * 2, 0.6, 0.7, k % 3 ? color : pal.white, 1);
        }
      } else if (e.type === EV_SMASH) {
        const o = e.o;
        const d = OBSTACLE[o.type];
        const color = o.type === LOW ? pal.low : o.type === BEAM ? pal.beam : o.type === WALL ? pal.wall : pal.mover;
        spawnShards(laneX(o.type === MOVER ? moverX(o, sim.t) : o.lane), (d.y0 + d.y1) / 2, zOf(o.z + o.len / 2, distR), color, o.type === WALL ? 16 : 11, 5, 4);
        shake = Math.max(shake, 0.12);
      } else if (e.type === EV_SHIELD) {
        const o = e.o;
        if (o && o.type !== GAP) {
          const d = OBSTACLE[o.type];
          const color = o.type === LOW ? pal.low : o.type === BEAM ? pal.beam : o.type === WALL ? pal.wall : pal.mover;
          spawnShards(laneX(o.type === MOVER ? moverX(o, sim.t) : o.lane), (d.y0 + d.y1) / 2, zOf(o.z + o.len / 2, distR), color, 12, 5, 4);
        }
        spawnShards(laneX(sim.player.lx), sim.player.y + R, 0.2, pal.power[SHIELD], 10, 4, 3);
        burstAge = 0;
        shake = Math.max(shake, 0.2);
      } else if (e.type === EV_CRASH) {
        crashed = true;
        crashAt = sim.t;
        const fall = e.a === GAP;
        spawnShards(laneX(sim.player.lx), sim.player.y + R, 0, pal.mascot, attract ? 14 : 30, fall ? 2.5 : 6, fall ? -1 : 5);
        spawnShards(laneX(sim.player.lx), sim.player.y + R, 0, pal.white, attract ? 4 : 8, 5, 4);
        shake = Math.max(shake, attract ? 0.15 : 0.38);
      } else if (e.type === EV_COMPLETE) {
        celebrate = true;
        confetti.burst(laneX(sim.player.lx), 2.2, -5.5, { spread: 5, up: 6 });
      } else if (e.type === EV_LAND) {
        if (!lowFx) for (let k = 0; k < 5; k++) emit(laneX(sim.player.lx) + (next() - 0.5) * 0.8, 0.05, 0.2, (next() - 0.5) * 2.2, 0.6 + next(), 0, 0.3, 0.35, pal.acc1, 0.8);
      } else if (e.type === EV_JUMP) {
        if (!lowFx) for (let k = 0; k < 4; k++) emit(laneX(sim.player.lx) + (next() - 0.5) * 0.6, 0.05, 0.2, (next() - 0.5) * 1.6, 0.4 + next() * 0.6, 0, 0.25, 0.3, pal.acc1, 0.7);
      }
    },
    /** Maskot glifi (K-70 `loadMascotImage`, `orb: false`): kürenin önünde kameraya bakan sprite. */
    setMascotImage(img) {
      if (!img) return;
      const t = new THREE.Texture(img);
      t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      if (glyph.material.map) glyph.material.map.dispose();
      glyph.material.map = t;
      glyph.material.needsUpdate = true;
      glyph.visible = true;
    },
    /** Ürün görselleri (config sırası = güç yuvası): güç öğeleri ve uzak siluetler. */
    setProductImages(images) {
      for (let i = 0; i < 4; i++) {
        const img = images[i];
        if (!img) continue;
        const t = new THREE.Texture(img);
        t.colorSpace = THREE.SRGBColorSpace;
        t.needsUpdate = true;
        if (powerMats[i].map) powerMats[i].map.dispose();
        powerMats[i].map = t;
        powerMats[i].color.set('#ffffff');
        powerMats[i].needsUpdate = true;
        const s = silhouettes[i];
        if (s && !attract) {
          s.material.map = t;
          s.material.needsUpdate = true;
          s.scale.setScalar(s.userData.size);
          s.visible = !lowFx;
        }
      }
      powerImages = true;
    },
    /** Tuval boyutu değişince yıldız ızgarası ve parçacık ölçeği. */
    resize(h) {
      heightPx = h || heightPx;
      sky.setSize(aspect, heightPx);
      updateFxScale();
    },
    /** Parıltı katmanı (bloom karşılığı, K-86): açıkken hale dörtgenleri yumuşakça belirir. */
    setGlow(on) {
      glowTarget = on && !opts.perfMode ? 1 : 0;
    },
    /** Otomatik performans koruması: parçacıklar yarıya, uzak siluetler kapanır. */
    degrade() {
      lowFx = true;
      particleBudget = Math.max(0.25, particleBudget / 2);
      for (const s of silhouettes) s.visible = false;
      confetti.setBudget(Math.ceil(confetti.budget / 2));
    },
    /** Önizleme yeniden başlarken efektler sıfırlanır (paylaşılan kaynaklar kalır). */
    reset() {
      crashed = false;
      celebrate = false;
      shake = 0;
      burstAge = 9;
      lastDistR = NaN;
      fxLife.fill(0);
      fxAlpha.fill(0);
      for (let i = 0; i < SHARD_CAP; i++) SH[i * 10 + 8] = 0;
      shards.count = 0;
      confetti.stop();
      playerGroup.visible = true;
    },
    /** Dünya noktası (şerit, y, parça z) → kapsayıcıda CSS pikseli (HUD açılır yazıları). `out` yeniden kullanılır. */
    project(lane, y, trackZ, distR, out) {
      if (!opts.stage) {
        out.x = 0;
        out.y = 0;
        return out;
      }
      v3.set(laneX(lane), y, zOf(trackZ, distR));
      return projectToCss(camera, opts.stage, v3, out);
    },
    /** Hata ayıklama / e2e için özet (kare başına çağrılmaz). */
    stats() {
      const info = renderer?.info;
      return {
        drawCalls: info?.render?.calls ?? -1,
        triangles: info?.render?.triangles ?? -1,
        memory: memorySnapshot(renderer),
        renderMs: Math.round(renderMs * 100) / 100,
        road: visible.road,
        obstacles: visible.obstacles,
        stars: visible.stars,
        powers: visible.powers,
        particles: fxLive,
        shards: shardsLive,
        confetti: confetti.active,
        fov: Math.round(camera.fov * 10) / 10,
        glow: Math.round(glow * 100) / 100,
        lowFx,
        crashed,
        celebrate,
        mascot: glyph.visible,
        productImages: powerImages,
        streaks: streaks.visible,
        shield: shieldBubble.visible,
        magnet: magnetRing.visible,
        crashAt,
        lastFrameT,
      };
    },
    /** Tüm sahne kaynaklarını bırakır (renderer'ı değil). */
    dispose() {
      // three'nin MeshStandardMaterial için paylaştığı modül düzeyindeki DFG LUT dokusu sahneye ait değil ama bu
      // renderer'a yüklendi: bırakılmazsa `renderer.info.memory`'de 1 doku kalır ve dokunun dispose dinleyicisi kapanan
      // renderer'ı bellekte tutar (her oyun / önizleme bir tane). dispose() yalnız GPU kopyalarını bırakır; başka bir
      // renderer kullanıyorsa bir sonraki karede yeniden yükler.
      const lut = renderer?.properties?.get?.(body.material)?.uniforms?.dfgLUT?.value;
      disposeObject3D(scene);
      scene.clear();
      for (const k of Object.keys(tex)) tex[k].dispose();
      for (const m of powerMats) m.map?.dispose();
      glyph.material.map?.dispose();
      if (lut && lut.isTexture) lut.dispose();
    },
  };
  updateFxScale();
  return api;
}
