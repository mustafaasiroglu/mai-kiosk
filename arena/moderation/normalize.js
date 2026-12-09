/**
 * Yıldız Arena — Katman 1 isim denetimi (yerel kural + liste).
 * Tarayıcıda ve Node'da aynı kod çalışır; Python eşi `arena/server/normalize.py`.
 * Sözleşme: `arena/API.md` §2–§3. Ortak vektörler: `arena/moderation/test-vectors.json`.
 * Bu modül ağ çağrısı yapmaz ve gizli değer içermez.
 */

/** Türkçe harfleri ASCII'ye katlama tablosu (spec 01 §4.1-2; şapkalı harfler de katlanır). */
const FOLD = { 'ı': 'i', 'ğ': 'g', 'ü': 'u', 'ş': 's', 'ö': 'o', 'ç': 'c', 'â': 'a', 'î': 'i', 'û': 'u' };
/** Leet dönüşümü (spec 01 §4.1-3). */
const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i', '|': 'i', '€': 'e' };
const NAME_RE = /^[A-ZÇĞİÖŞÜ0-9]+(?: [A-ZÇĞİÖŞÜ0-9]+)*$/u;

/** Kullanıcıya gösterilen sabit mesajlar (hangi kelimenin takıldığı asla söylenmez). */
export const MESSAGES = Object.freeze({
  blocked: 'Bu isim tabloya uygun değil. Başka bir isim dener misin?',
  reserved: 'Bu isim ayrılmış. Lütfen kendi ismini yaz.',
  min: 'En az 2 karakter.',
  max: 'En fazla 12 karakter.',
  chars: 'Yalnızca harf, rakam ve tek boşluk kullanabilirsin.',
  spaces: 'En fazla 2 boşluk kullanabilirsin.',
});

/**
 * Görünen isim: NFC → kırp → boşlukları teke indir → tr-TR büyük harf.
 * @param {unknown} raw
 * @returns {string}
 */
export function displayName(raw) {
  return String(raw ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleUpperCase('tr-TR');
}

/**
 * Biçim denetimi (spec 01 §3.1 + karar K-41). Uzunluk boşluklar hariç sayılır (2–12);
 * en fazla 2 tek boşluk. Geçerliyse `null`, değilse 'min' | 'max' | 'chars' | 'spaces'.
 * @param {string} display `displayName()` çıktısı
 * @param {{min?: number, max?: number, maxSpaces?: number}} [limits]
 * @returns {null | 'min' | 'max' | 'chars' | 'spaces'}
 */
export function formatCheck(display, { min = 2, max = 12, maxSpaces = 2 } = {}) {
  const len = [...display.replace(/ /g, '')].length;
  if (len < min) return 'min';
  if (len > max) return 'max';
  if (!NAME_RE.test(display)) return 'chars';
  if ((display.match(/ /g) || []).length > maxSpaces) return 'spaces';
  return null;
}

function fold(text) {
  let out = '';
  for (const ch of text) {
    if (ch === '\u0307') continue;
    out += FOLD[ch] ?? ch;
  }
  return out;
}

/**
 * @typedef {{ whole: string, tokens: string[], joined: string, collapsed: string }} NameVariant
 * @typedef {{ plain: NameVariant, leet: NameVariant }} NormalizedName
 */

function variant(base, leet) {
  const mapped = leet ? [...base].map((ch) => LEET[ch] ?? ch).join('') : base;
  const whole = mapped.replace(/\s+/gu, ' ').trim();
  const tokens = whole.split(' ').map((t) => t.replace(/[^a-z0-9]/g, '')).filter(Boolean);
  const joined = whole.replace(/[^a-z0-9]/g, '');
  const collapsed = joined.replace(/(.)\1+/g, '$1');
  return { whole, tokens, joined, collapsed };
}

/**
 * Normalizasyon (spec 01 §4.1): tr-TR küçük harf → ASCII katlama → `plain` ve `leet` varyantları.
 * @param {unknown} raw
 * @returns {NormalizedName}
 */
export function normalizeName(raw) {
  const base = fold(String(raw ?? '').normalize('NFC').toLocaleLowerCase('tr-TR'));
  return { plain: variant(base, false), leet: variant(base, true) };
}

/**
 * Liste öğelerini isimle aynı işlemlerden geçirir.
 * @param {{substring: string[], tokenExact: string[], reserved: string[], allowlist: string[]}} list
 */
export function compileList(list) {
  const plain = (entry) => normalizeName(entry).plain;
  return {
    allow: new Set(list.allowlist.map((e) => plain(e).whole).filter(Boolean)),
    reserved: new Set(list.reserved.flatMap((e) => { const p = plain(e); return [p.whole, p.joined]; }).filter(Boolean)),
    substring: [...new Set(list.substring.map((e) => plain(e).collapsed).filter(Boolean))],
    token: new Set(list.tokenExact.map((e) => plain(e).joined).filter(Boolean)),
  };
}

/**
 * Katman 1 kararı. Sıra: allowlist → reserved → substring → tokenExact → biçim.
 * @param {unknown} raw Kullanıcının yazdığı ham isim
 * @param {ReturnType<typeof compileList>} compiled
 * @param {{min?: number, max?: number, maxSpaces?: number}} [limits]
 * @returns {{ code: 'ok'|'blocked'|'reserved'|'format', name: string, key: string, reason?: 'min'|'max'|'chars'|'spaces', allowlisted?: boolean }}
 */
export function checkLocal(raw, compiled, limits = {}) {
  const n = normalizeName(raw);
  const variants = [n.plain, n.leet];
  const name = displayName(raw);
  const key = n.plain.whole;
  const allowlisted = compiled.allow.has(n.plain.whole);
  if (!allowlisted) {
    if (variants.some((v) => compiled.reserved.has(v.whole) || compiled.reserved.has(v.joined))) return { code: 'reserved', name, key };
    if (variants.some((v) => compiled.substring.some((e) => v.collapsed.includes(e)))) return { code: 'blocked', name, key };
    if (variants.some((v) => v.tokens.some((t) => compiled.token.has(t)) || compiled.token.has(v.joined) || compiled.token.has(v.collapsed))) {
      return { code: 'blocked', name, key };
    }
  }
  const reason = formatCheck(name, limits);
  if (reason) return { code: 'format', name, key, reason };
  return { code: 'ok', name, key, allowlisted };
}

/** Kod + nedenden kullanıcı mesajı. */
export function messageFor(code, reason) {
  if (code === 'format') return MESSAGES[reason] || MESSAGES.chars;
  return MESSAGES[code] || '';
}
