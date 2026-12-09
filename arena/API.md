# Yıldız Arena — Platform Sözleşmesi

> Faz 1 · orkestratör tarafından yazıldı. İstemci (`arena/core`, `arena/ui`) ve sunucu (`arena/server`) bu dosyaya birebir uyar.
> Değişiklik yalnız orkestratör onayıyla yapılır ve `docs/arena/progress/ILERLEME.md` → "Kararlar"a yazılır.
> Üst kaynaklar: `docs/arena/01_ORTAK_KURALLAR.md` (§3–§5, §9–§10), `docs/arena/KESIF_RAPORU.md` (K-xx kararları).

---

## 1. Paylaşılan dosyalar

| Dosya | İçerik | Okuyan |
|---|---|---|
| `arena/arena.config.json` | Varsayılanlar: etkinlik, oyunlar (`maxPlausible`), süreler, liderlik, moderasyon zaman aşımları, maskotlar, ürünler. **Gizli değer yok.** | İstemci + sunucu |
| `arena/moderation/name-blocklist.tr-en.json` | Katman 1 listesi (kaynak `docs/arena/data/`) | İstemci + sunucu |
| `arena/moderation/test-vectors.json` | Katman 1 ortak vektörleri; JS ve Python uygulamaları **birebir** geçer | Testler |
| `.env` (commit edilmez) / ortam değişkenleri | Gizli değerler ve sunucu bayrakları (§11) | Yalnız sunucu |

---

## 2. İsim kuralları

- `displayName(raw)`: Unicode NFC → baş/son boşluk kırpma → ardışık boşlukları tek boşluğa indirme → `tr-TR` büyük harf (`i→İ`, `ı→I`). Python: `İ/I` için açık eşleme, sonra `.upper()`.
- `formatCheck(display)` (karar K-41): uzunluk **boşluklar hariç** 2–12 karakter; desen `^[A-ZÇĞİÖŞÜ0-9]+( [A-ZÇĞİÖŞÜ0-9]+)*$`; en fazla 2 boşluk. Sonuç `null` ya da neden:

| Neden | Mesaj |
|---|---|
| `min` | En az 2 karakter. |
| `max` | En fazla 12 karakter. |
| `chars` | Yalnızca harf, rakam ve tek boşluk kullanabilirsin. |
| `spaces` | En fazla 2 boşluk kullanabilirsin. |

---

## 3. Katman 1 (yerel kural + liste)

**Normalizasyon** `normalizeName(raw)` → `{ plain, leet }`:
1. NFC → `tr-TR` küçük harf (`İ→i`, `I→ı`).
2. Katlama: `ı→i, ğ→g, ü→u, ş→s, ö→o, ç→c, â→a, î→i, û→u`; U+0307 (birleşik nokta) silinir.
3. `leet` varyantı ayrıca: `0→o 1→i 3→e 4→a 5→s 7→t 8→b @→a $→s !→i |→i €→e`.
4. Her varyant için: `whole` = boşluk dizileri teke indirilmiş + kırpılmış metin; `tokens` = `whole` boşluğa göre bölünür, her parçadan `[a-z0-9]` dışı silinir, boşlar atılır; `joined` = `whole`'dan `[a-z0-9]` dışı her şey silinir; `collapsed` = `joined` içinde art arda aynı karakterler teke indirilir.

**Liste derleme** (öğeler de aynı işlemden geçer, `plain` varyantıyla):
`allow = {whole}`, `reserved = {whole, joined}`, `substring = [collapsed]`, `token = {joined}` (boş öğeler atılır).

