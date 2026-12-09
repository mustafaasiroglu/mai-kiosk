# Oyun 1 — Lezzet Kesici

> Tür: havaya fırlayan nesneleri parmakla kesme (meyve kesme türü). Başka bir oyunun adı, görseli veya sesi kullanılmaz.
> Ortak kurallar (`01_ORTAK_KURALLAR.md`) bu dosyadan önce gelir. Bu dosya yalnızca oyunun kendisini tanımlar.

| Alan | Değer |
|---|---|
| `id` | `lezzet-kesici` |
| Başlık / tagline | **Lezzet Kesici** — "60 saniye. Kes, kombola, zirveye çık." |
| Süre | 60 sn sabit |
| Skor birimi | puan |
| `tieBreaker` | en uzun seri (`longestStreak`) |
| Render | Canvas 2D (bağımlılık yok) |
| Klasör | `arena/games/lezzet-kesici/` |

**Nasıl oynanır (INTRO'daki 3 kart):**
1. ✋ "Parmağını hızlıca kaydır, uçan lezzetleri kes."
2. ⚡ "Tek hamlede 3+ ürün = KOMBO. Ürün kaçırmadan kes = SERİ çarpanı."
3. ⛈️ "Fırtına bulutuna dokunma: −5 saniye! Kuyruklu yıldızı yakala: Yıldız Yağmuru!"

---

## 1. Nesneler

| Nesne | Görsel | Kesilince | Kaçırılınca |
|---|---|---|---|
| **Ürün** (4 çeşit, `products` config) | Mevcut ürün illüstrasyonu, hafif dönerek uçar, arkasında ürün renginde yumuşak glow | +10 × seri çarpanı, kırıntı parçacıkları, ürün iki yarıya ayrılır | Seri sıfırlanır (puan kaybı yok) |
| **Fırtına Bulutu** (tehlike) | Koyu gri-mor bulut, içinde küçük şimşek, kenarı hafif kırmızı titrer | **−5 sn**, seri sıfırlanır, ekran 250 ms sarsılır + gri flaş, büyük "−5 SN" yazısı | Bir şey olmaz |
| **Kuyruklu Yıldız** (özel, "Halley") | Parlak beyaz-sarı yıldız + uzun ışık kuyruğu; yay çizmek yerine ekranı **yatay** ve hızlı geçer | +25 puan ve **Yıldız Yağmuru** (4 sn) | Bir şey olmaz |

**Yıldız Yağmuru (4 sn):** Ekranın iki yanından 0,15 sn arayla ürünler fırlar, tüm puanlar ×2, bu sürede bulut çıkmaz. Ekran kenarlarında altın parıltı çerçevesi, üstte "YILDIZ YAĞMURU ×2" bandı + kalan süre çubuğu.

> Bilgi kartı fırsatı: Yıldız Yağmuru başladığında küçük alt yazı: "Halley adını 1986'da Dünya'yı ziyaret eden kuyruklu yıldızdan aldı." (mevcut "Biliyor muydun?" içeriğiyle tutarlı)

---

## 2. Fizik ve dünya

- Dünya koordinatı: canvas yüksekliği `H = 1.0` birim, genişlik `W = en-boy oranı`. Tüm hızlar bu birimle; ekran çözünürlüğünden bağımsız.
- Yerçekimi `g = 2.2 H/s²`.
- Fırlatma: ekranın altından (`y = 1.1`), `x ∈ [0.15W, 0.85W]`. Düşey hız, tepe noktası ekranın üst %15–%45 aralığına düşecek şekilde hesaplanır (`vy = √(2·g·h)`). Yatay hız merkeze doğru `|vx| ∈ [0.10, 0.40] W/s`. Dönüş `ω ∈ [−3, 3] rad/s`.
- Nesne ekranı alttan terk edince (`y > 1.2`) havuza geri döner; ürünse "kaçırıldı" sayılır.
- Kuyruklu yıldız: ekran dışından (`x = −0.1W` veya `1.1W`), `y ∈ [0.2, 0.45]`, `|vx| = 0.9 W/s`, hafif sinüs dalgası; yerçekimi yok.
- Sabit zaman adımı 1/120 sn, render interpolasyonlu.

## 3. Dalga ve zorluk eğrisi (varsayılanlar config'ten)

| Zaman | Dalga aralığı | Dalga başına nesne | Bulut olasılığı (nesne başına) |
|---|---|---|---|
| 0–8 sn | 1.4 sn | 1–2 | %0 |
| 8–20 sn | 1.2 sn | 1–3 | %8 |
| 20–40 sn | 1.0 sn | 2–3 | %10 |
| 40–52 sn | 0.85 sn | 2–4 | %12 |
| 52–60 sn (final) | 0.7 sn | 3–5 | %14 |

- Bir dalgada en fazla 1 bulut (40 sn sonrası en fazla 2). Bulut, ürünlerle aynı anda ama farklı yay üzerinde fırlatılır (ürünün tam üstüne bindirme yapma).
- Kuyruklu yıldız: oyun başına 2 kez; biri 18–28 sn arası, biri 40–50 sn arası rastgele bir anda.
- Aynı dalgadaki nesnelerin fırlatma `x` değerleri arasında en az `0.12W` mesafe.
- Rastgelelik tohumlu (seed); seed `stats.seed` olarak kaydedilir (hata ayıklama için).

## 4. Kesme girdisi ve çarpışma

- Pointer Events; her `pointerId` için ayrı iz (en fazla 3 eşzamanlı parmak). `pointermove` olaylarında `getCoalescedEvents()` kullan (hızlı kaydırmada nokta kaçırmamak için).
- **Kesme eşiği:** iki ardışık nokta arasındaki hız ≥ `0.55 H/s` olmalı. Yavaş sürükleme ve dokunma kesmez.
- Çarpışma: her yeni iz segmenti (önceki nokta → yeni nokta) ile her aktif nesnenin daire hitbox'ı (`r = görsel yarıçapı × 0.85`) arasında **segment–daire kesişimi**. Bir nesne yalnızca bir kez kesilir.
- **Hamle (swipe):** `pointerdown`'dan `pointerup`'a kadar, ya da hareket 150 ms'den uzun duraklarsa hamle biter. Kombo bir hamle içinde sayılır.
- Kesim açısı segment yönüdür; ürün bu açıya **dik** çizgiden ikiye ayrılır.

## 5. Puanlama

- Ürün: `10 × çarpan` (Yıldız Yağmuru'nda ayrıca ×2).
- **Seri çarpanı:** kaçırmadan art arda kesilen ürün sayısı. 0–9 → ×1, 10–24 → ×2, 25+ → ×3. Ürün kaçırmak veya buluta dokunmak seriyi sıfırlar. HUD'da "×2 · SERİ 14" chip'i; çarpan artınca chip parlar ve büyür.
- **Kombo:** tek hamlede N ≥ 3 ürün → `(N − 2) × 10` bonus (çarpandan etkilenmez). Ekranda kesim noktasında "KOMBO ×N! +bonus".
- Kuyruklu yıldız: +25.
- Bulut: −5 sn (puan düşmez).
- `stats`: `sliced`, `missed`, `maxCombo`, `longestStreak`, `halleys`, `cloudsHit`, `seed`.
- Skor ekranındaki 3 istatistik: "Kesilen lezzet", "En büyük kombo", "En uzun seri".
- `maxPlausibleScore(durationMs) = ceil(durationMs / 1000) × 250`.

## 6. Görsel ve efektler

- **Arka plan:** Arena gradyanı (lacivert → mor), yavaş süzülen bokeh yıldızlar, çok soluk büyük "YILDIZ ARENA" yazısı.
- **Bıçak izi:** son 120 ms içindeki noktalar; uca doğru incelen şerit (triangle strip). Renk: maskot rengi → beyaz gradyan, `globalCompositeOperation = 'lighter'`. Performans modu kapalıysa hafif glow (`shadowBlur`).
- **Kesim:** ürün iki yarıya ayrılır (ürünün `halves` görselleri yoksa aynı görseli kesim çizgisine göre iki yarım düzleme `clip` ile çizerek üret). Yarılar zıt yönlere savrulur, döner, 1,2 sn'de söner. 12–16 parçacık (ürün rengi kırıntılar + 3–4 küçük yıldız parıltısı). Ekranda 1,5 sn'de kaybolan soluk kırıntı izi.
- **Bulut:** kesilince şimşek çakması + gri flaş + 250 ms ekran sarsıntısı.
- **Son 10 saniye:** süre halkası kırmızıya döner, her saniye "tik" sesi ve halka nabzı.
- **Süre bitti:** "SÜRE BİTTİ!" bandı 1,2 sn, ekrandaki nesneler düşmeye devam eder, yeni nesne çıkmaz; sonra `onFinish`.

## 7. HUD

- Üst orta: 60 sn süre halkası (mevcut yüzde halkası bileşeni stilinde, içinde kalan saniye).
- Sağ üst: skor + altında seri chip'i.
- Sol üst: "Çık" + maskot/isim chip'i.
- Yıldız Yağmuru bandı: üst orta, süre halkasının altında.

## 8. Attract modu (lobi önizlemesi)

Sessiz, düşük yoğunluk; bir "hayalet" bıçak (bot) uçan ürünleri otomatik keser (nesnelerin gelecek konumunu hesaplayıp yoluna eğri çizer). Bulut ve kuyruklu yıldız yok. 30 FPS yeterli.

## 9. Opsiyonel (Faz 5): Kamera ile kesme

Kiosk kamerası (Tatlı Anı Stüdyosu'nun kullandığı) ile el takibi: MediaPipe Tasks Vision HandLandmarker, işaret parmağı ucu (landmark 8) bıçak olur; görüntü aynalanır, konum yumuşatılır. Model ve WASM dosyaları **repoda yerel** tutulur (etkinlikte CDN'e güvenme). Özellik bayrağı: `kesici.cameraMode`. Varsayılan **kapalı**; dokunmatik mod her zaman çalışır durumda kalır. Bu madde ana teslimatı geciktirmez.

## 10. Kabul kriterleri

- [ ] 60 sn sonunda oyun kendiliğinden biter, skor platforma `onFinish` ile gider.
- [ ] Yavaş sürükleme ve dokunma hiçbir şeyi kesmez; hızlı kaydırma güvenilir şekilde keser (60 FPS'te ve 30 FPS'te aynı).
- [ ] 3 parmakla aynı anda kesmek çalışır.
- [ ] Bulut −5 sn uygular; süre 0'ın altına düşmez, 0 olursa oyun biter.
- [ ] Yıldız Yağmuru 4 sn sürer, puanlar ×2, bu sırada bulut çıkmaz.
- [ ] Kombo ve seri puanları yukarıdaki formüle birebir uyar (birim testleri yazılmalı: `scoring.test`).
- [ ] 1920×1080'de 60 FPS; 20 oyna-çık döngüsünde bellek sızıntısı yok.
- [ ] Hiçbir varlık başka bir oyundan alınmamış.
