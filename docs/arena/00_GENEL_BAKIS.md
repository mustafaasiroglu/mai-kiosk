# Yıldız Arena — Genel Bakış

> Bu klasördeki tüm dokümanlar, mevcut kiosk uygulamasına **"Yıldız Arena"** adlı yeni bir deneyim eklemek için yazıldı.
> Okuma sırası: `00` → `01` → `02` → `03` → `04` → `05` → `06`.
> Bir konu birden fazla dosyada geçiyorsa **ortak kurallar (`01`) oyun dosyalarından önce gelir**, oyun dosyası sadece kendi oyununa özel detayı belirler.

---

## 1. Mevcut uygulama (korunacak olan)

Uygulama, **Microsoft × Yıldız Holding** etkinliği için hazırlanmış, dokunmatik kiosk ekranında (yatay, ~1920×1080) çalışan bir web uygulaması. Tüm deneyimlerde Microsoft yapay zekâ ürünlerinin kullanıldığı vurgulanıyor.

**Ana sayfa (hub):** Başlık "Yapay zekâ ile *yıldızını parlat.*", üstünde "Microsoft yapay zekâ teknolojileriyle" chip'i, altında deneyim kartları, en altta "Başlamak için bir deneyime dokun".

| Deneyim | Etiket | Vurgu rengi | Akış |
|---|---|---|---|
| Tatlı Anı Stüdyosu | FOTOĞRAF · ≈1 dk | pembe → turuncu | Karakter → Tema → Poz (kamera + 3 sn geri sayım) → Sonuç (MAI-Image ile üretilmiş görsel) |
| Lezzet Laboratuvarı | YENİ ÜRÜN · ≈1 dk | yeşil → sarı | Temel → Lezzet (maks. 2) → An → Ar-Ge notu → Sonuç (isim, slogan, ambalaj) |
| Zaman Yolculuğu | NOSTALJİ PODCAST · ≈3 dk | turuncu → kırmızı | (mevcut kart) |

**Tasarım dili (aynen korunacak, yeniden kullanılacak):**
- Koyu lacivert → mor gradyan arka plan, hafif grain; cam (glassmorphism) kartlar, ince kenarlık, yumuşak glow.
- **Header:** solda ev butonu + "DENEYİM / {Deneyim adı}", ortada numaralı **stepper** (tamamlanan adım ✓, aktif adım vurgu renginde dolu daire), sağda Microsoft logosu + "YILDIZ HOLDING" + ayar (⚙) ikonu. Sağ kenarda dikey **"Samples"** sekmesi.
- Sayfa başlık kalıbı: küçük vurgu renkli üst etiket (`ADIM 1 · KARAKTERİNİ KEŞFET`), büyük kalın soru başlığı, tek satır açıklama.
- Seçim kartları: seçilince vurgu renginde kenarlık + sağ üstte ✓ rozet; seçilmeyenler hafif soluklaşır.
- Birincil buton: vurgu gradyanlı hap (pill) buton + `→` ikonu (ör. "Poz vermeye geç →", "Devam et →").
- **Bekleme ekranı iskeleti:** solda "YAPAY ZEKÂ ÇALIŞIYOR" + adım listesi, ortada animasyonlu görsel kartı (gradyan glow kenarlı), sağda yüzde halkası + "MODEL" chip'i, altta kayan **"Biliyor muydun? Copilot ile bunları da yapabilirsin"** bandı (Copilot ipuçları + Ülker bilgileri).
- **Sonuç ekranı iskeleti:** solda büyük görsel kartı (köşede "Microsoft × Yıldız Holding · Microsoft AI ile üretildi · #YıldızınıParlat" filigranı), sağda başlık + açıklama + aksiyon butonları (ikincil butonlar koyu hap, birincil buton gradyan).
- Deneyim içinde geçişler: içerik fade + hafif yukarı kayma; kartlar sırayla (stagger) belirir.

> **Kural:** Yeni UI bileşeni yazmadan önce mevcut bileşeni bul ve yeniden kullan. Yeni renk/ölçü değeri uydurma; mevcut CSS değişkenlerini/tokenları kullan. Gerekiyorsa yalnızca Arena'nın yeni vurgu rengini token olarak ekle.

---

## 2. Yeni deneyim: Yıldız Arena

**Fikir:** Etkinlikte insanların sıraya girip tekrar tekrar oynayacağı, arkadaşlarıyla yarışacağı 3 kısa, rekabetçi mini oyun. Her oyunun kendi liderlik tablosu var. Oyuna başlamadan önce oyuncu **maskot seçer** ve **isim girer**; isim, küfür ve nefret söylemi açısından **Microsoft yapay zekâsıyla doğrulanır**.

**Hub kartı (4. kart):**
- Etiket: `OYUN`
- Başlık: **Yıldız Arena**
- Açıklama: "Üç mini oyun, tek hedef: zirve. Maskotunu seç, adını yaz, liderlik tablosuna yerleş."
- CTA: "Oyuna gir" + yuvarlak ok butonu
- Vurgu rengi (yeni token): **camgöbeği → mor** (`#22D3EE` → `#8B5CF6`). Mevcut üç kartla aynı kart bileşeni, aynı ölçüler. Kart görseli: üç oyunun simgeleri (kesik bisküvi, yıldız yolu, gofret kulesi) aynı illüstrasyon stilinde.
- Hub ızgarası 4 karta göre yeniden dengelenir (1920 genişlikte tek sıra 4 kart; daha dar ekranda 2×2). Mevcut kartların görünümü değişmez.

**Oyunlar:**