**Karar sırası** (ham girdi üzerinde, biçimden **önce**):
1. `plain.whole ∈ allow` → liste denetimleri atlanır (biçim yine denetlenir).
2. `plain/leet` varyantlarından birinin `whole` veya `joined` değeri `reserved` içinde → `reserved`.
3. Bir `substring` öğesi `plain.collapsed` ya da `leet.collapsed` içinde geçiyor → `blocked`.
4. Bir `token` öğesi: herhangi bir varyantın `tokens` öğelerinden birine **birebir** eşit **ya da** varyantın `joined` / `collapsed` değerinin **tamamına** eşit (boşluk hilesi: `A M K`) → `blocked`.
5. `formatCheck(displayName(raw))` → `format` + `reason`.
6. Aksi halde `ok`.

Sonuç: `{ code: 'ok'|'blocked'|'reserved'|'format', name: <displayName>, key: plain.whole, reason?, allowlisted? }`.
Önbellek anahtarı: `key`. Kısa kökler asla alt dize olarak aranmaz.

---

## 4. Moderasyon kararı (sunucu, `POST /api/arena/moderate-name`)

1. Katman 1 `ok` değilse **ağ çağrısı yapılmadan** yanıt döner.
2. Katman 2 (Content Safety) ve Katman 3 (Foundry) **paralel**; toplam bütçe `moderation.totalBudgetMs` (3000).
3. Karar tablosu (spec 01 §4.2):

| K2 | K3 | Sonuç |
|---|---|---|
| block | herhangi | red (`blocked`) |
| herhangi | block | red (`blocked`) |
| pass | pass | onay, `moderation: 'full'` |
| pass | error/timeout/skipped | onay, `partial` |
| error/timeout/skipped | pass | onay, `partial` |
| error/timeout/skipped | error/timeout/skipped | onay, `local` |

`skipped` = yapılandırılmamış (anahtar/uç nokta/dağıtım yok) ya da config'te kapalı; **hata sayılır**.

4. Önbellek: `key` ile 30 dk. Yalnız hiçbir katmanın hata vermediği kararlar (tam onay ve K2/K3 redleri) önbelleklenir.

**Katman 2 isteği:** `POST {CONTENT_SAFETY_ENDPOINT}/contentsafety/text:analyze?api-version=2024-09-01`, başlık `Ocp-Apim-Subscription-Key`, gövde
`{"text": <displayName>, "categories": ["Hate","Sexual","Violence","SelfHarm"], "outputType": "FourSeverityLevels"}` + yalnız `ARENA_CS_BLOCKLIST` doluysa `"blocklistNames": [<ad>], "haltOnBlocklistHit": true`.
Red: `categoriesAnalysis[].severity ≥ 2` **veya** `blocklistsMatch` boş değil. Zaman aşımı 2500 ms.

**Katman 3 isteği:** `POST {FOUNDRY_ENDPOINT}/openai/v1/chat/completions`, başlık `api-key` (repodaki çağrı biçimi, KE L2333–2345).
Gövde A: `{"model": ARENA_MODERATION_DEPLOYMENT, "messages": [{"role":"system","content": <SİSTEM MESAJI>}, {"role":"user","content":"<name>{İSİM}</name>"}], "temperature": 0, "max_tokens": 60, "response_format": {"type":"json_schema","json_schema":{"name":"name_moderation","strict":true,"schema":{"type":"object","additionalProperties":false,"properties":{"allowed":{"type":"boolean"},"reason":{"type":"string"}},"required":["allowed","reason"]}}}}`.
HTTP 400 ve hata metninde `temperature`, `max_tokens` veya `unsupported` geçerse **tek sefer** gövde B: `role: "developer"`, `temperature` yok, `max_completion_tokens: 400` (akıl yürüten modeller); işe yarayan biçim süreç boyunca hatırlanır. Zaman aşımı toplam 3000 ms.
SİSTEM MESAJI `docs/arena/01_ORTAK_KURALLAR.md` §4.1'deki metnin **birebir** aynısıdır. `choices[0].message.content` JSON olarak çözülemezse → `error` (red değil). `allowed: false` → `block`.

