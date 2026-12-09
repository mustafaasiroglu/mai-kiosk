/**
 * Yıldız Koşusu — elle tasarlanmış desen kütüphanesi (spec 03 §6: en az 24 desen, her seviyeden en az 6; burada 32).
 * Her desen 40 m'lik bir parçayı doldurur: engel sıraları, yıldızlar ve olası güç noktaları. Saf veri (DOM'suz).
 *
 * Sıra gösterimi: üç şerit (sol · orta · sağ) için bir karakter — '.' boş, 'L' alçak engel, 'B' yüksek kiriş, 'W' duvar,
 * 'G' boşluk (`gap` m, varsayılan 4), 'M' gezgin blok (iki komşu şeritte yazılır: 'MM.' → sol↔orta arasında kayar).
 * `z` sıranın parça içindeki başlangıcıdır (m). Yıldızlar: `line(şerit, z, adet, aralık)` yerde dizi, `arc(şerit, sıra)`
 * o sıradaki engelin üstünden zıplama yayı (spec 03 §5), `under(şerit, sıra)` kirişin altından kayma hizasında.
 * `spot(şerit, z)` güç adayı (üretici, 12–18 sn'de bir zamanı gelen gücü buraya koyar).
 *
 * Adalet (spec 03 §4) desen düzeyinde sağlanır ve `tests/patterns.test.js` + `tests/generator.test.js` ile denetlenir:
 * her sırada en az bir geçilebilir seçenek; sıralar arası (kenardan kenara) ≥ seviyenin en yüksek hızı × 0,55 sn;
 * parçanın başında ve sonunda bunun yarısı kadar boşluk (komşu parçayla da kural 2); yıldızlar engele götürmez;
 * güç noktasının önündeki 10 m'de o şeritte engel yok; yıldız sayısı seviye üst sınırının altında (K-84).
 * Desenler aynalanabilir (sol ↔ sağ); aynalama adaleti bozmaz.
 */

const row = (z, o, gap = 4) => ({ z, o, gap });
const line = (lane, z, n, step) => ({ kind: 'line', lane, z, n, step });
const arc = (lane, rowIndex) => ({ kind: 'arc', lane, row: rowIndex });
const under = (lane, rowIndex) => ({ kind: 'under', lane, row: rowIndex });
const spot = (lane, z) => ({ lane, z });

/**
 * @typedef {{ z: number, o: string, gap: number }} PatternRow
 * @typedef {{ kind: 'line' | 'arc' | 'under', lane: number, z?: number, n?: number, step?: number, row?: number }} PatternStars
 * @typedef {{ id: string, levels: number[], w: number, rows: PatternRow[], stars: PatternStars[], spots: { lane: number, z: number }[] }} Pattern
 */

/** @returns {Pattern} */
function pattern(id, levels, w, rows, stars, spots = []) {
  return Object.freeze({ id, levels: Object.freeze(levels), w, rows: Object.freeze(rows), stars: Object.freeze(stars), spots: Object.freeze(spots) });
}

