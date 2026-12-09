/**
 * Gofret Kulesi — katman (dikdörtgen levha) geometrisi: düz diziler, three'siz ve DOM'suz.
 * Tek katman = 24 köşe / 36 indis (6 yüz). UV'ler doku atlasında katman türünün sütununa ve DÜNYA ölçüsüne göre
 * hesaplanır (1 dünya birimi = 1 karo): dar katmanda desen sıkışmaz, kesilen parçada desen sürekli kalır.
 * Aynı yazıcı 10 katlık blokları tek geometride birleştirmek için de kullanılır (tek draw call; spec 04 §8).
 */

export const SLAB_VERTS = 24;
export const SLAB_INDICES = 36;

/** Yüz kodları (three BoxGeometry sırasıyla aynı). */
export const FACE_PX = 0;
export const FACE_NX = 1;
export const FACE_PY = 2;
export const FACE_NY = 3;
export const FACE_PZ = 4;
export const FACE_NZ = 5;

/**
 * @typedef {object} SlabDesc
 * @property {number} x0  @property {number} x1
 * @property {number} y0  @property {number} y1
 * @property {number} z0  @property {number} z1
 * @property {number} ax  UV çapası (x): desen `x − ax` ∈ [0, 1] aralığından örneklenir
 * @property {number} az  UV çapası (z)
 * @property {number} col atlas sütunu (katman türü)
 * @property {number} inner kesik yüz (açık renkli iç doku) — yüz kodu ya da −1
 */

/**
 * @typedef {object} AtlasLayout
 * @property {number} tile   1 dünya birimi kaç piksel
 * @property {number} g      sütun/bölge arası taşma payı (desen payın içine devam eder; filtreleme sızıntısı olmaz)
 * @property {number} band   yan yüz bandı yüksekliği (piksel)
 * @property {number} pitch  sütun genişliği (pay dahil)
 * @property {number} width  @property {number} height
 * @property {number} topY   üst yüz karosunun başladığı satır
 * @property {number} sideY  yan yüz bandı
 * @property {number} innerY kesik yüz bandı
 * @property {number} columns
 */

/**
 * Atlas yerleşimi: her katman türü bir sütun; sütunda üstte üst yüz karosu (1 × 1 birim), altında yan yüz bandı ve kesik
 * yüz bandı. Doku `flipY = false` ile yüklenir: v = 0 üst satır.
 * @param {number} [tile=256]
 * @param {number} [columns=4]
 * @returns {AtlasLayout}
 */
export function atlasLayout(tile = 256, columns = 4) {
  const g = Math.max(4, Math.round(tile / 16));
  const band = Math.ceil(tile * 0.125);
  const pitch = tile + 2 * g;
  const topY = g;
  const sideY = topY + tile + 2 * g;
  const innerY = sideY + band + 2 * g;
  return { tile, g, band, pitch, width: columns * pitch, height: innerY + band + g, topY, sideY, innerY, columns };
}

// Yüz tanımları: P0 köşesi (her eksen için 0 → min, 1 → max) + A ve B kenar yönleri (eksen, işaret). A × B dışarıyı gösterir.
// Köşeler: P0, P0 + A, P0 + A + B, P0 + B; üçgenler (0, 1, 2) ve (0, 2, 3).
const FACES = [
  { n: [1, 0, 0], p0: [1, 0, 1], a: [2, -1], b: [1, 1] }, // +X
  { n: [-1, 0, 0], p0: [0, 0, 0], a: [2, 1], b: [1, 1] }, // −X
  { n: [0, 1, 0], p0: [0, 1, 1], a: [0, 1], b: [2, -1] }, // +Y
  { n: [0, -1, 0], p0: [0, 0, 0], a: [0, 1], b: [2, 1] }, // −Y
  { n: [0, 0, 1], p0: [0, 0, 1], a: [0, 1], b: [1, 1] }, // +Z
  { n: [0, 0, -1], p0: [1, 0, 0], a: [0, -1], b: [1, 1] }, // −Z
];

