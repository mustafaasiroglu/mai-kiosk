# Yıldız Arena — Kabul testi sonuçları (Faz 3 · KAPI 3 · arena-qa)

- **Tarih:** 03.12.2026 (TRT) · **Dal:** `feature/yildiz-arena` · **HEAD:** `bd79b3e` + bu QA turunun commit'lenmemiş değişiklikleri (bkz. "Bu turdaki düzeltmeler (platform)" ve "Test dosyalarındaki değişiklikler").
- **Kapsam:** `06_KABUL_TESTLERI.md`'nin 53 maddesi (A 3 · B 6 · C 4 · D 7 · E 8 · F 4 · G 5 · H 5 · I 5 · J 6), oyun spec'lerinin kabul listeleri (02 §10, 03 §13, 04 §8) ve 02.12 taslak raporundaki bulguların (B-1 … B-8, J2; düzeltmeler K-80) yeniden doğrulanması.
- **Kanıt klasörü:** `/mnt/workspace/working/qa-shots-final/` — aşağıdaki tüm görüntü / sonuç yolları bu klasöre görelidir. Makine okunur sonuçlar: `kabul/kabul-sonuclari.json`, `kabul-ekran/kabul-ekran-sonuclari.json`, `regression/regression-sonuclari.json` (+ `regression-diffs.json`), `kabul-oyunlar/kabul-oyunlar-sonuclari.json`; konsol çıktıları `kayitlar/`; oyun birim testlerinin adları `birim/`.
- **Simgeler:** ✓ geçti · ✗ kaldı (not) · 🖐 **insan onayıyla kioskta doğrulanacak** (gerçek kiosk donanımı, gerçek dokunmatik ekran ya da etkinlik ağı / canlı Azure gerekir; buradaki otomatik kanıt yanında yazılıdır).

## Özet

- **06 maddeleri (53): ✓ 49 · ✗ 0 · 🖐 4.** 🖐 = **insan onayıyla kioskta doğrulanacak:** **D5** isim doğrulama süresi (canlı Azure, etkinlik ağı), **G1** 1920×1080'de 60 FPS (Chrome Performance; B1 "takılmasız" ve F1–F3'ün 60 FPS alt maddeleri bununla kapanır), **G5** 4 saatlik lobi bekleme (8 dk'lık kısa koşu ✓), **H1** gerçek dokunmatik ekranda pinch / çift dokunma / uzun basma (emülasyonda ✓). Otomatik kanıtları tablolarda; kioskta yapılacaklar en altta.
- **Son koşular (aynı kod):** kabul **104/104** · kabul-ekran **18/18** · regresyon **51/51** (32 deneyim ekranı `main` ile 0 px) · kabul-oyunlar **26/26** · oyun e2e'leri Lezzet Kesici **16/16**, Gofret Kulesi **27/28** + yüksek kule bölümünün yeniden koşusu **7/7** (tek kırmızı ortam kaynaklı: 1 FPS'te oyun sonu yakınlaşması 2,4 sn'lik sabit beklemeye yetişmedi, Q3-10), Yıldız Koşusu **20/20** · KAPI 1 **25/25** · `test:arena` Node **270/270** + Python **156** · `arena:check` temiz (ilk yük eki **30,1 KB = %2,19**) · `npm test` 108/109 (tek kırmızı Arena öncesi `test_kiosk.js:432`, A-06).
- **02.12 bulguları (B-1 … B-8, J2; K-80):** hepsi düzeldi; yerlerine katı denetimler kondu (gecikmeli config 2,5 sn, yönetim 45 sn, açık "Çık" diyaloğu 45 sn, çok kiosk ≤ 12 sn, gerçek ses düğümü sayımı, isabet testli 64 px).
- **Bu turda bulunan ve düzeltilen 2 küçük platform hatası:** Q3-1 başka kiosktan Arena kapat / aç hub'da bekleyen kioska yansımıyordu (`arena-boot.js → watchHub`); Q3-2 Gofret Kulesi'nin gündüz göğünde "Çık" 4,02:1 ve oyuncu chip'i 3,96:1 (`arena.css`, → 10,99:1). Engelleyici / önemli bulgu yok; 8 bilgi notu (Q3-3 … Q3-10), üçü sahiplerine öneri (motor FPS izleyicisi, kioskun "BI" karosu, Gofret Kulesi e2e'sinin bir denetimi).
- **KAPI 3:** otomatikleştirilebilen 49 madde ✓; 4 🖐 madde kioskta insan onayı ya da bilerek erteleme bekliyor.

## Nasıl çalıştırılır

```bash
# Playwright + Chromium (repoda yok; K-23). Gizli değerler her koşuda rastgele üretilir, dosyaya yazılmaz.
export PLAYWRIGHT_MODULE=/usr/local/lib/node_modules/docgen-utils/node_modules/playwright
export PLAYWRIGHT_CHROMIUM=/opt/docgen-browsers/chromium-1208/chrome-linux64/chrome
export ARENA_E2E_SHOTS=<kanıt klasörü>
export ARENA_QA_MAIN_DIR=<main dalının kopyası>     # git archive main | tar -x -C <klasör>
node scripts/arena/e2e.mjs kabul regression          # kabul, kabul-ekran, kabul-oyunlar ve regression dosyalarını seçer
# ya da tek tek: node arena/tests/e2e/<kabul|kabul-ekran|kabul-oyunlar|regression>.e2e.mjs
npm run -s arena:check && npm run -s test:arena && npm test
```

