# Yıldız Arena — Keşif Raporu (Faz 0 · KAPI 0)

> **Hazırlayan:** arena-architect rolü (orkestratör tarafından yürütüldü) · **Tarih:** 02.12.2026 · **Sürüm:** v2
> **v2 notu:** Rapor, 02.12.2026'da yüklenen `mai-kiosk-main.zip` tabanına göre baştan doğrulandı. v1, `local_server.py` içermeyen 30.11 tarihli OneDrive kopyasına dayanıyordu; değişen her bulgu, satır numarası, karar ve risk bu sürümde güncellendi.
> **Durum:** KAPI 0 — insan onayı bekleniyor. Bu fazda kaynak kod **değiştirilmedi**.
> Satır numaraları §0'daki tabana aittir (`kiosk-engine.js` = KE, `index.html` = IH).

---

## 0. İncelenen kaynak ve çalışma ortamı

| Konu | Bulgu |
|---|---|
| Taban | `mai-kiosk-main.zip` (101 girdi; en yeni dosya 01.12.2026 20:36). `.git` ve commit kimliği yok; ad, GitHub `main` dalının ZIP kalıbına uyuyor. **Taban bu ZIP (K-25).** Yerel `main` = ZIP içeriği (91 dosya); yamalar buna göre üretilir. |
| v1 kopyasına göre fark | 56 dosya aynı, 27 dosya farklı (KE, IH, `copilot/*`, `operator-vault.js`, `package.json`, README …). **Yalnız ZIP'te:** `local_server.py`, `kiosk-session.js`, `invention.js` + `invention.css` (4. deneyim **Lezzet 2.0**), yeni örnek görseller. **Yalnız eski kopyada:** QR paylaşım mimarisi dokümanı, `azure-photo-share/`, `foto/`, `share.html`, `share-page.js`, `test_browser.js`, `test_local_server.py`, `test_demo_cache.py`, `test_photo_share.js`. |
| Gizli değer taraması | `.env` yok. SAS, hesap anahtarı, özel anahtar veya erişim belirteci biçiminde içerik bulunmadı (tarama yalnız dosya adı düzeyinde raporlandı). |
| Satır sonları | Çoğu dosya LF; `README.md`, `blob_share.py`, `invention.js` CRLF. Arena'nın dokunacağı tek CRLF dosyası `README.md`; aynı satır sonuyla düzenlenir. |
| Repoda olmayan | `docs/`, `.github/`, `.env.example` (Copilot paketi yerel çalışma dalına eklendi). |
| Çalışma ortamı | Node 24, Python 3.12, git, yerel `three@0.186.1` (MIT); repo dışı araç olarak Playwright 1.58.2 + headless Chromium. **npm, PyPI ve GitHub'a ağ erişimi yok.** |

---

## 1. Stack

| Başlık | Durum | Kanıt |
|---|---|---|
| Framework | Yok. Vanilla HTML + CSS + JS; klasik `<script>`'ler ortak global kapsamda (`const App`, `SCREENS`, `EXPS`, `function boot`, `function expArt` …) | IH L1027–1035 |
| Dil | JavaScript; TypeScript yok | — |
| Build | Yok. Statik site; `local_server.py` ile ya da GitHub Pages'te yayın | README "Run" |
| Router | URL router yok. Bellek içi ekran kaydı `SCREENS[id] = { exp, step, title, render(ctx, params), mount(el, ctx, params), guard, noIdle }` + `App.go(id, params)`, `App.home()`, `App.restartExp(exp)` | KE L2884–2918 |
| Ekran yaşam döngüsü | `makeCtx()` → `timeout / interval / raf / cleanup / destroy`; ekran değişince hepsi temizlenir | KE L2861 |
| State | `CONFIG` (KE L19); `STATE` + `resetState()` (KE L2851–2858); `sessionStorage` / `localStorage`; `OperatorVault`: bağlantı anahtarları yalnız sekme belleğinde, anahtarsız tercihler `localStorage`'da, sabit **Launch PIN 2760** (kodda "Public kiosk confirmation code, not authentication"); `KioskSession`: Kiosk / Copilot Chat / Cowork arasında aynı sayfada iframe geçişi | `operator-vault.js`, `kiosk-session.js` |
| Hash kullanımı | Yalnız telefon sayfası: `#m/(photo\|podcast\|lab)/<id>` | KE `boot()` L4757 |
| Stil | IH satır içi `<style>` (L19–967; CSS değişkenleri, `vmin` ölçek) + `kiosk-theme.css` (`--cp-*`) + `podcast.css` + `invention.css` + `copilot/style.css`. Tailwind / CSS modules / preprocessor yok | IH L18, L968–969 |
| Yeni deneyim emsali | Lezzet 2.0: kendi `invention.js` + `invention.css` dosyaları; vurgu tokenları `body[data-exp="invention"]` ile kendi CSS'inde; KE'de `EXPS`, `EXP_ORDER`, `expArt`, `STATE` satırları elle eklenmiş; dosyalar `?v=` ile önbellek kırıyor | KE L70–77, L1426, L2851; IH L969, L1031 |
| Test | `npm test` = `node --test test_kiosk.js` (kaynakları `vm` ile dilimler). Python ve tarayıcı testi yok | `package.json` |
| Lint | Yok | — |
| Paket yöneticisi | npm; **hiç bağımlılık yok** (kilit dosyası boş) | `package.json`, `package-lock.json` |
| Backend | `local_server.py` (Python 3.10+ stdlib, yalnız 127.0.0.1) + `blob_share.py` | §6 |

**Komutlar**