| # | Oyun | İlham | Süre | Skor birimi | Spec |
|---|---|---|---|---|---|
| 1 | **Lezzet Kesici** | meyve kesme türü | 60 sn sabit | puan | `02_OYUN_LEZZET_KESICI.md` |
| 2 | **Yıldız Koşusu** | sonsuz koşu (endless runner) türü | ~45–150 sn (çarpana kadar) | puan | `03_OYUN_YILDIZ_KOSUSU.md` |
| 3 | **Gofret Kulesi** | üst üste dizme (stacking) türü | ~30–120 sn (ıskalayana kadar) | kat | `04_OYUN_GOFRET_KULESI.md` |

> **Telif/marka notu:** Oyunlar türün mekaniğinden ilham alır ama başka oyunların adını, logosunu, karakterini, görselini veya sesini **kullanmaz**. Tüm görseller ve sesler orijinaldir ya da uygulamada zaten var olan Yıldız Holding varlıklarıdır.

---

## 3. Akış ve rotalar

```
Hub ──► Arena Lobisi ──► Oyun Tanıtımı ──► Maskot ──► İsim (+ doğrulama) ──► 3-2-1 ──► Oyun ──► Skor & Sıralama
              │                ▲                                                                     │
              │                └──────────────── "Tekrar oyna" (aynı oyuncu, kurulum atlanır) ◄──────┤
              │                                                                                      ├─► "Başka oyun" ─► Arena Lobisi
              └─► Liderlik Tabloları (3 oyun)                                                        └─► "Ana sayfa" ─► Hub
```

Önerilen rotalar (router yapısına uyarla):
- `/arena` — Arena Lobisi
- `/arena/:gameId` — Oyun tanıtımı + kurulum + oyun + skor (tek sayfa, iç durum makinesi)
- `/arena/liderler` — 3 oyunun tabloları
- `/arena/tv` — ikinci ekran için otomatik dönen canlı liderlik tablosu (header yok, büyük punto)

**Arena içi stepper:** `1 Maskot — 2 İsim — 3 Oyna — 4 Skor` (mevcut stepper bileşeni, Arena vurgu rengiyle). Header'daki deneyim adı: "DENEYİM / Yıldız Arena · {Oyun adı}".

---

## 4. Arena Lobisi ekranı

- Üst etiket: `YILDIZ ARENA · OYUNUNU SEÇ`, başlık: **"Hangi arenada parlayacaksın?"**, açıklama: "Her oyunun kendi liderlik tablosu var. Günün şampiyonu ekranda kalır."
- 3 büyük oyun kartı (mevcut seçim kartı stili):
  - Kart üstü: oyunun canlı mini önizlemesi (oyunun kendi render'ı "attract" modunda, sessiz, düşük FPS) ya da statik illüstrasyon (performans modu).
  - Oyun adı, tek satır açıklama, süre chip'i.
  - **Mini liderlik tablosu:** ilk 3 (madalya renkli sıra + maskot + isim + skor). Kayıt yoksa: "İlk yıldız sen ol!"
  - CTA: "Oyna →"
- Alt satır: "Tüm liderlik tabloları" ikincil butonu.
- Köşede küçük chip: `Copilot Cowork ile geliştirildi` (Microsoft logosu ile).

---

## 5. Marka ibareleri (zorunlu)

Etkinlik şartı: her demoda "Microsoft / Copilot ile yapıldı" ibaresi görünmeli.
- Arena Lobisi ve her oyunun tanıtım + skor ekranında: `Copilot Cowork ile geliştirildi` chip'i.
- İsim doğrulama ekranında: "İsmin **Azure AI Content Safety** ve **Microsoft Foundry** ile kontrol ediliyor".
- Skor ekranındaki paylaşım/indirme görseli (varsa) mevcut filigranı kullanır: "Microsoft × Yıldız Holding · #YıldızınıParlat".
- Skor ekranında mevcut **"Biliyor muydun?"** bandı aynı içerik havuzuyla gösterilir.

---

## 6. Kapsam dışı (yapma)

- Mevcut üç deneyimin akışını, metinlerini, görünümünü değiştirmek (hub'a kart eklemek hariç).
- Oyuncudan isim dışında kişisel veri (telefon, e-posta, fotoğraf) toplamak.
- Çok oyunculu ağ (online) oyun, hesap/giriş sistemi.
- Başka oyunların varlıklarını, isimlerini veya seslerini kullanmak.
- Ürün görsellerini internetten indirmek (yalnızca repodaki veya Yıldız Holding'in verdiği resmi görseller).

---

## 7. Teknik ilkeler

- Yeni kod Arena'ya ait bir klasörde toplanır (ör. `src/experiences/arena/**` veya reponun deneyim klasör yapısı neyse onun karşılığı). Mevcut dosyalarda yapılan değişiklikler minimum: hub kart listesi, router kaydı, (varsa) backend route kaydı, env örneği.
- **Özellik bayrağı:** `ARENA_ENABLED` (veya config'te `arena.enabled`). Kapalıyken hub kartı görünmez ve rotalar hub'a yönlenir.
- Oyunlar **lazy-load** edilir; Arena açılmadıkça oyun kodu ve Three.js yüklenmez.
- Oyun render'ı: 2D oyunlar için Canvas 2D, 3D oyunlar için Three.js (repoda yoksa tek yeni bağımlılık olarak eklenebilir). Fizik motoru, oyun motoru veya UI kütüphanesi eklenmez.
- TypeScript kullanılıyorsa tüm sözleşmeler tiplenir. Repo JS ise JSDoc tipleri yeterli.
- Gizli anahtarlar (Content Safety, Foundry, Storage) yalnızca backend'de durur.
