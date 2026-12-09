/**
 * Lezzet Kesici — saf, DOM'suz, tohumla belirlenimci simülasyon çekirdeği (spec 02 §1–§5).
 * Dalga/zorluk eğrisi, fizik, kesme (segment–daire), puanlama, Yıldız Yağmuru, bulut cezası ve süre burada;
 * çizim (`render.js`), dokunma bağdaştırıcısı ve HUD (`game.js`) dışarıdadır. Node'da test edilir (`tests/*.test.js`).
 *
 * - Sabit adım: `step(dt)` her zaman aynı dt ile (1/120 sn) çağrılır; kare hızı sonucu değiştirmez.
 * - Girdi: `queueInput(tür, pointerId, x, y, t)` — konum dünya biriminde (H = 1), `t` oyun saati (sn). Girdiler,
 *   zamanı gelen adımda o adımın nesne konumlarına karşı işlenir (30 ve 60 Hz örneklemede aynı sonuç).
 * - Olaylar (kesim, kombo, bulut, kuyruklu yıldız, tik, süre bitti…) sabit boyutlu bir halka tampona yazılır;
 *   sunum katmanı `drainEvents(fn)` ile okur. Olay nesneleri yeniden kullanılır — saklamayın.
 * - Oyun döngüsünde ayırma yok: nesneler havuzda, olay ve girdi kuyrukları önceden ayrılmış.
 */
import { createPool } from '../../engine/pool.js';
import { createRng } from '../../engine/rng.js';
import { segmentCircleHit } from '../../engine/pointer.js';
import { createScore, streakMultiplier } from './scoring.js';
import { createSlicer } from './slicer.js';
import { waveTable, phaseAt, launchVy, launchVx, spacedPositions, timeToY, minSeparation } from './spawner.js';

export const PRODUCT = 0;
export const CLOUD = 1;
export const COMET = 2;
export const INPUT_DOWN = 0;
export const INPUT_MOVE = 1;
export const INPUT_UP = 2;

const RUNNING = 0;
const TIME_UP = 1;
const FINISHED = 2;
const EPS = 1e-9;
const TAU = Math.PI * 2;
const EVENT_CAP = 256;
const INPUT_CAP = 1024;
const MAX_OBJECTS = 96;
const WAVE_SLOTS = 8;

/**
 * @typedef {object} SimObject
 * @property {number} id
 * @property {number} kind PRODUCT | CLOUD | COMET
 * @property {number} p ürün indeksi (props.products)
 * @property {number} x
 * @property {number} y
 * @property {number} px önceki adımdaki konum (interpolasyon)
 * @property {number} py
 * @property {number} vx H/s
 * @property {number} vy
 * @property {number} rot
 * @property {number} prot
 * @property {number} spin rad/s
 * @property {number} r görsel yarıçap (H)
 * @property {number} hr hitbox yarıçapı (r × 0,85)
 * @property {number} baseY kuyruklu yıldızın dalga ekseni
 * @property {number} phase
 * @property {number} age sn
 * @property {boolean} rain Yıldız Yağmuru ürünü
 */

/**
 * @typedef {object} SimEvent
 * @property {string} type 'slice' | 'mult' | 'combo' | 'cloud' | 'comet' | 'cometIn' | 'rainStart' | 'rainEnd' | 'miss' | 'tick' | 'timeUp' | 'finish'
 * @property {number} x
 * @property {number} y
 * @property {number} a kesim açısı (rad, bıçak yönü)
 * @property {number} n kombo N / çarpan / kalan saniye
 * @property {number} v puan / ceza (sn)
 * @property {number} p ürün indeksi
 * @property {number} vx
 * @property {number} vy
 * @property {number} rot
 * @property {number} spin
 * @property {number} r
 * @property {number} ptr pointerId
 * @property {boolean} rain
 */

/**
 * @param {Record<string, number>} config spec varsayılanları + config (`DEFAULTS` ile birleşmiş)
 * @param {{ seed?: unknown, productCount?: number, W?: number, endless?: boolean, clouds?: boolean, comets?: boolean,
 *   onLaunch?: (o: SimObject, source: 'wave' | 'rain' | 'comet', wave: number) => void }} [opts]
 *   `endless`: süre yok (lobi önizlemesi); `clouds`/`comets`: false → hiç çıkmaz; `onLaunch`: test / hata ayıklama kancası.
 */
