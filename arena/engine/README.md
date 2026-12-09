# Yıldız Arena — Oyun motoru yardımcıları (`arena/engine/`)

Faz 2 oyun ajanları (Lezzet Kesici, Gofret Kulesi, Yıldız Koşusu) için kısa kullanım kılavuzu.

- Tarayıcıda **ES modülü** olarak yüklenir; build, bundler ve npm paketi yok. Node 24 ile test edilir.
- Modüller DOM'a ve tarayıcı API'lerine **yalnız fonksiyon çağrıldığında** dokunur; import anında yan etki yoktur
  (`arena/tests/engine/import-safety.test.js` bunu denetler).
- three.js yalnız `createThreeStage()` / `loadThree()` çağrılınca **tembel** yüklenir; Canvas oyunları three indirmez.
- Döngü, havuz, pointer izi ve FPS izleyici kare başına nesne/dizi **ayırmaz** (spec 01 §12).
- Tüm fonksiyonlar JSDoc'ludur; editörde tip ipuçları gelir.

```js
// arena/games/<oyun-id>/game.js içinden
import {
  createLoop, createRng, createPool, createPointerTracker, createFpsMonitor,
  createAudio, createCanvasStage, createThreeStage, disposeObject3D,
  segmentCircleHit, detectSwipe, trailSpeed,
} from '../../engine/index.js';
```