| Amaç | Komut | Not |
|---|---|---|
| dev | `python local_server.py --port 8000` → `http://localhost:8000/` (Copilot: `/copilot/?ui=chat`, `/copilot/?ui=cowork`) | `.env` okur; yalnız bu cihazdan erişilir |
| build | — (yok) | Arena için `npm run arena:check` (K-22) |
| lint | — (yok) | `arena:check` içinde |
| test | `npm test` (Node 22+) | Kimlik bilgisi gerekmez |

**Arena öncesi temel durum (02.12.2026, bu ortamda, ZIP tabanı):**
- `node --test test_kiosk.js` → **109 test: 108 geçti, 1 kaldı.** Kalan: `test_kiosk.js:432` "both new nostalgia products enter the shared story and illustration generation" (L439: görsel isteminde `atıştırmalık` kelimesi bekleniyor). Zaman Yolculuğu'na ait; Arena'dan bağımsız (R-05).
- `python -m py_compile local_server.py blob_share.py` → temiz.
- Duman testi (`python local_server.py --port 8765`, `.env` yok): `/` 200 · `/local-config` 200 `{}` · `/api/share/status` 200 · `/api/arena/*` 404 (henüz yok) · yabancı `Host` 403.
- Hub (headless Chromium, sayfa hatası yok): 4 kart. 1920×1080 → tek sıra, kart 388×540 px · 1366×768 → tek sıra, 276×384 px · 1080×1920 dikey → tek sütun, 886×305 px.
- İlk yük: 13 istek ≈ 1.380 KB → %5 sınırı ≈ 69 KB. Headless ortamda `perfGuard()` yazılımsal GL'yi algılayıp `body.lite` açıyor.

---

## 2. Klasör yapısı ve Arena kök yolu

**Mevcut yapı (özet)**
```
/  (repo kökü = web kökü)
├─ index.html          klasik kiosk: satır içi tasarım sistemi + boot()
├─ kiosk.html          index.html'e yönlendirme
├─ kiosk-engine.js     çekirdek + 3 deneyim (~4.800 satır; gömülü ürün PNG'leri)
├─ invention.js/.css   Lezzet 2.0
├─ podcast*.js, podcast.css    Zaman Yolculuğu
├─ kiosk-theme.css     --cp-* tokenları
├─ kiosk-session.js    Kiosk / Copilot Chat / Cowork geçişi
├─ operator-vault.js   bağlantı ayarları + Launch PIN
├─ samples.html, samples.js    örnek galeri
├─ copilot/            Copilot Chat / Cowork arayüzü + ortak Ayarlar penceresi
├─ assets/             logolar, Hanımeller / Çokoprens PNG, podcast müzikleri
├─ samples/            demo çıktıları
├─ tools/              müzik üretim betiği
├─ local_server.py, blob_share.py
└─ test_kiosk.js
```

**Karar K-01 — Arena kökü: `arena/`** (repo kökünde, `copilot/` ile aynı düzey). 05_AGENT_ORCHESTRA'daki temsili `arena/` yolu birebir geçerli; tüm ajanlar bu yolu kullanır.

```
arena/
├─ arena-boot.js        küçük klasik betik: bayrak, hub kartı, ekran kayıtları, #/arena bağlantıları, ⚙ öğesi
├─ arena.css            Arena tokenları + 5'li hub ızgarası + Arena ekranları (mevcut sınıfları kullanır)
├─ arena.config.json    istemci config'i (maskot, ürün, oyun ayarları; gizli değer içermez)
├─ core/                ES modülleri: host köprüsü, config, oyuncu durum makinesi, API istemcisi, outbox, metinler
├─ moderation/          Katman 1: normalize.js + name-blocklist.tr-en.json + ortak test vektörleri
├─ ui/                  lobi, INTRO, maskot, isim + klavye, doğrulama, geri sayım, skor, liderlik, TV, yönetim
│  └─ hud/              skor kutusu, süre halkası, maskot/isim chip'i, FloatingText
├─ engine/              sabit adımlı döngü, tohumlu RNG, havuz, pointer iz/kaydırma, FPS izleyici, ses, Three başlatıcı
├─ games/
│  ├─ registry.js
│  ├─ _test/            yalnız geliştirmede listelenen 10 sn test oyunu
│  ├─ lezzet-kesici/    gofret-kulesi/    yildiz-kosusu/
├─ vendor/three/        three 0.186.1 (MIT): three.module.js + three.core.js + LICENSE
├─ server/              Python: Arena API, moderasyon K1–K3, depolama (file / table), testler
└─ tests/               node --test birim testleri (+ isteğe bağlı e2e/)
scripts/arena/          sync-content-safety-blocklist.py, vendor-three.mjs, check.mjs
```

**Mevcut dosyalarda yapılacak değişikliklerin tam listesi** (başka mevcut dosyaya dokunulmaz):

| Dosya | Değişiklik | Neden |
|---|---|---|
| `index.html` | `invention.css`'ten sonra +1 `<link rel="stylesheet" href="arena/arena.css?v=1">`; `podcast.js`'ten sonra, `boot()`'tan önce +1 `<script src="arena/arena-boot.js?v=1"></script>` | Arena'yı yüklemek (mevcut `?v=` kalıbı) |
| `local_server.py` | ≈ 10 satır: `GET` / `POST /api/arena/*` isteklerini mevcut `same_origin()` korumasının arkasında `arena.server` işleyicisine yönlendirmek; `main()`'de Arena API'sini kurmak | Backend rota kaydı |
| `.env.example` | Yeni dosya; yalnız yer tutucular (`.gitignore` zaten `!.env.example` istisnasına sahip) | Env örneği |
| `.gitignore` | `.arena-data/` | FileStore verisi commit edilmesin |
| `package.json` | `three` (tam sürüm) + `test:arena`, `arena:check`, `arena:vendor` betikleri; mevcut `test` betiği değişmez | İzinli tek paket + Arena komutları |
| `package-lock.json` | `three` girdisi: ağ olmadığı için burada üretilemez; senin makinede `npm install` ile güncellenir (K-12) | Kilit bütünlüğü |
| `README.md` | Arena'ya kısa yönlendirme bölümü (CRLF korunur) | Kurulum |

