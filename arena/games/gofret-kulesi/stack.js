/**
 * Gofret Kulesi — DOM'suz, belirlenimli kule çekirdeği (spec 04 §1, §2, §4). Rastgelelik YOK: aynı dokunuş zamanları
 * her zaman aynı kuleyi verir (rekabet adil). Görsel katman (`scene.js`) ve oturum (`session.js`) bunu kullanır.
 *
 * - Kayan katmanın konumu zamanın analitik fonksiyonudur (üçgen dalga), kareden kareye birikimli hata yoktur:
 *   `kayma(t) = side · (R − |((t·s) mod 4R) − 2R|)`, R = 1,4 → değer aralığı −1,4…+1,4, t=0'da −1,4·side.
 *   Kayma, tepe katmanının merkezine göredir (K-71): mükemmel an her geçişte simetrik ve giriş noktası hep 1,4 uzakta.
 * - Dokunuş `tap(t)` ile OYUN SAATİNDE işlenir (dokunuşun gerçek anı, `loop.simTimeAt(event.timeStamp)`).
 * - Eksenler sırayla X, Z; başlangıç tarafı her yeni katmanda değişir (ilk katman X ekseninde, side = +1).
 * - Örtüşme ≤ 0 → katman tamamen düşer, oyun biter. |kayma| ≤ tolerans → MÜKEMMEL (kesim yok, tam üstüne oturur);
 *   art arda 3. ve sonraki mükemmellerde katman hareket ekseninde +0,04 büyür (en fazla 1,0).
 * - Önceki kabul edilen dokunuştan sonraki 120 ms yok sayılır; yeni katman 150 ms sonra doğar (o arada dokunuş yok sayılır).
 * - `tap()` her çağrıda AYNI sonuç nesnesini doldurur (kare başına / dokunuş başına ayırma yok): saklamayın, kopyalayın.
 */
import { DEFAULTS } from './defaults.js';

export const AXIS_X = 0;
export const AXIS_Z = 1;
/** Kayan nokta payı: tolerans sınırında yuvarlama hatası sonucu değiştirmesin. */
const EPS = 1e-9;

/** spec 04 §2: s(n) = min(1,15 + 0,035 · n, 2,6). `n` = yerleştirilmiş kat. */
export function speedFor(floors, cfg = DEFAULTS) {
  return Math.min(cfg.speedBase + cfg.speedPerFloor * Math.max(0, floors), cfg.speedMax);
}

/**
 * Üçgen dalga (spec 04 §1): katmanın doğduğu andan `t` sn sonra tepe merkezine göre kayması.
 * @param {number} t sn (≥ 0)
 * @param {number} speed birim/sn
 * @param {number} side +1 | −1 (t=0'da −range·side)
 * @param {number} range 1,4
 */
export function slideOffset(t, speed, side, range) {
  const period = 4 * range;
  let ph = (t * speed) % period;
  if (ph < 0) ph += period;
  return side * (range - Math.abs(ph - 2 * range));
}

/**
 * Ters fonksiyon: `pass`. geçişte kaymanın `offset` olduğu an (doğumdan itibaren sn). Çift geçiş −range·side → +range·side,
 * tek geçiş geri dönüş. Bot (lobi önizlemesi), testler ve e2e zamanlaması için.
 */
export function timeForOffset(offset, speed, side, range, pass = 0) {
  const k = Math.max(0, Math.floor(pass));
  const base = 4 * range * Math.floor(k / 2);
  const ph = k % 2 === 0 ? base + range + offset * side : base + 3 * range - offset * side;
  return ph / speed;
}

/** Katman türü (görsel): her 10. kat Yıldız Katı (altın), diğerleri gofret / krema / çikolata dönüşümlü. */
export const TYPE_WAFER = 0;
export const TYPE_CREAM = 1;
export const TYPE_CHOCOLATE = 2;
export const TYPE_GOLD = 3;
export function layerType(index, cfg = DEFAULTS) {
  if (index > 0 && index % cfg.milestoneEvery === 0) return TYPE_GOLD;
  return index % 3;
}

