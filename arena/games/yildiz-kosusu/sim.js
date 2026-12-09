/**
 * Yıldız Koşusu — DOM'suz, tohumla belirlenimli simülasyon çekirdeği (spec 03 §1–§8). Sabit adımla ilerler (1/120 sn);
 * aynı tohum + aynı (zamanlı) komutlar → aynı oyun. Testler binlerce koşuyu Node'da milisaniyelerde oynatır.
 *
 * - Oyuncu z = 0'da sabit (spec 03 §1): dünya `dist` kadar akar; sahne her nesneyi `z − dist` ile çizer (kayan orijin:
 *   GPU yalnız küçük göreli koordinat görür). Parçalar 40 m; arkada kalan parça havuza döner, öndeki havuzdan dolar.
 * - Oyuncu durum makinesi (spec 03 §2): şerit (120 ms ease-out tween), zıplama (0,6 sn yay, tepe 1,6 m), kayma (0,7 sn,
 *   hitbox yüksekliği yarıya), havadayken aşağı → hızlı iniş, 150 ms girdi tamponu (havadayken gelen zıplama / kayma yere
 *   değince), kayarken yukarı → zıplama.
 * - Çarpışma şerit uzayında AABB (spec 03 §7): yanal (şerit birimi) + yükseklik + z aralığı; oyuncu hitbox'ı %15 küçük.
 *   Boşluk: yerdeyken merkez deliğin içindeyse düşülür.
 * - Güçler (spec 03 §5): Mıknatıs 7 sn (2 şerit, 12 m), Katman Kalkanı (bir çarpışma ya da 15 sn; sonra 1 sn
 *   dokunulmazlık), Turbo 4 sn (hız ×1,7, engel parçalama +5, şeritteki yıldızları toplar; bitince 1 sn koruma),
 *   Çift Puan 8 sn (tüm puan ×2). Aynı anda birden fazlası; tekrar alınan gücün süresi yenilenir.
 * - Puan (spec 03 §8): metre +1, yıldız +10, güç +25, turbo parçalaması +5; Çift Puan'da hepsi ×2.
 * - 180 sn'de "tamamlandı"; çarpışmada (kalkan yoksa) oyun sonu anı. Olaylar sabit boyutlu halka tampona yazılır.
 * - Oyun döngüsünde ayırma yok (parça, olay ve nesne havuzları önceden ayrılır); parça üretimi parça başına küçük doğrulama
 *   dizileri ayırır (kare başına değil, 1–3 sn'de bir).
 */
import { DEFAULTS } from './defaults.js';
import { createRng } from '../../engine/rng.js';
import { createGenerator, createChunk, clearChunk } from './generator.js';
import {
  GAP, POWER_Y, MAGNET, SHIELD, TURBO, DOUBLE,
  baseSpeed, levelAt, playerBox, jumpY, gravity, easeOut, obstacleHit, gapFall,
} from './world.js';

export const RUNNING = 0;
export const CRASHED = 1;
export const COMPLETE = 2;

export const ST_RUN = 0;
export const ST_JUMP = 1;
export const ST_FALL = 2;
export const ST_SLIDE = 3;

export const CMD_LEFT = 1;
export const CMD_RIGHT = 2;
export const CMD_UP = 3;
export const CMD_DOWN = 4;
export const COMMANDS = Object.freeze({ left: CMD_LEFT, right: CMD_RIGHT, up: CMD_UP, down: CMD_DOWN });

export const EV_STAR = 1;
export const EV_POWER = 2;
export const EV_SMASH = 3;
export const EV_SHIELD = 4;
export const EV_CRASH = 5;
export const EV_COMPLETE = 6;
export const EV_JUMP = 7;
export const EV_LAND = 8;
export const EV_SLIDE = 9;
export const EV_LANE = 10;
export const EV_POWER_END = 11;
export const EV_BUMP = 12;
export const EV_LEVEL = 13;
export const EV_FASTFALL = 14;

/** Yıldız toplama yolu (`star.by`). */
export const BY_TOUCH = 1;
export const BY_MAGNET = 2;
export const BY_TURBO = 3;

