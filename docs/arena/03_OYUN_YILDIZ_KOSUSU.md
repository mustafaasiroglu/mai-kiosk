# Oyun 2 — Yıldız Koşusu

> Tür: 3 şeritli sonsuz koşu (endless runner). Başka bir oyunun adı, karakteri, görseli veya sesi kullanılmaz.
> Ortak kurallar (`01_ORTAK_KURALLAR.md`) bu dosyadan önce gelir.

| Alan | Değer |
|---|---|
| `id` | `yildiz-kosusu` |
| Başlık / tagline | **Yıldız Koşusu** — "Yıldızları topla, lezzetlerle güçlen, yolda kal." |
| Süre | çarpana kadar; üst sınır 180 sn ("Yıldız Yolu tamamlandı!") |
| Skor birimi | puan |
| `tieBreaker` | toplanan yıldız sayısı |
| Render | Three.js (perspektif kamera) |
| Klasör | `arena/games/yildiz-kosusu/` |

**Nasıl oynanır:**
1. ↔️ "Sağa-sola kaydır: şerit değiştir. Yukarı: zıpla. Aşağı: kay."
2. ⭐ "Yıldızları topla. Lezzetler sana güç verir: Mıknatıs, Kalkan, Turbo, Çift Puan."
3. 💥 "Engele çarparsan oyun biter. Hız giderek artar!"

---

## 1. Dünya

