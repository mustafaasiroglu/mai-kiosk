# Oyun 3 — Gofret Kulesi

> Tür: zamanlamayla üst üste dizme (stacking). Başka bir oyunun adı, görseli veya sesi kullanılmaz.
> Ortak kurallar (`01_ORTAK_KURALLAR.md`) bu dosyadan önce gelir.

| Alan | Değer |
|---|---|
| `id` | `gofret-kulesi` |
| Başlık / tagline | **Gofret Kulesi** — "Katman katman yüksel. Tek dokunuş, tek şans." |
| Süre | ıskalayana kadar (tipik 30–120 sn) |
| Skor birimi | kat |
| `tieBreaker` | mükemmel yerleştirme sayısı |
| Render | Three.js (ortografik izometrik kamera) |
| Klasör | `arena/games/gofret-kulesi/` |

**Nasıl oynanır:**
1. 👆 "Kayan katmanı durdurmak için ekrana dokun."
2. ✂️ "Taşan kısım kesilir; katman küçülür. Tamamen kaçırırsan kule biter."
3. ✨ "Tam üstüne denk getir: MÜKEMMEL! Üst üste 3 mükemmel = katman büyür."

---

## 0. Neden bu oyun? (üçüncü oyun seçimi)

Etkinlik ortamı için ideal rekabet oyunu:
- **2 saniyede öğrenilir:** tek dokunuş; kural anlatmaya gerek yok.
- **İzleyene de heyecan verir:** kule yükseldikçe sıradakiler de geriliyor; "kaç kat?" sorusu herkesin anladığı bir skor.
- **Beceri tavanı yüksek:** mükemmel serisiyle katman geri büyüdüğü için iyi oyuncu çok uzağa gidebilir; tablo doğal olarak ayrışır.
- **Kısa oturum:** ortalama 30–90 sn; kiosk sırası akar.
- **Marka bağı:** Tatlı Anı Stüdyosu'ndaki "Katman katman yaratıcı" karakteri ve gofretin katmanlı yapısı; katmanlar gofret / krema / çikolata dokularıyla dönüşümlü.

---

## 1. Mekanik