| Modül | Dışa aktarılanlar | Ne için |
|---|---|---|
| `loop.js` | `createLoop` | 1/120 sn sabit adım + interpolasyonlu render; sekme gizlenince duraklama; `maxFps` |
| `rng.js` | `createRng`, `randomSeed`, `mulberry32`, `hashSeed` | Tohumlu RNG (kiosk-engine.js `mulberry32` ile aynı dizi) |
| `pool.js` | `createPool` | Nesne havuzu (swap-remove, ayırmasız) |
| `pointer.js` | `createPointerTracker`, `PointerTrail`, `segmentCircleHit`, `trailSpeed`, `detectSwipe` | Çoklu dokunma, iz, kesme, kaydırma |
| `fps.js` | `createFpsMonitor` | İlk 3 sn ortalaması < 45 → `onDegrade` (bir kez) |
| `audio.js` | `createAudio`, `SOUND_NAMES` | Sentezlenmiş özgün efektler, tek AudioContext |
| `canvas2d.js` | `createCanvasStage`, `fitContain` | Sanal 1920×1080, letterbox, DPR sınırı |
| `three-stage.js` | `createThreeStage`, `loadThree`, `disposeObject3D` | WebGLRenderer, letterbox, context-loss, dispose |
| `three-kit.js` | `createCanvasTexture`, `createGradientSky`, `createConfetti`, `projectToCss`, `memorySnapshot` | Prosedürel doku, tam ekran gradyan gök + yıldız, InstancedMesh konfeti, dünya → HUD CSS pikseli, `renderer.info.memory` (PT-05; Gofret Kulesi'nden) |

---

## 1. Döngü — `createLoop`

```js
const loop = createLoop({
  update(dt) { stepWorld(dt); },               // dt her zaman 1/120 sn (step)
  render(alpha, nowMs) { draw(alpha); fps.frame(nowMs); },
  onError(error) { console.error(error); props.onExit(); },
});
loop.start();      // instance.start() içinde (geri sayım bitince platform çağırır)
loop.pause();      // instance.pause(): platform "Çık" diyaloğunu açınca
loop.resume();     // instance.resume(): diyalogdan vazgeçilince — zaman sıçraması yok
loop.destroy();    // instance.destroy()
```

- **Interpolasyon:** her nesnede önceki + şimdiki konumu tutun; `update` başında `prevX = x`, çizimde
  `prevX + (x - prevX) * alpha`. Böylece 30, 60 ve 144 Hz ekranda oyun aynı oynar (spec 02 §10, 04 §8).
- Tek karede en fazla `maxFrameSec` (0,25 sn) simüle edilir; takılma sonrası "ölüm sarmalı" olmaz.
- Sekme gizlenince kendiliğinden duraklar, görününce gizli süre simüle edilmeden devam eder.
- `resume()` (ve sekme yeniden görünür olunca) saat yeniden kurulur; son karenin birikimi (≤ 1 adım) bırakılır (PT-06).
  Analitik konumlu oyunlar (ör. Gofret Kulesi'nin kayan katmanı) devamda ≤ 1 karelik geri sıçramayı oturumda telafi eder
  (`arena/games/gofret-kulesi/session.js → timeFix`, K-79); adım tabanlı oyunlar için fark algılanmaz.
  Kullanıcı duraklatması (`pause`) sekme görünür olunca kendiliğinden kalkmaz.
- `update` içinde `loop.stop()` çağrılırsa kalan adımlar ve o karenin render'ı çalışmaz (oyun sonu için güvenli).
- `loop.simTime`: toplam simüle edilmiş süre (sn) = adım sayısı × `step`; toplama kayması yoktur, bu yüzden
  süreleri `dt` toplayarak değil bununla ölçün (60 sn sınırı `simTime >= 60` ile tam 7200. adımda dolar).
  `update(dt, simTime)` ikinci argüman olarak da verir. `loop.simTimeAt(ms)`: bir zaman damgasını oyun saatine çevirir —
  **Gofret Kulesi**'nin "dokunuşun gerçek anı" kuralı (spec 04 §1): `loop.simTimeAt(event.timeStamp)`.
- **Attract modu** (lobi önizlemesi, 30 FPS, sessiz): `createLoop({ maxFps: 30, ... })`.
- Testte sahte saat: `createLoop({ now, raf, caf, doc: null, update })` (örnek: `arena/tests/engine/loop.test.js`).

## 2. Tohumlu RNG — `createRng`

```js
const rng = createRng(props.seed);         // platform tohumu verir (crypto); yoksa createRng() rastgele seçer
const waves = rng.fork('dalga');           // oyun mantığı dizisi
const fx = rng.fork('efekt');              // görsel rastgelelik mantık dizisini KAYDIRMAZ
waves.int(1, 3);                           // [1, 3] tamsayı
waves.float(-3, 3);                        // [-3, 3)
waves.chance(0.08);                        // %8
waves.pick(props.products);
waves.shuffle(patterns);                   // yerinde karıştırır
stats.seed = rng.seed;                     // spec 02 §3, 03 §6
```

Aynı tohum + aynı girdiler → aynı oyun. `fork(salt)` ana dizinin o anki durumuna değil yalnız tohum + salt'a bağlıdır.

## 3. Nesne havuzu — `createPool`

```js
const crumbs = createPool(
  () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0 }),
  (p) => { p.life = 0; },                  // havuza dönerken
  { initial: 64, max: 256 },
);
const p = crumbs.acquire();                // max doluysa null → efekti atla
if (p) { p.x = x; p.y = y; p.life = 1.5; }

let stepDt = 0;
const stepCrumb = (p) => {                 // closure'ı BİR KEZ tanımlayın (kare başına ayırma olmasın)
  p.life -= stepDt;
  if (p.life <= 0) crumbs.release(p);      // forEachActive içinde release güvenli
};
function update(dt) { stepDt = dt; crumbs.forEachActive(stepCrumb); }
```

`active` / `size` sayıları, `releaseAll()`. Tur içinde bırakılan nesne o turda bir daha gezilmez; tur içinde alınan
nesne o turda gezilmez. 3D'de `reset` içinde `mesh.visible = false` yapın.

## 4. Dokunma — `createPointerTracker`

Pointer Events (fare + dokunma + kalem), `setPointerCapture`, çoklu dokunma, `getCoalescedEvents()`.
Öğeye `touch-action:none`, `user-select:none`, `-webkit-touch-callout:none` uygular; `contextmenu`, `dblclick`,
`gesture*` olaylarını engeller; `destroy()` hepsini geri alır. `button`, `a[href]`, form alanları ve
`[data-pointer-ignore]` içinde başlayan dokunuşlar izlenmez (HUD düğmeleri çalışmaya devam eder; `ignoreSelector`
ile değiştirilebilir). Geri çağrılara verilen `info` nesnesi **yeniden kullanılır** — saklamayın.

**Lezzet Kesici — kesme (spec 02 §4):**

```js
const pointer = createPointerTracker(container, {
  mapPoint: stage.toVirtual,               // sanal 1920×1080 birim, ayırmasız
  onDown(i) { props.reportInput?.(true); beginSwipe(i.pointerId, i.t); },
  onMove(i) {
    props.reportInput?.(true);
    const dt = (i.t - i.prevT) / 1000;
    if (dt <= 0) return;
    const speed = Math.hypot(i.x - i.prevX, i.y - i.prevY) / dt;   // birim/sn
    if (speed < 0.55 * stage.height) return;                     // eşik 0,55 H/s
    cutX1 = i.prevX; cutY1 = i.prevY; cutX2 = i.x; cutY2 = i.y; cutPointer = i.pointerId;
    items.forEachActive(tryCut);           // tryCut: segmentCircleHit(cutX1, cutY1, cutX2, cutY2, it.x, it.y, it.r)
  },
  onUp(i) { endSwipe(i.pointerId); },
});
// Bıçak izi (son 120 ms): render içinde
pointer.forEachTrail(drawBlade, performance.now());   // drawBlade(trail): trail.x(i), trail.y(i), trail.t(i), trail.length
```

**Yıldız Koşusu — parmak kalkmadan kaydırma (spec 03 §3):**

```js
const used = new Set();
createPointerTracker(container, {
  trailMs: 250,
  onDown(i) { used.delete(i.pointerId); },
  onMove(i) {
    if (used.has(i.pointerId)) return;                            // bir dokunuşta tek komut
    const dir = detectSwipe(i.trail, { minDistance: 40, minSpeed: 150 });  // 40 CSS px (mapPoint yoksa)
    if (dir) { used.add(i.pointerId); queueCommand(dir); }        // 'left' | 'right' | 'up' | 'down'
  },
});
```

**Gofret Kulesi — dokunuş anı (spec 04 §1):**

```js
createPointerTracker(container, { onDown(i) { placeAt(loop.simTimeAt(i.t)); } });
// Klavye (Boşluk/Enter): keydown'da loop.simTimeAt(event.timeStamp)
```

Saf yardımcılar DOM'suz çalışır ve `PointerTrail` ya da `{x, y, t}[]` kabul eder:
`segmentCircleHit(x1, y1, x2, y2, cx, cy, r)`, `trailSpeed(trail)` (birim/sn), `detectSwipe(trail, opts)`.
Attract modundaki "hayalet bıçak" için `new PointerTrail(16, 120)` oluşturup `push(x, y, t)` ile aynı çizim kodunu kullanın.

## 5. FPS izleyici — `createFpsMonitor`

```js
let particleBudget = props.perfMode ? 8 : 16;
const fps = createFpsMonitor({
  onDegrade() { particleBudget = Math.ceil(particleBudget / 2); glow = false; },   // spec 01 §12
});
// render(alpha, nowMs) { ...; fps.frame(nowMs); }
```

- Karar yalnız ilk `sampleSec` (3) saniyede, **bir kez** verilir; ne yarıya ineceğine oyun karar verir.
- 1 sn'den uzun kare aralıkları (duraklama) ölçülmez. `fps.fps` anlık gösterge, `fps.sampleFps` örnek ortalaması.
- Yıldız Koşusu bloom kararı (spec 03 §9): `createFpsMonitor({ onSample(avg) { bloom = !props.perfMode && avg >= 55; } })`.
- İsterseniz DPR'ı da düşürün: `stage.setPerfMode(true)`.

## 6. Ses — `createAudio`

```js
const audio = createAudio({ muted: props.muted });
audio.play('slice');
audio.play('perfect', { step: perfectStreak });   // perde seriyle yükselir (üst sınırlı)
audio.play('ding', { step: chain });               // art arda toplamada hafif yükselen perde
audio.destroy();                                   // instance.destroy() içinde
```

| Ad | Kullanım |
|---|---|
| `tap` | dokunma tıkı |
| `slice` | kesme "şık"ı (Kesici) |
| `ding` | toplama (yıldız / ürün); `step` = art arda sayısı |
| `buff` | güç / Yıldız Yağmuru açılışı |
| `perfect` | mükemmel yerleştirme (Kule); `step` = seri |
| `miss` | kaçırma / bulut |
| `gameOver` | oyun sonu |
| `fanfare` | rekor / kilometre taşı |
| `tick` | son 10 saniye tik'i |
| `go` | "Başla!" |

Tüm sesler bu dosyada sentezlenir (dosya yok, özgün). Sessizken hiçbir ses düğümü oluşturulmaz; bilinmeyen ad sessizce
yok sayılır; aynı efekt 30 ms içinde tekrarlanmaz. AudioContext ilk `play()`da kurulur. **Hiçbir bilgi yalnız sesle
verilmez** (spec 01 §11) — her sesin görsel karşılığı olmalı.

## 7. Canvas 2D sahnesi — `createCanvasStage`

```js
const stage = createCanvasStage(container, { perfMode: props.perfMode });
const { ctx } = stage;                       // dönüşüm hazır: (0,0)–(1920,1080) sanal birim
function draw(alpha) {
  ctx.clearRect(0, 0, stage.width, stage.height);
  // ... sanal birimle çiz
}
```

- En-boy oranı korunur (letterbox); boş şeritlerde kapsayıcının arka planı (tema gradyanı) görünür.
- DPR ≤ 2, performans modunda 1 (`stage.setPerfMode(on)`). `stage.scale` = CSS px / sanal birim.
- `stage.toVirtual(clientX, clientY, out?)` letterbox ofsetini hesaba katar; pointer izleyicinin `mapPoint`i olabilir.
- Spec 02'nin `H = 1.0` dünya birimi için: `piksel = değer × stage.height`.
- Yeniden boyutlanınca tuval temizlenir; duraklatılmış oyun `onResize` seçeneğinde bir kez yeniden çizebilir.

## 8. Three.js sahnesi — `createThreeStage`

```js
const stage = await createThreeStage(container, {
  perfMode: props.perfMode,
  onContextLost() { endSafely(); },          // spec 03 §9, 06 §G: çökmeden bitir
});
const { THREE, renderer } = stage;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, stage.aspect, 0.1, 400);   // aspect sabit (letterbox)
// render(alpha) { renderer.render(scene, camera); }
// destroy:
disposeObject3D(scene);   // geometry / material / texture (paylaşılanlar bir kez), InstancedMesh, ışıklar
scene.clear();
stage.destroy();          // renderer.dispose() + forceContextLoss(), tuval DOM'dan çıkar
```

- `mount` eşzamanlıdır; sahneyi `const ready = createThreeStage(...).then(...)` ile kurun, `start()`/`destroy()`
  bu Promise'i beklesin (destroy erken gelirse sahne kurulur kurulmaz bırakılmalı).
- three'yi INTRO sırasında ısıtmak için `loadThree()` çağrılabilir (tek sefer yüklenir, ~2,1 MB, sıkıştırılmamış).
- Kendi modülünüzde three gerekiyorsa aynı URL'i kullanın: `import * as THREE from '../../vendor/three/three.module.js'`
  (sorgu dizesi eklemeyin; aksi hâlde iki kopya yüklenir).
- Ortografik kamera (Kule): `const a = stage.aspect; new THREE.OrthographicCamera(-a * s, a * s, s, -s, 0.1, 100)`.
- `MeshStandardMaterial` / `MeshPhysicalMaterial` kullanan oyunlar: three'nin modül düzeyindeki paylaşılan DFG LUT dokusu sahneye
  ait değildir; `disposeObject3D` onu bırakmaz. Sahneyi kapatırken bırakın (örnek: `arena/games/yildiz-kosusu/scene.js → dispose`,
  PT-13); yoksa `renderer.info.memory.textures` 1 kalır ve kapanan renderer bellekte tutulur.
- Addon'lar (`UnrealBloomPass` vb.) vendor'da **yok**; çıplak `'three'` içe aktardıkları için bundler'sız
  çalışmazlar. Gerekirse ILERLEME.md'ye "Platform talebi" yazın.

---

## Oyun sözleşmesiyle birleşim (`arena/games/contract.js`, spec 01 §6)

```js
export default {
  mount(container, props) {
    const stage = createCanvasStage(container, { perfMode: props.perfMode });
    const rng = createRng(props.seed);
    const audio = createAudio({ muted: props.muted });
    const fps = createFpsMonitor({ onDegrade: halveEffects });
    const world = createWorld(props.config, rng.fork('dalga'));
    const loop = createLoop({
      update(dt) { stepWorld(world, dt); if (world.over) finish(); },
      render(alpha, nowMs) { drawWorld(stage.ctx, world, alpha); fps.frame(nowMs); },
      onError(error) { console.error(error); props.onAbort?.('hata'); },
    });
    const pointer = createPointerTracker(container, {
      mapPoint: stage.toVirtual,
      onDown(i) { props.reportInput?.(true); world.input(i); },
      onMove(i) { props.reportInput?.(true); world.input(i); },
    });
    let startedAt = 0, done = false;

    function finish() {
      if (done) return;
      done = true;
      loop.stop();
      props.onFinish({
        score: world.score,
        tieBreaker: world.tieBreaker,
        durationMs: Math.round(performance.now() - startedAt),   // duvar saati: sunucunun ±5 sn denetimiyle uyumlu
        stats: { ...world.stats, seed: rng.seed },
      });
    }
    return {
      start() { startedAt = performance.now(); loop.start(); },
      end(reason) { if (reason === 'inactive') finish(); else { done = true; loop.stop(); } },
      pause() { loop.pause(); },
      resume() { loop.resume(); },   // durationMs duvar saatidir: duraklama düşülmez (spec 01 §5.3 ±5 sn, K-64)
      destroy() { loop.destroy(); pointer.destroy(); audio.destroy(); stage.destroy(); },
    };
  },
};
```

| Prop | Motor karşılığı |
|---|---|
| `perfMode` | `createCanvasStage` / `createThreeStage` `perfMode` (DPR 1, antialias kapalı) + daha az parçacık |
| `muted` | `createAudio({ muted })` |
| `seed` | `createRng(props.seed)`; `stats.seed = rng.seed` |
| `config` | oyun sabitleri (hızlar, süreler); motor seçenekleri değil |
| `reportInput` | `onDown` / `onMove` içinde çağırın (platformun 20 sn hareketsizlik sayacı) |
| `onFinish` | önce `loop.stop()`, sonra **tek kez** `onFinish` |
| `hud` | skor kutusu, süre halkası, açılır yazılar platformdan gelir (`arena/ui/hud/`); motor HUD çizmez |

## Temizlik listesi — 20 kez oyna-çık sızıntısız (spec 01 §6, 06 §G)

`instance.destroy()` içinde, bu sırayla:

1. `loop.destroy()` — rAF ve `visibilitychange` dinleyicisi.
2. `pointer.destroy()` — pointer/jest dinleyicileri, pointer capture, satır içi stiller.
3. Kendi eklediğiniz her şey: `keydown` dinleyicileri, `setTimeout` / `setInterval`, `ResizeObserver`,
   oluşturduğunuz DOM düğümleri (motor yalnız kendi tuvalini kaldırır).
4. `audio.destroy()` — AudioContext kapanır.
5. **3D:** `disposeObject3D(scene)` → `scene.clear()` → sahnede olmayan kaynaklar (önbellekteki dokular,
   `CanvasTexture`, render target, `EffectComposer`) için ayrıca `dispose()` → `stage.destroy()`.
6. **2D:** `stage.destroy()` (tuval DOM'dan çıkar, tuval belleği 0×0 yapılarak bırakılır).
7. Havuzlar: `pool.releaseAll()`, sonra referansları bırakın (`null`).
8. Modül düzeyinde oyun durumu, DOM ya da sahne referansı tutmayın — oyun modülü oturumlar arasında önbellekte kalır.
   (Yalnız `loadThree()` önbelleği bilinçli olarak paylaşılır.)
9. Doğrulama: `destroy` öncesi `renderer.info.memory` (geometries / textures) her turda aynı tepe değere dönmeli;
   Chrome DevTools → Memory ile 20 turdan sonra yığın anlık görüntüsünde eski tuval / sahne kalmamalı.

## Testler ve vendor

- `node --test arena/tests/engine/` — tüm motor testleri (dizin girişi `index.js`, tek süreç).
  Dosya başına ayrı süreç: `node --test "arena/tests/engine/*.test.js"`.
- Gerçek WebGL Node'da yok; `createThreeStage(el, { THREE: sahteThree })` ile yaşam döngüsü test edilebilir.
- three kopyası: `arena/vendor/three/` (0.186.1, MIT; `three.module.js` yalnız `./three.core.js`'i içe aktarır).
  Yenilemek / doğrulamak: `node scripts/arena/vendor-three.mjs [--from <dizin>] [--dry-run] [--check]`.
