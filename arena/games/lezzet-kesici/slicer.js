/**
 * Lezzet Kesici — kesme girdisi (spec 02 §4). Saf ve ayırmasız; DOM'u bilmez, nesneleri de bilmez:
 * her hızlı parça için `hooks.cut(slot, x1, y1, x2, y2)`, her hamle sonunda `hooks.swipeEnd(slot)` çağrılır.
 *
 * - Her parmak (pointerId) için ayrı yuva; en fazla `maxPointers` (3) eşzamanlı parmak, fazlası yok sayılır.
 * - Kesme eşiği: iki ardışık nokta arasındaki hız ≥ `sliceSpeed` (0,55 H/s). Yavaş sürükleme kesmez.
 * - Dokunma kesmez: hamle, parmak indiği (ya da önceki hamlenin bittiği) noktadan en az `minTravel` uzaklaşmadan
 *   açılmaz; yerinde titreyen parmak bu yüzden hiçbir şey kesmez (K-63).
 * - Hamle: parmak kalkınca ya da `swipePauseMs`ten (150 ms) uzun süre hızlı hareket olmazsa biter. Kombo hamle içinde sayılır.
 * - Zaman birimi saniyedir (oyun saati); konumlar dünya birimi (H = 1).
 */

/**
 * @typedef {object} SliceSlot
 * @property {number} id pointerId (boşsa −1)
 * @property {boolean} active parmak ekranda mı
 * @property {number} x son nokta
 * @property {number} y
 * @property {number} t
 * @property {number} ax hamle açma çapası (iniş ya da son hamle sonu noktası)
 * @property {number} ay
 * @property {boolean} open hamle sürüyor mu
 * @property {number} n bu hamlede kesilen ürün sayısı (oyun doldurur)
 * @property {number} lastFast son hızlı parçanın zamanı
 * @property {number} cutX son kesim noktası (oyun doldurur)
 * @property {number} cutY
 * @property {number} dirX kesim yönü (birim vektör, yumuşatılmış)
 * @property {number} dirY
 */

/**
 * @param {{ sliceSpeed: number, minTravel: number, swipePauseMs: number, maxPointers: number }} cfg
 * @param {{ cut(slot: SliceSlot, x1: number, y1: number, x2: number, y2: number): void, swipeEnd(slot: SliceSlot): void }} hooks
 */
export function createSlicer(cfg, hooks) {
  const threshold = cfg.sliceSpeed;
  const minTravel2 = cfg.minTravel * cfg.minTravel;
  const pause = cfg.swipePauseMs / 1000;
  const count = Math.max(1, Math.floor(cfg.maxPointers) || 3);
  /** @type {SliceSlot[]} */
  const slots = [];
  for (let i = 0; i < count; i++) {
    slots.push({ id: -1, active: false, x: 0, y: 0, t: 0, ax: 0, ay: 0, open: false, n: 0, lastFast: 0, cutX: 0, cutY: 0, dirX: 1, dirY: 0 });
  }

  function find(id) {
    for (let i = 0; i < count; i++) if (slots[i].active && slots[i].id === id) return slots[i];
    return null;
  }

  function endSwipe(s) {
    if (!s.open) return;
    hooks.swipeEnd(s);
    s.open = false;
    s.n = 0;
    s.ax = s.x;
    s.ay = s.y;
  }

  function move(s, x, y, t) {
    const dt = t - s.t;
    // Aynı (ya da geri giden) zaman damgası: nokta biriktirilir, sonraki noktayla tek parça olarak değerlendirilir.
    if (!(dt > 0)) return;
    if (s.open && t - s.lastFast > pause) endSwipe(s);
    const dx = x - s.x;
    const dy = y - s.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    let fast = dist / dt >= threshold;
    let opened = false;
    if (fast && !s.open) {
      const ox = x - s.ax;
      const oy = y - s.ay;
      if (ox * ox + oy * oy < minTravel2) fast = false;
      else {
        s.open = true;
        s.n = 0;
        opened = true;
      }
    }
    if (fast) {
      s.lastFast = t;
      if (opened) {
        s.dirX = dx / dist;
        s.dirY = dy / dist;
      } else if (dist > 0) {
        // Kesim yönü: parça yönlerinin uzunluk ağırlıklı ortalaması (kısa ve titrek parçalar yönü bozmasın).
        const k = Math.min(1, dist / 0.05);
        let nx = s.dirX * (1 - k) + (dx / dist) * k;
        let ny = s.dirY * (1 - k) + (dy / dist) * k;
        const nl = Math.sqrt(nx * nx + ny * ny) || 1;
        nx /= nl;
        ny /= nl;
        s.dirX = nx;
        s.dirY = ny;
      }
      hooks.cut(s, s.x, s.y, x, y);
    }
    s.x = x;
    s.y = y;
    s.t = t;
  }

  return {
    slots,
    /** Parmak indi. Boş yuva yoksa (4. parmak) yok sayılır; `false` döner. */
    down(id, x, y, t) {
      if (find(id)) return true;
      let s = null;
      for (let i = 0; i < count; i++) if (!slots[i].active) { s = slots[i]; break; }
      if (!s) return false;
      s.id = id;
      s.active = true;
      s.x = x;
      s.y = y;
      s.t = t;
      s.ax = x;
      s.ay = y;
      s.open = false;
      s.n = 0;
      s.lastFast = t;
      return true;
    },
    move(id, x, y, t) {
      const s = find(id);
      if (s) move(s, x, y, t);
    },
    /** Parmak kalktı: son parça değerlendirilir, hamle biter. */
    up(id, x, y, t) {
      const s = find(id);
      if (!s) return;
      move(s, x, y, t);
      endSwipe(s);
      s.active = false;
      s.id = -1;
    },
    /** Oyun saati `t`: hızlı hareketi 150 ms'den uzun duran hamleleri bitirir (her adımda çağrılır). */
    flush(t) {
      for (let i = 0; i < count; i++) {
        const s = slots[i];
        if (s.active && s.open && t - s.lastFast > pause) endSwipe(s);
      }
    },
    /** Tüm hamleleri bitirir (kombolar sayılır); `release` → parmaklar da bırakılır (duraklatma, oyun sonu). */
    endAll(release) {
      for (let i = 0; i < count; i++) {
        const s = slots[i];
        if (!s.active) continue;
        endSwipe(s);
        if (release) {
          s.active = false;
          s.id = -1;
        }
      }
    },
    /** Ekrandaki (izlenen) parmak sayısı. */
    get active() {
      let n = 0;
      for (let i = 0; i < count; i++) if (slots[i].active) n++;
      return n;
    },
  };
}