const corner = [0, 0, 0];

/**
 * Bir levhayı dizilere yazar (köşe ofseti `v`, köşe cinsinden). Dönüş: sonraki köşe ofseti.
 * @param {Float32Array} pos  @param {Float32Array} nrm  @param {Float32Array} uv
 * @param {number} v
 * @param {SlabDesc} s
 * @param {AtlasLayout} L
 */
export function writeSlab(pos, nrm, uv, v, s, L) {
  const lo = [s.x0, s.y0, s.z0];
  const hi = [s.x1, s.y1, s.z1];
  const u0 = s.col * L.pitch + L.g;
  const W = L.width;
  const H = L.height;
  const dy = s.y1 - s.y0 || 1;
  for (let f = 0; f < 6; f++) {
    const face = FACES[f];
    const band = f === s.inner ? L.innerY : L.sideY;
    for (let k = 0; k < 4; k++) {
      // P0 + (k ∈ {1,2} ? A) + (k ∈ {2,3} ? B)
      for (let ax = 0; ax < 3; ax++) corner[ax] = face.p0[ax] ? hi[ax] : lo[ax];
      if (k === 1 || k === 2) corner[face.a[0]] = face.a[1] > 0 ? hi[face.a[0]] : lo[face.a[0]];
      if (k === 2 || k === 3) corner[face.b[0]] = face.b[1] > 0 ? hi[face.b[0]] : lo[face.b[0]];
      const i3 = (v + k) * 3;
      pos[i3] = corner[0];
      pos[i3 + 1] = corner[1];
      pos[i3 + 2] = corner[2];
      nrm[i3] = face.n[0];
      nrm[i3 + 1] = face.n[1];
      nrm[i3 + 2] = face.n[2];
      let px;
      let py;
      if (f === FACE_PY || f === FACE_NY) {
        px = u0 + (corner[0] - s.ax) * L.tile;
        py = L.topY + (corner[2] - s.az) * L.tile;
      } else {
        const along = f === FACE_PX || f === FACE_NX ? corner[2] - s.az : corner[0] - s.ax;
        px = u0 + along * L.tile;
        py = band + ((s.y1 - corner[1]) / dy) * L.band;
      }
      const i2 = (v + k) * 2;
      uv[i2] = px / W;
      uv[i2 + 1] = py / H;
    }
    v += 4;
  }
  return v;
}

/** `n` levhalık indis dizisini (Uint16, `n` ≤ 2730) ya da Uint32 doldurur. */
export function slabIndices(n) {
  const count = n * SLAB_INDICES;
  const out = n * SLAB_VERTS > 65535 ? new Uint32Array(count) : new Uint16Array(count);
  let i = 0;
  for (let s = 0; s < n; s++) {
    for (let f = 0; f < 6; f++) {
      const a = s * SLAB_VERTS + f * 4;
      out[i++] = a;
      out[i++] = a + 1;
      out[i++] = a + 2;
      out[i++] = a;
      out[i++] = a + 2;
      out[i++] = a + 3;
    }
  }
  return out;
}

/**
 * Merkez + boyuttan levha tanımı (dünya ya da yerel koordinat). `ax/az` çapası verilmezse levha karonun ortasına oturur.
 * @returns {SlabDesc}
 */
export function slabDesc(cx, y0, cz, sx, sy, sz, col, ax = cx - 0.5, az = cz - 0.5, inner = -1, out = {}) {
  out.x0 = cx - sx / 2;
  out.x1 = cx + sx / 2;
  out.y0 = y0;
  out.y1 = y0 + sy;
  out.z0 = cz - sz / 2;
  out.z1 = cz + sz / 2;
  out.ax = ax;
  out.az = az;
  out.col = col;
  out.inner = inner;
  return out;
}