/** @type {readonly Pattern[]} */
export const PATTERNS = Object.freeze([
  // ---------- Seviye 1 (0–20 sn): tek şeritli engeller, bol yıldız ----------
  pattern('y1-orta-alcak', [1], 3, [row(14, '.L.')], [arc(1, 0), line(0, 6, 6, 3)], [spot(2, 24)]),
  pattern('y1-iki-yan', [1, 2], 3, [row(8, 'L..'), row(24, '..L')], [line(1, 4, 8, 4)], [spot(1, 30)]),
  pattern('y1-kiris', [1], 3, [row(16, '.B.')], [under(1, 0), line(2, 4, 6, 3)], [spot(0, 26)]),
  pattern('y1-duvar-sol-sag', [1, 2], 3, [row(10, 'W..'), row(26, '..W')], [line(1, 3, 10, 3.5)], [spot(0, 22)]),
  pattern('y1-alcak-kiris', [1, 2], 2, [row(8, 'L.L'), row(24, '.B.')], [arc(0, 0), line(2, 14, 6, 3.5)], [spot(0, 20)]),
  pattern('y1-orta-duvar', [1], 2, [row(14, '.W.')], [line(0, 4, 5, 3), line(2, 20, 5, 3)], [spot(1, 28)]),
  pattern('y1-yildiz-yolu', [1, 2, 3], 1, [], [line(1, 4, 10, 3.2)], [spot(0, 18)]),
  pattern('y1-merdiven', [1], 2, [row(6, 'L..'), row(18, '.L.'), row(30, '..L')], [line(2, 4, 6, 3.4), arc(1, 1)]),

  // ---------- Seviye 2 (20–50 sn): iki şeridi kapatan sıralar, boşluklar (25 sn'den) ----------
  pattern('y2-cift-duvar', [2], 3, [row(8, 'WW.'), row(26, '.WW')], [line(2, 2, 4, 3), line(0, 14, 7, 3)], [spot(0, 20)]),
  pattern('y2-atla-kay', [2], 2, [row(8, 'LLL'), row(26, 'BBB')], [arc(1, 0), under(1, 1)]),
  pattern('y2-bosluk-orta', [2], 3, [row(8, '.G.', 4), row(26, 'W.W')], [arc(1, 0), line(1, 16, 6, 3)], [spot(1, 30)]),
  pattern('y2-sag-sol', [2], 3, [row(7, '.WW'), row(24, 'WW.')], [line(0, 2, 4, 3.5), line(2, 10, 7, 3.5)]),
  pattern('y2-alcak-koridor', [2], 2, [row(8, 'LWL'), row(24, 'LWL')], [arc(0, 0), arc(0, 1)]),
  pattern('y2-kiris-kapisi', [2], 2, [row(9, 'BWB'), row(26, '.B.')], [under(0, 0), line(0, 14, 6, 3.4)], [spot(2, 30)]),
  pattern('y2-cift-bosluk', [2], 2, [row(8, 'GG.', 5), row(28, '..L')], [line(2, 2, 5, 3), arc(2, 1)]),
  pattern('y2-zikzak-alcak', [2], 2, [row(7, 'L.W'), row(25, 'W.L')], [line(1, 3, 10, 3.2)], [spot(1, 16)]),

  // ---------- Seviye 3 (50–90 sn): sık kombinasyonlar, gezgin blok (60 sn'den) ----------
  pattern('y3-zikzak-duvar', [3], 3, [row(9, 'WW.'), row(27.5, '.WW')], [line(2, 1, 4, 3.2), line(0, 14, 6, 3.5)], [spot(0, 18)]),
  pattern('y3-atla-kay', [3], 3, [row(9, 'LLW'), row(27.5, 'BWB')], [arc(0, 0), under(0, 1)]),
  pattern('y3-bosluk-duvar', [3], 2, [row(9, 'G.W', 3), row(29.5, 'W..')], [arc(0, 0), line(1, 4, 5, 4)], [spot(2, 18)]),
  pattern('y3-kiris-tuneli', [3], 2, [row(9, 'BBB'), row(27.5, 'W.W')], [under(1, 0), line(1, 16, 5, 3.5)]),
  pattern('y3-gezgin', [3, 4], 3, [row(14, 'MM.')], [line(2, 4, 8, 3.8)], [spot(2, 26)]),
  pattern('y3-orta-koridor', [3], 2, [row(9, 'W.W'), row(27.5, 'LLL')], [line(1, 1, 4, 3.5), arc(1, 1)]),
  pattern('y3-alcak-bosluk', [3], 2, [row(9, 'L.G', 3), row(29.5, '.W.')], [line(1, 2, 4, 3.5), arc(2, 0)], [spot(0, 18)]),
  pattern('y3-gezgin-alcak', [3], 2, [row(9, 'MM.'), row(28, '..L')], [line(2, 2, 4, 3), arc(2, 1)]),

  // ---------- Seviye 4 (90+ sn): parça başına en çok iki sıra (34 m/s'de 0,55 sn = 18,7 m) ----------
  pattern('y4-zikzak', [4], 3, [row(9.5, 'WW.'), row(29.5, '.WW')], [line(2, 1, 4, 3), line(0, 16, 4, 4.5)]),
  pattern('y4-atla-kay', [4], 3, [row(9.5, 'LLL'), row(29.5, 'BBB')], [arc(1, 0), under(1, 1)]),
  pattern('y4-duvar-alcak', [4], 2, [row(9.5, 'WLW'), row(29.5, 'LWL')], [arc(1, 0)]),
  pattern('y4-genis-bosluk', [4], 2, [row(10, 'GG.', 5)], [line(2, 2, 3, 4), arc(1, 0)], [spot(2, 24)]),
  pattern('y4-kiris-duvar', [4], 2, [row(9.5, 'BWW'), row(29.5, 'WWB')], [under(0, 0), under(2, 1)]),
  pattern('y4-gezgin-sag', [4], 2, [row(12, '.MM')], [line(0, 3, 8, 4)], [spot(0, 26)]),
  pattern('y4-duvar-bosluk', [4], 2, [row(12, '.WG', 4)], [arc(2, 0), line(0, 4, 3, 5)], [spot(0, 26)]),
  pattern('y4-kapi', [4], 3, [row(9.5, 'WBW'), row(29.5, 'WLW')], [under(1, 0), arc(1, 1)]),
]);

/**
 * Başlangıç (spec 03 §3): ilk 5 sn boş yol, ardından ipucu glifleri sırayla ve her biri ilgili engelin hemen önünde:
 * "← → kaydır" ilk alçak engelin (≈ 5 sn) önünde, "↑ zıpla" tam alçak sıranın (≈ 7,5 sn), "↓ kay" tam kiriş sırasının
 * (≈ 10 sn) önünde. Duvar (15 sn) ve boşluk (25 sn) normal desenlerle gelir. `hints`: [glif, z].
 */
export const OPENING = Object.freeze([
  Object.freeze({ id: 'acilis-bos-yol', rows: [], stars: [line(1, 14, 8, 3)], hints: [] }),
  Object.freeze({ id: 'acilis-kaydir', rows: [row(36, '.L.')], stars: [line(0, 8, 4, 3.5), line(2, 22, 4, 3.5)], hints: [[0, 24]] }),
  Object.freeze({ id: 'acilis-zipla', rows: [row(30, 'LLL')], stars: [line(0, 4, 3, 3.5), arc(1, 0)], hints: [[1, 19]] }),
  Object.freeze({ id: 'acilis-kay', rows: [row(29.5, 'BBB')], stars: [line(1, 2, 3, 3), under(1, 0)], hints: [[2, 18]] }),
]);

/** İpucu glif metinleri (spec 03 §3; tr-TR). */
export const HINT_TEXTS = Object.freeze(['← → kaydır', '↑ zıpla', '↓ kay']);

/** Sıra karakteri → engel türü (world.js sabitleri) — 0 boş. */
export const CELL = Object.freeze({ '.': 0, L: 1, B: 2, W: 3, G: 4, M: 5 });

/** Aynalanmış sıra metni (sol ↔ sağ). */
export function mirrorRow(o) {
  return o.length === 3 ? o[2] + o[1] + o[0] : o;
}
