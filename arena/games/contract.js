/**
 * Yıldız Arena oyun sözleşmesi (spec 01 §6). Her oyun bunu uygular; platform (lobi, INTRO, isim, skor, liderlik)
 * oyunun dışındadır. Oyunlar yalnız `games/<gameId>/` klasörüne + `registry.js`'teki kendi satırlarına dokunur.
 *
 * @typedef {'lezzet-kesici'|'yildiz-kosusu'|'gofret-kulesi'|'_test'} GameId
 * @typedef {{ id: string, label: string, image: string, color: string, halves?: [string, string] }} ProductDef
 *   `image`: 'lab-base:<id>' (Lezzet Lab "Temel" SVG'si) | 'product:<id>' (gömülü resmi görsel) | 'assets/…' yolu.
 * @typedef {{ id: string, label: string, image: string, color: string, orb?: [string, string] | null }} MascotDef
 * @typedef {{ score: number, tieBreaker: number, durationMs: number, stats: Record<string, number> }} GameResult
 *
 * @typedef {object} ArenaGameProps
 * @property {{ id: string, name: string, mascot: MascotDef }} player
 * @property {ProductDef[]} products               config'ten 4 ürün
 * @property {Record<string, number>} config       oyun ayar sabitleri (spec varsayılanları + config)
 * @property {boolean} perfMode                    düşük efekt modu (DPR 1, yarı parçacık)
 * @property {boolean} muted
 * @property {number} seed                         tohum (stats.seed olarak kaydedilebilir)
 * @property {(score: number) => void} onScore     isteğe bağlı gösterge
 * @property {(result: GameResult) => void} onFinish  oyun bitince TEK kez
 * @property {() => void} onExit                   oyun kendi "çık" akışını tetiklemek isterse
 * @property {(reason?: string) => void} onAbort  kurtarılamaz hata (ör. WebGL bağlamı kaybı): platform skor kaydetmeden lobiye döner (K-58)
 * @property {ReturnType<import('../ui/hud/index.js').createHud>} hud   ortak HUD parçaları: scoreBox (+ sub), timerRing (lowMs, pulse), counter, banner, powerChips, notice, shout, float, FLOAT_STYLE
 * @property {(product: ProductDef) => Promise<HTMLImageElement>} loadProductImage
 * @property {(mascot: MascotDef, opts?: { size?: number, orb?: boolean }) => Promise<HTMLImageElement>} loadMascotImage  maskot küresi + glifi (K-70)
 * @property {(pointer: boolean) => void} reportInput   (isteğe bağlı) platformun 20 sn hareketsizlik sayacını sıfırlar
 * @property {{ score: number, name: string, isMe: boolean, scope: 'today'|'event' } | null} leader  INTRO/skor ekranında görülen tablonun #1'i (K-55); oyun sırasında istek atılmaz
 *
 * @typedef {object} ArenaGameInstance
 * @property {() => void} start                    geri sayım bitince platform çağırır
 * @property {(reason: 'inactive' | 'exit') => void} end   'inactive' → oyun hemen biter ve onFinish çağrılır; 'exit' → sessizce durur
 * @property {() => void} [pause]
 * @property {() => void} [resume]
 * @property {() => void} destroy                  tüm rAF / timer / dinleyici / WebGL kaynaklarını bırakır
 *
 * @typedef {{ mount(container: HTMLElement, props: ArenaGameProps): ArenaGameInstance }} ArenaGameComponent
 *
 * Lobi önizlemesi (attract, K-52): aynı `mount(container, props)` biçimi, ama props daraltılmıştır ve oyuncu/HUD/skor yoktur.
 * Platform `mount`'tan hemen sonra `start()` çağırır; lobiden çıkınca, kart seçilince `destroy()`; sekme gizlenince `pause()`/`resume()`.
 * Önizleme sessizdir, en fazla `maxFps` ile çizer, ağ isteği atmaz ve `destroy()`'da tüm kaynakları bırakır.
 * @typedef {object} ArenaAttractProps
 * @property {true} attract
 * @property {number} maxFps                       30
 * @property {true} muted
 * @property {false} perfMode                      performans modunda önizleme hiç başlatılmaz (statik görsel kalır)
 * @property {ProductDef[]} products
 * @property {Record<string, number>} config
 * @property {number} seed
 * @property {(product: ProductDef) => Promise<HTMLImageElement>} loadProductImage
 * @property {(mascot: MascotDef, opts?: { size?: number, orb?: boolean }) => Promise<HTMLImageElement>} loadMascotImage
 * @property {MascotDef} mascot                    önizlemede kullanılacak örnek maskot
 *
 * @typedef {object} ArenaGameDefinition
 * @property {GameId} id
 * @property {string} title
 * @property {string} tagline
 * @property {'puan' | 'kat'} scoreUnit
 * @property {string} durationLabel
 * @property {{ icon: string, text: string }[]} howTo   tam 3 adet
 * @property {string} tieBreakerLabel
 * @property {(durationMs: number) => number} maxPlausibleScore   sunucuyla paylaşılan formül (arena.config.json → maxPlausible ile aynı)
 * @property {() => Promise<{ default: ArenaGameComponent }>} load   tembel yükleme
 * @property {() => Promise<{ default: { mount(container: HTMLElement, props: ArenaAttractProps): { start?(): void, pause?(): void, resume?(): void, destroy(): void } } }>} [attract]  lobi önizlemesi (K-52)
 * @property {(stats: Record<string, number>) => { label: string, value: string | number }[]} [resultStats]  skor ekranındaki 3 istatistik
 * @property {Record<string, number>} [defaults]   oyun ayar sabitlerinin varsayılanları
 */

export const GAME_IDS = Object.freeze(['lezzet-kesici', 'yildiz-kosusu', 'gofret-kulesi']);

/**
 * Tanımı doğrular ve dondurur. Hatalı tanım geliştirme sırasında hemen görünür.
 * @param {ArenaGameDefinition} def
 * @returns {Readonly<ArenaGameDefinition>}
 */
export function defineGame(def) {
  const problems = [];
  if (!def || typeof def !== 'object') throw new TypeError('Oyun tanımı nesne olmalı.');
  for (const k of ['id', 'title', 'tagline', 'durationLabel', 'tieBreakerLabel']) if (typeof def[k] !== 'string' || !def[k]) problems.push(k);
  if (!['puan', 'kat'].includes(def.scoreUnit)) problems.push('scoreUnit');
  if (!Array.isArray(def.howTo) || def.howTo.length !== 3 || def.howTo.some((h) => !h?.icon || !h?.text)) problems.push('howTo (tam 3)');
  if (typeof def.maxPlausibleScore !== 'function') problems.push('maxPlausibleScore');
  if (typeof def.load !== 'function') problems.push('load');
  if (def.attract !== undefined && typeof def.attract !== 'function') problems.push('attract');
  if (problems.length) throw new TypeError(`Oyun tanımı eksik/geçersiz (${def.id || '?'}): ${problems.join(', ')}`);
  return Object.freeze({ ...def, howTo: Object.freeze(def.howTo.map((h) => Object.freeze({ ...h }))) });
}
