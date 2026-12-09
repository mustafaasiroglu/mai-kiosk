# Yıldız Arena — Kabul Testleri (Faz 3, QA)

Her madde **gerçekten çalıştırılarak** doğrulanır (dokunmatik için tarayıcı dokunma emülasyonu + mümkünse gerçek dokunmatik ekran). Sonuçlar `ILERLEME.md` içinde `✓ / ✗ (not)` olarak işaretlenir.

## A. Mevcut deneyimler bozulmadı
- [ ] Tatlı Anı Stüdyosu, Lezzet Laboratuvarı ve Zaman Yolculuğu baştan sona eskisi gibi çalışıyor; görünümleri piksel düzeyinde değişmemiş (hub'daki yeni düzen hariç).
- [ ] `ARENA_ENABLED=false` iken hub kartı görünmüyor, `/arena*` rotaları hub'a yönleniyor.
- [ ] Ana bundle boyutu Arena öncesine göre en fazla %5 arttı (oyunlar ve Three.js lazy chunk'ta).

## B. Akış
- [ ] Hub → Yıldız Arena kartı → lobi → oyun kartı → INTRO → Maskot → İsim → Doğrulama → 3-2-1 → Oyun → Skor ekranı: her geçiş animasyonlu ve takılmasız.
- [ ] Stepper adımları doğru durumda (tamamlanan ✓, aktif vurgulu).
- [ ] "Tekrar oyna" aynı oyuncuyla doğrudan geri sayıma gidiyor.
- [ ] "Başka oyun" oyuncuyu siliyor; "Aynı isimle başka oyun oyna" linki koruyor.
- [ ] Oyun içinde "Çık" onay diyaloğu çıkıyor; onaylanınca skor kaydedilmiyor.
- [ ] Idle süreleri: Arena ekranları 45 sn → lobi, lobi 90 sn → hub, oyun içi 20 sn girişsiz → oyun biter, skor ekranı 30 sn → lobi.

## C. Maskot ve isim
- [ ] 6 maskot görünüyor; ilk 4'ü mevcut karakter ikonları.
- [ ] Ekran klavyesi Türkçe Q düzeninde; `I` ve `İ` ayrı ve doğru; ⌫ basılı tutunca seri siliyor; fiziksel klavye de çalışıyor.
- [ ] 1 karakter ve 13 karakter kabul edilmiyor; emoji/sembol girilemiyor; ardışık boşluklar teke iniyor.
- [ ] İsimler `tr-TR` büyük harfle saklanıp gösteriliyor ("mirsat" → "MİRSAT", "ışık" → "IŞIK").

## D. Moderasyon (en az şu örneklerle)
- [ ] Reddedilmeli: düz küfür, araya boşluk/nokta konmuş küfür (`S.İ.K.T.İ.R`), rakamla yazılmış (`S1KT1R`), harf tekrarlı (`SİİİKTİR`), İngilizce küfür, nefret söylemi içeren ifade, terör örgütü kısaltması, `ADMIN`, `MICROSOFT`, `ÜLKER`.
- [ ] Kabul edilmeli: `IŞIK`, `NAZİF`, `KEMAL`, `AMİNE`, `MİRSAT`, `GOFRET USTASI`, `HALLEY FAN`, `TAKIM 7`.
- [ ] Red mesajı hangi kelimenin takıldığını söylemiyor.
- [ ] Content Safety anahtarı yanlışken / ağ kapalıyken: yerel liste yine çalışıyor, temiz isim `moderation: 'local'` ile kabul ediliyor ve yönetici panelinde ⚠ görünüyor.
- [ ] Doğrulama süresi normal ağda < 1,5 sn (10 denemenin medyanı).
- [ ] `nameToken` olmadan veya sahte token ile `runs/start` reddediliyor.
- [ ] Anahtarlar istemci bundle'ında ve ağ isteklerinde görünmüyor.

## E. Liderlik tablosu
- [ ] Sıralama: skor ↓, eşitlikte `tieBreaker` ↓, sonra erken bitiren önde (birim testi + elle).
- [ ] Aynı `playerId`'nin yalnızca en iyi skoru listeleniyor.
- [ ] İlk 10 dışındaki oyuncu ayırıcıdan sonra kendi sırasıyla görünüyor.
- [ ] Bugün / Tüm etkinlik sekmeleri doğru filtreliyor (İstanbul saat dilimi, gece yarısı sınırı).
- [ ] `maxPlausibleScore` üstü skor 422 ile reddediliyor.
- [ ] Ağ kesikken oynanan oyunun skoru outbox'a yazılıyor ve bağlantı gelince tabloya düşüyor.
- [ ] İki tarayıcı sekmesi (iki kiosk) aynı anda skor yazınca kayıp yok (`table`/`file` store).
- [ ] Lobi mini tabloları ve TV modu 10 sn içinde güncelleniyor; TV modunda yeni lider kutlaması çıkıyor.

## F. Oyunlar
- [ ] Lezzet Kesici: `02_OYUN_LEZZET_KESICI.md` §10'daki tüm maddeler.
- [ ] Yıldız Koşusu: `03_OYUN_YILDIZ_KOSUSU.md` §13'teki tüm maddeler.
- [ ] Gofret Kulesi: `04_OYUN_GOFRET_KULESI.md` §8'deki tüm maddeler.
- [ ] Her oyunun attract modu lobide çalışıyor ve lobiden çıkınca tamamen duruyor (CPU/GPU boşa çalışmıyor).

## G. Performans ve kararlılık
- [ ] Her oyun 1920×1080'de 60 FPS (Chrome Performance kaydı, 30 sn).
- [ ] CPU'yu 4× yavaşlatınca otomatik performans düşürme devreye giriyor ve oyun oynanabilir kalıyor.
- [ ] Her oyunda 20 kez oyna-çık: JS heap ve `renderer.info.memory` büyümüyor.
- [ ] WebGL context kaybı simülasyonunda (`WEBGL_lose_context`) uygulama çökmeden lobiye dönüyor.
- [ ] 4 saat boyunca lobide bekleyen uygulama (attract modları dönerken) bellek sızdırmıyor.

## H. Kiosk ve erişilebilirlik
- [ ] Oyun alanında pinch-zoom, çift dokunma zoom'u, metin seçimi, uzun basma menüsü yok.
- [ ] Tüm dokunma hedefleri ≥ 64 px.
- [ ] 1366×768, 1920×1080 ve 3840×2160'ta düzen bozulmuyor; oyunlar en-boy oranını koruyor.
- [ ] Metin kontrastı WCAG AA (cam kartların üstündeki küçük metinler dahil).
- [ ] Hiçbir bilgi yalnızca sesle verilmiyor; ses kapalıyken oyunlar tam anlaşılır.

## I. Marka ve içerik
- [ ] Lobi, her INTRO ve her skor ekranında `Copilot Cowork ile geliştirildi` chip'i var.
- [ ] Doğrulama ekranında "Azure AI Content Safety · Microsoft Foundry" satırı var.
- [ ] Skor ekranında "Biliyor muydun?" bandı mevcut içerik havuzuyla çalışıyor.
- [ ] Başka oyunlara ait isim, görsel veya ses yok; ürün görselleri yalnızca repodaki/resmi görseller.
- [ ] Türkçe yazım denetimi: tüm metinlerde ğ/ş/ı/İ doğru, büyük harf dönüşümleri `tr-TR`.

## J. Yönetici paneli
- [ ] PIN yanlışken açılmıyor.
- [ ] Oyun aç/kapat lobiye anında yansıyor.
- [ ] Sıfırlama iki adımlı onay istiyor ve sadece seçilen oyunu siliyor.
- [ ] Kayıt gizleme tablodan ve TV modundan anında kaldırıyor.
- [ ] CSV dışa aktarımı Türkçe karakterleri bozmadan açılıyor (UTF-8 BOM).
- [ ] Moderasyon test alanı üç katmanın sonucunu ayrı ayrı gösteriyor.