- Seçenekler: `kabul` → `ARENA_QA_SECTIONS=A,B1G,D,C,B,B4,H5,E8,J,J2,J3,E,E7,B6,B6D,F4,Z` (+ `ARENA_QA_MERGE=1`); `kabul-ekran` → `ARENA_QA_SIZES=3840x2160`, `ARENA_QA_TOUR_ONLY=1`; `kabul-oyunlar` → `ARENA_QA_GAME_SECTIONS=F4,G2,G5`, `ARENA_QA_GAMES=gofret-kulesi`, `ARENA_QA_SOAK_MIN=8`; `regression` → `ARENA_QA_ONLY=photo,lab,podcast,invention,panels`, `ARENA_QA_HUB_ONLY=1`, `ARENA_QA_SIDES`.
- Oyunların kendi e2e'leri (F1–F3, G3, G4 kanıtı): `node scripts/arena/e2e.mjs lezzet-kesici gofret-kulesi yildiz-kosusu`; KAPI 1 akışı: `node scripts/arena/e2e.mjs kapi1`.
- Bu makinedeki süreler (yerel disk kopyasından): kabul ≈ 11 dk, kabul-ekran ≈ 8 dk, regresyon ≈ 6 dk, kabul-oyunlar ≈ 12 dk (8 dk'lık lobi bekleme dahil), oyun e2e'leri Lezzet Kesici ≈ 6 dk, Gofret Kulesi ≈ 26 dk (105 katlık kule ≈ 10 dk ve görsel bölümün iki ortam yeniden denemesi dahil), Yıldız Koşusu ≈ 9 dk.

## Ortam ve yöntem notları

- **Makine:** 1 CPU, ≈ 4,6 GB RAM (≈ 1,7 GB boş), takas yok, ağ yok. Chromium 1208 (tam sürüm), başsız; WebGL yazılımla (SwiftShader) çizilir → kiosk kendiliğinden `lite` olur (K-54). Arena performans modu testlerde varsayılan `auto`; canlı önizleme ve oyun ölçümleri yönetimden `off` ile.
- **Çalışma kopyası:** Depo ağ bağlamasında (rclone FUSE) olduğu için tüm tarayıcı testleri yerel diske kopyalanan çalışma ağacından ve yerel `TMPDIR` ile koşuldu (`/home/cowork/arena-qa/{run,tmp,mk-main}`; alt ajan ortamında `/tmp` kullanılamadığı için orkestratörün önerdiği `/tmp/run-qa` yerine). Bu düzende 02.12'deki SIGBUS sekme çökmeleri **hiç görülmedi** (son koşularda tek yeniden deneme Gofret Kulesi'nin görsel bölümündeki iki "kareler durdu" takılması, aşağıda) ve süreler 2–3 kat kısaldı. Taban: `git archive main`.
- **Orkestratörün `/tmp/shots-v2`, `/tmp/shots-v3` kayıtlarına** bu alt ajan ortamından erişilmedi (aynı nedenle). F1–F3, G3, G4 kanıtı için üç oyunun e2e'si bu turda yerel kopyada **yeniden koşuldu** (`oyun-e2e/`); oyun birim testleri dosya dosya koşulup adlarıyla kaydedildi (`birim/`).
- **Oyun e2e'leri** varsayılan ayarlarla (oynanış 1920×1080, performans modu 'off') koşuldu; bu makinede tam Chromium ile 1–2 FPS. Gofret Kulesi'nin isteğe bağlı görsel bölümü iki kez "kareler durdu" ortam takılmasıyla temiz tarayıcıda yeniden koşuldu (üçüncüde tamam); yüksek kule bölümü bir kez kısıtlı makine ayarlarıyla yeniden koşuldu (Q3-10).
- **Belirlenimcilik (regresyon):** taraflar (taban `main`, Arena açık, `ARENA_ENABLED=false`) aynı senaryoyu sahte saatle (T0 = 03.12.2026 09:30 +03:00), tohumlu `Math.random`, aynı görünümle oynar; ağ / görsel / FileReader sonuçları saat adımları arasında başlatılma sırasıyla teslim edilir. Zamana / ortama bağlı dört öğe iki tarafta aynı renkle maskelenir (`.gen-canvas`, `.gen-meter svg`, `.qr-box`, `video`). Beklenen fark **0 px**.
- **Sahte saat (boşta süreleri):** B6 / B6D `page.clock` ile; sayaç başlangıcı nötr bir girdiyle (`wheel`) sıfırlanır, süre dolmadan 1,5 sn önce "hâlâ yerinde", 1 sn sonra "döndü" denetlenir.
- **Kontrast (H4):** en iyi çaba: metin rengi `getComputedStyle` (opaklık zinciri dahil), arka plan normal ekran görüntüsünde metin kutusunu çevreleyen halka; karar ölçüsü halkadaki oranların alt çeyreği (p25). Bu turda örtülme denetimi düzeltildi: `pointer-events: none` öğeler (oyun HUD'u) artık ölçülüyor; kırpılan (kaydırma kabı dışı) ve opak bir öğenin altında kalan metin ölçülmüyor. Gradyan metin ve pasif öğeler eşiğe tabi değil; kioskun "Biliyor muydun?" bandındaki marka monogramı karoları (WCAG 1.4.3 logotype istisnası) ayrıca raporlanır.
- **Dokunma hedefleri (H2):** kutu ölçüsü ≥ 64 px **ve** isabet testiyle etkin alan (merkezden ±31 px `elementFromPoint`; komşu öğe örtmüyor). O an örtülü (ör. diyalog arkası) hedefler ölçülmez, kaydırma kabında kısmen görünen hedef kutu ölçüsüyle değerlendirilir.
- **Ses (H5):** "ses kapalı" denetimi `Sound.*` çağrılarını değil, gerçekten başlayan Web Audio düğümlerini (`OscillatorNode` / `AudioBufferSourceNode.start`) sayar; ölçüm aracı ses açıkken aynı akışta > 0 düğüm gördüğünü ayrıca doğrular.
- **Canlı Azure yok:** Content Safety / Foundry / Azure Table bu ortamda denenemez (A-08). D4 kapalı yerel port ve hiç yanıt vermeyen yerel soketle; Table deposu Python birim testleriyle (sahte HTTP).

## Madde madde sonuçlar

"Kanıt" sütunundaki adlar sonuç dosyalarındaki denetim adlarıdır (`kabul:` → `kabul/kabul-sonuclari.json`, `ekran:` → `kabul-ekran/…`, `regresyon:` → `regression/…`, `oyunlar:` → `kabul-oyunlar/…`, `oyun-e2e:` → `kayitlar/oyun-e2e-*.log`).

### A. Mevcut deneyimler bozulmadı

| # | Madde | Sonuç | Kanıt | Not |
|---|---|---|---|---|
| A1 | Tatlı Anı Stüdyosu, Lezzet Laboratuvarı, Zaman Yolculuğu baştan sona eskisi gibi; piksel düzeyinde değişmemiş (hub'daki yeni düzen hariç) | ✓ | regresyon: dört deneyimin (Lezzet 2.0 dahil) 32 ekranı taban `main` ile **0 px** (`A1 photo-… / lab-… / podcast-… / invention-… (Arena açık) tabanla aynı`; boşta uyarısı ve boşta hub'a dönüş dahil); `A1 hub {1920x1080, 1920x1200, 1366x768}: Arena açıkken yalnız kart ızgarası (+130 px ışıma payı) farklı, diğer öğeler yerinde` (ızgara dışı 0 px, alt satır yerinde — B-6 düzeldi); senaryo sonu hub'a dönüşler; `A1 panel-1-ornekler` 0 px; `A1 panel-2-ayarlar (Arena açık): pencerede yalnız sekme listesinde yeni "Yıldız Arena" sekmesi; pencere dışında yalnız arkadaki hub'ın kart ızgarası`; `A1 Arena tarafında tabanda olmayan konsol hatası yok` · `regression/{main,on,off}/hub-*.png`, `regression/{main,on,off}/panel-*.png`, örnek deneyim ekranları `regression/{main,on}/{photo-8-sonuc,lab-8-sonuc,podcast-7-sonuc,invention-7-sonuc}.png`, `regression/diff/on-hub-1920x1080-yeniden.png` | Fark görüntüsü yalnız beklenen alanlarda (`regression/diff/`). 32 deneyim ekranının tamamı boyut nedeniyle kanıt klasörüne kopyalanmadı (fark 0 px; yeniden koşuyla üretilir). Ayarlar penceresi denetimi bu turda bölgeli yapıldı (pencerenin arkasında 5 kartlı hub görünüyor; 06 "hub'daki yeni düzen hariç"; ilk koşudaki kırmızı: `kayitlar/ara/regression-ilk-kosu.log`, K-98). |
| A2 | `ARENA_ENABLED=false` iken hub kartı görünmüyor, `/arena*` rotaları hub'a | ✓ | kabul: `A2 ARENA_ENABLED=false: hub kartı görünmüyor`, `A2 /arena* rotaları (açılışta) hub'a yönleniyor` (5 rota), `A2 uygulama içinden #/arena ve App.go('arena.lobby') da hub'da kalıyor`, `A2 sunucu: config.enabled=false, moderate-name ve runs/start 409`, `A2/B-7 ARENA_ENABLED=false iken ⚙ panelinde "Yıldız Arena" sekmesi yok`, `A2 sunucu config yanıtı geç (1,6 sn) gelse de ARENA_ENABLED=false korunuyor`, `B1/K-80 ARENA_ENABLED=false + config yanıtı 2.5 sn gecikmeli: Arena kartı hiç görünmüyor; #/arena ve #/arena/tv hub'da bitiyor` · regresyon: `A2 hub {3 boyut}: ARENA_ENABLED=false tabanla piksel düzeyinde aynı` (0 px), `A1 panel-1/2 (Arena kapalı) tabanla aynı` (0 px) · `kabul/a2-hub-arena-kapali.png`, `kabul/b1g-3-arena-kapali-gecikmeli-tv-rotasi.png` | B-1 ve B-7 düzeltmeleri doğrulandı. İlk çizimde kart görsellerinde ±1–3 yuvarlama farkı (Q3-8, bilgi). |
| A3 | Ana bundle ≤ %5 artış; oyunlar ve Three.js tembel | ✓ | kabul: `A3 arena:check temiz ve ilk yük eki ≤ %5` (Arena eki 30,1 KB = **%2,19**), `A3 çalışma anı …`, `A3 hub açılışında oyun / three.js / Arena ekran kodu yüklenmiyor` · regresyon: `A3 hub ilk yükü …` (Arena dosyaları 30,6 KB / mevcut 1380 KB = %2,22) | K-80 ve bu turun `watchHub` eki dahil. |

### B. Akış

| # | Madde | Sonuç | Kanıt | Not |
|---|---|---|---|---|
| B1 | Hub → kart → lobi → oyun kartı → INTRO → maskot → isim → doğrulama → 3-2-1 → oyun → skor; her geçiş animasyonlu ve takılmasız | ✓ | kabul: `B1 hub (5 kart) → Yıldız Arena kartı → lobi`, `B1 akış sırası …` (evre loading→countdown→playing→submitting, sayaç 3 2 1 Başla!), `B1 her geçiş animasyonlu` (7 ekranda 0 → ara → 1, 0,55–0,75 sn, `.rise`, eski ekran solarak çıkar), `B1 3-2-1 sırasında header gizli, sahne bulanık`, `B1 başlıkta "Yıldız Arena · {Oyun}"`, `B1/B-8 ilk Arena ekranı yüklenirken … .spinner + "Yükleniyor…"`, `B1/K-80` gecikmeli config denetimleri (4) · üç gerçek oyunla: oyunlar `I1 {oyun}` (INTRO → skor), oyun-e2e'leri · `kabul/b1-01-hub.png` … `kabul/b1-09-skor.png` | "Takılmasız" (kare süresi) bu ortamda ölçülemez → G1 ile kioskta (🖐). |
| B2 | Stepper (tamamlanan ✓, aktif vurgulu) | ✓ | kabul: `B2 stepper …` (maskot 1 · isim 2 · doğrulama 2 · skor 4) · `kabul/b1-05-isim.png` | Bekleyen adım etiketleri `--ink3`, tamamlanan `--ink2` (K-80); H4'te ölçüldü. |
| B3 | "Tekrar oyna" aynı oyuncuyla doğrudan geri sayıma | ✓ | kabul: `B3 "Tekrar oyna" aynı oyuncuyla doğrudan 3-2-1'e gidiyor` · oyun-e2e: Kule / Koşu "Tekrar oyna" bölümleri | |
| B4 | "Başka oyun" oyuncuyu siliyor; "Aynı isimle başka oyun oyna" koruyor | ✓ | kabul: `B4 "Aynı isimle başka oyun oyna" oyuncuyu koruyor…`, `B4 "Başka oyun" oyuncuyu siliyor…` · `kabul/b4-ayni-isimle-lobi.png` | |
| B5 | Oyunda "Çık" onay diyaloğu; onaylanınca skor kaydedilmiyor | ✓ | kabul: `B5 oyunda "Çık" → "Oyundan çıkılsın mı? Skor kaydedilmez." diyaloğu; "Oyuna dön" devam ettiriyor`, `B5 onaylanınca INTRO'ya dönülüyor ve skor kaydedilmiyor`, `B5/B6/B-3 … 45 sn açık kalınca "Çık" gibi sonuçlanıyor` · oyun-e2e: üç oyunda `"Çık" diyaloğu oyunu dondurur`, `"Çık" → onay: skor kaydedilmedi` · `kabul/b5-cik-diyalogu.png`, `kabul/b6d-cik-diyalogu-45sn-sonra-intro.png` | |
| B6 | Boşta: Arena ekranları 45 sn → lobi, lobi 90 sn → hub, oyun 20 sn girişsiz → biter, skor 30 sn → lobi | ✓ | kabul (sahte saat): `B6 Arena ekranları 45 sn → lobi (INTRO, maskot, isim, liderlik); 44 sn'de hâlâ yerinde`, `B6 lobi 90 sn → hub; 88,5 sn'de hâlâ lobide`, `B6 oyun içinde 20 sn girişsiz → "Hareketsizlik" ile biter, skor kaydedilir`, `B6 skor ekranı 30 sn → lobi (geri sayım halkası görünür, oyuncu silinir)`, `B6/B-2 yönetim paneli 45 sn boşta kalınca hub'a dönüyor (43,5 sn'de hâlâ açık); yeniden açınca PIN isteniyor`, `B5/B6/B-3 oyunda "Çık" diyaloğu 45 sn …` · oyunlar: üç oyun 20 sn girişsizlikle skor ekranına (`I1 {oyun}`) · `kabul/b6-skor-otomatik-donus-halkasi.png`, `kabul/b6-oyun-hareketsizlik.png`, `kabul/b6d-cik-diyalogu-43sn.png` | B-2 ve B-3 düzeltmeleri doğrulandı. |

### C. Maskot ve isim

| # | Madde | Sonuç | Kanıt | Not |
|---|---|---|---|---|
| C1 | 6 maskot; ilk 4'ü mevcut karakter ikonları | ✓ | kabul: `C1 6 maskot görünüyor (config sırasıyla)`, `C1 ilk 4 maskot Tatlı Anı Stüdyosu karakter küreleri (aynı SVG + aynı renk çifti)`, `C1 maskot kartları ≥ 220×220 px` · `kabul/c1-maskot.png`, `kabul/c1-referans-tatli-ani-karakterleri.png` | |
| C2 | Türkçe Q klavye; `I` / `İ` ayrı; ⌫ basılı tutunca seri; fiziksel klavye | ✓ | kabul: `C2 ekran klavyesi spec 01 §3.2 Türkçe Q düzeni`, `C2 klavye tuşları ≥ 72 px`, `C2 I ve İ ayrı tuş ve doğru harf`, `C2 ⌫ kısa basış 1 harf, basılı tutunca seri siliyor`, `C4 fiziksel klavye …`, `C2 fiziksel klavye Esc = Geri` · `kabul-ekran/1920x1080/05-isim.png` | Fiziksel klavye CDP gerçek tuş olaylarıyla. |
| C3 | 1 ve 13 karakter kabul edilmiyor; emoji / sembol girilemiyor; ardışık boşluklar teke | ✓ | kabul: `C3 1 karakter kabul edilmiyor`, `C3 13. karakter girilmiyor (12/12)`, `C3 emoji ve semboller girilemiyor`, `C3 baştaki ve ardışık boşluklar teke iniyor`, `C3 API: … reddediliyor (biçim)`, `C3 API: ardışık / baş-son boşluklar teke iniyor` · `kabul/c3-isim-1-karakter.png`, `kabul/c3-isim-13-karakter.png` | K-41: uzunluk boşluk hariç 2–12. |
| C4 | `tr-TR` büyük harf ("mirsat" → "MİRSAT", "ışık" → "IŞIK") | ✓ | kabul: `C4 API: tr-TR büyük harf`, `C4 fiziksel klavye: "mirsat" → MİRSAT, "ışık" → IŞIK` | |

### D. Moderasyon

| # | Madde | Sonuç | Kanıt | Not |
|---|---|---|---|---|
| D1 | Reddedilmeli: küfür ve varyantları (noktalı, rakamlı, harf tekrarlı), İngilizce, nefret, örgüt kısaltması, ADMIN, MICROSOFT, ÜLKER | ✓ | kabul: `D1 06 §D red örnekleri (test-vectors: 19 uygunsuz + 7 ayrılmış …) API'de reddedildi, dış katman çağrılmadı`, `D1 UI: 7 uygunsuz / ayrılmış isim ekranda reddedildi (ADMIN, MICROSOFT, ÜLKER dahil)` · birim: `arena/tests/moderation.test.js`, `arena/server/tests/test_normalize.py` (62 ortak vektör) · `kabul/d1-isim-reddedildi.png`, `kabul/d1-isim-ayrilmis.png` | Örnekler `arena/moderation/test-vectors.json`'dan çalışma anında okunur (rapora / teste uygunsuz kelime yazılmadı). |
| D2 | Kabul edilmeli: IŞIK, NAZİF, KEMAL, AMİNE, MİRSAT, GOFRET USTASI, HALLEY FAN, TAKIM 7 | ✓ | kabul: `D2+D4 kabul örnekleri … moderation 'local' ve jetonla kabul` (8/8), `D2 UI: "TAKIM 7" kabul` | |
| D3 | Red mesajı takılan kelimeyi söylemiyor | ✓ | kabul: `D3 red mesajı yalnız iki sabit metinden biri; takılan kelimeyi içermiyor` (26 örnek), `D3 UI: red mesajı sabit` | |
| D4 | CS anahtarı yanlışken / ağ kapalıyken: yerel liste çalışıyor, temiz isim `local`, yönetimde ⚠ | ✓ | kabul: `D4 kurulum …` (uç noktalar tanımlı ama kapalı porta), `D2+D4 …`, `D4 K2/K3 hiç yanıt vermezken: temiz isim sunucu bütçesi (3 sn) içinde 'local' ile kabul, uygunsuz isim anında red`, `D4 doğrulama ekranı: … "atlandı"`, `D4 yönetim panelinde moderation 'local' kayıtlar ⚠ ile işaretli` · birim: `test_moderation.test_all_combinations` (25 durum; yanlış anahtar = `error`), `test_network_exception_is_error`, `test_total_budget_is_enforced` · `kabul/d4-dogrulama-katmanlar-atlandi.png`, `kabul/j2-yonetim-paneli.png` | Canlı Azure ile `.env` doldurulunca yönetimdeki moderasyon testiyle yeniden denenmeli (A-08). |
| D5 | Doğrulama normal ağda < 1,5 sn (10 deneme medyanı) | 🖐 | kabul: `D5 (bilgi) moderate-name medyanı …` (yerel medyan 15 ms; K2/K3 bağlantı reddi) | **İnsan onayıyla kioskta doğrulanacak:** etkinlik ağında, canlı Content Safety + Foundry ile 10 deneme (yönetim → Moderasyon testi süreleri ya da tarayıcı ağ sekmesi). |
| D6 | `nameToken`'sız / sahte jetonla `runs/start` reddediliyor | ✓ | kabul: `D6 runs/start: jetonsuz, sahte, imzası/düzeyi/süresi değiştirilmiş ve başka isme ait jeton → 403` (6/6), geçerli jeton 201 · birim: `arena/server/tests/test_tokens.py` | |
| D7 | Anahtarlar istemci dosyalarında ve ağ isteklerinde görünmüyor | ✓ | kabul: `D7 hiçbir yanıtta … sunucu ortam değeri yok` (427 yanıt gövdesi + tüm başlıklar), `D7 /local-config Arena değeri içermiyor` · `arena:check` gizli değer taraması | Değerler koşu başına rastgele üretildi. |

### E. Liderlik tablosu

| # | Madde | Sonuç | Kanıt | Not |
|---|---|---|---|---|
| E1 | Skor ↓, `tieBreaker` ↓, erken bitiren önde | ✓ | kabul: `E1 sıralama …` (ZİRVE > ESİT BEŞ ERKEN > ESİT BEŞ GEÇ > ESİT ÜÇ > AYNI KİŞİ) · birim: `arena/tests/ranking.test.js`, `arena/server/tests/test_ranking.py` | |
| E2 | Aynı `playerId`'nin yalnız en iyi skoru | ✓ | kabul: `E2 aynı playerId'nin yalnız en iyi skoru listeleniyor` | |
| E3 | İlk 10 dışındaki oyuncu ayırıcıdan sonra kendi sırasıyla | ✓ | kabul: `E3 ilk 10 dışındaki oyuncu ayırıcıdan sonra kendi sırasıyla` · `kabul/e3-ilk-10-disinda.png` | |
| E4 | Bugün / Tüm etkinlik (İstanbul gece yarısı) | ✓ | kabul: `E4 Bugün / Tüm etkinlik İstanbul gece yarısı sınırı …`, `E4 UI: INTRO tablosunda …` · birim: `test_istanbul_midnight_boundary`, `test_today_scope_uses_istanbul_midnight` · `kabul/e4-intro-bugun.png`, `kabul/e4-intro-tum-etkinlik.png` | |
| E5 | `maxPlausibleScore` üstü 422 | ✓ | kabul: `E5 maxPlausibleScore üstü skor 422 implausible_score (API)`, `E5 UI: … "Skor kaydedilemedi." ve kayıt yok` · birim: üç oyunun `definition.test.js` (formül = config, sınırın 1 üstü 422) · `kabul/e5-skor-kaydedilemedi.png` | |
| E6 | Ağ kesikken outbox; bağlantı gelince tabloya | ✓ | kabul: `E6 ağ kesikken skor outbox'a yazılıyor …`, `E6 bağlantı gelince outbox kaydı ≤ 16 sn içinde tabloya düşüyor` · birim: `arena/tests/outbox.test.js` · `kabul/e6-outbox-baglanti-yok.png` | |
| E7 | İki sekme aynı anda skor yazınca kayıp yok (`table` / `file`) | ✓ | kabul: `E7 iki sekme aynı anda skor yazınca kayıp yok (file store) + 12 eşzamanlı API koşusu` · birim: `test_store_file.test_concurrent_writes_lose_nothing_and_reload`, `test_store_table.*` (sahte HTTP) | Varsayılan `file` deposu uçtan uca doğrulandı; çok cihazda `table` seçilirse canlı Azure Table kioskta denenmeli (A-08). |
| E8 | Lobi mini tabloları ve TV ≤ 10 sn; TV'de yeni lider kutlaması | ✓ | kabul: `E8 TV modu ≤ 10 sn içinde güncelleniyor` (5,4 sn), `E8 TV modunda yeni lider kutlaması`, `E8 TV: header yok, … "Biliyor muydun?"`, `E8 lobi mini tablosu ≤ 10 sn içinde güncelleniyor` (3,3 sn) · `kabul/e8-tv-yeni-lider.png`, `kabul/e8-lobi-mini-tablo.png` | |

### F. Oyunlar

| # | Madde | Sonuç | Kanıt | Not |
|---|---|---|---|---|
| F1 | Lezzet Kesici: 02 §10 | ✓ | Alt maddeler aşağıdaki tabloda (7/8 ✓; "60 FPS" → G1 🖐) · birim 45/45 (`birim/lezzet-kesici.txt`) · oyun-e2e **16/16** (`kayitlar/oyun-e2e-lezzet-kesici.log`; görüntüler `oyun-e2e/lezzet-kesici/01…09`) · oyunlar: `G2 lezzet-kesici`, `H1/H3/H4/I1/I3/I5 lezzet-kesici` | |
| F2 | Yıldız Koşusu: 03 §13 | ✓ | Alt maddeler aşağıda (6/7 ✓; "60 FPS" → G1 🖐) · birim 59/59 (`birim/yildiz-kosusu.txt`) · oyun-e2e **20/20** (`kayitlar/oyun-e2e-yildiz-kosusu.log`; görüntüler `oyun-e2e/yildiz-kosusu/01…08`) · oyunlar: `G2 yildiz-kosusu`, `H1/H3/H4/I1/I3/I5 yildiz-kosusu` | |
| F3 | Gofret Kulesi: 04 §8 | ✓ | Alt maddeler aşağıda (4/5 ✓; "100+ katta 60 FPS" ölçümü → G1 🖐, mekanizma ✓) · birim 46/46 (`birim/gofret-kulesi.txt`) · oyun-e2e **27/28** + `KULE_E2E_ONLY=uzun` yeniden koşusu **7/7** (`kayitlar/oyun-e2e-gofret-kulesi.log`, `kayitlar/oyun-e2e-gofret-kulesi-uzun-yeniden.log`; görüntüler `oyun-e2e/gofret-kulesi/01…11`; tek kırmızı ortam kaynaklı, Q3-10) · oyunlar: `G2 gofret-kulesi`, `H1/H3/H4/I1/I3/I5 gofret-kulesi` | |
| F4 | Her oyunun attract modu lobide çalışıyor, lobiden çıkınca tamamen duruyor (CPU/GPU boşa çalışmıyor) | ✓ | oyunlar: `F4 lobide kayıtlı her oyunun canlı önizlemesi çiziyor (3 oyun; kart görüntüsü 2 sn içinde değişiyor)`, `F4 lobiden çıkınca tüm önizlemeler tamamen duruyor: önizleme / tuval / WebGL kancası kalmıyor, ana iş parçacığı boşta (< %10)` (ana iş parçacığı lobide 0,98 sn/sn → liderlik ekranında 0,00 sn/sn) · kabul: `F4 (platform) …` · oyun-e2e: üç oyunda `Lobi kartında canlı … önizleme`, `Lobiden çıkınca önizleme tamamen durdu (… WebGL bırakıldı)` · birim: üç oyunun `component.test.js` önizleme testleri · `kabul-oyunlar/f4-lobi-onizlemeler.png`, `kabul-oyunlar/f4-lobiden-cikinca-liderlik.png` | |

### G. Performans ve kararlılık

| # | Madde | Sonuç | Kanıt | Not |
|---|---|---|---|---|
| G1 | Her oyun 1920×1080'de 60 FPS (Chrome Performance, 30 sn) | 🖐 | Bu ortamda ölçülemez (1 CPU, yazılım WebGL; K-54). Dolaylı kanıt: Kesici kare başına çizim + HUD işi 0,4–0,8 ms; Koşu kare başına JS işi ≈ 5–9 ms, çizim çağrısı 23–26 sabit; Kule kare işi 100. katta 10./30. kattan büyük değil, çizim çağrısı ~40. kattan sonra sabit (oyun-e2e + KAPI 2 notları); otomatik koruma G2'de doğrulandı. | **İnsan onayıyla kioskta doğrulanacak:** üç oyun 1920×1080'de 30 sn Chrome Performance kaydı (Kule'de 100+ kat; Koşu bloom kapalı). B1 "takılmasız" ve F1–F3'ün "60 FPS" alt maddeleri bununla kapanır. |
| G2 | CPU 4× yavaşlatınca otomatik performans düşürme devreye giriyor ve oyun oynanabilir kalıyor | ✓ | oyunlar: `G2 {lezzet-kesici, yildiz-kosusu, gofret-kulesi}: CPU 4× yavaşken otomatik performans düşürme devrede … oyun saati akıyor, girdi işleniyor` (Kesici DPR 2 → 1; koruma 1,2–3 sn içinde) · `kabul-oyunlar/g2-*-yavas-cpu.png` | Three oyunları DPR 1'de ölçüldü: yazılım WebGL'de DPR 2 kareleri > 1 sn sürüyor ve FPS izleyici 1 sn'den uzun aralığı duraklama sayıyor (Q3-3, bilgi). |
| G3 | 20 kez oyna-çık: JS heap ve `renderer.info.memory` büyümüyor | ✓ | oyun-e2e: `20 kez oyna-çık: JS yığını büyümüyor (< 1,5 MB), DOM düğümü ve tuval artmıyor` (üç oyun), `20 kez oyna-çık: WebGL kaynakları büyümüyor (her çıkışta renderer.info.memory geometri / doku → 0, tepe değer sabit)` (Kule, Koşu) · birim: Koşu `20 kez kur-oyna-boz …`, sahne `dispose → 0 / 0` testleri | Ölçümler (20 tur, eşik < 1,5 MB): Lezzet Kesici yığın 11,03 → 10. turda 11,40 → 20. turda 11,00 MB (−0,03 MB), DOM 276 → 276, tuval 0 → 0; Gofret Kulesi 11,15 → 11,51 → 11,57 MB (+0,42 MB), DOM 311 → 311, GPU tepe geometri / doku 6 / 2, her çıkışta 8 / 3 → 0 / 0; Yıldız Koşusu 11,27 → 11,68 → 11,84 MB (+0,58 MB), DOM 278 → 278, kapanış öncesi 16–18 / 13–14 → her çıkışta 0 / 0. |
| G4 | WebGL context kaybında çökmeden lobiye | ✓ | oyun-e2e: `WebGL bağlam kaybı (WEBGL_lose_context): sayfa hatası olmadan lobiye dönüldü, skor kaydedilmedi` (Kule, Koşu) · birim: `WebGL bağlamı kaybı → onAbort("webgl") bir kez, skor yok` (Kule, Koşu), önizlemede bağlam kaybı kendini kapatır | Kesici Canvas 2D'dir (WebGL yok). |
| G5 | 4 saat lobide (attract dönerken) bellek sızıntısı yok | 🖐 | oyunlar: `G5 (kısa, 8 dk) lobi önizlemeleri dönerken JS yığını, DOM ve tuval sayısı büyümüyor` (yığın 13,79 → 13,28 MB, ilk yarı en çok 13,79 / ikinci yarı 13,32 MB; DOM 427 → 427; tuval 3 → 3; önizleme 3 → 3; 18 örnek) · `kabul-oyunlar/g5-lobi-uzun-bekleme-sonu.png` | **İnsan onayıyla kioskta doğrulanacak:** 4 saatlik koşu (Chrome Görev Yöneticisi / `performance.memory`, saatte bir örnek). Kısa koşuda eğilim yok. |