export function createSim(config, opts = {}) {
  const cfg = config;
  const W = opts.W > 0 ? opts.W : 16 / 9;
  const productCount = Math.max(1, Math.floor(opts.productCount) || 4);
  const endless = !!opts.endless || !(cfg.durationMs > 0);
  const withClouds = opts.clouds !== false;
  const withComets = opts.comets !== false;
  const root = createRng(opts.seed);
  const rng = root.fork('dalga');
  const table = waveTable(cfg);
  const g = cfg.gravity;
  const duration = endless ? Infinity : cfg.durationMs / 1000;
  const score = createScore(cfg);
  const onLaunch = typeof opts.onLaunch === 'function' ? opts.onLaunch : null;

  let status = RUNNING;
  let steps = 0;
  let runSteps = 0;
  let elapsed = 0;
  let penalty = 0;
  let remaining = duration;
  let endTimer = 0;
  let waveTimer = cfg.firstWaveSec;
  let waves = 0;
  let rainLeft = 0;
  let rainTimer = 0;
  let rainSide = 1;
  let rainCount = 0;
  let nextTickAt = cfg.lowTimeSec;
  let nextId = 1;
  let maxPointersSeen = 0;
  let cometsLaunched = 0;
  const cometAt = [rng.float(cfg.comet1FromSec, cfg.comet1ToSec), rng.float(cfg.comet2FromSec, cfg.comet2ToSec)];
  const cometDone = [false, false];

  /** @type {ReturnType<typeof createPool<SimObject>>} */
  const objects = createPool(
    () => ({ id: 0, kind: PRODUCT, p: 0, x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, rot: 0, prot: 0, spin: 0, r: 0, hr: 0, baseY: 0, phase: 0, age: 0, rain: false }),
    null,
    { initial: 32, max: MAX_OBJECTS },
  );

  // Olay halka tamponu (dolarsa en eskinin üzerine yazılır; durum olaylara bağlı değildir).
  /** @type {SimEvent[]} */
  const events = [];
  for (let i = 0; i < EVENT_CAP; i++) events.push({ type: '', x: 0, y: 0, a: 0, n: 0, v: 0, p: 0, vx: 0, vy: 0, rot: 0, spin: 0, r: 0, ptr: -1, rain: false });
  let evHead = 0;
  let evCount = 0;
  function emit(type) {
    if (evCount === EVENT_CAP) {
      evHead = (evHead + 1) % EVENT_CAP;
      evCount--;
    }
    const e = events[(evHead + evCount) % EVENT_CAP];
    evCount++;
    e.type = type;
    e.x = 0; e.y = 0; e.a = 0; e.n = 0; e.v = 0; e.p = 0; e.vx = 0; e.vy = 0; e.rot = 0; e.spin = 0; e.r = 0; e.ptr = -1; e.rain = false;
    return e;
  }

  // Girdi kuyruğu (yapı dizileri, ayırmasız).
  const qKind = new Uint8Array(INPUT_CAP);
  const qId = new Float64Array(INPUT_CAP);
  const qX = new Float64Array(INPUT_CAP);
  const qY = new Float64Array(INPUT_CAP);
  const qT = new Float64Array(INPUT_CAP);
  let qHead = 0;
  let qCount = 0;

  // Dalga planlama tamponları.
  const waveXs = new Float64Array(WAVE_SLOTS);
  const waveKinds = new Uint8Array(WAVE_SLOTS);
  const wcX = new Float64Array(WAVE_SLOTS);
  const wcVx = new Float64Array(WAVE_SLOTS);
  const wcVy = new Float64Array(WAVE_SLOTS);
  const wcApex = new Float64Array(WAVE_SLOTS);
  let waveClouds = 0;

  // Kesme: segment–daire kesişimi (r = görsel × 0,85); her nesne yalnız bir kez kesilir (kesilince havuza döner).
  let segX1 = 0;
  let segY1 = 0;
  let segX2 = 0;
  let segY2 = 0;
  /** @type {import('./slicer.js').SliceSlot | null} */
  let segSlot = null;
  const slicer = createSlicer(cfg, {
    cut(slot, x1, y1, x2, y2) {
      segX1 = x1;
      segY1 = y1;
      segX2 = x2;
      segY2 = y2;
      segSlot = slot;
      objects.forEachActive(testCut);
      segSlot = null;
    },
    swipeEnd(slot) {
      if (slot.n < cfg.comboMin) return;
      const bonus = score.swipe(slot.n);
      const e = emit('combo');
      e.x = slot.cutX;
      e.y = slot.cutY;
      e.n = slot.n;
      e.v = bonus;
      e.ptr = slot.id;
    },
  });

  function testCut(o) {
    if (status !== RUNNING || !segSlot) return;
    if (!segmentCircleHit(segX1, segY1, segX2, segY2, o.x, o.y, o.hr)) return;
    sliceObject(o, segSlot);
  }

  function sliceObject(o, slot) {
    const dx = segX2 - segX1;
    const dy = segY2 - segY1;
    const len2 = dx * dx + dy * dy;
    let u = len2 > 0 ? ((o.x - segX1) * dx + (o.y - segY1) * dy) / len2 : 0;
    if (u < 0) u = 0;
    else if (u > 1) u = 1;
    const cx = segX1 + dx * u;
    const cy = segY1 + dy * u;
    const angle = Math.atan2(slot.dirY, slot.dirX);
    if (o.kind === PRODUCT) {
      const before = score.multiplier;
      const pts = score.product(rainLeft > 0);
      slot.n++;
      slot.cutX = cx;
      slot.cutY = cy;
      const e = emit('slice');
      e.x = o.x; e.y = o.y; e.a = angle; e.p = o.p; e.v = pts; e.vx = o.vx; e.vy = o.vy;
      e.rot = o.rot; e.spin = o.spin; e.r = o.r; e.ptr = slot.id; e.n = score.multiplier; e.rain = o.rain;
      if (score.multiplier > before) {
        const m = emit('mult');
        m.n = score.multiplier;
        m.x = cx;
        m.y = cy;
      }
    } else if (o.kind === CLOUD) {
      score.cloud();
      penalty += cfg.cloudPenaltySec;
      updateRemaining();
      const e = emit('cloud');
      e.x = o.x; e.y = o.y; e.a = angle; e.r = o.r; e.v = cfg.cloudPenaltySec; e.ptr = slot.id;
    } else {
      const pts = score.comet();
      const e = emit('comet');
      e.x = o.x; e.y = o.y; e.a = angle; e.r = o.r; e.v = pts; e.ptr = slot.id; e.vx = o.vx;
      startRain();
    }
    objects.release(o);
  }

  function startRain() {
    const again = rainLeft > 0;
    rainLeft = cfg.starRainSec;
    rainTimer = 0;
    rainCount++;
    const e = emit('rainStart');
    e.n = again ? 1 : 0;
    e.v = cfg.starRainSec;
  }

  function updateRemaining() {
    remaining = endless ? Infinity : Math.max(0, duration - elapsed - penalty);
  }

  function init(o, kind, x, y, vx, vy, r) {
    o.id = nextId++;
    o.kind = kind;
    o.p = 0;
    o.x = x;
    o.y = y;
    o.px = x;
    o.py = y;
    o.vx = vx;
    o.vy = vy;
    o.rot = 0;
    o.prot = 0;
    o.spin = 0;
    o.r = r;
    o.hr = r * cfg.hitScale;
    o.baseY = y;
    o.phase = 0;
    o.age = 0;
    o.rain = false;
  }

  /**
   * Dalga ürünü. Aynı dalgada bulut varsa ürün, bulutun yayına en az (r₁ + r₂)·1,15 yaklaşmayan bir yay seçer
   * (spec 02 §3: bulut ürünün üstüne bindirilmez); 12 adayda bulunamazsa en uzak kalan aday kullanılır (K-62).
   */
  function launchProduct(x) {
    const o = objects.acquire();
    if (!o) return;
    const overlap = cfg.cloudRadius + cfg.productRadius;
    const need = overlap * 1.15;
    let vx = 0;
    let vy = 0;
    let best = -1;
    for (let attempt = 0; attempt < 16 && best < need; attempt++) {
      // İlk adaylar serbest; sonrakiler bulutun tepe noktasının karşı ucuna ve daha yavaş yatay hıza yönelir.
      // Son çare (≈ %1): bulutla kafa kafaya gelen ürün merkezden dışa doğru fırlar (yine ekranda kalır).
      if (attempt === 12 && best >= overlap) break;
      const late = waveClouds > 0 && attempt >= 6;
      const apex = late
        ? (wcApex[0] < (cfg.apexMin + cfg.apexMax) / 2 ? rng.float(cfg.apexMax - 0.06, cfg.apexMax) : rng.float(cfg.apexMin, cfg.apexMin + 0.06))
        : rng.float(cfg.apexMin, cfg.apexMax);
      const cvy = launchVy(cfg.launchY, apex, g);
      let cvx = launchVx(rng, x, cvy, cfg, W);
      if (late) cvx = Math.sign(cvx) * Math.max(cfg.vxMin * W, Math.abs(cvx) * (1 - Math.min(6, attempt - 5) / 7));
      if (attempt >= 12) cvx = outwardVx(x, cvx, cvy);
      let sep = Infinity;
      for (let j = 0; j < waveClouds; j++) {
        const d = minSeparation(x, cvx, cvy, wcX[j], wcVx[j], wcVy[j], cfg.launchY, g, 2.5);
        if (d < sep) sep = d;
      }
      if (sep > best) {
        best = sep;
        vx = cvx;
        vy = cvy;
      }
    }
    init(o, PRODUCT, x, cfg.launchY, vx, vy, cfg.productRadius);
    o.spin = rng.float(-cfg.spinMax, cfg.spinMax);
    o.rot = o.prot = rng.float(-Math.PI, Math.PI);
    o.p = rng.int(0, productCount - 1);
    if (onLaunch) onLaunch(o, 'wave', waves);
  }

  /** Merkezden dışa doğru yatay hız (son çare): |vx| yine 0,10–0,40 W/s aralığında, ekranda kalmaya yetecek kadar yavaş. */
  function outwardVx(x, vx, vy) {
    const tLand = Math.max(0.2, timeToY(cfg.launchY, vy, g, 1));
    const out = vx > 0 ? -1 : 1;
    const room = out > 0 ? W * (1 - cfg.keepInW) - x : x - W * cfg.keepInW;
    return out * Math.max(cfg.vxMin * W, Math.min(cfg.vxMax * W, room / tLand) * 0.5);
  }

  /**
   * Dalga bulutu: ürünlerle aynı anda fırlar. Yayı okunaklı olsun diye yavaş (|vx| alt sınıra yakın, merkeze doğru)
   * ve tepe noktası aralığın bir ucunda seçilir; ürünler de bu yayı göz önüne alarak fırlatılır (K-62).
   */
  function launchCloud(x) {
    const o = objects.acquire();
    if (!o) return;
    const span = Math.min(0.04, (cfg.apexMax - cfg.apexMin) / 2);
    // İkinci bulut ilkiyle aynı uçta: aradaki ürünler karşı uçta ikisinden de uzak kalabilir.
    const low = waveClouds > 0 ? wcApex[0] < (cfg.apexMin + cfg.apexMax) / 2 : rng.chance(0.5);
    const apex = low ? rng.float(cfg.apexMin, cfg.apexMin + span) : rng.float(cfg.apexMax - span, cfg.apexMax);
    const vy = launchVy(cfg.launchY, apex, g);
    const tLand = Math.max(0.2, timeToY(cfg.launchY, vy, g, 1));
    const center = W / 2;
    const dir = x < center ? 1 : -1;
    const room = dir > 0 ? W * (1 - cfg.keepInW) - x : x - W * cfg.keepInW;
    const lo = cfg.vxMin * W;
    const hi = Math.max(lo, Math.min(cfg.vxMax * W, lo * 1.1, room / tLand));
    const vx = dir * rng.float(lo, hi);
    init(o, CLOUD, x, cfg.launchY, vx, vy, cfg.cloudRadius);
    o.phase = rng.float(0, TAU);
    if (waveClouds < WAVE_SLOTS) {
      wcApex[waveClouds] = apex;
      wcX[waveClouds] = x;
      wcVx[waveClouds] = vx;
      wcVy[waveClouds] = vy;
      waveClouds++;
    }
    if (onLaunch) onLaunch(o, 'wave', waves);
  }

  function launchWave(ph, clock) {
    let n = rng.int(table.min[ph], table.max[ph]);
    if (n <= 0) return;
    n = spacedPositions(rng, n, cfg.launchXMin * W, cfg.launchXMax * W, cfg.minSpacingW * W, waveXs);
    const p = withClouds && rainLeft <= 0 ? table.cloud[ph] : 0;
    const maxClouds = clock >= cfg.cloudsLateFromSec ? cfg.cloudsPerWaveLate : cfg.cloudsPerWave;
    let clouds = 0;
    for (let i = 0; i < n; i++) {
      waveKinds[i] = PRODUCT;
      if (p > 0 && clouds < maxClouds && rng.chance(p)) clouds++;
    }
    // Bulutlar dalganın dış uçlarına (en sol / en sağ) yerleşir: içteki ürünlerle kafa kafaya gelmez (K-62).
    if (clouds > 0) {
      // Merkeze en uzak uç seçilir (eşitlikte rastgele).
      const dl = W / 2 - waveXs[0];
      const dr = waveXs[n - 1] - W / 2;
      const left = Math.abs(dl - dr) < 1e-9 ? rng.chance(0.5) : dl > dr;
      waveKinds[left ? 0 : n - 1] = CLOUD;
      if (clouds > 1 && n > 1) waveKinds[left ? n - 1 : 0] = CLOUD;
    }
    // Önce bulutlar (yavaş, okunaklı yay), sonra ürünler bulut yayından uzak yay seçer.
    waveClouds = 0;
    for (let i = 0; i < n; i++) if (waveKinds[i] === CLOUD) launchCloud(waveXs[i]);
    for (let i = 0; i < n; i++) if (waveKinds[i] === PRODUCT) launchProduct(waveXs[i]);
    waves++;
  }

  function launchComet() {
    const o = objects.acquire();
    if (!o) return;
    const dir = rng.chance(0.5) ? 1 : -1;
    const x = dir > 0 ? -cfg.cometStartW * W : (1 + cfg.cometStartW) * W;
    init(o, COMET, x, 0, dir * cfg.cometSpeedW * W, 0, cfg.cometRadius);
    o.baseY = rng.float(cfg.cometYMin, cfg.cometYMax);
    o.phase = rng.float(0, TAU);
    o.y = o.py = o.baseY + cfg.cometWaveAmp * Math.sin(o.phase);
    cometsLaunched++;
    if (onLaunch) onLaunch(o, 'comet', waves);
    const e = emit('cometIn');
    e.x = o.x;
    e.y = o.y;
    e.vx = o.vx;
  }

  /** Yıldız Yağmuru ürünü: iki yandan dönüşümlü, ekrana yay çizerek girer ve alttan çıkar. */
  function launchRain() {
    const o = objects.acquire();
    if (!o) return;
    const side = rainSide;
    rainSide = -rainSide;
    const x0 = side > 0 ? -0.08 : W + 0.08;
    const y0 = rng.float(0.55, 0.85);
    const apex = rng.float(0.12, 0.42);
    const vy = launchVy(y0, apex, g);
    const tExit = Math.max(0.3, timeToY(y0, vy, g, 1));
    const target = side > 0 ? rng.float(0.35, 0.85) * W : rng.float(0.15, 0.65) * W;
    init(o, PRODUCT, x0, y0, (target - x0) / tExit, vy, cfg.productRadius);
    o.spin = rng.float(-cfg.spinMax, cfg.spinMax);
    o.rot = o.prot = rng.float(-Math.PI, Math.PI);
    o.p = rng.int(0, productCount - 1);
    o.rain = true;
    if (onLaunch) onLaunch(o, 'rain', waves);
  }

  function spawn(dt) {
    const clock = elapsed + penalty;
    if (rainLeft > 0) {
      rainLeft -= dt;
      rainTimer -= dt;
      while (rainTimer <= EPS) {
        launchRain();
        rainTimer += cfg.starRainEverySec;
      }
      if (rainLeft <= EPS) {
        rainLeft = 0;
        emit('rainEnd');
      }
    }
    waveTimer -= dt;
    if (waveTimer <= EPS) {
      const ph = phaseAt(table, clock);
      launchWave(ph, clock);
      waveTimer += table.every[ph];
    }
    if (withComets) {
      for (let i = 0; i < 2; i++) {
        if (!cometDone[i] && clock >= cometAt[i]) {
          cometDone[i] = true;
          launchComet();
        }
      }
    }
  }

  let stepDt = 0;
  function moveObject(o) {
    o.px = o.x;
    o.py = o.y;
    o.prot = o.rot;
    o.age += stepDt;
    if (o.kind === COMET) {
      o.x += o.vx * stepDt;
      o.y = o.baseY + cfg.cometWaveAmp * Math.sin(TAU * cfg.cometWaveHz * o.age + o.phase);
      if ((o.vx > 0 && o.x > W * (1 + cfg.cometStartW) + o.r) || (o.vx < 0 && o.x < -W * cfg.cometStartW - o.r)) objects.release(o);
      return;
    }
    o.vy += g * stepDt;
    o.x += o.vx * stepDt;
    o.y += o.vy * stepDt;
    o.rot += o.spin * stepDt;
    // Alttan çıkış (spec 02 §2); yandan çok uzağa giden nesne de (yalnız emniyet ağı) aynı biçimde havuza döner.
    if ((o.y > cfg.exitY && o.vy > 0) || o.x < -0.6 || o.x > W + 0.6) {
      if (o.kind === PRODUCT && status === RUNNING) {
        score.miss();
        const e = emit('miss');
        e.x = o.x;
        e.p = o.p;
      }
      objects.release(o);
    }
  }

  function processInputs(T) {
    while (qCount > 0) {
      const i = qHead;
      if (qT[i] > T + EPS) break;
      qHead = (qHead + 1) % INPUT_CAP;
      qCount--;
      if (status !== RUNNING) continue;
      const kind = qKind[i];
      if (kind === INPUT_DOWN) {
        slicer.down(qId[i], qX[i], qY[i], qT[i]);
        const n = slicer.active;
        if (n > maxPointersSeen) maxPointersSeen = n;
      } else if (kind === INPUT_MOVE) slicer.move(qId[i], qX[i], qY[i], qT[i]);
      else slicer.up(qId[i], qX[i], qY[i], qT[i]);
    }
  }

  function lowTimeTicks() {
    if (nextTickAt < 1 || remaining > nextTickAt + EPS) return;
    while (nextTickAt >= 1 && remaining <= nextTickAt + EPS) nextTickAt--;
    if (remaining > EPS) {
      const e = emit('tick');
      e.n = Math.ceil(remaining - 1e-6);
    }
  }

  function enterTimeUp() {
    slicer.endAll(true); // süren hamlelerin kombosu sayılır
    qCount = 0;
    status = TIME_UP;
    remaining = 0;
    endTimer = cfg.endBandSec;
    if (rainLeft > 0) {
      rainLeft = 0;
      emit('rainEnd');
    }
    emit('timeUp');
  }

  const sim = {
    W,
    cfg,
    /** Bir sabit adım. */
    step(dt) {
      if (status === FINISHED) return;
      steps++;
      const T = steps * dt;
      stepDt = dt;
      if (status === RUNNING) {
        runSteps++;
        elapsed = runSteps * dt;
        spawn(dt);
      } else {
        endTimer -= dt;
      }
      objects.forEachActive(moveObject);
      processInputs(T);
      slicer.flush(T);
      if (status === RUNNING) {
        updateRemaining();
        if (!endless) {
          lowTimeTicks();
          if (remaining <= EPS) enterTimeUp();
        }
      } else if (status === TIME_UP && endTimer <= EPS) {
        status = FINISHED;
        emit('finish');
      }
    },
    /**
     * Girdi sıraya alınır; zamanı gelen adımda işlenir. Süre bittiyse yok sayılır.
     * @param {number} kind INPUT_DOWN | INPUT_MOVE | INPUT_UP
     * @param {number} id pointerId
     * @param {number} x dünya birimi
     * @param {number} y
     * @param {number} t oyun saati (sn)
     */
    queueInput(kind, id, x, y, t) {
      if (status !== RUNNING) return false;
      if (qCount === INPUT_CAP) {
        qHead = (qHead + 1) % INPUT_CAP;
        qCount--;
      }
      // Zamana göre kararlı sıralı ekleme: girdiler genelde sırayla gelir (O(1)); farklı parmakların ya da
      // önceden planlanmış hamlelerin karışık sırası da doğru adımda işlenir.
      let k = qCount;
      while (k > 0) {
        const prev = (qHead + k - 1) % INPUT_CAP;
        if (qT[prev] <= t) break;
        const cur = (qHead + k) % INPUT_CAP;
        qKind[cur] = qKind[prev];
        qId[cur] = qId[prev];
        qX[cur] = qX[prev];
        qY[cur] = qY[prev];
        qT[cur] = qT[prev];
        k--;
      }
      const i = (qHead + k) % INPUT_CAP;
      qKind[i] = kind;
      qId[i] = id;
      qX[i] = x;
      qY[i] = y;
      qT[i] = t;
      qCount++;
      return true;
    },
    /** Süren hamleleri bitirir (kombolar sayılır) ve parmakları bırakır: duraklatma / hareketsizlik sonu. */
    releasePointers() {
      slicer.endAll(true);
      qCount = 0;
    },
    /** Olayları sırayla okur ve kuyruğu boşaltır. */
    drainEvents(fn) {
      while (evCount > 0) {
        const e = events[evHead];
        evHead = (evHead + 1) % EVENT_CAP;
        evCount--;
        fn(e);
      }
    },
    /** @param {(o: SimObject) => void} fn */
    forEachObject(fn) {
      objects.forEachActive(fn);
    },
    /** Platforma gidecek sonuç (spec 01 §6). */
    result(durationMs) {
      return {
        score: score.score,
        tieBreaker: score.longestStreak,
        durationMs,
        stats: sim.stats,
      };
    },
    get stats() {
      return {
        sliced: score.sliced,
        missed: score.missed,
        maxCombo: score.maxCombo,
        longestStreak: score.longestStreak,
        halleys: score.halleys,
        cloudsHit: score.cloudsHit,
        seed: root.seed,
      };
    },
    get score() { return score.score; },
    get streak() { return score.streak; },
    get multiplier() { return streakMultiplier(score.streak, cfg); },
    get remainingMs() { return remaining * 1000; },
    get elapsedSec() { return elapsed; },
    /** Oyun saati (sn) = süre − kalan; dalga tablosu ve kuyruklu yıldız pencereleri buna göre (K-60). */
    get clockSec() { return elapsed + penalty; },
    get penaltySec() { return penalty; },
    get simTime() { return steps * stepDt; },
    get timeUp() { return status !== RUNNING; },
    get finished() { return status === FINISHED; },
    /** "SÜRE BİTTİ!" bandının ilerlemesi (0…1). */
    get endProgress() { return status === RUNNING ? 0 : Math.min(1, 1 - Math.max(0, endTimer) / cfg.endBandSec); },
    get starRain() { return rainLeft > 0; },
    /** Yıldız Yağmuru kalan oranı (1 → 0). */
    get starRainLeft() { return rainLeft / cfg.starRainSec; },
    get starRains() { return rainCount; },
    get phase() { return phaseAt(table, elapsed + penalty); },
    get waves() { return waves; },
    get cometsLaunched() { return cometsLaunched; },
    get cometTimes() { return cometAt; },
    get objectCount() { return objects.active; },
    get activePointers() { return slicer.active; },
    get maxPointersSeen() { return maxPointersSeen; },
    get seed() { return root.seed; },
    /** Test ve önizleme için doğrudan nesne yerleştirme (oyun akışında kullanılmaz). */
    debugSpawn(kind, x, y, vx = 0, vy = 0, r) {
      const o = objects.acquire();
      if (!o) return null;
      const radius = r > 0 ? r : kind === CLOUD ? cfg.cloudRadius : kind === COMET ? cfg.cometRadius : cfg.productRadius;
      init(o, kind, x, y, vx, vy, radius);
      if (kind === COMET) o.baseY = y;
      return o;
    },
    destroy() {
      objects.releaseAll();
      qCount = 0;
      evCount = 0;
      status = FINISHED;
    },
  };
  return sim;
}
