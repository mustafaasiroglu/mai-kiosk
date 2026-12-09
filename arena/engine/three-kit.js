/**
 * Yeniden kullanılabilir küçük Three.js yardımcıları (Gofret Kulesi'nde yazıldı, PT-05 ile motora taşındı; tüm Three
 * oyunları kullanır). Hepsi `THREE` ad alanını parametre alır (vendor kopyası, tembel yüklenir);
 * modülün import anında yan etkisi yoktur. Kare başına nesne/dizi ayırmazlar.
 *
 * - `createCanvasTexture`  : Canvas 2D ile bir kez çizilen doku (sRGB, isteğe bağlı anizotropi).
 * - `createGradientSky`    : ekranı kaplayan 3 duraklı gradyan gök + prosedürel yıldızlar (tek draw call, kameradan bağımsız).
 * - `createConfetti`       : InstancedMesh konfeti patlaması (tek draw call, havuzsuz sabit kapasite).
 * - `projectToCss`         : dünya noktası → sahne kapsayıcısında CSS pikseli (HUD açılır yazıları için).
 * - `memorySnapshot`       : `renderer.info.memory` + program sayısı (20 kez oyna-çık denetimi).
 */

/**
 * @param {any} THREE
 * @param {Document} doc
 * @param {number} width
 * @param {number} height
 * @param {(ctx: CanvasRenderingContext2D, w: number, h: number) => void} draw
 * @param {{ flipY?: boolean, anisotropy?: number, mipmaps?: boolean }} [opts]
 */
export function createCanvasTexture(THREE, doc, width, height, draw, opts = {}) {
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (opts.flipY !== undefined) tex.flipY = opts.flipY;
  if (opts.anisotropy > 1) tex.anisotropy = opts.anisotropy;
  if (opts.mipmaps === false) {
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
  }
  tex.needsUpdate = true;
  return tex;
}

