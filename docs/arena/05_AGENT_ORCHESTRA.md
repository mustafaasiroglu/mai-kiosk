# Yıldız Arena — Agent Orchestra

Bu doküman işin hangi ajanlar tarafından, hangi sırayla, hangi kontrol noktalarıyla yapılacağını tanımlar. Ajan tanımları `.github/agents/*.agent.md` dosyalarındadır (VS Code / GitHub Copilot custom agents). Orkestratör diğerlerini **alt ajan (subagent)** olarak çağırır; alt ajan desteği yoksa §6'daki manuel sıra uygulanır.

---

## 1. Kadro

| Ajan | Dosya | Sorumluluk | Yazma yetkisi |
|---|---|---|---|
| **arena-orchestrator** | `arena-orchestrator.agent.md` | Planı yürütür, alt ajanları çağırır, kapıları (gate) denetler, ilerleme dosyasını günceller, ortak dosyalardaki entegrasyonu yapar | `docs/arena/progress/**`, ortak kayıt dosyaları (router, hub kart listesi, `games/registry`) |
| **arena-architect** | `arena-architect.agent.md` | Faz 0 keşif: stack, klasör yapısı, tasarım tokenları, yeniden kullanılacak bileşenler, backend, Azure bağlantıları, depolama kararı | Sadece `docs/arena/KESIF_RAPORU.md` |
| **arena-platform** | `arena-platform.agent.md` | Faz 1: Arena kabuğu, lobi, oyuncu akışı, maskot, ekran klavyesi, 3 katmanlı isim doğrulama, liderlik API + depolama, ortak ekranlar, yönetici paneli, TV modu, oyun motoru yardımcıları, test oyunu | `arena/**` (oyun klasörleri hariç), backend'de `arena` route'ları, `scripts/arena/**`, env örneği, `package.json` (yalnızca `three` eklemek için) |
| **arena-game-kesici** | `arena-game-kesici.agent.md` | Faz 2: Lezzet Kesici | `arena/games/lezzet-kesici/**` + registry'deki kendi satırı |
| **arena-game-kule** | `arena-game-kule.agent.md` | Faz 2: Gofret Kulesi | `arena/games/gofret-kulesi/**` + registry'deki kendi satırı |
| **arena-game-kosu** | `arena-game-kosu.agent.md` | Faz 2: Yıldız Koşusu | `arena/games/yildiz-kosusu/**` + registry'deki kendi satırı |
| **arena-qa** | `arena-qa.agent.md` | Faz 3: kabul testleri, performans, kiosk kontrolleri, kod incelemesi; küçük hataları düzeltir, büyükleri sahibine raporlar | Test dosyaları; küçük düzeltmeler (her düzeltme ilerleme dosyasına yazılır) |

> `arena/` yolu temsilidir. Gerçek kök klasörü Faz 0'da architect belirler (ör. `src/experiences/arena/`) ve tüm ajanlar o yolu kullanır.

---

## 2. Fazlar ve kapılar

```
Faz 0  Keşif ─────────────► [KAPI 0: insan onayı]
Faz 1  Platform + test oyunu ─► [KAPI 1: uçtan uca akış + insan onayı]
Faz 2  Oyunlar: Kesici → Kule → Koşu (paralel olabilir) ─► [KAPI 2: her oyunun kabul kriterleri]
Faz 3  QA + entegrasyon ───► [KAPI 3: 06_KABUL_TESTLERI tamamı ✓]
Faz 4  Cila (ses, animasyon, metinler, attract modları)
Faz 5  Opsiyonel (kamera modu, köşe dönüşleri, düello) — yalnızca insan isterse
```