**Yanıt (200):**
```json
{ "allowed": true, "code": "ok", "name": "MİRSAT", "nameToken": "v1.1796212345.full.…", "expiresAt": "2026-12-02T14:12:25.000Z",
  "moderation": "full", "checks": { "local": "pass", "contentSafety": "pass", "foundry": "pass" }, "ms": 812 }
```
Red: `{ "allowed": false, "code": "blocked"|"reserved"|"format", "reason"?: "min"|"max"|"chars"|"spaces", "message": "<§2/§3 mesajı>", "name": "…", "checks": {…}, "ms": … }`.
`checks.local`: `pass|block|reserved|format`; `checks.contentSafety` / `checks.foundry`: `pass|block|error|timeout|skipped|not_run`.
Mesajlar hangi kelimenin takıldığını **asla** söylemez. Sunucu günlüğüne isim yazılmaz (yalnız kod ve süre).

---

## 5. İsim jetonu (karar K-31)

`nameToken = "v1." + expiresAt + "." + moderation + "." + base64url(HMAC_SHA256(ARENA_NAME_TOKEN_SECRET, displayName + "|" + expiresAt + "|" + moderation))`
- `expiresAt`: Unix saniye, şimdi + `name.tokenTtlMin` (60 dk). Yanıttaki `expiresAt` aynı anın ISO hâli.
- Moderasyon düzeyi imzaya dahildir (istemci düzeyi değiştiremez).
- `ARENA_NAME_TOKEN_SECRET` yoksa sunucu açılışta rastgele 32 bayt üretir (yeniden başlatmada eski jetonlar geçersiz olur; uyarı günlüğe yazılır, değer yazılmaz).
- Doğrulama: biçim, süre (`expiresAt > şimdi`), düzey ∈ `full|partial|local`, `hmac.compare_digest`.

---

## 6. HTTP uçları

Ortak: JSON gövde (`Content-Type: application/json`), en fazla 16 KB; tüm yanıtlarda `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.
POST istekleri `local_server.py`'nin `same_origin(require_origin=True)` korumasından geçer. Hata gövdesi: `{ "error": "<kod>", "message": "<Türkçe>", "retryAfterSec"?: n }`.

### 6.1 `GET /api/arena/config`
```json
{ "ok": true, "enabled": true, "store": "file", "eventId": "yildiz-holding-2026-12", "kioskId": "kiosk-1",
  "timezone": "Europe/Istanbul", "serverTime": "2026-12-02T10:12:25.000Z",
  "games": { "lezzet-kesici": { "enabled": true }, "yildiz-kosusu": { "enabled": true }, "gofret-kulesi": { "enabled": true }, "_test": { "enabled": true, "dev": true } },
  "settings": { "audio": true, "perfMode": "auto" },
  "moderation": { "contentSafety": "configured"|"missing", "foundry": "configured"|"missing" },
  "admin": { "pinConfigured": true } }
