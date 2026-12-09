/** `maxPlausibleScore` — oyun spec'lerindeki formüller config'ten okunur (API.md §8). Sunucu aynı veriyi kullanır. */

/**
 * @param {{ maxPlausible?: { perSecond?: number, perMs?: number } } | undefined} meta `arena.games.<id>`
 * @param {number} durationMs
 * @returns {number}
 */
export function maxPlausibleScore(meta, durationMs) {
  const f = meta?.maxPlausible || {};
  const ms = Math.max(0, Number(durationMs) || 0);
  if (f.perSecond) return Math.ceil(ms / 1000) * f.perSecond;
  if (f.perMs) return Math.ceil(ms / f.perMs);
  return 0;
}

/** Sonuç geçerli mi? Geçersizse hata kodu döner (API.md §6.4). */
export function validateResult(meta, { score, tieBreaker = 0, durationMs, stats = {} }, { maxDurationMs = 1_800_000 } = {}) {
  if (!Number.isInteger(durationMs) || durationMs < 1000 || durationMs > maxDurationMs) return 'bad_request';
  if (!Number.isFinite(tieBreaker) || tieBreaker < 0) return 'bad_request';
  if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return 'bad_request';
  const keys = Object.keys(stats);
  if (keys.length > 16 || keys.some((k) => !/^[A-Za-z0-9_]{1,32}$/.test(k) || !Number.isFinite(stats[k]))) return 'bad_request';
  if (typeof score !== 'number' || Number.isNaN(score)) return 'bad_request';
  if (!Number.isInteger(score) || score < 0) return 'implausible_score'; // sunucuyla aynı (422)
  if (score > maxPlausibleScore(meta, durationMs)) return 'implausible_score';
  return null;
}