### H. Kiosk ve erişilebilirlik

| # | Madde | Sonuç | Kanıt | Not |
|---|---|---|---|---|
| H1 | Oyun alanında pinch-zoom, çift dokunma zoom'u, metin seçimi, uzun basma menüsü yok | 🖐 | ekran: `H1 oyun alanı: touch-action none, user-select none`, `H1 oyun alanında pinch ve çift dokunma zoom'u yok (mobil + dokunmatik emülasyon, CDP jestleri)`, `H1 oyun alanında ve klavyede uzun basma / sağ tık menüsü engelli, metin seçilemiyor` · oyunlar: `H1 {üç oyun}: oyun alanında touch-action none, user-select none, bağlam (uzun basma) menüsü engelli` | Emülasyonda hepsi ✓; ancak başsız ortamda CDP pinch jesti lobide de yakınlaştırmıyor (ölçek 1) → **insan onayıyla gerçek dokunmatik ekranda doğrulanacak** (pinch, çift dokunma, uzun basma; Kesici 3 parmak, Koşu kaydırma). Kurulum notu Q3-5. |
| H2 | Tüm dokunma hedefleri ≥ 64 px | ✓ | ekran: `H2 1920×1080: Arena ekranlarındaki tüm dokunma hedefleri ≥ 64 px — kutu ve isabet testiyle etkin dokunma alanı` (16 ekran; 189 hedef isabet testinde, 53 hedef o an örtülü), `H2 (bilgi) 1366×768 …` · `kabul-ekran/1920x1080/05-isim.png` | B-4 (H2) düzeltmesi doğrulandı: "Maskotu değiştir", "Aydınlatma metni", "Aynı isimle başka oyun oyna" artık ≥ 64 px ve örtülmüyor. Kioskun ortak hedefleri (⚙ 44 px, "Bağlantı ayarlarını aç", "Samples") bilgi olarak listelenir; Arena kapsamı dışı. |
| H3 | 1366×768, 1920×1080, 3840×2160'ta düzen bozulmuyor; oyunlar en-boy oranını koruyor | ✓ | ekran: `H3 1920x1080 / 1366x768 / 3840x2160: düzen taşmıyor / metin kırpılmıyor` (16 + 11 + 11 ekran) · oyunlar: `H3 {üç oyun} 1366×768: oyun tuvali en-boy oranını koruyor (CSS ve çizim tamponu aynı oran, sahneye sığıyor, ortalı)` · `kabul-ekran/{1920x1080,1366x768,3840x2160}/*.png` | Oyun ekranları 1920×1080'de oyun-e2e görüntülerinde. |
| H4 | Metin kontrastı WCAG AA (cam kartlardaki küçük metinler dahil) | ✓ | ekran: `H4 WCAG AA metin kontrastı (küçük metin 4,5:1, büyük 3:1; 454 metin kutusu …)` · oyunlar: `H4 {üç oyun}: oyun ekranında HUD ve platform düğmelerinin metin kontrastı WCAG AA (gerçek oyun sahnesi üstünde)` · `kabul-oyunlar/g2-*-kontrast.png` | B-4 (H4) düzeltmesi doğrulandı. Bu turda bulunan Q3-2 (Kule'nin gündüz göğünde "Çık" 4,02:1, oyuncu chip'i 3,96:1) düzeltildi → 10,99:1. Kioskun "BI" marka karosu 2,59:1 (Q3-4, bilgi; logotype istisnası). |
| H5 | Hiçbir bilgi yalnız sesle verilmiyor; ses kapalıyken tam anlaşılır | ✓ | kabul: `H5 akıştaki her ses olayına görsel bir değişiklik eşlik ediyor` (26 ses olayı), `H5 (ölçüm sağlaması) Arena sesi açıkken … Web Audio sesleri gerçekten çalıyor`, `H5 Arena sesi kapalıyken Arena ekranlarında hiçbir ses çalmıyor … ve akış görsel olarak tam` · oyun birim testleri: süre tikleri halka nabzı + kırmızı kenar (K-67), "MÜKEMMEL!", "ÇARPTIN!", güç adları ekranda (K-73, K-87) | B-5 düzeltmesi doğrulandı (Modal / klavye / sekme dokunuşları Arena sesi kapalıyken susuyor). |

### I. Marka ve içerik

| # | Madde | Sonuç | Kanıt | Not |
|---|---|---|---|---|
| I1 | Lobi, her INTRO ve her skor ekranında "GitHub Copilot ile geliştirildi" chip'i | ✓ | kabul: `I1 lobi …`, `I1 INTRO …`, `I1 skor ekranı …` (test oyunu) · oyunlar: `I1 {üç oyun}: INTRO ve skor ekranında "GitHub Copilot ile geliştirildi" chip'i` · `kabul-oyunlar/g2-*-skor-ekrani.png` | |
| I2 | Doğrulama ekranında "Azure AI Content Safety · Microsoft Foundry" | ✓ | kabul: `I2 doğrulama ekranında "Azure AI Content Safety · Microsoft Foundry" satırı` · `kabul-ekran/1920x1080/06-dogrulama.png` | |
| I3 | Skor ekranında "Biliyor muydun?" bandı mevcut içerik havuzuyla | ✓ | kabul: `I3 … mevcut içerik havuzundan (COPILOT_TIPS + BRAND_FACTS)`, `I3 bant kayıyor` · oyunlar: `I3 {üç oyun} …` | |
| I4 | Başka oyunlara ait isim / görsel / ses yok; ürün görselleri yalnız repodan | ✓ | kabul: `I4 (platform) Arena akışlarında yalnız aynı kökenli repo dosyaları; dış kaynak ve ses dosyası yok` · oyunlar: `I4 oyun ve önizleme akışlarında yalnız aynı kökenli repo dosyaları; ses dosyası yok (sesler sentez)` · statik: `arena/` altında (vendor hariç) hiç görsel / ses / model / font dosyası yok; oyun klasörlerinde yalnız `.js`; oyun kodunda `fetch` / `Image` / dış adres yok — ürünler Lab "Temel" SVG'lerinden (`loadProductImage`), maskot kiosk karakter glifinden (`loadMascotImage`), geri kalan her şey prosedürel, sesler Web Audio sentezi | Oyun adları ve metinleri spec'teki özgün Türkçe adlar; insan son bir göz atabilir. |
| I5 | Türkçe yazım; büyük harf dönüşümleri `tr-TR` | ✓ | ekran: `I5 Arena platform kodunda tr-TR'siz toUpperCase / toLowerCase yok`, `I5 üç oyunun klasöründe tr-TR'siz toUpperCase / toLowerCase yok`, `I5 CSS büyük harf dönüşümleri tr-TR kuralında`, `I5 Türkçe yazım taraması: ASCII'leşmiş Türkçe kelime yok`, `I5 ⚙ penceresindeki "Yıldız Arena" sekmesi …` · oyunlar: `I5 {üç oyun}: INTRO / oyun (HUD) / skor metinlerinde …` · kabul: `I5 ⚙ penceresindeki … sekmesi` | |

### J. Yönetici paneli

| # | Madde | Sonuç | Kanıt | Not |
|---|---|---|---|---|
| J1 | PIN yanlışken açılmıyor | ✓ | kabul: `J1 PIN yanlışken panel açılmıyor ("PIN yanlış."), API 401`, `J1 5. yanlış PIN denemesinde kilit (4 × 401, sonra 429 pin_locked; doğru PIN de 60 sn bekler)` · `kabul/j1-yanlis-pin.png` | |
| J2 | Oyun aç / kapat lobiye anında yansıyor | ✓ | kabul: `J2 oyun kapatılınca lobide anında pasif ("off"), tıklanınca açılmıyor; sunucu da reddediyor (409)`, `J2 (çok kiosk) önceden açık ikinci sekmenin lobisi oyun kapatma ve yeniden açmayı ≤ 12 sn içinde yansıtıyor` (kapatma 8,3 sn · açma 4,1 sn), `J2 Arena'yı kapatınca hub kartı anında kalkıyor, #/arena hub'da; açınca geri geliyor`, `J2 (çok kiosk) Arena kapatılınca ikinci kioskun lobisi ≤ 12 sn içinde hub'a dönüyor; yeniden açılınca ikinci kioskun hub'ında kart ≤ 20 sn içinde geri geliyor` (kapatma → hub 9,6 sn · açma → kart 2,4 sn) · `kabul/j2-oyun-kapali-lobi.png`, `kabul/j2-ikinci-kiosk-oyun-kapali.png`, `kabul/j2-ikinci-kiosk-arena-yeniden-acik.png` | J2 (K-80) düzeltmesi doğrulandı; hub'daki ikinci kiosk için Q3-1 bu turda düzeltildi. |
| J3 | Sıfırlama iki adımlı, yalnız seçilen oyun | ✓ | kabul: `J3 sıfırlama iki adımlı onay istiyor (ilk onay + "Son onay"); vazgeçince silinmiyor`, `J3 yalnız seçilen oyun silindi (Test Oyunu 0, Lezzet Kesici korunuyor)` · birim: `arena/server/tests/test_admin.py` · `kabul/j3-sifirlama-son-onay.png` | |
| J4 | Kayıt gizleme tablodan ve TV'den kaldırıyor | ✓ | kabul: `J4 kayıt gizleme tablodan anında kalkıyor`, `J4 gizlenen kayıt TV modundan kalkıyor (…)`, `J4 "Göster" ile tabloya geri dönüyor`, `J4/E gizli kayıt hiçbir kapsamda listelenmiyor` · `kabul/j4-tv-gizlendikten-sonra.png` | TV 10 sn'de bir yeniler ve 12 sn'de bir oyun değiştirir (Q3-6). |
| J5 | CSV Türkçe karakterleri bozmadan (UTF-8 BOM) | ✓ | kabul: `J5 CSV: UTF-8 BOM, ";" ayırıcı, Türkçe karakterler bozulmadan (AYŞE, NAZİF)` · `kabul/j5-yildiz-arena.csv` | |
| J6 | Moderasyon testi üç katmanı ayrı gösteriyor | ✓ | kabul: `J6 moderasyon testi üç katmanı ayrı gösteriyor` · `kabul/j6-moderasyon-testi-kabul.png`, `kabul/j6-moderasyon-testi-red.png` | |

### F alt maddeleri — oyun spec'lerinin kabul listeleri

**Lezzet Kesici — 02 §10**

| Alt madde | Sonuç | Kanıt (birim: `birim/lezzet-kesici.txt`; e2e: `kayitlar/oyun-e2e-lezzet-kesici.log`, `oyun-e2e/lezzet-kesici/`) |
|---|---|---|
| 60 sn sonunda oyun kendiliğinden biter, skor `onFinish` ile gider | ✓ | birim `session.test`: "tam 60 sn oyun: süre bitince kendiliğinden biter, onFinish TEK kez…", `timer.test` "config ile süre…" · e2e: "Oyun kendiliğinden bitti: süre doldu ("SÜRE BİTTİ!")…", "Skor ekranı: oyunun skoru + puan", "Aynı skor liderlik tablosunda" |
| Yavaş sürükleme ve dokunma kesmez; hızlı kaydırma keser (60 ve 30 FPS'te aynı) | ✓ | birim `slicing.test`: "hızlı kaydırma 30 Hz, 60 Hz ve 120 Hz örneklemede aynı sonucu verir", "kesme eşiği 0,55 H/s … yavaş sürükleme hiçbir şeyi kesmez", "dokunma kesmez…", "hareketli ürün: … 30 ve 60 Hz…"; `session.test` "aynı girdiler 30, 60 ve 144 FPS'te aynı sonucu verir" · e2e: "Gerçek fare kaydırmaları (page.mouse) ürün kesti" |
| 3 parmakla aynı anda kesmek çalışır | ✓ | birim `slicing.test` "3 parmak aynı anda keser; 4. parmak yok sayılır" · e2e: "3 parmakla aynı anda: 3 eşzamanlı dokunma izlendi ve 3 ayrı parmak ürün kesti" (CDP dokunma) — gerçek ekranda H1 🖐 listesinde |
| Bulut −5 sn; süre 0'ın altına düşmez, 0 olursa biter | ✓ | birim `timer.test`: "bulut: −5 sn…", "bulut kalan süre < 5 sn iken: süre 0'da sıkışır…", "art arda bulutlar oyunu erken bitirir…" |
| Yıldız Yağmuru 4 sn, puanlar ×2, bu sırada bulut yok | ✓ | birim `waves.test` "Yıldız Yağmuru: 4 sn sürer … bu sırada bulut çıkmaz", `scoring.test` "Yıldız Yağmuru: ürün puanı ×2…" · e2e görüntüsü `oyun-e2e/lezzet-kesici/06-yildiz-yagmuru.png` (kuyruklu yıldız kesilip Yıldız Yağmuru başladığı an; görüntü yalnız yağmur gerçekten başlarsa alınır) |
| Kombo ve seri formüle birebir (`scoring.test`) | ✓ | birim `scoring.test` 8/8 |
| 1920×1080'de 60 FPS; 20 oyna-çık döngüsünde sızıntı yok | ✓ / 🖐 | 20 döngü: e2e "20 kez oyna-çık: JS yığını büyümüyor (< 1,5 MB), DOM düğümü ve tuval artmıyor" ✓ · 60 FPS → G1 🖐 |
| Hiçbir varlık başka oyundan değil | ✓ | I4 (statik + çalışma anı) |

**Yıldız Koşusu — 03 §13**

| Alt madde | Sonuç | Kanıt (birim: `birim/yildiz-kosusu.txt`; e2e: `kayitlar/oyun-e2e-yildiz-kosusu.log`, `oyun-e2e/yildiz-kosusu/`) |
|---|---|---|
| 4 güç tablodaki gibi; aynı anda birden fazlası etkin | ✓ | birim `powers.test`: Mıknatıs / Katman Kalkanı / Turbo / Çift Puan (4 test), "aynı anda birden fazla güç etkin; … süresi yenilenir" · e2e: "… güç alındı: chip (ikon + kalan süre) + ortada güç adı" |
| Üretici geçilemez sıra üretmez (10.000 parça, `generator.test`) | ✓ | birim `generator.test` "10.000+ parça (200 tohum × 55 + 4 × 1.500): adalet kuralları hiç ihlal edilmez…", "gerçek fizikle bot koşusu: … 180 sn boyunca hiçbir tohumda çarpmaz" |
| Kaydırma parmak kaldırılmadan tepki verir; klavye de çalışır | ✓ | birim `input.test` (5 test) · e2e: "Kaydırma parmak kaldırılmadan tepki verir: 25 px'te karar yok, 40 px'i geçince (mouseup'tan önce)…", "Klavye: → şerit değiştirir, Boşluk zıplar, ↓ kayar (gerçek tuşlar…)" · oyunlar `G2 yildiz-kosusu` (← tuşu yavaş CPU'da) — gerçek dokunmatik ekranda H1 🖐 listesinde |
| 180 sn üst sınırında kendiliğinden biter | ✓ | birim `sim.test` "180 sn üst sınırında oyun kendiliğinden biter (tam 21.600. adım)", `session.test` "180 sn: 'YILDIZ YOLU TAMAMLANDI!' anı…", `component.test` "üst sınırda kutlama…" |
| 1920×1080'de 60 FPS (bloom kapalı, orta iGPU) | 🖐 | G1 |
| 20 oyna-çık: WebGL kaynak sızıntısı yok (`renderer.info.memory` sabit) | ✓ | e2e "20 kez oyna-çık: WebGL kaynakları büyümüyor (her çıkışta … → 0, tepe değer sabit)" · birim `component.test` "20 kez kur-oyna-boz…", `scene.test` "dispose: … DFG LUT dokusu da bırakılır → 0" |
| Hiçbir varlık başka oyundan değil | ✓ | I4 |

**Gofret Kulesi — 04 §8**

| Alt madde | Sonuç | Kanıt (birim: `birim/gofret-kulesi.txt`; e2e: `kayitlar/oyun-e2e-gofret-kulesi.log`, `oyun-e2e/gofret-kulesi/`) |
|---|---|---|
| Dokunuş konumu `timeStamp` ile; 30 ve 60 FPS'te aynı sonuç (birim testi) | ✓ | birim `timing.test` (3 test: 30 = 60 = 144 FPS = düzensiz kareler; "son kareye göre konum" karşılaştırması; geriye dönük doğru konum) · e2e: sayfa içi mükemmel dokunuşlar, gerçek fare ve Boşluk |
| Mükemmel toleransı, kesme, büyüme formüle birebir (`stack.test`) | ✓ | birim `stack.test` 13/13 |
| Örtüşme ≤ 0'da biter ve tüm kuleyi gösteren kamera anı | ✓ | birim `stack.test` "örtüşme ≤ 0 → … oyun biter", `session.test` "tam oyun: … oyun sonu anı (2,7 sn) → onFinish TEK kez" · e2e: "Örtüşme ≤ 0 → oyun biter; kamera tüm kuleyi gösterecek kadar uzaklaşır…" (6 kat), "Yüksek kulede oyun sonu: tüm kule (birleşik bloklar dahil) görünür, kamera uzaklaştı" (105 kat; yeniden koşuda ✓: görüş yarı yüksekliği 2,478 → 6,659, 6 / 6 blok görünür — tam koşuda 1 FPS yüzünden ✗, Q3-10) · görüntü `oyun-e2e/gofret-kulesi/10-oyun-sonu.png` (32 kat, 1920×1080: tabaktan tepeye tüm kule) |
| 100+ katta da 60 FPS (eski katmanlar birleştirilir / gizlenir) | ✓ / 🖐 | Mekanizma ✓: birim `scene.test` "100+ kat: gizleme + 10'luk blok birleştirme — çizim çağrısı … kule boyundan bağımsız"; e2e "100+ kat: eski katmanlar gizlenip 10'luk bloklarda birleşiyor; çizim çağrısı ve GPU geometrisi 60. kattaki gibi sabit", "100+ katta oyunun kare işi … büyümüyor" · 60 FPS ölçümü → G1 🖐 |
| Hiçbir varlık başka oyundan değil | ✓ | I4 |

## Bulgular (önem sırasıyla)

Önem: **Engelleyici** (etkinliği durdurur) · **Önemli** (sahada oyuncuyu / veriyi etkiler) · **Küçük** (dar senaryo / görsel) · **Bilgi** (ölçüm, ortam, kurulum notu).

### Engelleyici

Yok.

### Önemli

Yok. 02.12 taslağındaki altı "Önemli" bulgunun (B-1, B-2, B-3, B-4 H2/H4, J2) hepsi K-80 düzeltmeleriyle kapandı ve bu turda katı denetimlerle doğrulandı (aşağıda "02.12 bulgularının durumu").

### Küçük

**Q3-1 · Başka kiosktan Arena kapatılıp açılınca hub'da bekleyen kiosk bunu görmüyordu.** (J2) — **Düzeltildi (bu tur).**
- Kanıt (düzeltmeden önce): kabul `J2 (çok kiosk) Arena kapatılınca ikinci kioskun lobisi ≤ 12 sn içinde hub'a dönüyor …; yeniden açılınca ikinci kioskun hub'ında kart ≤ 20 sn içinde geri geliyor` ✗ → "kapatma → home (4 kart) 9,4 sn · açma → home (4 kart) -1 sn" (kart hiç gelmedi; `kayitlar/ara/kabul-ilk-kosu.log`).
- Yeniden üretme: iki sekmede `local_server.py` (iki kiosk). B sekmesi lobide; A sekmesinde ⚙ → Yıldız Arena → Yönetim → "Yıldız Arena" anahtarını kapat → B'nin lobisi ≤ 10 sn'de hub'a döner (K-80, doğru). A'da yeniden aç → B'nin hub'ında Arena kartı sayfa yenilenene dek **hiç geri gelmez**. Aynı şekilde B hub'da beklerken Arena kapatılırsa kart kalır; dokununca lobi açılıp hemen hub'a döner.
- Neden: yapılandırmayı yalnız lobi tazeliyordu; hub, açılıştaki (`prepare`) sunucu durumunu kullanıyordu.
- Düzeltme: `arena/arena-boot.js` → yeni `watchHub()` (`afterBoot()` içinden): hub görünürken, sunucu modunda ve ortam izin veriyorsa (`enabledEnv !== false`) `/api/arena/config` lobiyle aynı aralıkla (`leaderboard.refreshSec`, 10 sn) okunur; durum değişirse mevcut `apply()` kartı ekler / kaldırır (hub yeniden çizilir). Geçici ağ hatasında son bilinen durum korunur; `ARENA_ENABLED=false` ve yerel modda istek yok. İlk yük eki 29,3 → 30,1 KB (%2,19).
- Doğrulama: aynı denetim ✓ ("kapatma → home (4 kart) 9,6 sn · açma → home (5 kart) 2,4 sn"); A2 / B1G / regresyon (Arena kapalı taraf 0 px) değişmedi.

**Q3-2 · Gofret Kulesi'nin açık gündüz göğünde "Çık" düğmesi ve oyuncu chip'i WCAG AA'nın altında.** (H4) — **Düzeltildi (bu tur).**
- Kanıt (düzeltmeden önce): oyunlar `H4 gofret-kulesi: …` ✗ → "Çık" **4,02:1** (16 px, `btn btn-glass arena-exit`), "IŞIK" **3,96:1** (13 px oyuncu chip'i; `kayitlar/ara/kabul-oyunlar-kontrast-oncesi.log`). Kesici / Koşu'nun koyu sahnelerinde 13–19:1.
- Yeniden üretme: Gofret Kulesi'ni başlat (ilk 10 kat gündüz bandı); sol üstteki "Çık" ve isim chip'i beyaz metin + kioskun açık camı (`.btn-glass` `rgba(255,255,255,.08)`, `.chip`) ile açık mavi göğün üstünde.
- Düzeltme: `arena/arena.css` → `.arena-play-top .btn-glass, .arena-play-top .chip` HUD skor kutusunun mevcut koyu camını (`rgba(10, 12, 30, .55)`, `--line2`) kullanır (yeni renk yok; yalnız Arena oyun ekranı).
- Doğrulama: `H4 gofret-kulesi` ✓ ("Çık" 10,99:1, "IŞIK" 10,99:1); `kabul-ekran` H4 (test oyunu ekranları) ✓.

### Bilgi

**Q3-3 · FPS koruması 1 sn'den uzun kareleri hiç saymıyor (motor, `arena/engine/fps.js` `maxGapMs` = 1000).** Sekme gizlenmesi / duraklama için tasarlanmış; ama kare sürekli > 1 sn ise (yalnız aşırı durumda: performans modu "Kapalı" + yazılım çizimi + yüksek DPR) ilk 3 sn örneği hiç dolmaz ve otomatik koruma devreye girmez. Bu turda Three oyunları DPR 2 + 4× CPU yavaşlatmada < 1 FPS'e düştü ve `degraded` hiç `true` olmadı (`kayitlar/ara/kabul-oyunlar-dpr2.log`: `"önce":{"dpr":2,"degraded":false}`, `"koruma":null`); DPR 1'de koruma 2–3 sn'de devreye girdi (G2 ✓). Gerçek kioskta (donanım hızlandırma) beklenmez; varsayılan `auto` kip yazılım çiziminde zaten performans modunu açar (K-54). Öneri (motor sahibi): sayfa görünür ve döngü duraklatılmamışken uzun kareleri "yavaş kare" say (ya da art arda N uzun karede `onDegrade`).

**Q3-4 · Kioskun "Biliyor muydun?" bandındaki "BI" karosu 2,59:1.** Kioskun `COPILOT_TIPS` kaydı (`kiosk-engine.js`, "Power BI'da Copilot", beyaz "BI" + `#c79b00`); skor ekranında bant döndüğü için ölçüm anına göre görünür (ilk ölçüm `kayitlar/ara/kabul-ekran-ilk-kosu.log`: `10-skor: "BI" 2.59:1 (27px tile)`; son koşuda bant ölçüm anında başka karodaydı → ekran `H4 (bilgi) … marka monogramı karoları`: "eşik altında karo görülmedi"). Ürün monogramı (WCAG 1.4.3 logotype istisnası); aynı bilgi yanındaki etikette ve o etiket ≥ 4,5:1. Mevcut deneyimlerin skor ekranlarında da aynı. Öneri (kiosk sahibi; Arena kapsamı dışı, mevcut deneyim dosyası): karo rengi `#8f6f00` (4,73:1) ya da daha koyusu.

**Q3-5 · Kiosk Chrome'u başlatma bayrakları (kurulum notu).** Oyun alanı `touch-action: none` (pinch / çift dokunma yok); oyun dışı ekranlarda kioskun `body { touch-action: manipulation }` kuralı pinch'e izin verir. Kiosk Chrome'u `--kiosk --disable-pinch --overscroll-history-navigation=0` ile açılmalı; README'de Chrome başlatma talimatı yok → kurulum belgesine eklenmeli. H1 gerçek dokunmatik ekranda 🖐.

**Q3-6 · TV dönüşü.** TV 12 sn'de bir oyun değiştirir ve 10 sn'de bir veri yeniler (spec 01 §10); üç oyunla bir oyunun tablosu ≈ 36 sn'de bir görünür. E8 / J4 bu davranışa göre ölçüldü.

**Q3-7 · Canlı Azure ve gerçek donanım.** Content Safety, Foundry ve Azure Table bu ortamda denenmedi (ağ yok, A-08); D5 ve G1 / G5 / H1 kioskta (🖐). `.env` doldurulunca yönetimdeki moderasyon testiyle 06 §D örnekleri bir kez daha denenmeli (K-44: `ARENA_CS_BLOCKLIST` açılmadan önce).

**Q3-8 · `ARENA_ENABLED=false` iken hub'ın ilk çiziminde kart görsellerinde ±1–3 değerlik yuvarlama farkı** (açılış zamanlamasına bağlı katmanlaştırma; kararlı durumda yeniden çizimde 0 px). Gözle görülmez; regresyon "bilgi" satırları.

**Q3-9 · Ortam.** Testler yerel diskte koşulunca 02.12'deki SIGBUS çökmeleri görülmedi; ağ bağlamasından (FUSE) koşmak için PT-04 / PT-11 notları geçerli. `npm test` 109 testten 108'i geçiyor; tek kırmızı Arena öncesinden `test_kiosk.js:432` (A-06).

**Q3-10 · Gofret Kulesi e2e'sinin yüksek kule oyun sonu denetimi çok yavaş ortamda yanlış kırmızı veriyor** (oyun testi: `arena/games/gofret-kulesi/tests/gofret-kulesi.e2e.mjs → tallTowerPhase`). Oyun sonu yakınlaşması oyun saatiyle 2,0 sn sürer (K-75) ve oyun saati kare başına en çok 0,25 sn ilerler; denetim ıskalamadan sonra duvar saatiyle sabit 2,4 sn bekleyip görüş yüksekliğine bakıyor.
- Yeniden üretme: `node scripts/arena/e2e.mjs gofret-kulesi` varsayılan ayarlarla (1920×1080, performans modu 'off') bu makinede tam Chromium ile (1 FPS): `Yüksek kulede oyun sonu: tüm kule (birleşik bloklar dahil) görünür, kamera uzaklaştı` ✗ — görüş yarı yüksekliği 2,478 → 2,674 (eşik 2 kat); tüm kule görünür (`allVisible`, 6 / 6 blok), skor 105 / 105 kaydedildi (`kayitlar/oyun-e2e-gofret-kulesi.log`).
- Doğrulama: bölüm test başlığındaki kısıtlı makine ayarlarıyla yeniden koşuldu (`KULE_E2E_ONLY=uzun KULE_E2E_VIEWPORT=1366x768 KULE_E2E_PERF=on`, 3 FPS): **7/7**, 2,478 → 6,659 (`kayitlar/oyun-e2e-gofret-kulesi-uzun-yeniden.log`). Oyun davranışı doğru: birim `session.test` oyun sonu anı, görüntü `oyun-e2e/gofret-kulesi/10-oyun-sonu.png` (32 kat, tabaktan tepeye tüm kule).
- Öneri (oyun sahibi / orkestratör; QA'nın yazma alanı dışında): denetim sabit süre yerine yakınlaşmanın bitmesini beklesin (ör. `page.waitForFunction` ile görüş yüksekliği değişmez olana dek, üst sınır 60 sn).

### 02.12 bulgularının durumu (K-80 düzeltmeleri)

| Bulgu (taslak) | Durum | Doğrulayan denetim |
|---|---|---|
| B-1 Geç gelen config → yerel moda düşme / Arena kaybolması | ✓ düzeldi | kabul `B1/K-80 …` (4 denetim: 2,5 sn gecikmede kart yanıtla gelir, yerel moda düşülmez; bekleyen `#/arena/tv` açılır; `ARENA_ENABLED=false` kart hiç görünmez, rotalar hub'da biter; yalnız 404 yerel mod), `A2 sunucu config yanıtı geç (1,6 sn) …` |
| B-2 Yönetim paneli boşta kapanmıyor | ✓ düzeldi | kabul `B6/B-2 yönetim paneli 45 sn boşta kalınca hub'a dönüyor (43,5 sn'de hâlâ açık); yeniden açınca PIN isteniyor` |
| B-3 "Çık" diyaloğu açık kalınca takılma | ✓ düzeldi | kabul `B5/B6/B-3 … 45 sn açık kalınca "Çık" gibi sonuçlanıyor … skor kaydedilmiyor` |
| B-4 64 px altı hedefler (H2) ve kontrast (H4) | ✓ düzeldi | ekran `H2 …` (kutu + isabet testi), `H4 …`; oyunlar `H4 {üç oyun}` |
| B-5 Arena sesi kapalıyken dokunuş sesleri | ✓ düzeldi | kabul `H5 Arena sesi kapalıyken … hiçbir ses çalmıyor (Web Audio düğümü başlamıyor)` |
| B-6 Hub alt satırı kayıyor | ✓ düzeldi | regresyon `A1 hub {3 boyut}: … diğer öğeler yerinde` (ızgara dışı 0 px) |
| B-7 `ARENA_ENABLED=false` iken ⚙'de Arena sekmesi | ✓ düzeldi | kabul `A2/B-7 … sekmesi yok` |
| B-8 İlk Arena ekranında boş yer tutucu | ✓ düzeldi | kabul `B1/B-8 … .spinner + "Yükleniyor…"` (ilk lobi 1 701 ms) |
| J2 Çok kioskta oyun aç / kapat yansımıyor | ✓ düzeldi | kabul `J2 (çok kiosk) … ≤ 12 sn` (+ Q3-1 hub) |

## 🖐 Kioskta yapılacak doğrulamalar (insan onayı)

1. **G1 (+ B1 "takılmasız", F1–F3 "60 FPS"):** kiosk PC'de 1920×1080, performans modu "Kapalı"; her oyunda Chrome DevTools → Performance, 30 sn kayıt — Lezzet Kesici (tam oyun), Yıldız Koşusu (bloom yok; 90+ sn), Gofret Kulesi (100+ kat). Hedef sabit 60 FPS; ekran geçişlerinde takılma yok. Düşükse ilk 3 sn'de otomatik koruma devreye girmeli (G2'de doğrulandı).
2. **D5:** etkinlik ağında `.env` doldurulmuş sunucuyla 10 isim doğrulaması (yönetim → Moderasyon testi ya da ağ sekmesi); medyan < 1,5 sn. Aynı oturumda 06 §D kabul / red örnekleri canlı katmanlarla bir kez daha (A-08, K-44).
3. **G5:** lobi 4 saat açık (önizlemeler dönerken); saatte bir Chrome Görev Yöneticisi "JavaScript belleği" (ya da `performance.memory`), DOM / tuval sayısı. Eğilim olmamalı (8 dk'lık kısa koşu: yığın 13,79 → 13,28 MB, DOM 427 → 427, tuval 3 → 3).
4. **H1:** gerçek dokunmatik ekranda oyun alanında iki parmak pinch, çift dokunma, uzun basma (menü / seçim / yakınlaşma yok); Lezzet Kesici'de 3 parmakla kesme, Yıldız Koşusu'nda kaydırma, ekran klavyesinde ⌫ basılı tutma. Chrome `--kiosk --disable-pinch --overscroll-history-navigation=0` ile (Q3-5).

## Bu turdaki düzeltmeler (platform)

| Dosya | İşlev | Neden |
|---|---|---|
| `arena/arena-boot.js` | yeni `watchHub()`, `afterBoot()` içinden başlatılır | Q3-1: hub görünürken sunucu yapılandırması 10 sn'de bir okunur; başka kiosktan Arena kapatma / açma hub'a yansır (K-96) |
| `arena/arena.css` | `.arena-play-top .btn-glass, .arena-play-top .chip` | Q3-2: oyun ekranında "Çık" ve oyuncu chip'i HUD'un koyu camıyla; açık oyun sahnelerinde kontrast ≥ 4,5:1 (K-97) |

Oyun klasörlerine, kiosk dosyalarına ve `harness.mjs`'e dokunulmadı. Kiosk / motor / oyun testi için öneriler: Q3-3 (`arena/engine/fps.js`), Q3-4 (`kiosk-engine.js` `COPILOT_TIPS`), Q3-5 (kurulum belgesi), Q3-10 (`arena/games/gofret-kulesi/tests/gofret-kulesi.e2e.mjs`).

## Test dosyalarındaki değişiklikler

- `arena/tests/e2e/kabul.e2e.mjs`: yeni bölümler **B1G** (K-80 / B-1: config 2,5 sn gecikmeli — kart yanıtla gelir, bekleyen `#/arena/tv` açılır, `ARENA_ENABLED=false` kart hiç yok ve rotalar hub'da biter, yalnız HTTP 404 yerel mod) ve **B6D** (B-3: "Çık" diyaloğu 43,5 sn'de açık, 45 sn'de INTRO, skor yok); B6'da B-2 katı (45 sn, PIN yeniden); J3'te çok kiosk yansıması (oyun kapat / aç ≤ 12 sn, Arena kapat → lobi hub'a ≤ 12 sn, aç → hub'da kart ≤ 20 sn); H5 gerçek Web Audio düğümleriyle + ölçüm sağlaması; A2/B-7 ve B1/B-8 katı denetimler.
- `arena/tests/e2e/kabul-ekran.e2e.mjs`: H2 kutu + isabet testi; I5 oyun klasörleri katı; H4 marka karoları ayrı raporlanır.
- `arena/tests/e2e/kabul-oyunlar.e2e.mjs` (orkestratör taslağı yeniden yazıldı): F4 kart görüntüsüyle hareket + CDP ana iş parçacığı ölçümü; G2 üç oyun (koruma + oyun saati + yavaşken girdi); oyun ekranlarında H1 / H3 / H4 / I1 / I3 / I5; G5 kısa bekleme; bölüm / oyun başına çökme denemesi; sonuç dosyası `kabul-oyunlar-sonuclari.json` (orkestratör taslağının yedeği: `kayitlar/ara/kabul-oyunlar.e2e.orkestrator-taslagi.mjs`).
- `arena/tests/e2e/qa-helpers.mjs`: isabet testi (`collectTargets.hit`, `effectiveTouch`), kontrastta örtülme / kırpma ve `pointer-events: none` düzeltmesi, marka karoları, ortak `casingIssues` / `spellingScan` (oyun HUD kelimeleri eklendi), bölgeli piksel farkı.
- `arena/tests/e2e/regression.e2e.mjs`: ⚙ penceresi bölgeli karşılaştırma (K-98).