```
`enabled` = `ARENA_ENABLED` (yoksa `true`) **ve** yönetici ayarı. Oyun `enabled` = config **ve** yönetici ayarı. Gizli değer içermez.

### 6.2 `POST /api/arena/moderate-name` — gövde `{ "name": string ≤ 64 }` → §4.

### 6.3 `POST /api/arena/runs/start`
Gövde `{ gameId, playerId, name, mascotId, nameToken, kioskId? }` → **201** `{ "runId": "<uuid>", "startedAt": "<ISO>" }`.
Denetimler: oyun biliniyor ve açık; Arena açık; `playerId` UUID; `mascotId` config'te; `name == displayName(name)` ve Katman 1 `ok`; jeton geçerli ve bu isme ait; `playerId` başına kayan 60 sn'de en fazla 6 başlangıç.
Bekleyen koşular sunucu belleğinde tutulur (karar K-38), 2 saatte temizlenir.
**İstemci bu ucu oyun gerçekten başladığında ("Başla!") çağırır** (karar K-32); yanıtı beklemez.

### 6.4 `POST /api/arena/runs/finish`
Çevrimiçi gövde `{ runId, score, tieBreaker, durationMs, stats }`.
Çevrimdışı (outbox) gövde: yukarıdakiler + `offline: true, clientRunId, gameId, playerId, name, mascotId, nameToken, startedAt, finishedAt, kioskId?`.
Denetimler:
- `score` tamsayı, `0 ≤ score ≤ maxPlausibleScore(gameId, durationMs)` (§8), aksi **422 `implausible_score`**.
- `tieBreaker` sayı `≥ 0`; `durationMs` tamsayı `1000…runs.maxDurationMs`; `stats` en fazla 16 anahtar (`[A-Za-z0-9_]{1,32}`) → sonlu sayı.
- Çevrimiçi: koşu var ve bitmemiş; `|(şimdi − startedAt) − durationMs| ≤ runs.durationToleranceMs` (5000), aksi **422 `duration_mismatch`**.
- Çevrimdışı: süre tutarlılığı gevşer (yalnız aralık kontrolü); jeton **zorunlu** ve geçerli (istemci gerekirse önce yeniden doğrular, karar K-33); Katman 1 yeniden çalışır; `clientRunId` ile **idempotent** (aynı `clientRunId` ikinci kez gelirse mevcut kayıtla aynı yanıt).
- Aynı koşu aynı sonuçla tekrar gelirse aynı yanıt (idempotent); farklı sonuçla **409 `already_finished`**.
Yanıt **200**:
```json
{ "entry": { …RunEntry (public)… }, "rank": 4, "rankToday": 2, "personalBest": 1240,
  "isPersonalBest": true, "isTopTen": true, "isNewRecord": false }