- Zemin: kare bir servis tabağı. Üstünde ilk katman `1.0 × 1.0` (dünya birimi), kalınlık `0.12`.
- Her yeni katman, önceki katmanın boyutlarıyla doğar ve **sırayla X ve Z ekseninde** kulenin bir yanından girip ileri-geri (ping-pong) kayar. Başlangıç tarafı her seferinde değişir. Kayma aralığı merkezden ±1.4.
- Konum **zamanın analitik fonksiyonudur** (üçgen dalga): `pos(t) = side · (1.4 − abs(((t·s) mod 5.6) − 2.8))`, değer aralığı −1.4…+1.4. `t` katmanın doğduğu andan itibaren geçen süre, `side ∈ {−1, +1}` başlangıç tarafı (t=0'da katman `−1.4·side`'da, dışarıda başlar). Kareden kareye birikimli hata olmaz.
- **Dokunuş** (ekranın herhangi bir yeri; Boşluk/Enter da olur): katman durur.
  - Dokunuş anındaki konum, `PointerEvent.timeStamp` oyun saatine çevrilerek **dokunuşun gerçek anına göre** hesaplanır (son kareye göre değil). Böylece 30 FPS ile 60 FPS'te oynayan arasında fark olmaz; rekabet adil kalır.
  - Örtüşme = önceki katmanla hareket eksenindeki kesişim uzunluğu.
  - Örtüşme ≤ 0 → katman tamamen düşer → **oyun biter**.
  - Taşan parça kesilir ve düşer (basit yerçekimi + dönüş, 1,5 sn'de kaybolur). Kalan parça yeni tepe olur.
- **Mükemmel:** `|kayma| ≤ 0.025` (taban genişliğinin %2,5'i) → katman tam üstüne oturtulur (kesim yok). "MÜKEMMEL!" yazısı, katman kenarından yayılan ışık halkası, perdesi seriyle yükselen nota.
- **Büyüme:** art arda 3. ve sonraki her mükemmelde katman, hareket ekseninde `+0.04` büyür (en fazla `1.0`'a kadar). "BÜYÜDÜ!" + parıltı.
- Debounce: önceki dokunuştan sonraki 120 ms içindeki dokunuşlar yok sayılır (çift dokunma kazası).
- Yeni katman, önceki katman yerleşip kamera yükselmeye başladığında (≈150 ms sonra) doğar.

## 2. Hız

- `s(n) = min(1.15 + 0.035 · n, 2.6)` birim/sn (`n` = yerleştirilmiş kat).
- Her 10 katta bir hız artışı ekranda kısa bir "HIZLANIYOR" chip'iyle duyurulur.

## 3. Görsel

- **Katman dokuları dönüşümlü:** gofret (ızgara desenli, prosedürel `CanvasTexture`), krema (açık, pürüzsüz), çikolata (koyu, parlak). Renkler config'teki ürün paletinden türetilir. Her **10. kat** "Yıldız Katı": altın renk, üstünde küçük yıldız desenleri.
- Kesilen parçanın kesik yüzü biraz daha açık renkte (iç doku hissi).
- **Kamera:** ortografik izometrik; tepe katmanı ekran yüksekliğinin ~%60'ında tutacak şekilde yumuşak (lerp) yükselir. Kule yükseldikçe çok hafif uzaklaşır.
- **Arka plan yolculuğu:** kule yükseldikçe gökyüzü gradyanı değişir: 0–9 kat gün ışığı pastel → 10–19 gün batımı → 20–29 gece → 30+ uzay (Arena moru + yıldızlar). Bu, izleyenlere ilerlemeyi gösterir.
- **Kilometre taşları:** her 10 katta konfeti, "10 KAT!" / "20 KAT!" büyük yazısı, kısa fanfar.
- **Maskot:** kuleye çizilmez; oyuncu kartında ve skor tablosunda kalır.
- **Oyun sonu anı:** düşen katmandan sonra kamera 2 sn içinde tüm kuleyi gösterecek kadar uzaklaşır (izleyenler için "vay" anı), kat sayısı büyük yazılır; sonra `onFinish`.
- Işık: hemisphere + directional; gerçek gölge yok, alt yüzler biraz koyu (lambert yeterli).

## 4. Puanlama

- Skor = **yerleştirilen kat sayısı** (net, herkesin anladığı birim).
- `tieBreaker` = toplam mükemmel sayısı.
- `stats`: `floors`, `perfects`, `longestPerfectStreak`, `regrows`.
- Skor ekranındaki 3 istatistik: "Kat", "Mükemmel", "En uzun mükemmel serisi".
- `maxPlausibleScore(durationMs) = ceil(durationMs / 300)`.

## 5. HUD

- Üst orta: büyük kat sayacı (kat eklendikçe zıplama animasyonu). Altında küçük "✨ mükemmel serisi ×3".
- Sağ üst: mevcut tablo liderinin kat sayısı: "Lider: 42 kat" (oyuncuya hedef verir; geçince "LİDERİ GEÇTİN!" kutlaması). Lider verisi INTRO'da çekilir, oyun sırasında istek atılmaz.
- Sol üst: "Çık" + maskot/isim chip'i.

## 6. Attract modu

Bot dizer: %70 ihtimalle mükemmel, %30 ihtimalle küçük hata ile; 25–35 kat sonra bilerek ıskalar ve yeniden başlar. Sessiz, 30 FPS.

## 7. Opsiyonel (Faz 5): Düello modu

Ekran ikiye bölünür, iki oyuncu aynı anda kendi kulesini dizer (sol yarıya dokunan sol kule, sağ yarı sağ kule). Her oyuncu ayrı isim/maskot ile ayrı kayıt olarak tabloya girer. Varsayılan kapalı (`kule.duel`).

## 8. Kabul kriterleri

- [ ] Dokunuş anındaki konum `timeStamp` ile hesaplanır; yapay 30 FPS kısıtlamasında ve 60 FPS'te aynı dokunuş zamanı aynı sonucu verir (birim testi).
- [ ] Mükemmel toleransı, kesme ve büyüme kuralları formüle birebir uyar (`stack.test`).
- [ ] Örtüşme ≤ 0'da oyun biter ve kule tamamını gösteren kamera anı oynar.
- [ ] 100+ katta da 60 FPS (eski katmanlar ekran dışına çıkınca birleştirilir ya da gizlenir).
- [ ] Hiçbir varlık başka bir oyundan alınmamış.
