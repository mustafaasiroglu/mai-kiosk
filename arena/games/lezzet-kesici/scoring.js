/**
 * Lezzet Kesici — puanlama (spec 02 §5). Saf fonksiyonlar + küçük durum nesnesi; DOM yok, Node'da test edilir
 * (`tests/scoring.test.js`).
 *
 * - Ürün: `10 × seri çarpanı`, Yıldız Yağmuru'nda ayrıca ×2.
 * - Seri çarpanı, kesimden ÖNCEKİ seriyle belirlenir: 0–9 → ×1, 10–24 → ×2, 25+ → ×3 (K-61). Böylece HUD'daki
 *   "×2 · SERİ 10" chip'i bir sonraki kesimin çarpanını gösterir.
 * - Kombo: tek hamlede N ≥ 3 ürün → `(N − 2) × 10` bonus; seri çarpanından ve Yıldız Yağmuru'ndan etkilenmez (K-61).
 * - Kuyruklu yıldız: +25. Bulut: puan düşmez, seri sıfırlanır. Kaçırılan ürün: seri sıfırlanır.
 */

/** @param {number} streak @param {{ streakX2: number, streakX3: number }} cfg */
export function streakMultiplier(streak, cfg) {
  return streak >= cfg.streakX3 ? 3 : streak >= cfg.streakX2 ? 2 : 1;
}

/**
 * Bir ürünün puanı.
 * @param {number} streakBefore kesimden önceki seri
 * @param {boolean} starRain Yıldız Yağmuru etkin mi
 * @param {{ productPoints: number, starRainMultiplier: number, streakX2: number, streakX3: number }} cfg
 */
export function productPoints(streakBefore, starRain, cfg) {
  return cfg.productPoints * streakMultiplier(streakBefore, cfg) * (starRain ? cfg.starRainMultiplier : 1);
}

/** Kombo bonusu: N ≥ comboMin → (N − comboMin + 1) × comboPoints (varsayılanlarla `(N − 2) × 10`), aksi 0. */
export function comboBonus(n, cfg) {
  return n >= cfg.comboMin ? (n - cfg.comboMin + 1) * cfg.comboPoints : 0;
}

/**
 * Oyun boyunca puan durumu. Yöntemler ayırmasızdır (kare başına çağrılabilir).
 * @param {Record<string, number>} cfg
 */
export function createScore(cfg) {
  const s = {
    score: 0,
    streak: 0,
    longestStreak: 0,
    maxCombo: 0,
    sliced: 0,
    missed: 0,
    halleys: 0,
    cloudsHit: 0,
    /** Ürün kesildi; kazanılan puanı döndürür. */
    product(starRain) {
      const pts = productPoints(s.streak, starRain, cfg);
      s.score += pts;
      s.sliced++;
      s.streak++;
      if (s.streak > s.longestStreak) s.longestStreak = s.streak;
      return pts;
    },
    /** Ürün ekranı alttan terk etti. */
    miss() {
      s.missed++;
      s.streak = 0;
    },
    /** Buluta dokunuldu (−5 sn ayrıca uygulanır). */
    cloud() {
      s.cloudsHit++;
      s.streak = 0;
    },
    /** Kuyruklu yıldız yakalandı. */
    comet() {
      s.halleys++;
      s.score += cfg.cometPoints;
      return cfg.cometPoints;
    },
    /** Hamle bitti: N ürünlük kombo bonusunu ekler ve döndürür (N < 3 → 0). */
    swipe(n) {
      const bonus = comboBonus(n, cfg);
      if (bonus > 0) {
        s.score += bonus;
        if (n > s.maxCombo) s.maxCombo = n;
      }
      return bonus;
    },
    /** Şu anki çarpan (bir sonraki ürüne uygulanacak). */
    get multiplier() {
      return streakMultiplier(s.streak, cfg);
    },
  };
  return s;
}
