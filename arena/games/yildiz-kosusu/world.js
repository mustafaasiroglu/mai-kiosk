/**
 * Yıldız Koşusu — dünya sabitleri ve saf yardımcılar (DOM'suz; simülasyon, üretici, adalet denetimi, bot ve sahne ortak
 * kullanır). Birimler: metre ve saniye; yanal konum "şerit birimi" (0 = sol şerit merkezi, 1 = orta, 2 = sağ).
 *
 * - Hız eğrisi (spec 03 §6): v(t) = min(14 + 0,18 · t, 34) m/s. Üretici dünyayı yalnız tohumdan üretir; seviye ve engel
 *   türü açılışları bu eğrinin "nominal" mesafesine çevrilir (turbosuz oyuncunun t anındaki mesafesi, K-81).
 * - Engel ölçüleri görselle birebir aynıdır (hitbox = görsel); affedicilik oyuncu hitbox'ındadır (%15 küçük, spec 03 §7).
 */

export const LOW = 1;
export const BEAM = 2;
export const WALL = 3;
export const GAP = 4;
export const MOVER = 5;
export const TYPE_NAMES = Object.freeze({ [LOW]: 'low', [BEAM]: 'beam', [WALL]: 'wall', [GAP]: 'gap', [MOVER]: 'mover' });

/**
 * Engel ölçüleri: `hw` yarım genişlik (şerit birimi), `y0`–`y1` yükseklik aralığı (m), `len` derinlik (m; boşlukta desen
 * verir, 3–5 m). Alçak engel diz boyu, kiriş baş hizasında (altı boş: kayan oyuncu altından geçer), duvar tam boy
 * (zıplanamaz), gezgin blok iki komşu şerit arasında yavaşça kayar.
 */
export const OBSTACLE = Object.freeze({
  [LOW]: Object.freeze({ hw: 0.39, y0: 0, y1: 0.6, len: 0.9 }),
  [BEAM]: Object.freeze({ hw: 0.46, y0: 0.72, y1: 1.08, len: 0.4 }),
  [WALL]: Object.freeze({ hw: 0.46, y0: 0, y1: 2.6, len: 0.6 }),
  [GAP]: Object.freeze({ hw: 0.5, y0: -50, y1: 0, len: 4 }),
  [MOVER]: Object.freeze({ hw: 0.33, y0: 0, y1: 1.3, len: 1.1 }),
});

/** Gezgin bloğun bir gidiş-dönüş süresi (sn); iki şerit arasında yavaşça kayar. */
export const MOVER_PERIOD = 3.2;
/** Boşlukta "düşme" yalnız oyuncunun merkezi deliğin bu kadar içindeyse olur (kenar affı, m). */
export const GAP_EDGE = 0.25;
/** Yerdeki yıldızın merkez yüksekliği = koşan kürenin merkezi (m); kiriş altındaki yıldızlar kayan küre hizasında. */
export const STAR_Y = 0.55;
export const UNDER_Y = 0.3;
/** Güç öğesinin merkez yüksekliği (m). */
export const POWER_Y = 1.0;
/** Zıplama yayının üstündeki yıldız sayısı. */
export const ARC_STARS = 5;
/** Kiriş altındaki yıldız sayısı ve aralığı (m). */
export const UNDER_STARS = 3;
export const UNDER_STEP = 1.2;

/** Güç yuvaları (config'teki ürün sırası, spec 03 §5). */
export const MAGNET = 0;
export const SHIELD = 1;
export const TURBO = 2;
export const DOUBLE = 3;
export const POWER_IDS = Object.freeze(['magnet', 'shield', 'turbo', 'double']);

/** Taban hız (m/s), turbo hariç. */
export function baseSpeed(t, cfg) {
  const v = cfg.speedBase + cfg.speedPerSec * Math.max(0, t);
  return v < cfg.speedMax ? v : cfg.speedMax;
}

/** Hızın tavana ulaştığı an (sn). */
function rampEnd(cfg) {
  return cfg.speedPerSec > 0 ? Math.max(0, (cfg.speedMax - cfg.speedBase) / cfg.speedPerSec) : 0;
}

/** Turbosuz oyuncunun t anındaki mesafesi (m): ∫ v. */
export function nominalDistance(t, cfg) {
  const tt = Math.max(0, t);
  const tm = rampEnd(cfg);
  if (cfg.speedPerSec > 0 && tt <= tm) return cfg.speedBase * tt + 0.5 * cfg.speedPerSec * tt * tt;
  const dm = cfg.speedBase * tm + 0.5 * Math.max(0, cfg.speedPerSec) * tm * tm;
  const v = cfg.speedPerSec > 0 ? cfg.speedMax : Math.min(cfg.speedBase, cfg.speedMax);
  return dm + v * (tt - tm);
}

/** `nominalDistance`'ın tersi: d metreye turbosuz kaç saniyede varılır. */
export function nominalTime(d, cfg) {
  const dd = Math.max(0, d);
  const tm = rampEnd(cfg);
  const dm = nominalDistance(tm, cfg);
  if (cfg.speedPerSec > 0 && dd <= dm) {
    const a = cfg.speedPerSec;
    const b = cfg.speedBase;
    return (-b + Math.sqrt(b * b + 2 * a * dd)) / a;
  }
  const v = cfg.speedPerSec > 0 ? cfg.speedMax : Math.min(cfg.speedBase, cfg.speedMax);
  return tm + (dd - dm) / v;
}

/** Nominal hız (m/s): turbosuz oyuncunun d metredeki hızı. Gerçek taban hız bunu geçemez (turbo zamanı öne almaz). */
export function speedAtDistance(d, cfg) {
  return baseSpeed(nominalTime(d, cfg), cfg);
}