**Dokunulmayanlar:** `kiosk-engine.js` (K-04), `copilot/*` (K-16), `invention.*`, `podcast*`, `operator-vault.js`, `kiosk-session.js`, `samples.*`, `blob_share.py`, `test_kiosk.js`.

---

## 3. Tasarım tokenları

Kaynak: IH satır içi `<style>` (`:root` L24–58) ve `kiosk-theme.css`.

| Grup | Token / değer | Yer |
|---|---|---|
| Ölçek | `--u: 1vmin`; tüm ölçüler `vmin` tabanlı | IH L26 |
| Metin | `--ink #fff`, `--ink2 .80`, `--ink3 .58`, `--ink4 .38` (beyaz alfa) | IH L27–30 |
| Çizgi / cam | `--line .11`, `--line2 .2`, `--glass .055`, `--glass2 .09` | IH L31–34 |
| AI gradyanı | `--ai: linear-gradient(100deg, #4f8cff, #8b5cf6 35%, #ec4899 68%, #ff9a3c)` | IH L35 |
| Vurgu | `--acc1`, `--acc2`, `--acc-soft`; `body { --acc: linear-gradient(120deg, var(--acc1), var(--acc2)) }` | IH L36–38, L61 |
| Deneyim vurguları | Fotoğraf `#ff4d6d → #ff9f43`, Lab `#22d3a0 → #ffc94d` (IH `body[data-exp]`); Lezzet 2.0 `#c47aff → #ffac79` (`invention.css`); kart renkleri `EXPS[].c1/c2` (Zaman Yolculuğu `#ff9f43 → #ff4d6d`) | IH L62–63; `invention.css` L1–5; KE L51–76 |
| Radius | `--r-xl 4vmin`, `--r-lg 2.8vmin`, `--r-md 2vmin`; haplar `999px` | IH L39–41 |
| Yazı boyutu | `--fs-hero 6.8`, `--fs-h1 5.6`, `--fs-h2 4.5`, `--fs-h3 2.9`, `--fs-lg 2.45`, `--fs-md 2.1`, `--fs-sm 1.75`, `--fs-xs 1.45` (× vmin) | IH L42–49 |
| Yerleşim | `--topbar-h 11vmin`, `--pad-x 5vmin`, `--tip-gap`, `--tip-w` | IH L50–53 |
| Hareket | `--ease cubic-bezier(.2,.8,.2,1)`, `--spring cubic-bezier(.34,1.56,.64,1)`; `.rise` + `--i` ile sıralı belirme; ekran geçişi `.screen.is-in / .is-leaving` (fade + yukarı kayma) | IH L54–55, L121–131 |
| Font | `--font-display`, `--font-text` (Segoe UI Variable → sistem fontları) | IH L56–57 |
| Arka plan | `.bg` (lacivert → mor), `.aurora`, `.accent` (`--acc-soft`), `.stars`, `.grain` (`makeGrain()` → `--grain`) | IH L84–117; KE L283 |
| Glow kalıbı | Seçili kart: `box-shadow: 0 0 0 .45vmin var(--acc1), 0 2.4vmin 6vmin -2vmin var(--acc1)` | IH L256 |
| Hafif mod | `body.lite` (animasyon / blur kapalı); `perfGuard()` FPS < 30 veya yazılımsal GL'de açar | IH L951–954; KE L4381, L4392 |
| Ortak panel paleti | `--cp-*` (koyu marka paleti: Ayarlar, podcast, Copilot) | `kiosk-theme.css` |