- **Yıldız Yolu:** uzayda süzülen, 3 şeritli, yarı saydam parlak bir yol. Şerit ayrımları ve yol kenarları Arena vurgu renginde ince neon çizgi. Yol karolarının üstünde hafif hareket eden ışık deseni (hız hissi).
- Arka plan: koyu mor-lacivert nebula gradyanı, yıldız alanı (Points), uzakta yavaş dönen 2–3 sade gezegen (küre + emissive halka), çok uzakta parallax ile geçen dev, soluk ürün siluetleri (config'teki ürün görselleri billboard olarak, %15 opaklık).
- Uzak uç mor sise (fog) karışır.
- Oyuncu `z = 0`'da sabit kalır; dünya oyuncuya doğru akar. Parçalar (chunk) 40 m uzunluğunda, havuzdan alınıp geri verilir (kayan nokta hassasiyeti için).

## 2. Oyuncu (maskot)

- Oyuncu, seçilen **maskottur**: maskot renginde parlayan bir küre; önünde maskot ikonu her zaman kameraya bakan sprite olarak durur. Arkasında maskot renginde kısa parçacık izi. (İnsan karakter ve iskelet animasyonu yok; bu bilinçli bir sadeleştirme.)
- Şerit değişimi: 120 ms ease-out tween, hafif yana yatma.
- Zıplama: 0,6 sn'lik yay, tepe 1,6 m. Havadayken aşağı kaydırma → hızlı iniş.
- Kayma: 0,7 sn, küre dikeyde %50 basılır (squash), hitbox yüksekliği yarıya iner.
- **Girdi tamponu:** havadayken gelen zıplama/kayma komutu 150 ms tutulur, yere değince uygulanır.

## 3. Kontroller

- Dokunmatik kaydırma: parmak 40 px hareket edince karar verilir (bırakmayı bekleme). Baskın eksen yönü belirler. Bir dokunuşta tek komut.
- Klavye: ← → / A D şerit, ↑ / W / Boşluk zıpla, ↓ / S kay.
- İlk 5 sn: boş başlangıç yolu; yolun üstünde sırayla beliren ipucu glifleri ("← → kaydır", "↑ zıpla", "↓ kay"), her biri ilgili engelin hemen önünde.

## 4. Engeller

Okunabilirlik temadan önce gelir: her engel tipi tek bir renk ve şekil diliyle tanınır.

| Tip | Görünüm | Kaçış | İlk çıktığı an |
|---|---|---|---|
| **Alçak engel** | Turuncu parlak kristal blok, diz boyu | zıpla (ya da şerit değiştir) | 5 sn |
| **Yüksek kiriş** | Macenta neon kiriş, baş hizasında; altı boş | kay (ya da şerit değiştir) | 10 sn |
| **Duvar** | Kırmızı, tam boy kristal duvar | şerit değiştir | 15 sn |
| **Boşluk** | Şeritte 3–5 m'lik kopukluk, kenarları kıvılcımlı | zıpla (ya da şerit değiştir) | 25 sn |
| **Gezgin blok** | Şeritler arasında yavaşça kayan turuncu blok | zamanlama | 60 sn |

**Adalet kuralları (üretici bunları asla ihlal etmez):**
1. Her engel sırası en az bir geçilebilir seçenek bırakır (boş şerit ya da zıplanabilir/kayılabilir engel).
2. Ardışık iki engel sırası arasındaki mesafe ≥ `hız × 0,55 sn`.
3. Yıldız dizileri kaçınılmaz bir engele götürmez; engel üstünden geçen yıldız yayı, zıplama yayıyla örtüşür.
4. Güç (ürün) öğesi, önündeki 10 m içinde engel olan bir şeride konmaz.

## 5. Toplanabilirler

**Yıldızlar (coin):** küçük, dönen altın yıldızlar; şeritte 5–10'luk sıralar, engel üstünde yay biçiminde. Toplanınca parlama + "ding" (art arda toplamada perde hafifçe yükselir, 1 sn ara verince sıfırlanır).

**Lezzetler (güçler):** 12–18 sn'de bir; ürün görseli, ürün renginde aura, yavaşça döner ve süzülür. Güç, ürünün config'teki **sırasına** göre atanır (görsel değişse de mekanik bozulmaz):

| Slot | Varsayılan ürün | Güç | Etki | Süre |
|---|---|---|---|---|
| 0 | Bisküvi | **Mıknatıs** | Yakındaki (2 şerit, 12 m) yıldızlar oyuncuya çekilir | 7 sn |
| 1 | Gofret | **Katman Kalkanı** | Bir sonraki çarpışmayı emer (altıgen katmanlı kalkan balonu) | çarpışmaya ya da 15 sn'ye kadar |
| 2 | Çikolata Bar | **Turbo** | Hız ×1,7, dokunulmazlık (engelleri parçalayarak geçer, her biri +5 puan), bulunduğu şeritteki yıldızları otomatik toplar; bitince 1 sn yanıp sönen koruma | 4 sn |
| 3 | Kek | **Çift Puan** | Tüm kazanılan puan ×2 | 8 sn |

- Farklı güçler aynı anda aktif olabilir; aynı güç tekrar alınırsa süresi yenilenir.
- Güç alındığında: kısa tam ekran renk dalgası (ürün rengi), ekranın ortasında güç adı (ör. "TURBO!") 0,8 sn.
- Turbo sırasında: FOV 65° → 78°, hız çizgileri, kamera hafif titreşimi.

## 6. Hız ve zorluk

- Hız: `v(t) = min(14 + 0,18 · t, 34)` m/s (`t` saniye). Turbo bunu geçici olarak ×1,7 yapar.
- Engel yoğunluğu ve desen zorluk seviyesi zamana göre: 0–20 sn seviye 1, 20–50 sn seviye 2, 50–90 sn seviye 3, 90+ sn seviye 4.
- Üretim: elle tasarlanmış **desen kütüphanesi** (`patterns.ts`; en az 24 desen, her seviyeden en az 6). Her desen 40 m'lik bir parçayı doldurur: engeller, yıldızlar, olası güç noktası. Üretici seviyeye göre ağırlıklı rastgele desen seçer, aynı deseni art arda vermez, adalet kurallarını doğrular. RNG tohumlu (`stats.seed`).

## 7. Çarpışma ve oyun sonu

- Çarpışma şerit uzayında AABB: şerit indeksi + yükseklik aralığı + `z` aralığı. Oyuncu hitbox'ı görselden %15 küçük (affedici).
- Kalkan yoksa çarpışma = oyun sonu: küre parçalara ayrılır, 0,6 sn ağır çekim, kamera sarsıntısı, "ÇARPTIN!" yazısı; sonra `onFinish`.
- Kalkan varsa: kalkan patlar, 1 sn dokunulmazlık (yanıp sönme), engel parçalanır.
- 180 sn'ye ulaşılırsa: "YILDIZ YOLU TAMAMLANDI!" kutlaması, oyun biter (kiosk sırası ilerlesin diye).

## 8. Puanlama

- Mesafe: her metre +1 puan.
- Yıldız: +10 puan.
- Güç toplama: +25 puan.
- Turbo ile parçalanan engel: +5.
- Çift Puan aktifken bunların hepsi ×2.
- `stats`: `distance`, `stars`, `powerups`, `turboSmashes`, `shieldsUsed`, `seed`.
- Skor ekranındaki 3 istatistik: "Koşulan mesafe (m)", "Toplanan yıldız", "Alınan güç".
- `maxPlausibleScore(durationMs) = ceil(durationMs / 1000) × 400`.

## 9. Görsel ve performans

- Malzemeler: `MeshStandardMaterial` (emissive vurgulu), 1 hemisphere + 1 directional ışık. Gerçek zamanlı gölge yok; oyuncunun altında sahte gölge diski.
- Geometriler paylaşılır (InstancedMesh: yıldızlar ve tekrar eden engeller için).
- Bloom (UnrealBloomPass) **opsiyoneldir**: perfMode kapalıyken ve ilk 3 sn ortalama FPS ≥ 55 ise açılır.
- Ürün görselleri `Sprite` olarak; dokular oyun başlamadan (INTRO sırasında) yüklenir.
- Unmount'ta renderer, geometry, material, texture `dispose()` edilir; WebGL context kaybı (`webglcontextlost`) yakalanır ve oyun düzgünce sonlandırılır.

## 10. HUD

- Sağ üst: skor. Altında küçük satır: "⭐ 37 · 412 m".
- Üst orta: aktif güç chip'leri (ikon + dairesel kalan süre).
- Sol üst: "Çık" + maskot/isim chip'i.

## 11. Attract modu

Bot koşar: önündeki 30 m'yi okuyup en güvenli şeride geçer, gerektiğinde zıplar/kayar. Sessiz, bloom kapalı, 30 FPS.

## 12. Opsiyonel (Faz 5)

- **Köşe dönüşleri:** yol kavşaklarında 90° döner; dönüş penceresinde sağa/sola kaydırma gerekir. Varsayılan kapalı (`kosu.turns`).
- **Cayro/eğim:** kiosk için yok.

## 13. Kabul kriterleri

- [ ] 4 güç tabloda yazıldığı gibi çalışır; aynı anda birden fazlası aktif olabilir.
- [ ] Üretici hiçbir zaman geçilemez bir sıra üretmez (10.000 parçalık simülasyon testi: `generator.test`).
- [ ] Kaydırma, parmak kaldırılmadan tepki verir; klavye kontrolleri de çalışır.
- [ ] 180 sn üst sınırında oyun kendiliğinden biter.
- [ ] 1920×1080'de 60 FPS (bloom kapalıyken orta seviye iGPU).
- [ ] 20 oyna-çık döngüsünde WebGL kaynak sızıntısı yok (`renderer.info.memory` sabit kalır).
- [ ] Hiçbir varlık başka bir oyundan alınmamış.