/**
 * @typedef {object} TapResult  (yeniden kullanılan nesne)
 * @property {'ignored'|'perfect'|'cut'|'miss'} kind
 * @property {''|'idle'|'over'|'debounce'|'early'} reason  yok sayılma nedeni
 * @property {number} t           dokunuşun oyun saati (sn)
 * @property {number} offset      tepe merkezine göre kayma (hareket ekseninde)
 * @property {number} overlap     örtüşme uzunluğu (≤ 0 → ıskalama)
 * @property {number} axis        AXIS_X | AXIS_Z
 * @property {number} side        +1 | −1
 * @property {number} speed       katmanın hızı
 * @property {number} index       katmanın kule içindeki sırası (taban 0; ilk yerleştirilen kat 1)
 * @property {number} floors      dokunuştan sonraki kat sayısı
 * @property {number} mx          kayan katmanın dokunuş anındaki merkezi (x)
 * @property {number} mz          (z)
 * @property {number} msx         kayan katmanın boyutu (x)
 * @property {number} msz         (z)
 * @property {number} cx          yeni tepe katmanı merkezi (x) — perfect / cut
 * @property {number} cz
 * @property {number} sx          yeni tepe boyutu (büyüme sonrası)
 * @property {number} sz
 * @property {boolean} regrew     katman büyüdü mü
 * @property {number} grownFrom   büyümeden önceki boyut (hareket ekseninde)
 * @property {number} px          düşen parça merkezi (cut: taşan kısım; miss: katmanın tamamı)
 * @property {number} pz
 * @property {number} psx
 * @property {number} psz
 * @property {number} pdir        parçanın taştığı yön (+1 | −1, hareket ekseninde)
 * @property {number} streak      mükemmel serisi (dokunuştan sonra)
 * @property {number} perfects
 * @property {number} longestStreak
 * @property {number} regrows
 * @property {boolean} milestone  kat sayısı 10'un katı oldu
 * @property {boolean} speedUp    kilometre taşında hız gerçekten arttı (HIZLANIYOR duyurusu, K-74)
 * @property {number} nextAt      sıradaki katmanın doğum anı (oyun bitti ise NaN)
 */

/**
 * @param {Partial<typeof DEFAULTS>} [config]
 */