**Karar K-02 — yeni tokenlar yalnız `arena/arena.css` içinde:** `body[data-exp="arena"] { --acc1:#22D3EE; --acc2:#8B5CF6; --acc-soft:rgba(34,211,238,.28) }` (hub kartında `EXPS.arena.c1/c2` aynı değerler; Lezzet 2.0'ın `invention.css` emsaliyle aynı kalıp) + liderlik tablosu için 3 madalya tokenı (`--arena-gold`, `--arena-silver`, `--arena-bronze`; repoda karşılığı yok). Başka renk veya ölçü uydurulmaz.

---

## 4. Yeniden kullanılacak bileşenler

Bileşenler HTML metni üreten fonksiyonlar + CSS sınıflarıdır; "props" = fonksiyon parametreleri.

| İhtiyaç | Mevcut karşılık | Yer | Arena'da kullanım |
|---|---|---|---|
| Hub kartı | `expCardHTML(e, i)`; veri `EXPS[id] = {id, name, tag, duration, start, steps, c1, c2, desc}`, sıra `EXP_ORDER`, görsel `expArt(id)`; CSS `.exp-cards`, `.exp-card`, `.tag`, `.exp-cta` | KE L3332, L51–77, L1423; IH L660–683 | `EXPS.arena` + `EXP_ORDER.push('arena')`; `expArt` sarmalanır (`arena` → Arena görseli) |
| Ana ekran | `SCREENS.home` (marka, hero, chip, kartlar, attract döngüsü, "Başlamak için bir deneyime dokun") | KE L3344 | Değişmez; 5. kart CSS ile dengelenir (K-21) |
| Header | `Topbar.init()` / `Topbar.update(def)`: ev butonu, "Deneyim / ad", stepper, mod etiketi, ⚙ (`.tb-right`) | KE L2920–2942; IH L134–175 | `exp: 'arena'`; başlık "Yıldız Arena" |
| Stepper | `EXPS[exp].steps` + `def.step` (`.step.is-done / .is-active`) | KE L2936; IH L151–161 | `['Maskot', 'İsim', 'Oyna', 'Skor']` |
| Seçim kartı | `.choice`, `.is-selected`, `.check` (✓ rozet), `.has-selection` (soluklaşma), `.grid-3 / .grid-4` | IH L238–263 | Lobi oyun kartları, maskot ızgarası |
| Karakter küresi | `.persona`, `.persona-orb` (`--p0 / --p1`), `personaGlyph(name)` | IH L265–289; KE L607 | 6 maskot |
| Butonlar | `.btn`, `.btn-lg`, `.btn-primary`, `.btn-ai`, `.btn-glass`, `.btn-ghost`, `.btn-row`; global ripple | IH L197–217; KE L3307 | Tüm CTA'lar ("Oyna →", "Tekrar oyna") |
| Chip / başlık kalıbı | `.chip`, `.eyebrow (.acc / .ai)`, `.eyebrow-chip`, `.scr-head`, `.lead`, `.fine` | IH L181–194, L228–233, L656 | "GitHub Copilot ile geliştirildi" chip'i, `ADIM 1 · …` etiketleri |
| Geri sayım 3-2-1 | `.cam-count` + `@keyframes countPop` + `Sound.tick()` döngüsü | IH L373–375; KE L3631 | COUNTDOWN (tam ekran) |
| Yüzde halkası | `.gen-meter` (`.ring-bg / .ring-fg`, `stroke-dasharray 339.3`) + `.gen-pct` | IH L437–443; KE L3106 | Kesici süre halkası, skor ekranı oto-dönüş halkası |
| Model chip'i | `.gen-model` | IH L444 | VALIDATING: "Azure AI Content Safety · Microsoft Foundry" |
| Bekleme iskeleti | `genViewHTML()` / `runGenView()`: "Yapay zekâ çalışıyor", `.gen-stages`, glow | KE L3106–3189 | VALIDATING mini adım listesi |
| "Biliyor muydun?" bandı | `COPILOT_TIPS`, `BRAND_FACTS` (Halley bilgisi dahil), `tipsFor(exp)`, `tipsHTML()`, `mountTips()`; `.tips*` | KE L162, L173, L3081–3105; IH L456 | Skor ekranı ve TV modu (aynı havuz) |
| Sonuç düzeni | `.res-layout`, `.res-frame`, `.res-side`, `.ai-badge`; `resultViewHTML()` / `mountResult()` | IH L469+; KE L3190, L3219 | RESULT iskeleti (sınıflar; fonksiyonlar QR / indirme içerdiği için doğrudan çağrılmaz) |
| Filigran | `drawBrandBand(g, W, H, {title, sub})` → logolar + "Microsoft AI ile üretildi · #YıldızınıParlat" | KE L1754 | Paylaşım görseli yapılırsa |
| Modal / Toast / Konfeti | `Modal.open({title, html, actions, cls, dismissible, onClose})`, `Toast.show()`, `Confetti.burst(colors, {x, y, count})` | KE L345, L385, L394 | Çık onayı, yönetim onayları, rekor kutlaması |
| Ses | `Sound.tap / key / select / tick / success / error` (Web Audio, `CONFIG.sound`) | KE L299 | UI sesleri; oyun efektleri aynı yöntemle `arena/engine/audio.js` |
| İkon / marka | `ICONS`, `icon(name)`, `tileHTML()`, `msLogo()`, `brandLockup(size)` | KE L442, L493–501 | Tüm ekranlar |
| Ekran klavyesi | `KB_ROWS`, `keyboardHTML()`, `mountKeyboard()`; `.name-field`, `.name-input`, `.caret`, `.kbd`, `.key (.wide / .act / .go)` | KE L3040–3080; IH L520–546 | İsim ekranı: aynı sınıflar, Arena satır düzeni (rakam satırı eklenir, `-` yok); mevcut fonksiyon değiştirilmez |
| Boşta kalma | `Idle` (`CONFIG.idle`: 75 sn uyarı + 12 sn halka modal; `noIdle` ekranlarını atlar), `.idle-ring` | KE L30, L2944; IH L804 | Arena süreleri aynı görsel dille (K-15) |
| ⚙ ayar paneli | `Settings`: kioskun kendi paneli `#kiosk-settings` (Ses / Tam ekran / Bağlantı ve arayüz öğeleri); `Settings.fab` header'da (`.tb-right`) ve hub'da; "Bağlantı ve arayüz" ortak Copilot Ayarlar iframe'ini açar (`copilot/index.html` L111–172) | KE L4217, L4236–4239, L2932, L3360, L4321 | "Yıldız Arena" öğesi → yönetim ekranı (K-16) |
| "Samples" sekmesi | `Samples` → `.samples-tab` (sağ kenar, dikey) → Library iframe'i | KE L4178; IH L824 | Dokunulmaz; oyun sırasında Arena CSS'iyle gizlenir |
| Aydınlatma metni | `kvkkModal()` | KE L425 | İsim ekranındaki link (K-20) |
| Yardımcılar | `clamp` (L185), `mulberry32(seed)` (L193), `hashStr()` (L203), `trUp / trLow` (`tr-TR`, L208–209), `rgba / mixHex` (L234–235), `loadImage()` (L240), `svgToImage()` (L267) | KE | RNG, büyük harf, SVG → görsel |
| Performans | `softwareRendering()`, `perfGuard()`, `body.lite` | KE L4381, L4392; IH L951–954 | `perfMode` başlangıç değeri |

---

## 5. Varlıklar

**Maskotlar (ilk 4).** Ayrı ikon dosyası yok. "Parlak küre", `.persona-orb` (CSS küre, `--p0 / --p1`) içindeki `personaGlyph(glyph)` SVG'sidir (KE L607). Küre renkleri `PRODUCTS[].persona.hue` (KE L84; L88, L95, L102, L109).

| Arena id | Glyph | Tatlı Anı Stüdyosu karakteri | Küre renkleri (repo) | Spec "ana renk" |
|---|---|---|---|---|
| `gunes` | `sun` | "Ortama güneş getiren" | `#ffb547 → #ff6b3d` | `#FDB022` |
| `katman` | `layers` | "Katman katman yaratıcı" | `#3fd9ff → #3a63ff` | `#38BDF8` |
| `kalp` | `heart` | "Herkesin vazgeçilmezi" | `#ff7a9c → #d6246e` | `#F43F5E` |
| `kuyruklu` | `comet` | "Aklı yıldızlarda" | `#a98bff → #5b3df5` | `#A78BFA` |
| `roket` | yeni `rocket` | — | `#FB923C` + koyu tonu | `#FB923C` |
| `tac` | yeni `crown` | — | `#FACC15` + koyu tonu | `#FACC15` |

Karar K-13: küre görünümü repodaki renk çiftleriyle (mevcut karakter kartlarıyla birebir); oyun içi maskot rengi (bıçak izi, koşucu, bayrak) config'teki spec renkleriyle. Yeni iki glyph aynı SVG dilinde (120×120, radyal gradyan + parıltı yıldızları) `arena/ui/mascot-glyphs.js` içinde çizilir.

**Ürünler — Lezzet Laboratuvarı 4 "Temel".** Dosya değil; `LAB_BASES` (KE L132: `biskuvi`, `gofret`, `bar`, `kek`) + `baseArt(id)` satır içi SVG (KE L947). Lezzet 2.0 da aynı `LAB_BASES` ve `LAB_FLAVORS`'ı (KE L138) kullanıyor. Arena bunları `svgToImage()` ile Canvas/Three dokusuna çevirir. Config referansı: `"image": "lab-base:biskuvi"`. Çikolata Bar'ın repodaki id'si `bar`; Arena ürün id'si spec'teki `cikolata` kalır.

**Resmi ürün görselleri (config ile seçilebilir; internetten indirme yok).** `PRODUCT_IMAGES` gömülü şeffaf PNG'ler: `cocostar`, `gofret`, `biskrem`, `halley` (KE L5–9); `assets/cokoprens.png`, `assets/hanimeller.png`. Config referansı: `"image": "product:halley"` veya `assets/...` yolu. Logolar: `assets/ulker-logo.png`, `assets/yildiz-holding-logo-light.png`.

**Ses.** Repoda efekt dosyası yok (yalnız podcast müzik döngüleri `assets/podcast-music/*.wav`). Arena efektleri Web Audio ile sentezlenir (özgün).

---

## 6. Backend ve Azure bağlantıları

| Konu | Bulgu | Kanıt |
|---|---|---|
| Sunucu | `LocalServer(ThreadingHTTPServer)` yalnız `127.0.0.1:<port>` (varsayılan 8000) dinler; `LocalHandler(ShareDownloads, SimpleHTTPRequestHandler)` statik dosyaları sunar | `local_server.py` |
| Erişim koruması | `same_origin()`: `Host` yalnız `localhost:<port>` / `127.0.0.1:<port>`; `Origin` varsa aynı olmalı, POST'ta zorunlu → aksi 403. Nokta ile başlayan yol parçaları (`/.env`, `/.git`) 404; dizin listeleme 404; `FRESH_KIOSK_PATHS` `no-store` | `serve_request`, `same_origin` |
| Uçlar | `GET/HEAD /local-config` (`.env`'deki 6 alanı **tarayıcıya** verir), `GET /api/share/status`, `POST /api/share` (görsel yükleme → özel Blob bağlantısı), `/s/<32 karakter>` (paylaşım indirme); `KIOSK_SHARE_PUBLIC_URL` varsa `--share-port 8001`'de salt okunur ikinci sunucu. `do_POST` yalnız `/api/share`'i tanır, diğerleri 404 | `local_server.py` |
| `.env` okuyucu | `read_fields(path, fields)`: `AD=değer`, tırnak, `#` yorum; bilinmeyen adlar yok sayılır; **`=` içermeyen satır `ValueError`** (→ `/local-config` 500). Ortam değişkeni önceliği yalnız paylaşım alanlarında (`load_sharing`) | `read_fields`, `load_sharing` |
| `/local-config` alanları | `FOUNDRY_ENDPOINT`, `FOUNDRY_API_KEY`, `WEBIQ_API_KEY`, `FOUNDRY_IMAGE_DEPLOYMENT`, `FOUNDRY_LAB_DEPLOYMENT`, `FOUNDRY_SPEECH_VOICE` | `ENV_FIELDS` |
| Yalnız sunucu tarafı alanlar | `AZURE_BLOB_CONTAINER_SAS_URL`, `KIOSK_SHARE_PUBLIC_URL` | `SHARE_FIELDS` |
| Foundry çağrıları | **Tarayıcıdan doğrudan**, `api-key` başlığıyla: `/mai/v1/images/generations` ve `/edits`, `chat/completions` (`response_format: json_schema`), Speech TTS | KE L2215, L2309–2345; `podcast.js` L259 |
| Bağlantı ayarları | Ayarlar → Connections: anahtarlar yalnız sekme belleğinde, sayfa yenilenince silinir; ilk ziyaret PIN'siz, sonrası Launch PIN 2760 | README, `operator-vault.js` |
| Kimlik doğrulama | API anahtarı; Managed Identity / `DefaultAzureCredential` yok | — |
| Azure Storage | Blob: (a) tarayıcıdan doğrudan yükleme, container SAS yalnız **Create**; (b) Python `/api/share` özel yolu (`blob_share.py`; SAS zaman penceresi dışında `storage_sas_time`) | README §3, `blob_share.py` |
| Barındırma | Etkinlikte kiosk PC'de `local_server.py`; ayrıca GitHub Pages (backend'siz; README'deki CORS kökeni `https://mustafaasiroglu.github.io`) | README |

**Arena için sonuç ve bağlama planı**
- Arena gizli değerleri (Content Safety, Foundry moderasyon, Storage, yönetim PIN'i, token secret) yalnız Python tarafında, kendi alan haritasıyla `.env` + ortam değişkenlerinden okunur; `ENV_FIELDS`'e ve `/local-config` yanıtına **eklenmez** (K-27).
- `local_server.py`'ye ≈ 10 satır: `serve_request` içinde `same_origin()` kontrolünden sonra `GET /api/arena/*`; `do_POST` içinde `/api/share` kontrolünden önce `POST /api/arena/*` (Origin zorunlu) → `arena.server` işleyicisi; `main()`'de Arena API'sinin kurulması. Mevcut uçların davranışı değişmez.
- Backend'e ulaşılamazsa (GitHub Pages, sunucu kapalı) Arena `local` moda düşer: yalnız Katman 1, `moderation: 'local'`, cihaz içi liderlik (spec §5.4-3; R-18).
- Sunucu yalnız localhost'u kabul ettiğinden başka cihazdaki TV aynı sunucuya bağlanamaz: TV ya kiosk PC'de ikinci pencere / monitördür ya da kendi `local_server.py`'sini aynı `table` deposuyla çalıştıran ikinci bir PC'dir (K-19).

---

## 7. Kararlar

| # | Karar | Gerekçe |
|---|---|---|
| K-01 | Arena kökü `arena/`; Python kodu `arena/server/` | Düz repo yapısı; tüm Arena kodu tek kökte |
| K-02 | Yeni tokenlar yalnız `arena/arena.css` (`body[data-exp="arena"]`): vurgu `#22D3EE → #8B5CF6` + 3 madalya tokenı | Spec 00 §1; `invention.css` emsali |
| K-03 | Rotalar = ekran kimliği + hash: `arena.lobby` ↔ `#/arena`, `arena.game` ↔ `#/arena/<gameId>`, `arena.leaders` ↔ `#/arena/liderler`, `arena.tv` ↔ `#/arena/tv` | Repoda URL router yok; `#m/` ile çakışmaz |
| K-04 | **`kiosk-engine.js`'e dokunulmaz.** `arena-boot.js` çalışma anında `EXPS.arena`, `EXP_ORDER.push('arena')`, `SCREENS['arena.*']`, `STATE.arena` kaydeder; global `expArt` ve `boot` bağları sarmalanır (Arena kart görseli; `#/arena…` açılışı ve bayrak); `App.home` sarmalanarak oyuncu bilgisi silinir | Klasik betiklerin global bağları buna izin veriyor; v1'deki 2 kanca gereksiz (v1 K-04'ün yerine geçer) |
| K-05 | Tembel yükleme: ES modülleri + `import()`; ilk yükte yalnız `arena-boot.js` + `arena.css` (hedef ≤ 20 KB; mevcut ilk yük ≈ 1.380 KB, %5 sınırı ≈ 69 KB) | Kabul A-3 |
| K-06 | Özellik bayrağı: sunucuda `ARENA_ENABLED` (`GET /api/arena/config`); backend yoksa `arena.config.json → enabled`. Kapalıyken kart kaydedilmez, `#/arena*` hub'a döner. Bayrak, hub ilk kez çizilmeden önce kısa bir zaman aşımıyla okunur (kart görünüp kaybolmaz) | Spec 00 §7 |
| K-07 | Depolama: birden çok cihazda `ARENA_STORE=table` (Azure Table; tablo kapsamlı SAS `ARENA_TABLE_SAS_URL`, alternatif `AZURE_STORAGE_CONNECTION_STRING`); **varsayılan `file`** (`.arena-data/`, geçici dosya + rename ile atomik yazma); backend yoksa `local` | Spec 01 §5.4; tek PC'de Azure'suz çalışabilme |
| K-08 | Azure SDK paketi eklenmez; Content Safety, Foundry ve Table REST çağrıları Python stdlib ile | Tek yeni paket kuralı |
| K-09 | Content Safety kimliği: anahtar (`CONTENT_SAFETY_ENDPOINT`, `CONTENT_SAFETY_KEY`) | Repoda MI yok; kiosk Azure'da barınmıyor |
| K-10 | Katman 3: Foundry kaynağı (`FOUNDRY_ENDPOINT`, `FOUNDRY_API_KEY`, sunucu tarafında okunur) + `ARENA_MODERATION_DEPLOYMENT`; `chat/completions` + `json_schema` (strict), repodaki çağrı biçimiyle (KE L2333–2345); parametre reddinde tek seferlik uyarlama; akıl yürütmeyen küçük bir sohbet modeli önerilir | R-07 |
| K-11 | Katman 1: tek veri dosyası (`arena/moderation/name-blocklist.tr-en.json`) + JS ve Python uygulaması, **ortak test vektörleriyle** eşdeğerlik testi | Backend Python; spec'teki "tek modül" birebir mümkün değil |
| K-12 | `three@0.186.1` tam sürüm; `arena/vendor/three/` altına kopya (`npm run arena:vendor`); yalnız 3D oyun modülleri import eder; `@types/three` eklenmez. `package-lock.json` senin makinede `npm install` ile güncellenir | Pages'te `node_modules` yok; bu ortamda ağ yok |
| K-13 | Maskot: küre = repo renkleri; oyun içi renk = config (spec) renkleri; 2 yeni glyph Arena'da | §5 |
| K-14 | Ürünler: varsayılan Lab "Temel" SVG'leri (`lab-base:*`); resmi gömülü görseller `product:*` ile config'ten | Spec 01 §6 |
| K-15 | Boşta kalma: Arena ekranları `noIdle: true` (global `Idle` bu ekranları atlar) + Arena zamanlayıcıları (45 / 90 / 20 / 30 sn) | Global `Idle` süresi sabit (75 + 12 sn); mevcut koda dokunmamak |
| K-16 | **Yönetim:** kioskun kendi ⚙ paneline (`#kiosk-settings`) çalışma anında "Yıldız Arena" öğesi eklenir → `arena.admin` ekranı. Giriş `ARENA_ADMIN_PIN` (ekran klavyesiyle rakam); sunucuda doğrulanır, hatalı denemede bekleme; `local` modda istemcide. Copilot Ayarlar penceresine dokunulmaz | Spec 01 §9 "mevcut ⚙'e Arena bölümü"; kiosk ⚙ paneli sekmeli değil, öğe listesi; Launch PIN herkese açık (v1 K-16'nın yerine geçer) |
| K-17 | Saat dilimi: sunucuda sabit UTC+03:00 (Türkiye'de yaz saati yok; Windows'ta `zoneinfo` ek `tzdata` paketi ister); istemcide `Intl` + `Europe/Istanbul` | Yeni paket yok |
| K-18 | Arena, kioskun Demo/Canlı modundan bağımsız; moderasyon her zaman erişilebilen tüm katmanlarla çalışır | Güvenlik |
| K-19 | TV modu `index.html#/arena/tv` (header'sız). Varsayılan: kiosk PC'de ikinci pencere / monitör; ayrı cihazda TV için o cihazda da `local_server.py` + `table` deposu | `local_server` yalnız localhost |
| K-20 | Aydınlatma metni: `kvkkModal()` Arena ekranından açılınca Arena paragrafı çalışma anında eklenir | Mevcut fonksiyon değişmez |
| K-21 | **Hub 5 kart:** ≥ 16:10 yatayda tek sıra 5 kart (ızgara genişliği kullanılabilir alana açılır), daha dar yatayda 3 + 2, dikeyde mevcut tek sütun. Kurallar yalnız Arena kartı varken geçerli; Arena kapalıyken hub piksel düzeyinde aynı | Spec 00 §2 "tek sıra; dar ekranda dengeli ızgara"; repoda artık 4 deneyim var (v1 K-21'in yerine geçer) |
| K-22 | Build/lint yerine `npm run arena:check`: `node --check`, import çözümleme, boyut bütçesi, gizli değer taraması, `toUpperCase()` / `toLowerCase()` yerine `tr-TR` kuralı | Repoda build/lint yok; yeni paket yok |
| K-23 | Testler: `node --test arena/tests` (bağımlılıksız) ve Python `unittest` (`arena/server/tests`); uçtan uca tarayıcı testi `arena/tests/e2e/` altında, Playwright kuruluysa çalışır, değilse kendini atlar (Playwright bağımlılık olarak eklenmez) | Tabanda Playwright yok; tek yeni paket `three` |
| K-24 | Teslim: yerel `feature/yildiz-arena` dalında faz başına commit; her faz `git format-patch` serisi + değişen dosyalar ZIP'i olarak OneDrive Cowork klasörüne; push / PR yalnız senin onayınla | Bu ortam GitHub'a erişemiyor |
| K-25 | Taban: 02.12.2026'da yüklenen `mai-kiosk-main.zip` (GitHub `main` varsayıldı). 30.11 tarihli OneDrive kopyası artık referans değil | Kullanıcı yüklemesi; daha yeni ve `local_server.py` içeriyor |
| K-26 | Regresyon kapsamı 4 mevcut deneyim: Tatlı Anı Stüdyosu, Lezzet Laboratuvarı, Zaman Yolculuğu ve **Lezzet 2.0**; 06 §A hepsine uygulanır | Repo, spec'ten bir deneyim fazla |
| K-27 | Arena `.env` okuması `local_server.py`'nin okuyucusundan bağımsız ve hataya dayanıklı: biçim hatası Arena'yı `local` / kapalı moda düşürür, kiosku etkilemez; Arena anahtarları `/local-config`'e asla girmez | Mevcut okuyucu `=`'siz satırda tüm kiosk ayarlarını bozuyor (R-17) |

---

## 8. Riskler ve açık sorular

| # | Konu | Etki | Öneri / durum |
|---|---|---|---|
| R-01 | `local_server.py` eksikti | — | **Kapandı:** ZIP'te var, incelendi (§6) |
| R-02 | ZIP'te commit kimliği yok; GitHub'daki `main` ZIP'ten farklıysa yamalar çakışabilir | Düşük | Yamalar `git am -3` ile uygulanır; çakışmada değişen dosyalar ZIP'i yedek |
| R-03 | **Kapsam dışı bilgi:** QR'daki "SAS süresi dolmuş veya henüz başlamamış" mesajı `blob_share.py`'deki `storage_sas_time` | Telefon QR'ı | Etkinliği kapsayan yeni SAS; Arena kapsamında düzeltilmez |
| R-04 | Test dosyasında imzalı SAS (v1) | — | **Kapandı:** bu tabanda dosya yok, tarama temiz |
| R-05 | Arena öncesi 1 birim testi kırmızı (`test_kiosk.js:432`) | "Testler yeşil" kuralı mevcut durumda tam karşılanmıyor | Arena testleri ayrı ve yeşil tutulur; bu test Zaman Yolculuğu'na ait, dokunulmaz |
| R-06 | Content Safety'nin özel eğitildiği diller arasında Türkçe yok | Türkçe argo kaçabilir | Katman 1 + Katman 3 + yönetimdeki moderasyon test alanı; etkinlik öncesi deneme |
| R-07 | Moderasyon dağıtımı akıl yürüten bir modelse `temperature` / `max_tokens` reddedilebilir | Katman 3 hata → `partial` | Küçük, akıl yürütmeyen sohbet modeli; uyarlamalı çağrı (K-10) |
| R-08 | Kiosk donanımı bilinmiyor; headless Chromium yazılımsal GL kullanıyor | 60 FPS kabulü burada ölçülemez | Gerçek kioskta ölçüm (KAPI 3); otomatik performans modu |
| R-09 | Launch PIN (2760) herkese açık; kiosk ⚙ paneli ziyaretçiye açık | Yönetim güvenliği yalnız `ARENA_ADMIN_PIN`'e dayanır | Sunucuda doğrulama + hatalı deneme beklemesi; en az 6 haneli PIN önerisi |
| R-10 | İki+ kiosk veya ayrı cihazdaki TV | `file` deposu paylaşılamaz | Çoklu kurulumda `table` zorunlu (K-07, K-19) |
| R-11 | `file://` ile açılan sayfada ES modülleri yüklenmez | Arena açılmaz | Kiosk zaten HTTP ile açılıyor (README) |
| R-12 | Mevcut `.key` yüksekliği 8,2vmin (1366×768'de ≈ 63 px) < spec 72 px | Erişilebilirlik | Arena klavyesinde `min-height: 72px` (yalnız Arena CSS) |
| R-13 | ⚙'in Arena ekranlarında kilitli olması (v1) | — | **Kapandı:** bu tabanda ⚙ paneli her ekranda açılıyor; `noIdle` ekranlarında yalnız "Bağlantı ve arayüz" öğesi pasif |
| R-14 | Copilot Chat / Cowork arayüzünde Arena yok | Kapsam | Spec yalnız klasik kiosku istiyor |
| R-15 | 5. kart mevcut kartları daraltır (1920×1080'de ≈ 388 → ≈ 340 px) | Görsel | Spec hub düzenini değişime açık tutuyor; Faz 1'de ekran görüntüleriyle doğrulanır; Arena kapalıyken fark yok |
| R-16 | Tabanda Playwright yok | E2E testleri `npm test`'e girmez | K-23: e2e isteğe bağlı; bu ortamda harici Playwright ile koşulur |
| R-17 | `.env` okuyucusu `=`'siz satırda hata veriyor | Yanlış yazılmış bir Arena satırı `/local-config`'i (tüm kiosk ayarlarını) bozabilir | `.env.example` biçimi net; K-27 |
| R-18 | GitHub Pages yayınında backend yok | Arena yalnız Katman 1 ve cihaz içi liderlikle çalışır | Etkinlikte `local_server.py` ile çalıştırma |

**KAPI 0'da yanıt beklenen:** Yalnız onay. v1'deki sorular kapandı: `local_server.py` ZIP'te (R-01), taban ZIP (K-25); teslim yöntemi (K-24) onayla birlikte kabul edilmiş sayılır.

Varsayılanı uygulanacak, istersen değiştir: tek kiosk + aynı PC'de TV (K-07, K-19), 5 kartlı hub düzeni (K-21), R-05'e dokunulmaması.

---

## 9. KAPI 1'e giden yol (Faz 1 planı)

1. Bayrak, `#/arena` bağlantıları, hub'a 5. kart (KE'ye dokunmadan; K-04, K-21).
2. `arena/engine/`: sabit adımlı döngü, tohumlu RNG, havuz, pointer iz/kaydırma, FPS izleyici + otomatik düşürme, Web Audio, Three başlatıcı.
3. `arena/ui/`: kabuk (header + stepper), lobi, INTRO, maskot, ekran klavyesi, VALIDATING, COUNTDOWN, HUD, RESULT, liderlik bileşeni, TV, yönetim (⚙ öğesi).
4. Moderasyon: istemci + sunucu Katman 1, `POST /api/arena/moderate-name` (K2 + K3 paralel, zaman aşımlı, önbellekli), `nameToken`, `scripts/arena/sync-content-safety-blocklist.py`.
5. Liderlik: `file` + `table` + `local` adaptörleri, API uçları, sunucu doğrulamaları, outbox; `local_server.py` bağlantısı (§6).
6. Oyun sözleşmesi + `games/registry.js` + `games/_test/` (10 sn, dokununca +1; yalnız geliştirmede).
7. Birim testleri (JS + Python): normalizasyon / blocklist (06 §D örneklerinin tamamı), sıralama + eşitlik bozma, `maxPlausibleScore` reddi, outbox; e2e senaryosu.

KAPI 1 kontrolü: Hub → kart → lobi → intro → maskot → isim (uygunsuz isim reddedilir, düzgün isim geçer) → 3-2-1 → test oyunu → skor (sıralama doğru) → tekrar oyna → TV'de kayıt → yönetimden gizle / sıfırla. Headless Chromium ile bu ortamda otomatik koşulur; sen kiosk cihazında elle denersin.