### Faz 0 — Keşif (arena-architect)
Kod değiştirmez. `docs/arena/KESIF_RAPORU.md` şu başlıkları içerir:
1. **Stack:** framework, dil (TS/JS), build aracı, router, state yönetimi, stil yaklaşımı (CSS değişkenleri/Tailwind/CSS modules…), test altyapısı, lint.
2. **Klasör yapısı** ve Arena'nın gideceği kök yol (karar).
3. **Tasarım tokenları:** renk değişkenleri, gradyanlar, radius, gölge/glow, font, boşluk ölçüleri. Dosya yollarıyla.
4. **Yeniden kullanılacak bileşenler** (dosya yollarıyla): hub kart bileşeni, header, stepper, seçim kartı, birincil/ikincil buton, geri sayım, yüzde halkası, model chip'i, "Biliyor muydun?" bandı ve içerik havuzu, sonuç ekranı düzeni, filigran, ayar (⚙) paneli, "Samples" sekmesi, aydınlatma metni.
5. **Varlıklar:** 4 karakter küresi ikonunun yolları (maskot için), Lezzet Lab 4 "Temel" ürün görselinin yolları.
6. **Backend:** var mı, nerede, hangi teknoloji; Foundry/MAI-Image çağrısı nasıl yapılıyor (kimlik doğrulama yöntemi, env adları); Azure Storage kullanımı (Blob/SAS).
7. **Kararlar:** depolama adaptörü (`table|file|local`), Content Safety kimlik yöntemi, moderasyon model dağıtımı, Three.js sürümü.
8. **Riskler / açık sorular** (ör. "Telefonuna al" QR'ında görülen SAS süresi hatası gibi mevcut sorunlar not edilir ama Arena kapsamında düzeltilmez).

**KAPI 0:** Orkestratör raporu 10 maddelik özetle insana sunar ve **onay bekler**.

### Faz 1 — Platform (arena-platform)
Sıra:
1. Özellik bayrağı, rota kayıtları, hub'a 4. kart (mevcut kartlara dokunmadan).
2. `arena/engine/`: sabit adımlı oyun döngüsü, tohumlu RNG, nesne havuzu, pointer iz/kaydırma algılayıcı, FPS izleyici + otomatik performans düşürme, Web Audio yardımcısı, Three.js başlatıcı (renderer + resize + DPR sınırı + `dispose` + context-loss).
3. `arena/ui/`: Arena kabuğu (header + stepper uyarlaması), lobi, INTRO, maskot seçimi, ekran klavyesi, VALIDATING, COUNTDOWN, HUD parçaları, RESULT, liderlik tablosu bileşeni (sekmeli, FLIP animasyonlu), TV modu, yönetici paneli bölümü.
4. Moderasyon: istemci Katman 1 + backend `moderate-name` (3 katman, paralel, zaman aşımlı, önbellekli) + `nameToken` + blocklist senkron betiği.
5. Liderlik: depolama adaptörleri, API uçları, sunucu doğrulamaları, çevrimdışı outbox.
6. Oyun sözleşmesi + `games/registry` + **test oyunu** (`arena/games/_test/`: 10 sn, dokununca +1; sadece geliştirme ortamında listelenir).
7. Birim testleri: normalizasyon/blocklist, sıralama + eşitlik bozma, `maxPlausibleScore` reddi, outbox.

**KAPI 1:** Test oyunuyla uçtan uca: Hub → kart → lobi → intro → maskot → isim (uygunsuz isim reddedilir, düzgün isim geçer) → 3-2-1 → test oyunu → skor ekranı (sıralama doğru) → tekrar oyna → TV modunda kayıt görünüyor → yönetici panelinden gizle/sıfırla çalışıyor. Build + lint + test yeşil. Orkestratör ekran görüntüsü/kısa özetle insana sunar ve **onay bekler**.

### Faz 2 — Oyunlar
- Önerilen sıra (paralel değilse): **Lezzet Kesici** (Canvas, en hızlı geri bildirim) → **Gofret Kulesi** (Three.js'i ilk kez kullanan, basit sahne) → **Yıldız Koşusu** (en karmaşık; Kule'de oturan Three yardımcılarını kullanır).
- Her oyun ajanı: spec'i okur → oyunu kendi klasöründe yazar → registry satırını ekler → attract modunu yazar → spec'teki birim testlerini yazar → kendi kabul kriterlerini tek tek işaretler → ilerleme dosyasına devir notu yazar.
- Oyun ajanı ortak platformda bir eksik bulursa **kendisi düzeltmez**; ilerleme dosyasına "Platform talebi" olarak yazar, orkestratör platform ajanını çağırır.

**KAPI 2 (her oyun için):** spec'teki kabul kriterlerinin tamamı ✓, oyun lobiden oynanıp skor tabloya düşüyor, build/lint/test yeşil.

### Faz 3 — QA (arena-qa)
`06_KABUL_TESTLERI.md`'deki her maddeyi doğrular. Bulguları ilerleme dosyasına önem sırasıyla yazar. Küçük düzeltmeleri kendisi yapar; büyükleri ilgili ajana geri gönderir (orkestratör üzerinden).

**KAPI 3:** Tüm maddeler ✓ veya insan tarafından bilerek ertelenmiş.

### Faz 4 — Cila
Ses efektleri, mikro animasyonlar, metin tutarlılığı (Türkçe yazım, büyük harf dönüşümleri), attract modlarının lobide akıcılığı, TV modu kutlaması.

### Faz 5 — Opsiyonel
Sadece insan açıkça isterse: Lezzet Kesici kamera modu, Yıldız Koşusu köşe dönüşleri, Gofret Kulesi düello modu.

---

## 3. İlerleme dosyası

`docs/arena/progress/ILERLEME.md` tek doğruluk kaynağıdır. Orkestratör Faz 0 başında oluşturur:

```md
# Yıldız Arena — İlerleme
## Durum
- [ ] Faz 0 Keşif — KAPI 0
- [ ] Faz 1 Platform — KAPI 1
- [ ] Faz 2a Lezzet Kesici — KAPI 2
- [ ] Faz 2b Gofret Kulesi — KAPI 2
- [ ] Faz 2c Yıldız Koşusu — KAPI 2
- [ ] Faz 3 QA — KAPI 3
- [ ] Faz 4 Cila
## Kararlar
## Platform talepleri
## Devir notları
## Açık sorunlar
```

**Devir notu formatı** (her ajan işini bitirince ekler):
```md
### [ajan-adı] — [faz] — [tarih saat]
- Yapılanlar:
- Dokunulan dosyalar:
- Nasıl test edilir:
- Bilinen eksikler / riskler:
- Sonraki ajana not:
```

---

## 4. Çalışma kuralları (tüm ajanlar)

1. İşe başlamadan önce `docs/arena/00`–`06` ve `KESIF_RAPORU.md` okunur.
2. Spec ile repo gerçeği çelişirse repo kazanır (ör. mevcut bileşen adı farklıysa onu kullan); çelişki ve karar ilerleme dosyasına "Karar" olarak yazılır.
3. Spec'te belirsiz bir nokta varsa spec'teki varsayılan uygulanır; soru sorulmaz, karar yazılır. **İnsana yalnızca kapılarda** veya geri dönüşü olmayan bir işlemde (veri silme, mevcut deneyim davranışını değiştirme zorunluluğu) sorulur.
4. Yazma yetkisi tablosunun dışına çıkılmaz. Ortak dosya değişikliği gerekiyorsa orkestratöre bırakılır.
5. Mevcut üç deneyimin dosyalarına dokunulmaz (hub kart listesi ve router kaydı hariç, onları da sadece orkestratör/platform ekler).
6. Yeni bağımlılık: yalnızca `three` (+ tipleri). Başka paket eklemek için ilerleme dosyasına gerekçe yazılır ve insana sorulur.
7. Arena sunucusunun gizli anahtarları sadece backend'de. `.env` yayımlanmaz; sunucu ayarları `arena/API.md` dosyasında belgelenir.
8. Her faz sonunda: build, lint, test çalıştırılır; hata bırakılmaz.
9. Git: `feature/yildiz-arena` branch'i. Her faz en az bir commit: `arena(faz1): ...`, `arena(kesici): ...`. Push ve PR yalnızca insan isterse.
10. Kullanıcıya görünen tüm metinler Türkçe, `tr-TR` yerel ayarıyla büyük/küçük harf dönüşümü.

---

## 5. Orkestratörün alt ajan çağırma kalıbı

Her alt ajana verilen görev metni şu kalıptadır (orkestratör doldurur):

```
Görev: [Faz X — kısa başlık]
Oku: docs/arena/00_GENEL_BAKIS.md, docs/arena/01_ORTAK_KURALLAR.md, [ilgili spec], docs/arena/KESIF_RAPORU.md, docs/arena/progress/ILERLEME.md
Kök yol: [KESIF_RAPORU'ndaki Arena kökü]
Yazma yetkin: [tablodaki alan]
Bitti tanımı: [ilgili KAPI maddeleri]
Bitirince: build + lint + test çalıştır, ILERLEME.md'ye devir notu yaz, bana 5 maddelik özet dön.
```

Orkestratör, alt ajandan dönen özeti ilerleme dosyasıyla karşılaştırır; eksik varsa aynı ajanı eksik listesiyle tekrar çağırır (en fazla 2 tekrar, sonra insana raporlar).

---

## 6. Alt ajan desteği yoksa: manuel sıra

VS Code'da ajan listesinden sırayla seçip aşağıdaki kısa komutları yapıştırın. Her adımın sonunda `ILERLEME.md`'yi kontrol edin.

1. **arena-architect:** "Faz 0'ı yap. `docs/arena/05_AGENT_ORCHESTRA.md` §2 Faz 0'daki başlıklarla `KESIF_RAPORU.md` yaz. Kod değiştirme."
2. **arena-platform:** "Faz 1'i yap. KAPI 1'e kadar tamamla, test oyunuyla uçtan uca çalıştır."
3. **arena-game-kesici:** "Lezzet Kesici'yi spec'e göre yap, KAPI 2'yi geç."
4. **arena-game-kule:** "Gofret Kulesi'ni spec'e göre yap, KAPI 2'yi geç."
5. **arena-game-kosu:** "Yıldız Koşusu'nu spec'e göre yap, KAPI 2'yi geç."
6. **arena-qa:** "Faz 3'ü yap: 06_KABUL_TESTLERI.md'deki her maddeyi doğrula."
7. **arena-orchestrator:** "Faz 4 cilayı yap ve son durumu özetle."

GitHub.com'daki Copilot cloud agent kullanılacaksa: `.github/agents/` dosyaları orada da tanınır; ancak `handoffs` alanı orada yok sayılır. Her faz için ayrı issue açıp ilgili ajanı seçerek atamak en temiz yoldur.