export function createStack(config) {
  const cfg = { ...DEFAULTS, ...(config || {}) };
  const R = cfg.slideRange;
  const tol = cfg.perfectTolerance;
  const debounce = cfg.debounceMs / 1000;
  const spawnDelay = cfg.spawnDelayMs / 1000;

  // Tepe (yerleşmiş) katman: taban katmanı (0) 1,0 × 1,0, merkezde
  let topCx = 0;
  let topCz = 0;
  let topSx = cfg.layerSize;
  let topSz = cfg.layerSize;
  let floors = 0;
  let perfects = 0;
  let streak = 0;
  let longestStreak = 0;
  let regrows = 0;
  let over = false;
  let begun = false;
  let lastTapAt = -Infinity;
  // Kayan katman
  let active = false;
  let axis = AXIS_X;
  let side = 1;
  let speed = speedFor(0, cfg);
  let bornAt = 0;

  /** @type {TapResult} */
  const r = {
    kind: 'ignored', reason: '', t: 0, offset: 0, overlap: 0, axis: 0, side: 1, speed: 0, index: 0, floors: 0,
    mx: 0, mz: 0, msx: 0, msz: 0, cx: 0, cz: 0, sx: 0, sz: 0, regrew: false, grownFrom: 0,
    px: 0, pz: 0, psx: 0, psz: 0, pdir: 1, streak: 0, perfects: 0, longestStreak: 0, regrows: 0,
    milestone: false, speedUp: false, nextAt: NaN,
  };

  function spawn(t, nextAxis, nextSide) {
    axis = nextAxis;
    side = nextSide;
    speed = speedFor(floors, cfg);
    bornAt = t;
    active = true;
  }

  function ignore(t, reason) {
    r.kind = 'ignored';
    r.reason = reason;
    r.t = t;
    return r;
  }

  function offsetAt(t) {
    if (!active || t < bornAt) return NaN;
    return slideOffset(t - bornAt, speed, side, R);
  }

  return {
    cfg,
    /** İlk kayan katman `t0` anında doğar (X ekseni, side = +1). */
    begin(t0 = 0) {
      if (begun) return;
      begun = true;
      spawn(t0, AXIS_X, 1);
    },
    /** Kayan katmanın `t` anındaki kayması (yoksa ya da henüz doğmadıysa NaN). */
    offsetAt,
    /**
     * Dokunuşu oyun saatinde işler. Dönen nesne yeniden kullanılır.
     * @param {number} t
     * @returns {TapResult}
     */
    tap(t) {
      if (!begun) return ignore(t, 'idle');
      if (over) return ignore(t, 'over');
      if (t - lastTapAt < debounce - EPS) return ignore(t, 'debounce');
      if (!active || t < bornAt) return ignore(t, 'early');

      const d = slideOffset(t - bornAt, speed, side, R);
      const onX = axis === AXIS_X;
      const size = onX ? topSx : topSz;
      const overlap = size - Math.abs(d);
      lastTapAt = t;

      r.reason = '';
      r.t = t;
      r.offset = d;
      r.overlap = overlap;
      r.axis = axis;
      r.side = side;
      r.speed = speed;
      r.index = floors + 1;
      r.mx = onX ? topCx + d : topCx;
      r.mz = onX ? topCz : topCz + d;
      r.msx = topSx;
      r.msz = topSz;
      r.regrew = false;
      r.grownFrom = size;
      r.milestone = false;
      r.speedUp = false;
      r.pdir = d >= 0 ? 1 : -1;

      if (overlap <= EPS) {
        // Iskalama: katmanın tamamı düşer, oyun biter
        over = true;
        active = false;
        streak = 0;
        r.kind = 'miss';
        r.px = r.mx;
        r.pz = r.mz;
        r.psx = topSx;
        r.psz = topSz;
        r.cx = topCx;
        r.cz = topCz;
        r.sx = topSx;
        r.sz = topSz;
        r.floors = floors;
        r.streak = 0;
        r.perfects = perfects;
        r.longestStreak = longestStreak;
        r.regrows = regrows;
        r.nextAt = NaN;
        return r;
      }

      if (Math.abs(d) <= tol + EPS) {
        // MÜKEMMEL: tam üstüne oturur (kesim yok)
        perfects++;
        streak++;
        if (streak > longestStreak) longestStreak = streak;
        r.kind = 'perfect';
        if (streak >= cfg.regrowFromStreak && size < cfg.maxSize - EPS) {
          const grown = Math.min(cfg.maxSize, size + cfg.regrowAmount);
          if (onX) topSx = grown;
          else topSz = grown;
          regrows++;
          r.regrew = true;
        }
        r.psx = 0;
        r.psz = 0;
        r.px = r.mx;
        r.pz = r.mz;
      } else {
        // Kesme: örtüşen kısım kalır, taşan kısım düşer
        streak = 0;
        r.kind = 'cut';
        const center = (onX ? topCx : topCz) + d / 2;
        const pieceCenter = center + r.pdir * (size / 2);
        if (onX) {
          topSx = overlap;
          topCx = center;
          r.px = pieceCenter;
          r.pz = topCz;
          r.psx = Math.abs(d);
          r.psz = topSz;
        } else {
          topSz = overlap;
          topCz = center;
          r.px = topCx;
          r.pz = pieceCenter;
          r.psx = topSx;
          r.psz = Math.abs(d);
        }
      }

      floors++;
      const every = cfg.milestoneEvery;
      r.milestone = every > 0 && floors % every === 0;
      r.speedUp = r.milestone && speedFor(floors, cfg) > speedFor(floors - every, cfg) + EPS;
      r.floors = floors;
      r.cx = topCx;
      r.cz = topCz;
      r.sx = topSx;
      r.sz = topSz;
      r.streak = streak;
      r.perfects = perfects;
      r.longestStreak = longestStreak;
      r.regrows = regrows;
      spawn(t + spawnDelay, axis === AXIS_X ? AXIS_Z : AXIS_X, -side);
      r.nextAt = bornAt;
      return r;
    },
    /** Sonraki mükemmel an (oyun saati, ≥ `t`); katman yoksa NaN. E2e zamanlaması ve önizleme botu için. */
    nextPerfectAt(t) {
      if (!active) return NaN;
      const from = Math.max(t, bornAt);
      const half = (2 * R) / speed;
      const first = bornAt + R / speed;
      if (from <= first) return first;
      return first + Math.ceil((from - first) / half - EPS) * half;
    },
    /** Skor ekranı ve sunucu için istatistikler (spec 04 §4). */
    stats() {
      return { floors, perfects, longestPerfectStreak: longestStreak, regrows };
    },
    get floors() { return floors; },
    get perfects() { return perfects; },
    get streak() { return streak; },
    get longestStreak() { return longestStreak; },
    get regrows() { return regrows; },
    get over() { return over; },
    get begun() { return begun; },
    get active() { return active; },
    get axis() { return axis; },
    get side() { return side; },
    get speed() { return speed; },
    get bornAt() { return bornAt; },
    get lastTapAt() { return lastTapAt; },
    /** Kayan katmanın sırası (taban 0). */
    get index() { return floors + 1; },
    get topCx() { return topCx; },
    get topCz() { return topCz; },
    get topSx() { return topSx; },
    get topSz() { return topSz; },
    get range() { return R; },
  };
}