const SKY_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uBottom;
uniform vec3 uMid;
uniform vec3 uTop;
uniform float uStars;
uniform float uTime;
uniform float uAspect;
uniform float uDensity;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
void main() {
  float y = vUv.y;
  vec3 col = y < 0.5 ? mix(uBottom, uMid, smoothstep(0.0, 0.5, y)) : mix(uMid, uTop, smoothstep(0.5, 1.0, y));
  if (uStars > 0.001) {
    vec2 g = vec2(vUv.x * uAspect, vUv.y) * uDensity;
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float h = hash(id);
    vec2 o = vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5;
    float d = length(f - o * 0.6);
    float tw = 0.6 + 0.4 * sin(uTime * (1.3 + h * 2.2) + h * 40.0);
    float s = step(0.93, h) * (1.0 - smoothstep(0.0, 0.11, d)) * tw;
    col += vec3(s) * uStars * smoothstep(0.08, 0.55, y);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

/**
 * Ekranı kaplayan gradyan gök (kırpma uzayında tam ekran dörtgen; kamera zoom'undan bağımsız, önce çizilir).
 * Renkler `THREE.Color` (doğrusal) olarak karıştırılır; çıkışta sRGB'ye çevrilir.
 * @param {any} THREE
 * @param {{ aspect?: number, density?: number }} [opts]
 */
export function createGradientSky(THREE, opts = {}) {
  const uniforms = {
    uBottom: { value: new THREE.Color('#000000') },
    uMid: { value: new THREE.Color('#000000') },
    uTop: { value: new THREE.Color('#000000') },
    uStars: { value: 0 },
    uTime: { value: 0 },
    uAspect: { value: opts.aspect || 16 / 9 },
    uDensity: { value: opts.density || 60 },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, depthTest: false, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.matrixAutoUpdate = false;
  return {
    mesh,
    uniforms,
    /** @param {any} bottom @param {any} mid @param {any} top THREE.Color ya da '#hex' */
    setColors(bottom, mid, top) {
      uniforms.uBottom.value.set(bottom);
      uniforms.uMid.value.set(mid);
      uniforms.uTop.value.set(top);
    },
    setStars(k) {
      uniforms.uStars.value = k;
    },
    setTime(t) {
      uniforms.uTime.value = t;
    },
    /** Tuvalin CSS yüksekliğine göre yıldız ızgarası (~18 px hücre). */
    setSize(aspect, heightPx) {
      uniforms.uAspect.value = aspect;
      uniforms.uDensity.value = Math.max(10, Math.min(80, (heightPx || 1080) / 18));
    },
  };
}

/**
 * InstancedMesh konfeti: `burst()` tüm parçacıkları bir noktadan saçar; `update(dt)` yerçekimi + dönüş + sönüm (ölçek).
 * Sabit kapasite, kare başına ayırma yok; `setBudget(n)` performans korumasında parçacık sayısını düşürür.
 * @param {any} THREE
 * @param {{ count?: number, colors?: string[], next?: () => number, gravity?: number, life?: number, size?: number }} [opts]
 */
export function createConfetti(THREE, opts = {}) {
  const capacity = Math.max(1, opts.count || 72);
  const next = typeof opts.next === 'function' ? opts.next : Math.random;
  const gravity = opts.gravity ?? 5.5;
  const life = opts.life ?? 1.9;
  const size = opts.size ?? 0.07;
  const colors = opts.colors && opts.colors.length ? opts.colors : ['#ffffff'];
  const geometry = new THREE.PlaneGeometry(1, 1.6);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const color = new THREE.Color();
  for (let i = 0; i < capacity; i++) {
    color.set(colors[i % colors.length]);
    mesh.setColorAt(i, color);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  // px py pz vx vy vz rx ry rz wx wy wz
  const S = new Float32Array(capacity * 12);
  const dummy = new THREE.Object3D();
  let budget = capacity;
  let active = 0;
  let age = 0;

  function writeMatrices(scale) {
    for (let i = 0; i < active; i++) {
      const o = i * 12;
      dummy.position.set(S[o], S[o + 1], S[o + 2]);
      dummy.rotation.set(S[o + 6], S[o + 7], S[o + 8]);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    mesh,
    /** (x, y, z) dünya noktasından patlama. */
    burst(x, y, z, { spread = 1.3, up = 3.4 } = {}) {
      active = budget;
      age = 0;
      for (let i = 0; i < active; i++) {
        const o = i * 12;
        const a = next() * Math.PI * 2;
        const r = (0.35 + next() * 0.65) * spread;
        S[o] = x;
        S[o + 1] = y;
        S[o + 2] = z;
        S[o + 3] = Math.cos(a) * r;
        S[o + 4] = up * (0.55 + next() * 0.6);
        S[o + 5] = Math.sin(a) * r;
        S[o + 6] = next() * 6.28;
        S[o + 7] = next() * 6.28;
        S[o + 8] = next() * 6.28;
        S[o + 9] = (next() - 0.5) * 14;
        S[o + 10] = (next() - 0.5) * 14;
        S[o + 11] = (next() - 0.5) * 14;
      }
      // Matrisler hemen yazılır: patlamadan sonraki ilk karede sabit adım olmasa da parçacıklar doğru yerde
      writeMatrices(size);
      mesh.count = active;
      mesh.visible = active > 0;
    },
    update(dt) {
      if (!active) return;
      age += dt;
      if (age >= life) {
        active = 0;
        mesh.count = 0;
        mesh.visible = false;
        return;
      }
      const fade = age > life - 0.45 ? Math.max(0, (life - age) / 0.45) : 1;
      for (let i = 0; i < active; i++) {
        const o = i * 12;
        S[o + 4] -= gravity * dt;
        S[o + 3] *= 0.985;
        S[o + 5] *= 0.985;
        S[o] += S[o + 3] * dt;
        S[o + 1] += S[o + 4] * dt;
        S[o + 2] += S[o + 5] * dt;
        S[o + 6] += S[o + 9] * dt;
        S[o + 7] += S[o + 10] * dt;
        S[o + 8] += S[o + 11] * dt;
      }
      writeMatrices(size * fade);
    },
    setBudget(n) {
      budget = Math.max(0, Math.min(capacity, Math.floor(n)));
    },
    stop() {
      active = 0;
      mesh.count = 0;
      mesh.visible = false;
    },
    get active() {
      return active;
    },
    get budget() {
      return budget;
    },
  };
}

/**
 * Dünya noktasını (x, y, z) sahne kapsayıcısında CSS pikseline çevirir (letterbox ofseti dahil). `out` yeniden kullanılır.
 * @param {any} camera
 * @param {{ canvas: HTMLCanvasElement, width: number, height: number }} stage
 * @param {any} v   yeniden kullanılan THREE.Vector3
 * @param {{ x: number, y: number }} out
 */
export function projectToCss(camera, stage, v, out) {
  v.project(camera);
  const left = parseFloat(stage.canvas.style.left) || 0;
  const top = parseFloat(stage.canvas.style.top) || 0;
  out.x = left + ((v.x + 1) / 2) * stage.width;
  out.y = top + ((1 - v.y) / 2) * stage.height;
  return out;
}

/** `renderer.info.memory` anlık görüntüsü (geometri / doku / program sayısı). */
export function memorySnapshot(renderer) {
  const info = renderer && renderer.info;
  return {
    geometries: info?.memory?.geometries ?? -1,
    textures: info?.memory?.textures ?? -1,
    programs: Array.isArray(info?.programs) ? info.programs.length : -1,
  };
}