```

### 6.5 `GET /api/arena/leaderboard/:gameId?scope=today|event&limit=10&playerId=<uuid>`
→ `{ "gameId", "scope", "total": <oyuncu sayısı>, "entries": [PublicEntry…], "player": { "rank", "entry" } | null }`. `limit` 1…50 (varsayılan 10).

### 6.6 `GET /api/arena/leaderboard?scope=today&limit=3&games=<id,id,…>`
→ `{ "scope", "games": { "<gameId>": { "entries": [PublicEntry…] } } }`. Varsayılan oyunlar: üç gerçek oyun; `_test` yalnız `games` içinde açıkça istenirse.

### 6.7 Yönetim — tümü `POST`, başlık `x-arena-admin-pin`
| Yol | Gövde | Yanıt |
|---|---|---|
| `/api/arena/admin/verify` | `{}` | `{ "ok": true }` |
| `/api/arena/admin/settings` | `{ enabled?, games?: {id: bool}, audio?, perfMode?: 'auto'|'on'|'off' }` (kısmi) | `{ "settings": {…} }` (`.arena-data/settings.json`, karar K-37) |
| `/api/arena/admin/reset` | `{ "gameId": <id>|'all', "confirm": "SIFIRLA" }` | `{ "removed": n }` |
| `/api/arena/admin/hide` | `{ "entryId", "hidden": bool }` | `{ "entry": AdminEntry }` |
| `/api/arena/admin/recent` | `{ "limit"?: 50 }` | `{ "entries": [AdminEntry…] }` (bitiş zamanına göre yeniden eskiye, gizliler dahil) |
| `/api/arena/admin/export` | `{}` | `text/csv; charset=utf-8`, UTF-8 BOM, `;` ayırıcı (karar K-36), `Content-Disposition: attachment; filename="yildiz-arena-<eventId>.csv"` |
| `/api/arena/admin/moderation-test` | `{ "name" }` | `{ "name", "local": {status, code}, "contentSafety": {status, severities?, blocklistHit?, ms}, "foundry": {status, reason?, ms}, "decision": {allowed, code, moderation} }` — önbellek kullanılmaz |

Yerel yönetim PIN'i `arena/arena.config.json` içindeki `admin.localModePin` alanında **2760** olarak sabittir; eski `ARENA_ADMIN_PIN` ortam değeri kullanılmaz.
Panel, açılırken doğrulanan PIN'i sonraki yönetim isteklerinde kullanır; moderasyon testi klavyesi yalnızca test edilen ismi değiştirir.
PIN hataları: yanlış **401 `pin`**; etkin bir PIN yoksa **403 `pin_not_configured`**; 5 dk içinde 5 yanlış → **429 `pin_locked`** (60 sn, `retryAfterSec`). Karşılaştırma sabit zamanlı. Genel oyuncu API'si `admin/*` yollarını sunmaz.

### 6.8 Hata kodları
| HTTP | `error` | Ne zaman |
|---|---|---|
| 400 | `bad_request` | Gövde/alan geçersiz |
| 401 | `pin` | Yanlış yönetici PIN'i |
| 403 | `name_token` | Jeton yok / sahte / süresi dolmuş / isimle uyuşmuyor |
| 403 | `pin_not_configured` | Yönetici PIN'i tanımsız |
| 404 | `not_found`, `unknown_game`, `run_not_found` | — |
| 409 | `arena_disabled`, `game_disabled`, `already_finished` | — |
| 413 | `too_large` | Gövde > 16 KB |
| 422 | `implausible_score`, `duration_mismatch`, `name_blocked` | — |
| 429 | `rate_limited`, `pin_locked` | `retryAfterSec` ile |
| 503 | `unavailable` | Depolama erişilemiyor |

---

## 7. Kayıt modeli ve sıralama

**RunEntry** (saklanan): `id, eventId, gameId, playerId, name, mascotId, score, tieBreaker, durationMs, stats, moderation, hidden, startedAt, finishedAt, kioskId?, clientRunId?, offline`.
**PublicEntry**: `{ id, rank, playerId, name, mascotId, score, tieBreaker, durationMs, finishedAt, kioskId? }`.
**AdminEntry**: PublicEntry + `gameId, moderation, hidden, stats, offline` (`rank` yok).

Kurallar (istemci `arena/core/ranking.js` ve sunucu aynı):
1. Karşılaştırma: `score` ↓ → `tieBreaker` ↓ → `finishedAt` ↑ (erken bitiren önde) → `id` ↑.
2. Kapsam: `event` = etkinliğin tüm bitmiş, gizli olmayan kayıtları; `today` = `finishedAt`'in İstanbul tarihi (UTC+03:00, karar K-17) bugünün İstanbul tarihine eşit olanlar.
3. Oyuncu başına en iyi kayıt (aynı karşılaştırmayla), sonra sıralama; sıra = dizideki konum + 1 (paylaşılan sıra yok).
4. `finish` özeti: `rank` / `rankToday` = oyuncunun ilgili kapsamdaki sırası; `personalBest` = oyuncunun etkinlikteki en iyi skoru; `isPersonalBest` = oyuncunun bu oyundaki ilk kaydı ya da öncekilerin hepsinden iyi; `isTopTen` = bu kayıt oyuncunun bugünkü en iyisi **ve** `rankToday ≤ leaderboard.limit`; `isNewRecord` = bu kayıt bugünün 1. sırasındaki kayıt.

---

## 8. Oyun kimlikleri ve `maxPlausibleScore`

Kaynak `arena/arena.config.json → arena.games.<id>.maxPlausible`:
- `{ "perSecond": k }` → `ceil(durationMs / 1000) × k`
- `{ "perMs": d }` → `ceil(durationMs / d)`

| Oyun | Formül |
|---|---|
| `lezzet-kesici` | `ceil(s) × 250` |
| `yildiz-kosusu` | `ceil(s) × 400` |
| `gofret-kulesi` | `ceil(ms / 300)` |
| `_test` (yalnız geliştirme) | `ceil(s) × 30` |

---

## 9. İstemci modları

- **server:** `GET {apiBase}config` için `ok: true` ve `store !== 'local'` gerekir. İlk deneme 1,2 sn sürer; geçici hatada yeniden denenir. Varsayılan API, Arena klasörüne göre `../api/arena/`. GitHub Pages için `arena.apiOrigin` bir HTTPS kökenine ayarlanırsa o sunucunun `/api/arena/` yolları kullanılır; localhost kendi API'sini kullanır.
- **local:** sunucu kurulmamışsa ve ortak API ayarlanmamışsa. Kayıtlar `localStorage['arena.store.v1']`, moderasyon yalnız Katman 1 (`moderation: 'local'`), yönetici PIN'i `admin.localModePin`. Yapılandırılmış ortak API erişilemiyorsa yerel depoya geçilmez.
- `--arena-pages-origin` ile açılan ayrı dinleyici yalnız izinli Pages kökenine oyuncu/config/liderlik yollarını sunar. Dosya, kiosk ayarları ve yönetim yolları yayınlanmaz. HTTPS ters vekili yalnız bu porta yönlendirilmelidir.
- **Outbox** (`localStorage['arena.outbox.v1']`): çevrimiçi `finish` ağ hatası/5xx/zaman aşımıyla düşerse kayıt (çevrimdışı gövde) outbox'a yazılır; 15 sn'de bir sırayla gönderilir. Jetonsuz ya da süresi dolmuş kayıt için önce `moderate-name` çağrılır; red gelirse kayıt atılır. 4xx (409 hariç) kalıcı hata → kayıt atılır ve günlüğe kod yazılır.
- Yerel tahmini sıra: outbox kaydı yerel kopya + son alınan tabloyla hesaplanır, ekranda "Bağlantı gelince tabloya eklenecek." notu.

---

## 10. Test oyunu ve geliştirme modu

`?arena-dev=1` ile açılan sekmede (oturum boyunca) lobi `_test` oyununu listeler (karar K-34). Sunucu `_test` kayıtlarını ayrı bölümde tutar; özet ve TV yalnız istenirse gösterir.

---

## 11. Sunucu ortam değişkenleri (`.env` veya ortam; ortam önceliklidir)

| Değişken | Varsayılan | Not |
|---|---|---|
| `ARENA_ENABLED` | `true` | `false` → kart görünmez, rotalar hub'a döner |
| `ARENA_STORE` | `file` | `file` \| `table` \| `local` |
| `ARENA_DATA_DIR` | `<repo>/.arena-data` | `file` deposu + ayarlar |
| `ARENA_NAME_TOKEN_SECRET` | rastgele (süreç ömrü) | 32+ bayt önerilir |
| `ARENA_EVENT_ID`, `ARENA_KIOSK_ID` | config | — |
| `CONTENT_SAFETY_ENDPOINT`, `CONTENT_SAFETY_KEY` | — | Katman 2 |
| `ARENA_CS_BLOCKLIST` | boş | Senkron betiği çalıştırıldıysa `arena-names` |
| `FOUNDRY_ENDPOINT`, `FOUNDRY_API_KEY` | — | Mevcut kiosk değişkenleri; Arena bunları yalnız sunucu tarafında okur |
| `ARENA_MODERATION_DEPLOYMENT` | — | Katman 3 sohbet modeli dağıtımı |
| `ARENA_TABLE_SAS_URL` | — | `table` için tablo kapsamlı SAS URL'si (tablo adı yolda) |
| `AZURE_STORAGE_CONNECTION_STRING`, `ARENA_TABLE_NAME` | —, `arenaruns` | SAS yerine bağlantı dizesi (SharedKeyLite) |

Arena `.env`'i kendi okuyucusuyla okur: hatalı satır atlanır ve uyarı yazılır, kiosk etkilenmez (karar K-27). Hiçbir Arena değeri `/local-config` yanıtına girmez.