/** Zorluk seviyesi (spec 03 §6): 0–20 sn 1, 20–50 sn 2, 50–90 sn 3, 90+ sn 4. */
export function levelAt(t, cfg) {
  if (t < cfg.level2At) return 1;
  if (t < cfg.level3At) return 2;
  if (t < cfg.level4At) return 3;
  return 4;
}

/** Seviyenin (bir parça payıyla) en yüksek nominal hızı: desen aralıkları bununla doğrulanır. */
export function levelMaxSpeed(level, cfg) {
  const end = level === 1 ? cfg.level2At : level === 2 ? cfg.level3At : level === 3 ? cfg.level4At : Infinity;
  return baseSpeed(end + 3, cfg);
}

/** Engel türünün ilk çıktığı an (sn, spec 03 §4 tablosu). */
export function unlockSec(type, cfg) {
  switch (type) {
    case LOW: return cfg.lowFromSec;
    case BEAM: return cfg.beamFromSec;
    case WALL: return cfg.wallFromSec;
    case GAP: return cfg.gapFromSec;
    case MOVER: return cfg.moverFromSec;
    default: return Infinity;
  }
}

/** Parça başına yıldız üst sınırı (K-84). */
export function starCap(level, cfg) {
  return [0, cfg.starCap1, cfg.starCap2, cfg.starCap3, cfg.starCap4][Math.max(1, Math.min(4, level))];
}

/**
 * Oyuncu hitbox'ı (şerit uzayında AABB, spec 03 §7): görsel küreden `hitboxShrink` (%15) küçük, kürenin merkezine göre
 * (altta ve üstte eşit af payı). `pw` yanal yarım genişlik (şerit birimi), `pd` z yarım derinliği (m), `h` ayaktaki
 * yükseklik (m), `b` ayaktayken alt kenarın küre altından yüksekliği, `r` görsel yarıçap. Kayarken küre dikeyde %50
 * basılır: hitbox yüksekliği yarıya iner (`h / 2`), merkezi basık kürenin merkezidir.
 */
export function playerBox(cfg) {
  const k = 1 - cfg.hitboxShrink;
  const r = cfg.playerRadius;
  return { pw: (k * r) / cfg.laneWidth, pd: k * r, h: 2 * k * r, b: r - k * r, r };
}

/** Oyuncu hitbox'ının dikey aralığı (y = kürenin alt noktası) → `out` = { y0, y1 }. */
export function playerSpan(box, y, sliding, out) {
  if (sliding) {
    const c = y + box.r * 0.5;
    out.y0 = c - box.h * 0.25;
    out.y1 = c + box.h * 0.25;
  } else {
    out.y0 = y + box.b;
    out.y1 = y + box.b + box.h;
  }
  return out;
}

/** Gezgin bloğun yanal konumu (şerit birimi): `lane` ↔ `lane + 1` arasında kosinüsle salınır. */
export function moverX(o, t) {
  return o.lane + 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / MOVER_PERIOD + o.phase);
}

const scratchSpan = { y0: 0, y1: 0 };

/**
 * Şerit uzayında AABB çarpışması (boşluk hariç): yanal (şerit birimi) + yükseklik + z aralığı. Gezgin bloğun yanal
 * konumu `t` anında hesaplanır.
 * @param {{ type: number, lane: number, z: number, len: number, phase?: number }} o
 * @param {number} lx  oyuncunun yanal konumu (şerit birimi)
 * @param {number} y   kürenin alt noktası (m)
 * @param {boolean} sliding
 * @param {number} dist  oyuncunun z'si (parça koordinatı, m)
 * @param {number} t   oyun saati (sn)
 * @param {ReturnType<typeof playerBox>} box
 */
export function obstacleHit(o, lx, y, sliding, dist, t, box) {
  if (!(o.z < dist + box.pd && o.z + o.len > dist - box.pd)) return false;
  const d = OBSTACLE[o.type];
  const ox = o.type === MOVER ? moverX(o, t) : o.lane;
  if (Math.abs(lx - ox) >= box.pw + d.hw) return false;
  playerSpan(box, y, sliding, scratchSpan);
  return scratchSpan.y0 < d.y1 && scratchSpan.y1 > d.y0;
}

/** Boşluk: yerdeyken merkez deliğin içindeyse (kenar affıyla) düşülür. */
export function gapFall(o, lx, y, airborne, dist) {
  if (airborne || y > 1e-6) return false;
  if (!(dist > o.z + GAP_EDGE && dist < o.z + o.len - GAP_EDGE)) return false;
  return Math.abs(lx - o.lane) < 0.45;
}

/** Zıplama yayı (spec 03 §2): τ ∈ [0, 1] → kürenin alt noktasının yüksekliği; tepe `jumpHeight` (τ = 0,5). */
export function jumpY(tau, cfg) {
  if (!(tau > 0) || !(tau < 1)) return 0;
  return 4 * cfg.jumpHeight * tau * (1 - tau);
}

/** Yerçekimi (m/s²): zıplama yayıyla aynı (hızlı inişte de kullanılır). */
export function gravity(cfg) {
  return (8 * cfg.jumpHeight) / (cfg.jumpSec * cfg.jumpSec);
}

/** Yanal örtüşme (şerit birimi): oyuncu merkezi `lx`, engel merkezi `ox`, yarım genişlik `hw`. */
export function lateralOverlap(lx, pw, ox, hw) {
  return Math.abs(lx - ox) < pw + hw;
}

/** ease-out (kübik) — şerit değişimi tween'i. */
export function easeOut(k) {
  const c = k < 0 ? 0 : k > 1 ? 1 : k;
  const u = 1 - c;
  return 1 - u * u * u;
}
