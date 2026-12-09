/** Yıldız Arena — DOM'suz küçük yardımcılar (tarayıcı + Node testleri). */

export const MINUTE_MS = 60_000;

/** RFC 4122 v4 UUID. */
export function uuid() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const isUuid = (s) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);

/** İstanbul takvim günü (sabit UTC+03:00, karar K-17) → 'YYYY-MM-DD'. */
export function istanbulDay(value, offsetMin = 180) {
  const t = typeof value === 'number' ? value : Date.parse(value);
  return new Date(t + offsetMin * MINUTE_MS).toISOString().slice(0, 10);
}

export const formatNumber = (n) => new Intl.NumberFormat('tr-TR').format(Math.round(Number(n) || 0));
export const trUpper = (s) => String(s ?? '').toLocaleUpperCase('tr-TR');

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Zaman aşımlı AbortSignal (isteğe bağlı dış sinyalle birleşik). */
export function timeoutSignal(ms, outer) {
  const t = AbortSignal.timeout(ms);
  return outer ? AbortSignal.any([outer, t]) : t;
}

/** `v1.<expiresAt>.<moderation>.<imza>` jetonundan süre ve düzeyi okur (imzayı doğrulamaz). */
export function parseNameToken(token) {
  const m = /^v1\.(\d{9,12})\.(full|partial|local)\.[A-Za-z0-9_-]{20,}$/.exec(token || '');
  return m ? { expiresAt: Number(m[1]) * 1000, moderation: m[2] } : null;
}

export function readJson(storage, key, fallback) {
  try {
    const v = storage?.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

export function writeJson(storage, key, value) {
  try {
    storage?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Sayıyı [min, max] aralığına sıkıştırır. */
export const clampNum = (v, min, max) => Math.min(max, Math.max(min, v));