const EVENT_CAP = 128;
const POOL = 10;
/** Oyuncunun arkasında tutulan yol (m) ve önde üretilen (görüş + bot okuması). */
const BEHIND = 30;
const AHEAD = 240;
const TURBO_IN_SEC = 0.2;
const TURBO_OUT_SEC = 0.35;

/**
 * @param {Record<string, number>} [config]
 * @param {unknown} [seed]
 * @param {{ patterns?: readonly any[], opening?: readonly any[] }} [world]  testler için elle kurulmuş yol
 */
export function createSim(config, seed, world) {
  const cfg = { ...DEFAULTS, ...(config || {}) };
  const normSeed = createRng(seed).seed;
  const gen = createGenerator(cfg, normSeed, world || {});
  const box = playerBox(cfg);
  const g = gravity(cfg);
  const L = cfg.chunkLength;
  const laneSec = cfg.laneChangeMs / 1000;
  const bufSec = cfg.inputBufferMs / 1000;

  // ---------- Parça halkası (havuz) ----------
  const pool = [];
  for (let i = 0; i < POOL; i++) pool.push(createChunk());
  const ring = new Array(POOL);
  let head = 0;
  let count = 0;
  let free = POOL;

  // ---------- Durum ----------
  let steps = 0;
  let t = 0;
  let dist = 0;
  let distPrev = 0;
  let speed = cfg.speedBase;
  let turboK = 0;
  let phase = RUNNING;
  let phaseT = 0;
  let timeScale = 1;
  let score = 0;
  let stars = 0;
  let powerups = 0;
  let smashes = 0;
  let shieldsUsed = 0;
  let meters = 0;
  let meterAcc = 0;
  let level = 1;
  let crashType = 0;

  const player = {
    lane: 1,
    lx: 1,
    lxPrev: 1,
    lxFrom: 1,
    laneT0: -1,
    y: 0,
    yPrev: 0,
    state: ST_RUN,
    jumpT0: 0,
    fallT0: 0,
    fallY0: 0,
    slideUntil: 0,
    slideT0: 0,
    buf: 0,
    bufUntil: 0,
  };
  /** Güç bitiş anları (sn, oyun saati); −1 = kapalı. Sıra: MAGNET, SHIELD, TURBO, DOUBLE. */
  const until = [-1, -1, -1, -1];
  const was = [false, false, false, false];
  let shieldOn = false;
  let invulnUntil = -1;
  let protectUntil = -1;

  // ---------- Olay halkası ----------
  const events = [];
  for (let i = 0; i < EVENT_CAP; i++) events.push({ type: 0, t: 0, a: 0, b: 0, o: null });
  let evHead = 0;
  let evCount = 0;
  function emit(type, a = 0, b = 0, o = null) {
    if (evCount === EVENT_CAP) {
      evHead = (evHead + 1) % EVENT_CAP;
      evCount--;
    }
    const e = events[(evHead + evCount) % EVENT_CAP];
    e.type = type;
    e.t = t;
    e.a = a;
    e.b = b;
    e.o = o;
    evCount++;
  }

  function chunkAt(i) {
    return ring[(head + i) % POOL];
  }

  function spawn() {
    if (!free) return false;
    const c = pool[--free];
    gen.fill(c);
    ring[(head + count) % POOL] = c;
    count++;
    return true;
  }

  function recycle() {
    while (count > 1) {
      const c = ring[head];
      if (c.z0 + L >= dist - BEHIND) break;
      clearChunk(c);
      ring[head] = null;
      head = (head + 1) % POOL;
      count--;
      pool[free++] = c;
    }
    while (count === 0 || chunkAt(count - 1).z0 + L < dist + AHEAD) {
      if (!spawn()) break;
    }
  }
  recycle();

  const mult = () => (t < until[DOUBLE] ? cfg.doubleMult : 1);
  const turboOn = () => t < until[TURBO];
  const invulnerable = () => t < invulnUntil || t < protectUntil;
  const grounded = () => player.state === ST_RUN || player.state === ST_SLIDE;

  // ---------- Oyuncu eylemleri ----------
  function jump() {
    player.state = ST_JUMP;
    player.jumpT0 = t;
    player.y = 0;
    emit(EV_JUMP);
  }
  function slide() {
    player.state = ST_SLIDE;
    player.slideT0 = t;
    player.slideUntil = t + cfg.slideSec;
    emit(EV_SLIDE);
  }
  function land() {
    player.state = ST_RUN;
    player.y = 0;
    emit(EV_LAND);
    const b = player.buf;
    player.buf = 0;
    if (b && t <= player.bufUntil + 1e-9) {
      if (b === CMD_UP) jump();
      else if (b === CMD_DOWN) slide();
    }
  }

  function command(cmd) {
    if (phase !== RUNNING) return false;
    const p = player;
    if (cmd === CMD_LEFT || cmd === CMD_RIGHT) {
      const target = Math.max(0, Math.min(2, p.lane + (cmd === CMD_LEFT ? -1 : 1)));
      if (target === p.lane) {
        emit(EV_BUMP, cmd === CMD_LEFT ? -1 : 1);
        return true;
      }
      p.lxFrom = p.lx;
      p.laneT0 = t;
      p.lane = target;
      emit(EV_LANE, cmd === CMD_LEFT ? -1 : 1, target);
      return true;
    }
    if (cmd === CMD_UP) {
      if (p.state === ST_RUN || p.state === ST_SLIDE) jump();
      else {
        p.buf = CMD_UP;
        p.bufUntil = t + bufSec;
      }
      return true;
    }
    if (cmd === CMD_DOWN) {
      if (p.state === ST_RUN) slide();
      else if (p.state === ST_SLIDE) {
        p.slideUntil = t + cfg.slideSec;
      } else {
        if (p.state === ST_JUMP) {
          p.state = ST_FALL;
          p.fallT0 = t;
          p.fallY0 = p.y;
          emit(EV_FASTFALL);
        }
        p.buf = CMD_DOWN;
        p.bufUntil = t + bufSec;
      }
      return true;
    }
    return false;
  }

  // ---------- Fizik ----------
  function updatePlayer() {
    const p = player;
    const k = p.laneT0 < 0 ? 1 : (t - p.laneT0) / laneSec;
    p.lx = p.lxFrom + (p.lane - p.lxFrom) * easeOut(k);
    if (p.state === ST_JUMP) {
      const tau = (t - p.jumpT0) / cfg.jumpSec;
      if (tau >= 1 - 1e-9) land();
      else p.y = jumpY(tau, cfg);
    } else if (p.state === ST_FALL) {
      const s = t - p.fallT0;
      const y = p.fallY0 - cfg.fastFallSpeed * s - 0.5 * g * s * s;
      if (y <= 0) land();
      else p.y = y;
    } else if (p.state === ST_SLIDE) {
      if (t >= p.slideUntil - 1e-9) p.state = ST_RUN;
    }
    if (p.buf && t > p.bufUntil + 1e-9) p.buf = 0;
  }

  /** Engelle karşılaşma: turbo parçalar (+5), koruma süresinde parçalanır, kalkan patlar, yoksa çarpışma. */
  function hazard(o) {
    if (turboOn()) {
      if (o.type !== GAP) {
        o.smashed = true;
        o.smashT = t;
        smashes++;
        const pts = cfg.pointsSmash * mult();
        score += pts;
        emit(EV_SMASH, pts, 1, o);
      }
      return;
    }
    if (invulnerable()) {
      if (o.type !== GAP) {
        o.smashed = true;
        o.smashT = t;
        emit(EV_SMASH, 0, 0, o);
      }
      return;
    }
    if (shieldOn) {
      shieldOn = false;
      until[SHIELD] = -1;
      was[SHIELD] = false;
      shieldsUsed++;
      invulnUntil = t + cfg.shieldInvulnSec;
      if (o.type !== GAP) {
        o.smashed = true;
        o.smashT = t;
      }
      emit(EV_SHIELD, 0, 0, o);
      return;
    }
    phase = CRASHED;
    phaseT = t;
    crashType = o.type;
    emit(EV_CRASH, o.type, 0, o);
  }

  function collide() {
    const p = player;
    const sliding = p.state === ST_SLIDE;
    const airborne = p.state === ST_JUMP || p.state === ST_FALL;
    for (let c = 0; c < count && phase === RUNNING; c++) {
      const ch = chunkAt(c);
      if (ch.z0 > dist + box.pd || ch.z0 + L + 6 < dist - box.pd) continue;
      for (let i = 0; i < ch.nObs && phase === RUNNING; i++) {
        const o = ch.obs[i];
        if (o.smashed) continue;
        if (o.type === GAP) {
          if (o.crossed || !gapFall(o, p.lx, p.y, airborne, dist)) continue;
          o.crossed = true;
          hazard(o);
        } else if (obstacleHit(o, p.lx, p.y, sliding, dist, t, box)) hazard(o);
      }
    }
  }

  function takeStar(s, by) {
    s.taken = true;
    s.takenT = t;
    s.by = by;
    stars++;
    const pts = cfg.pointsStar * mult();
    score += pts;
    emit(EV_STAR, pts, by, s);
  }

  function collect() {
    const p = player;
    const magnet = t < until[MAGNET];
    const turbo = turboOn();
    const top = p.y + (p.state === ST_SLIDE ? cfg.playerRadius : 2 * cfg.playerRadius);
    const reach = magnet ? cfg.magnetRange : 1.5;
    for (let c = 0; c < count; c++) {
      const ch = chunkAt(c);
      if (ch.z0 > dist + reach + 1 || ch.z0 + L < dist - 2) continue;
      for (let i = 0; i < ch.nStars; i++) {
        const s = ch.stars[i];
        if (s.taken) continue;
        const dz = s.z - dist;
        if (dz < -1 || dz > reach) continue;
        const dl = Math.abs(s.lane - p.lx);
        if (magnet && dl <= cfg.magnetLanes + 1e-6) takeStar(s, BY_MAGNET);
        else if (turbo && dl < 0.5 && dz < 1.5) takeStar(s, BY_TURBO);
        else if (dl < 0.5 && Math.abs(dz) < 0.9 && s.y > p.y - 0.3 && s.y < top + 0.3) takeStar(s, BY_TOUCH);
      }
      if (ch.hasPower && !ch.power.taken) {
        const pw = ch.power;
        const dz = pw.z - dist;
        if (Math.abs(dz) < 1.2 && Math.abs(pw.lane - p.lx) < 0.5 + box.pw && p.y < POWER_Y + 1.2) takePower(pw);
      }
    }
  }

  function takePower(pw) {
    pw.taken = true;
    pw.takenT = t;
    powerups++;
    const pts = cfg.pointsPower * mult();
    score += pts;
    activate(pw.slot);
    emit(EV_POWER, pw.slot, pts, pw);
  }

  /** Gücü açar; tekrar alınan gücün süresi baştan başlar (spec 03 §5; kalan süre hiçbir zaman kısalmaz). */
  function activate(slot) {
    const dur = slot === MAGNET ? cfg.magnetSec : slot === SHIELD ? cfg.shieldSec : slot === TURBO ? cfg.turboSec : cfg.doubleSec;
    until[slot] = Math.max(until[slot], t + dur);
    if (slot === SHIELD) shieldOn = true;
    if (slot === TURBO) protectUntil = until[TURBO] + cfg.turboProtectSec;
    was[slot] = true;
  }

  function expire() {
    for (let s = 0; s < 4; s++) {
      if (!was[s] || t < until[s]) continue;
      was[s] = false;
      if (s === SHIELD) shieldOn = false;
      until[s] = -1;
      emit(EV_POWER_END, s);
    }
  }

  function step(dt) {
    distPrev = dist;
    player.lxPrev = player.lx;
    player.yPrev = player.y;
    steps++;
    t = steps * dt;
    if (phase === RUNNING) {
      const on = turboOn();
      turboK = on ? Math.min(1, turboK + dt / TURBO_IN_SEC) : Math.max(0, turboK - dt / TURBO_OUT_SEC);
      speed = baseSpeed(t, cfg) * (1 + (cfg.turboMult - 1) * turboK);
      const dd = speed * dt;
      dist += dd;
      meterAcc += dd;
      while (meterAcc >= 1) {
        meterAcc -= 1;
        meters++;
        score += cfg.pointsPerMeter * mult();
      }
      updatePlayer();
      recycle();
      collide();
      if (phase === RUNNING) {
        collect();
        expire();
        const lv = levelAt(t, cfg);
        if (lv !== level) {
          level = lv;
          emit(EV_LEVEL, lv);
        }
        if (t >= cfg.maxDurationSec - 1e-9) {
          phase = COMPLETE;
          phaseT = t;
          emit(EV_COMPLETE);
        }
      }
    } else {
      // Oyun sonu anı (görsel): çarpışmada ağır çekim ve duruş, tamamlanınca yavaşlayarak koşmaya devam
      const s = t - phaseT;
      if (phase === CRASHED) {
        timeScale = s < cfg.crashSlowSec ? cfg.crashSlowScale : 1;
        // Engele çarpınca dünya hemen durur (engel ve parçalar kameranın önünde kalır); boşlukta düşerek yavaşlar
        speed *= Math.exp(-dt * (crashType !== GAP ? 9 : s < cfg.crashSlowSec ? 1.5 : 5));
        dist += speed * dt * timeScale;
      } else {
        timeScale = 1;
        speed = Math.max(cfg.speedBase * 0.5, speed * Math.exp(-dt * 0.6));
        dist += speed * dt;
        updatePlayer();
      }
      recycle();
    }
  }

  return {
    cfg,
    seed: normSeed,
    player,
    until,
    step,
    command,
    /** Etkin parçaları sırayla gezer (sahne ve bot). */
    forEachChunk(fn) {
      for (let i = 0; i < count; i++) fn(chunkAt(i));
    },
    /** i. etkin parça (0 = en arkadaki); kare döngüsünde kapanış (closure) ayırmadan gezmek için `chunkCount` ile. */
    chunk(i) {
      return chunkAt(i);
    },
    /** Olayları okur ve boşaltır. Olay nesneleri yeniden kullanılır — saklamayın. */
    drainEvents(fn) {
      while (evCount > 0) {
        const e = events[evHead];
        evHead = (evHead + 1) % EVENT_CAP;
        evCount--;
        fn(e);
      }
    },
    /** Güç etkin mi (yuva 0–3)? */
    active(slot) {
      return slot === SHIELD ? shieldOn : t < until[slot];
    },
    /** Gücün kalan süresi (sn; kapalıysa 0). */
    remaining(slot) {
      if (slot === SHIELD && !shieldOn) return 0;
      return Math.max(0, until[slot] - t);
    },
    /** Test kancası: gücü `untilT` anına dek açık tutar (en kötü durum sınırı testi). */
    force(slot, untilT) {
      until[slot] = untilT;
      was[slot] = true;
      if (slot === SHIELD) shieldOn = true;
      if (slot === TURBO) protectUntil = untilT + cfg.turboProtectSec;
    },
    stats() {
      return { distance: meters, stars, powerups, turboSmashes: smashes, shieldsUsed };
    },
    get generator() {
      return gen.stats;
    },
    get t() {
      return t;
    },
    get steps() {
      return steps;
    },
    get dist() {
      return dist;
    },
    get distPrev() {
      return distPrev;
    },
    get speed() {
      return speed;
    },
    get turboK() {
      return turboK;
    },
    get phase() {
      return phase;
    },
    get phaseT() {
      return phaseT;
    },
    get timeScale() {
      return timeScale;
    },
    get score() {
      return score;
    },
    get stars() {
      return stars;
    },
    get powerups() {
      return powerups;
    },
    get meters() {
      return meters;
    },
    get level() {
      return level;
    },
    get shieldOn() {
      return shieldOn;
    },
    get invulnUntil() {
      return invulnUntil;
    },
    get protectUntil() {
      return protectUntil;
    },
    get invulnerable() {
      return invulnerable();
    },
    get crashType() {
      return crashType;
    },
    get box() {
      return box;
    },
    get chunkCount() {
      return count;
    },
  };
}
