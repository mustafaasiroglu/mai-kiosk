#!/usr/bin/env node
/**
 * Gofret Kulesi uçtan uca testi (KAPI 2, spec 04 §8 + 06 §F/G/H): gerçek `local_server.py` + gerçek lobi.
 *  - Lobi kartı 'ready', canlı WebGL önizlemesi çiziyor (bot diziyor) ve lobiden çıkınca tamamen duruyor (K-52, K-54).
 *  - Lobi → INTRO → maskot → isim → 3-2-1 → oyun: oyunun salt okunur kancasıyla (K-78) zamanlanan dokunuşlar —
 *    sayfa içi PointerEvent tam mükemmel anında (zaman damgası = dokunuşun gerçek anı), gerçek fare tıklaması ve gerçek
 *    Boşluk tuşu — en az bir MÜKEMMEL dahil birkaç kat → bilerek ıskalama → oyun sonu kamera anı → skor ekranında kat +
 *    3 istatistik → aynı skor GET /api/arena/leaderboard/gofret-kulesi?scope=today'de.
 *  - Aynı oyuncu "Tekrar oyna": sağ üstte "Rekorun"; "Çık" → onay → skor kaydedilmez.
 *  - Başka oyuncu: "Lider: N kat" önceki lideri gösterir; geçince "LİDERİ GEÇTİN!".
 *  - 20 kez oyna-çık: JS yığını ve WebGL kaynakları (renderer.info.memory) büyümüyor; tuval kalmıyor.
 *  - WEBGL_lose_context ile bağlam kaybı: sayfa hatası olmadan lobiye dönülür, skor kaydedilmez.
 *  - Yüksek kule (100+ kat, mükemmel dokunuşlarla): gökyüzü yolculuğu görüntüleri + kare maliyeti / çizim çağrısı /
 *    birleştirilmiş blok sayısı (60 FPS'nin gerçek ölçümü kioskta yapılır, K-54).
 *  - Konsolda hata yok.
 * Her bölüm kendi temiz tarayıcısında koşar; ortam kaynaklı sekme çökmesinde yalnız o bölüm yeniden koşulur (Kesici e2e
 * `runPhase` kalıbı). Playwright yoksa kendini atlar (K-23). Ortam: PLAYWRIGHT_MODULE, PLAYWRIGHT_CHROMIUM, ARENA_E2E_SHOTS.
 * Geliştirme: `KULE_E2E_ONLY=oyun,bellek` yalnız seçilen bölümleri koşar (lobi, oyun, lider, bellek, baglam, uzun, gorsel).
 * Kısıtlı makinede (az RAM, yazılımla WebGL): `KULE_E2E_VIEWPORT=1366x768` (06 §H çözünürlüğü) ve `KULE_E2E_PERF=on`
 * oynanış bölümlerini hafifletir (varsayılan 1920x1080, performans modu kapalı); `KULE_E2E_LOBBY_VIEWPORT`, `KULE_E2E_VISUAL_VIEWPORT`,
 * `KULE_E2E_VISUAL_PERF` lobi ve görsel bölüm için; `KULE_E2E_DEV_SHM=1` Chromium'a `/dev/shm` kullandırır. Ekran görüntüleri yalnız lobi bölümünde ve
 * ayrı, isteğe bağlı "gorsel" bölümünde alınır (tam ekran yakalama bu ortamda en sık çökme anı; Kesici e2e ile aynı);
 * `KULE_E2E_SHOTS_ALL=1` oynanış bölümlerinde de birkaç ek görüntü (Rekorun, çıkış diyaloğu, lider kutusu) alır.
 */
import {
  loadPlaywright, python, reporter, serverEnv, startServer, launchBrowser, newKioskPage, waitScreen, waitPhase,
  typeName, api, adminPost, setPerfMode, shooter, shotsDir, sleep,
} from '../../../tests/e2e/harness.mjs';

const GAME = 'gofret-kulesi';
const CYCLES = 20;
const [VIEW_W, VIEW_H] = (process.env.KULE_E2E_VIEWPORT || '1920x1080').split('x').map(Number);
const PLAY_PERF = ['on', 'off', 'auto'].includes(process.env.KULE_E2E_PERF) ? process.env.KULE_E2E_PERF : 'off';
const PLAY = { viewport: { width: VIEW_W || 1920, height: VIEW_H || 1080 }, perf: PLAY_PERF };
const sizeOf = (v) => { const [w, h] = String(v || '1920x1080').split('x').map(Number); return { width: w || 1920, height: h || 1080 }; };
/** Lobi ve görsel bölümün çözünürlüğü / performans modu (varsayılan kiosk: 1920×1080, tam efekt). */
const LOBBY_VIEW = sizeOf(process.env.KULE_E2E_LOBBY_VIEWPORT);
const VISUAL = { viewport: sizeOf(process.env.KULE_E2E_VISUAL_VIEWPORT), perf: ['on', 'off', 'auto'].includes(process.env.KULE_E2E_VISUAL_PERF) ? process.env.KULE_E2E_VISUAL_PERF : 'off' };
/**
 * `KULE_E2E_DEV_SHM=1`: Chromium paylaşılan belleği varsayılan `/dev/shm`'de tutar (Playwright'ın `--disable-dev-shm-usage`
 * bayrağı kaldırılır). Bu makinede TMPDIR ağ bağlamasında (FUSE) olduğundan o bayrakla sekme bellek baskısında SIGBUS ile
 * çöküyor (PT-04); `/dev/shm` ile oynanış kararlı. Harness `launchBrowser` bu seçeneği sunmadığı için burada (PT-08).
 */
function launch(pw) {
  if (process.env.KULE_E2E_DEV_SHM !== '1') return launchBrowser(pw, { exposeGc: true });
  return pw.chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
    args: ['--no-sandbox', '--js-flags=--expose-gc', '--enable-precise-memory-info'],
    ignoreDefaultArgs: ['--disable-dev-shm-usage'],
  });
}
const log = (msg) => console.log(`    · ${msg}`);
const ONLY = (process.env.KULE_E2E_ONLY || '').split(',').filter(Boolean);
const want = (key) => !ONLY.length || ONLY.includes(key);
const RETRY_RE = /Target crashed|Target page, context or browser has been closed|ortam takılması|zaman aşımı|Timeout \d+ms exceeded/;

/** Takılan bir tarayıcı çağrısı testi sonsuza dek bekletmesin. */
function withTimeout(promise, ms, what) {
  let timer = 0;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`zaman aşımı: ${what}`)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

const state = (page) => withTimeout(page.evaluate(() => window.ArenaBoot?.debug?.kule?.state() || null), 30000, 'durum');

/**
 * Sayfa içi zamanlanmış dokunuş: oyunun salt okunur kancasından kayan katmanın analitik parametrelerini okur, istenen
 * oyun saatinde (mükemmel an ya da ıskalama anı) bir PointerEvent gönderir. Olayın zaman damgası oluşturulduğu andır;
 * oyun konumu bu damgadan hesaplar (spec 04 §1).
 *
 * Kare senkronlu (düşük FPS'te de kesin): oyun saati iki kare arasında son kareden itibaren en çok `maxFrameSec`
 * (0,25 sn) doğrusal ilerletilir (`loop.simTimeAt`). Bu yüzden hedef an, bir kareden hemen sonra (rAF) ve o karenin
 * 0,24 sn'lik doğrusal penceresine düştüğünde ana iş parçacığında meşgul bekleyişle yakalanır; bekleyiş sürerken yeni kare
 * çizilmez, olay tam hedef anında oluşturulur. Yazılımla çizen başsız tarayıcıda (3–8 FPS) da mükemmel pencere (±21 ms)
 * kaçmaz (K-90).
 * @param {'perfect' | 'miss'} mode
 */
function inPageTap(page, mode) {
  return withTimeout(page.evaluate(async (m) => {
    const dbg = window.ArenaBoot?.debug?.kule;
    const el = document.querySelector('.arena-stage');
    if (!dbg || !el) return { ok: false, why: 'kanca / sahne yok' };
    const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
    const fire = () => {
      const o = { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true, clientX: 960, clientY: 660, button: 0, buttons: 1 };
      el.dispatchEvent(new PointerEvent('pointerdown', o));
      el.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
    };
    const WINDOW = 0.24;
    const deadline = performance.now() + 40000;
    const before = dbg.state().floors;
    let target = null, layerBorn = null;
    while (performance.now() < deadline) {
      await nextFrame();
      const st = dbg.state();
      if (st.phase !== 'running' || !st.layer) { target = null; continue; }
      const L = st.layer;
      const g0 = dbg.timeAt(performance.now());
      if (target === null || layerBorn !== L.bornAt || target < g0) {
        layerBorn = L.bornAt;
        // Mükemmel: konum 0 (bornAt + range/s + k·yarım periyot); ıskalama: uç nokta (|konum| = range > katman boyu)
        const half = (2 * L.range) / L.speed;
        target = m === 'miss' ? L.bornAt + 0.02 : L.bornAt + L.range / L.speed;
        while (target < g0 + 0.005) target += half;
      }
      if (target - g0 > WINDOW) continue;
      // Hedef bu karenin doğrusal penceresinde: kesin an için meşgul bekleyiş (kare çizilmez, saat doğrusal ilerler).
      // Saat son kareden en çok 0,25 sn ileri gider: hedefe bu kare içinde ulaşılamıyorsa bekleyiş sınırlıdır, sonraki kare denenir.
      const limit = performance.now() + (target - g0) * 1000 + 6;
      while (dbg.timeAt(performance.now()) < target && performance.now() < limit) { /* meşgul bekleyiş (≤ 0,25 sn) */ }
      if (dbg.timeAt(performance.now()) < target) continue;
      const late = dbg.timeAt(performance.now()) - target;
      // Tek çekirdekte işletim sistemi iş parçacığını kesebilir: mükemmel pencere kaçtıysa sonraki mükemmel ana geç
      if (m === 'perfect' && late > (0.3 * st.tolerance) / L.speed) { target += (2 * L.range) / L.speed; continue; }
      fire();
      const after = dbg.state();
      return { ok: true, kind: after.lastTap?.kind, offset: after.lastTap?.offset, floors: after.floors, before, lateMs: Math.round(late * 1e4) / 10 };
    }
    return { ok: false, why: 'zaman aşımı', before };
  }, mode), 60000, `sayfa içi dokunuş (${mode})`).then((r) => {
    // Yazılımla çizen tarayıcıda kareler durursa oyun saati ilerlemez: bu bir ortam takılmasıdır (bölüm yeniden koşulur)
    if (!r.ok && r.why === 'zaman aşımı') throw new Error('ortam takılması: sayfa içi dokunuşun zamanı 40 sn içinde gelmedi (kareler durdu)');
    return r;
  });
}

/**
 * Gerçek girdi (page.mouse / page.keyboard) kaba zamanlamayla: katman merkezden geçerken (pencere ± boyut) dokunur.
 * Sürücü gecikmesi (≈ 10–100 ms) konumu biraz kaydırır: sonuç kesme ya da mükemmel olur, ıskalama olmaz.
 */
async function realTap(page, how) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const st = await state(page);
    if (!st || st.phase !== 'running' || !st.layer) {
      await sleep(150);
      continue;
    }
    const L = st.layer;
    const half = (2 * L.range) / L.speed;
    let target = st.nextPerfectAt;
    while ((target - st.gameTime) * 1000 < 180) target += half;
    const wait = (target - st.gameTime) * 1000 - 25;
    if (wait > 4000) {
      await sleep(500);
      continue;
    }
    await sleep(wait);
    if (how === 'mouse') await withTimeout(page.mouse.click(960, 700), 30000, 'fare tıklaması');
    else await withTimeout(page.keyboard.press('Space'), 30000, 'Boşluk tuşu');
    await sleep(120);
    const after = await state(page);
    if (after && after.floors > st.floors) return { ok: true, kind: after.lastTap?.kind, offset: after.lastTap?.offset, floors: after.floors };
    if (after?.phase !== 'running') return { ok: false, why: `faz ${after?.phase}`, kind: after?.lastTap?.kind };
  }
  return { ok: false, why: 'kat eklenmedi' };
}

/** Görünür ilk eşleşmeye DOM tıklaması (bellek turlarında yazılımla çizen tarayıcıda "kararlı öğe" beklemesi olmasın). */
const domClick = (page, sel) => page.evaluate((s) => {
  const el = [...document.querySelectorAll(s)].find((e) => e.offsetParent !== null && !e.closest('.is-leaving'));
  el?.click();
  return !!el;
}, sel);

/** Hangi ekranda olunursa olunsun oyunu (3-2-1'e kadar) başlatır. */
async function goPlay(page, name, { dom = false } = {}) {
  const click = (sel) => (dom ? domClick(page, sel) : page.click(sel, { timeout: 60000 }));
  for (let i = 0; i < 10; i++) {
    const scr = await page.evaluate(() => document.body.dataset.screen);
    if (scr === 'arena.play') return;
    if (scr === 'arena.result') await click('[data-act="again"]');
    else if (scr === 'arena.intro') await click('[data-act="play"]');
    else if (scr === 'arena.lobby') await click(`.arena-game-card[data-game="${GAME}"]`);
    else if (scr === 'arena.mascot') await click('[data-mascot="tac"]');
    else if (scr === 'arena.validating') { /* isim kontrolü kendiliğinden geçer */ }
    else if (scr === 'arena.name') {
      await typeName(page, name);
      await click('.arena-kbd [data-key="go"]');
    } else await page.goto(`${page.url().split('#')[0]}#/arena`, { waitUntil: 'load' });
    await page.waitForFunction((x) => document.body.dataset.screen !== x, scr, { timeout: 60000 }).catch(() => {});
    await sleep(500);
  }
}

async function main() {
  const pw = await loadPlaywright();
  if (!pw || !python) {
    console.log(`Gofret Kulesi e2e atlandı: ${!pw ? 'Playwright yok' : 'Python 3.10+ yok'} (K-23).`);
    return 0;
  }
  const rep = reporter('Gofret Kulesi e2e (KAPI 2)');
  const dir = shotsDir(GAME);
  const srvEnv = serverEnv();
  const server = await startServer(srvEnv.env);
  for (let i = 0; i < 80 && !/Kiosk: http/.test(server.log()); i++) await sleep(250);
  const shared = { server, srvEnv, dir, shots: new Set(), consoleErrors: [], webglWarnings: [], first: null, perf: [] };
  try {
    console.log(`Oynanış bölümleri: ${PLAY.viewport.width}×${PLAY.viewport.height}, performans modu '${PLAY.perf}'; lobi ${LOBBY_VIEW.width}×${LOBBY_VIEW.height}; görsel ${VISUAL.viewport.width}×${VISUAL.viewport.height} '${VISUAL.perf}'${process.env.KULE_E2E_DEV_SHM === '1' ? '; /dev/shm' : ''}`);
    if (want('lobi')) await runPhase(pw, rep, shared, 'Lobi, önizleme, INTRO', lobbyPhase, { shots: true, viewport: LOBBY_VIEW });
    const extraShots = process.env.KULE_E2E_SHOTS_ALL === '1';
    if (want('oyun')) await runPhase(pw, rep, shared, 'Tam oyun, skor, liderlik, Rekorun, Çık', fullGamePhase, { attempts: 4, shots: extraShots, ...PLAY });
    if (want('lider')) await runPhase(pw, rep, shared, 'Başka oyuncu: Lider kutusu', leaderPhase, { shots: extraShots, ...PLAY });
    if (want('bellek')) await runPhase(pw, rep, shared, `${CYCLES} kez oyna-çık`, memoryPhase, PLAY);
    if (want('baglam')) await runPhase(pw, rep, shared, 'WebGL bağlam kaybı', contextLossPhase, PLAY);
    if (want('uzun')) await runPhase(pw, rep, shared, 'Yüksek kule (100+ kat)', tallTowerPhase, { attempts: 2, ...PLAY });
    // Oyun içi ekran görüntüleri ayrı bir oyunda, kiosk çözünürlüğü ve tam efektlerle (denetimler yukarıda)
    if (want('gorsel')) await runPhase(pw, rep, shared, 'Oyun ekran görüntüleri', visualPhase, { attempts: 3, optional: true, shots: true, ...VISUAL });
    const expected = ['01-lobi-canli-onizleme', '02-tanitim', '03-geri-sayim', '04-erken-kule', '05-mukemmel', '06-kilometre-tasi-10', '07-gun-batimi', '08-gece', '09-uzay', '10-oyun-sonu', '11-sonuc'];
    const missing = ONLY.length ? [] : expected.filter((n) => !shared.shots.has(n));
    if (missing.length) console.log(`  (alınamayan ekran görüntüleri: ${missing.join(', ')})`);
  } finally {
    server.stop();
    srvEnv.cleanup();
  }
  const bad = shared.consoleErrors.filter((t) => !/favicon/.test(t));
  rep.check('Konsolda hata yok', bad.length === 0, bad.slice(0, 3).join(' | '));
  rep.check('"Too many active WebGL contexts" uyarısı yok (bağlamlar bırakılıyor)', shared.webglWarnings.length === 0, shared.webglWarnings.slice(0, 2).join(' | '));
  for (const p of shared.perf) console.log(`  ölçüm: ${p}`);
  return rep.summary(`Ekran görüntüleri (${shared.shots.size}): ${dir}`);
}

/**
 * Bir bölümü temiz tarayıcıda koşar; denetimler bölüm çökmeden biterse rapora yazılır (Kesici e2e ile aynı kalıp).
 * `viewport` / `perf`: oynanış bölümlerinin çözünürlüğü ve performans modu (bölüm başında `setPerfMode`). `shots: false` →
 * ekran görüntüsü alınmaz. Bölüm `rep.commit()` dedikten sonra (ör. yalnız görüntü kalmışken) ortam çökerse o ana dek
 * toplanan denetimler yazılır ve bölüm yeniden koşulmaz.
 * @param {{ attempts?: number, optional?: boolean, shots?: boolean, viewport?: { width: number, height: number }, perf?: string }} [opts]
 */
async function runPhase(pw, rep, shared, title, fn, { attempts = 3, optional = false, shots = false, viewport = null, perf = null } = {}) {
  let last = '';
  console.log(`▶ ${title}`);
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const checks = [];
    let committed = false;
    const local = { check: (n, ok, d = '') => { checks.push([n, ok, d]); return !!ok; }, commit: () => { committed = true; } };
    const browser = await launch(pw);
    const { page, context, errors } = await newKioskPage(browser, { hasTouch: true, ...(viewport || {}) });
    const webgl = [];
    page.on('console', (m) => { if (/Too many active WebGL contexts/i.test(m.text())) webgl.push(m.text()); });
    let crashed = false;
    page.on('crash', () => { crashed = true; });
    const rawShot = shooter(page, shared.dir);
    const shot = async (file, { inGame = false } = {}) => {
      if (!shots) return false;
      const tries = inGame ? 1 : 3;
      for (let i = 0; i < tries; i++) {
        try {
          await withTimeout(rawShot(file), inGame ? 15000 : 45000, `ekran görüntüsü ${file}`);
          shared.shots.add(file);
          return true;
        } catch (e) {
          if (i === tries - 1) console.log(`  (ekran görüntüsü alınamadı: ${file} — ${e.message.split('\n')[0]})`);
          else await sleep(1000);
        }
      }
      return false;
    };
    let retry = '';
    try {
      if (perf) await preparePerf(page, shared, perf);
      await fn({ ...shared, page, context, rep: local, shot, attempt });
    } catch (e) {
      const msg = e.message.split('\n')[0];
      if (crashed || RETRY_RE.test(e.message)) retry = crashed ? 'tarayıcı sekmesi çöktü' : msg;
      else {
        local.check(`beklenmeyen hata (${title})`, false, msg);
        await shot('99-hata');
      }
    } finally {
      await browser.close().catch(() => {});
    }
    if (crashed && !retry) retry = 'tarayıcı sekmesi çöktü';
    if (retry && committed) console.log(`  (${title}: denetimlerden sonra ortam çöktü — ${retry}; toplanan denetimler yazılıyor)`);
    else if (retry) {
      last = retry;
      console.log(`  ↻ ${title}: ${retry} (ortam) — bölüm temiz tarayıcıda yeniden koşuluyor (${attempt}/${attempts})`);
      continue;
    }
    if (!optional) for (const [n, ok, d] of checks) rep.check(n, ok, d);
    shared.consoleErrors.push(...errors);
    shared.webglWarnings.push(...webgl);
    return;
  }
  if (optional) console.log(`  (${title}: ${attempts} denemede de tamamlanamadı — ${last})`);
  else rep.check(`${title}: ${attempts} denemede de tamamlanamadı`, false, last);
}

/** Oynanış bölümü başında performans modunu yönetimden ayarlar (K-54; sayfa yeniden yüklenir). */
async function preparePerf(page, { server, srvEnv }, perf) {
  await page.goto(`${server.url}#/arena`, { waitUntil: 'load', timeout: 60000 });
  await waitScreen(page, 'arena.lobby', 60000);
  await setPerfMode(page, srvEnv.pin, perf);
  await waitScreen(page, 'arena.lobby', 60000);
}

/** Oynanış bölümleri performans modu ayarından sonra zaten lobidedir: gereksiz sayfa yüklemesi yapılmaz. */
async function ensureLobby(page, server) {
  const scr = await page.evaluate(() => document.body?.dataset?.screen || '').catch(() => '');
  if (scr !== 'arena.lobby') await page.goto(`${server.url}#/arena`, { waitUntil: 'load', timeout: 60000 });
  await waitScreen(page, 'arena.lobby', 60000);
}

async function lobbyPhase({ page, rep, shot, server, srvEnv }) {
  // ---------- 1. Lobi: kart hazır, canlı WebGL önizlemesi ----------
  await page.goto(`${server.url}#/arena`, { waitUntil: 'load', timeout: 60000 });
  await waitScreen(page, 'arena.lobby', 60000);
  await setPerfMode(page, srvEnv.pin, 'off'); // K-54: başsız tarayıcı kendiliğinden "lite" olur
  await waitScreen(page, 'arena.lobby', 60000);
  await page.waitForSelector(`.arena-game-card[data-game="${GAME}"]`, { timeout: 30000 });
  const cardState = await page.evaluate((id) => document.querySelector(`.arena-game-card[data-game="${id}"]`)?.dataset.state, GAME);
  rep.check("Lobi: Gofret Kulesi kartı hazır ('ready')", cardState === 'ready', String(cardState));
  await page.waitForFunction((id) => window.ArenaBoot?.debug?.kuleOnizleme?.state()?.scene && document.querySelector(`.arena-game-card[data-game="${id}"] .arena-attract.is-on canvas`), GAME, { timeout: 60000 }).catch(() => {});
  const p0 = await page.evaluate(() => window.ArenaBoot?.debug?.kuleOnizleme?.state() || null);
  const box = await page.evaluate((id) => {
    const r = document.querySelector(`.arena-game-card[data-game="${id}"] .arena-game-art`)?.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
  }, GAME);
  const a = box ? await withTimeout(page.screenshot({ clip: box }), 30000, 'kart görüntüsü') : null;
  await sleep(2500);
  const b = box ? await withTimeout(page.screenshot({ clip: box }), 30000, 'kart görüntüsü') : null;
  const p1 = await page.evaluate(() => window.ArenaBoot?.debug?.kuleOnizleme?.state() || null);
  const live = await page.evaluate((id) => ({ live: window.ArenaBoot?.debug?.attractLive ?? -1, canvas: !!document.querySelector(`.arena-game-card[data-game="${id}"] .arena-attract canvas`) }), GAME);
  const changed = !!(a && b && Buffer.compare(a, b) !== 0);
  rep.check('Lobi kartında canlı WebGL önizlemesi: bot diziyor, kare değişiyor (≤ 30 FPS, DPR 1)', live.live >= 1 && live.canvas && changed && p1 && p0 && p1.frames > p0.frames && (p1.floors !== p0.floors || p1.cycle !== p0.cycle) && p1.dpr === 1,
    JSON.stringify({ ...live, changed, frames: [p0?.frames, p1?.frames], floors: [p0?.floors, p1?.floors], missAt: p1?.missAt, dpr: p1?.dpr }));
  await sleep(800);
  await shot('01-lobi-canli-onizleme');

  // ---------- 2. Lobi → INTRO: önizleme tamamen durur ----------
  await page.click(`.arena-game-card[data-game="${GAME}"]`);
  await waitScreen(page, 'arena.intro', 60000);
  await sleep(700);
  const stopped = await page.evaluate(() => ({ live: window.ArenaBoot?.debug?.attractLive ?? -1, hosts: document.querySelectorAll('.arena-attract').length, canvases: document.querySelectorAll('canvas').length, hook: !!window.ArenaBoot?.debug?.kuleOnizleme }));
  rep.check('Lobiden çıkınca önizleme tamamen durdu (attractLive 0, tuval yok, WebGL bırakıldı)', stopped.live === 0 && stopped.hosts === 0 && stopped.canvases === 0 && !stopped.hook, JSON.stringify(stopped));
  const intro = await page.evaluate(() => ({ title: document.querySelector('.arena-intro-title')?.textContent, cards: [...document.querySelectorAll('.arena-howto-card p')].map((p) => p.textContent), copilot: !!document.querySelector('.arena-copilot') }));
  rep.check('INTRO: başlık + spec\'teki 3 "Nasıl oynanır" metni + Copilot chip\'i', intro.title === 'Gofret Kulesi' && intro.cards.length === 3 && /Kayan katmanı durdurmak/.test(intro.cards[0]) && /Taşan kısım kesilir/.test(intro.cards[1]) && /MÜKEMMEL!/.test(intro.cards[2]) && intro.copilot, JSON.stringify(intro));
  await sleep(1200);
  await shot('02-tanitim');
}

async function fullGamePhase({ page, rep, shot, server, srvEnv, attempt }) {
  const name = ['KEMAL', 'ONUR', 'BURAK', 'SELİN'][(attempt - 1) % 4];
  // ---------- 3. Maskot → isim → 3-2-1 → oyun ----------
  await ensureLobby(page, server);
  // Bölüm yeniden koşulursa önceki denemenin kaydı tabloda olabilir: beklenen HUD buna göre
  const board0 = (await api(page, `leaderboard/${GAME}?scope=today&limit=10`)).body?.entries || [];
  await page.waitForSelector(`.arena-game-card[data-game="${GAME}"]`, { timeout: 30000 });
  await page.click(`.arena-game-card[data-game="${GAME}"]`);
  await waitScreen(page, 'arena.intro', 60000);
  await sleep(800);
  await page.click('[data-act="play"]');
  await waitScreen(page, 'arena.mascot', 60000);
  await sleep(600);
  await page.click('[data-mascot="tac"]');
  await waitScreen(page, 'arena.name', 60000);
  await sleep(500);
  await typeName(page, name);
  await page.click('.arena-kbd [data-key="go"]');
  await waitScreen(page, 'arena.play', 60000);
  log(`oyun: ${name} geri sayımda`);
  const pre = await page.waitForFunction(() => {
    const play = document.querySelector('.arena-play');
    const dbg = window.ArenaBoot?.debug?.kule;
    if (!play || play.dataset.phase !== 'countdown' || !dbg || !dbg.state().ready) return null;
    return { phase: play.dataset.phase, state: dbg.state().phase, blur: getComputedStyle(play.querySelector('.arena-stage')).filter, canvas: !!play.querySelector('.arena-stage canvas') };
  }, null, { polling: 50, timeout: 30000 }).then((h) => h.jsonValue()).catch(() => ({ phase: 'kaçırıldı' }));
  rep.check('Geri sayımda kule sahnesi bağlı ama oyun başlamadı; sahne bulanık bekliyor', pre.phase === 'countdown' && pre.state === 'ready' && /blur/.test(pre.blur) && pre.canvas, JSON.stringify(pre));
  await waitPhase(page, 'playing', 60000);
  await page.waitForFunction(() => window.ArenaBoot?.debug?.kule?.state()?.phase === 'running', null, { timeout: 30000 });
  const hud = await page.evaluate(() => ({
    counter: document.querySelector('.arena-hud-counter b')?.textContent, unit: document.querySelector('.arena-hud-counter > span')?.textContent,
    box: !!document.querySelector('.arena-hud-score'), chip: document.querySelector('.arena-kule-chip')?.textContent?.trim(),
    touchAction: getComputedStyle(document.querySelector('.arena-stage')).touchAction,
  }));
  const firstOk = board0.length ? hud.box && !hud.chip : !hud.box && hud.chip === 'İlk yıldız sen ol!';
  rep.check('HUD: üst ortada kat sayacı (0 kat); tablo boş → lider kutusu yok, "İlk yıldız sen ol!"; touch-action:none', hud.counter === '0' && hud.unit === 'kat' && firstOk && hud.touchAction === 'none', JSON.stringify({ ...hud, tabloda: board0.length }));

  // ---------- 4. Kat dizme: sayfa içi mükemmel + gerçek fare + gerçek Boşluk ----------
  log('oyun: kat diziliyor');
  const taps = [];
  taps.push(await inPageTap(page, 'perfect'));
  const perfectDom = await page.evaluate(() => ({ floats: [...document.querySelectorAll('.arena-float')].map((f) => f.textContent), sub: document.querySelector('.arena-hud-counter .arena-hud-sub')?.textContent || '' }));
  const mouse = await realTap(page, 'mouse');
  const key = await realTap(page, 'key');
  taps.push(await inPageTap(page, 'perfect'));
  taps.push(await inPageTap(page, 'perfect'));
  taps.push(await inPageTap(page, 'perfect'));
  await sleep(400);
  const mid = await state(page);
  rep.check('Sayfa içi dokunuş tam mükemmel anında → MÜKEMMEL! (yazı + halka), seri satırı', taps.every((t) => t.ok && t.kind === 'perfect') && perfectDom.floats.includes('MÜKEMMEL!') && mid.perfects >= 4,
    JSON.stringify({ taps: taps.map((t) => `${t.kind} ${t.offset?.toFixed?.(4)} geç ${t.lateMs} ms ×${t.tries}`), floats: perfectDom.floats, sub: perfectDom.sub, perfects: mid.perfects }));
  rep.check('Gerçek fare tıklaması ve gerçek Boşluk tuşu katman yerleştirdi (dokunuş anına göre kesme / mükemmel)', mouse.ok && key.ok && ['cut', 'perfect'].includes(mouse.kind) && ['cut', 'perfect'].includes(key.kind), JSON.stringify({ mouse, key }));
  const floorsBefore = mid.floors;
  const counterText = await page.evaluate(() => document.querySelector('.arena-hud-counter b')?.textContent);
  rep.check('Kat sayacı her katta güncellendi', Number(counterText) === floorsBefore, `${counterText} / ${floorsBefore}`);

  // ---------- 5. Bilerek ıskalama → oyun sonu kamera anı ----------
  log(`oyun: ${floorsBefore} kat, bilerek ıskalanıyor`);
  const miss = await inPageTap(page, 'miss');
  await sleep(1100);
  const over = await state(page);
  const big = await page.evaluate(() => [...document.querySelectorAll('.arena-stage b')].map((b) => b.textContent).find((t) => /KAT$/.test(t || '')) || '');
  rep.check('Örtüşme ≤ 0 → oyun biter; kamera tüm kuleyi gösterecek kadar uzaklaşır, kat sayısı büyük yazılır', miss.ok && miss.kind === 'miss' && over.phase === 'over' && over.scene?.overZoom && over.scene?.allVisible && big === `${floorsBefore} KAT`,
    JSON.stringify({ miss: miss.kind, phase: over.phase, overZoom: over.scene?.overZoom, viewH: over.scene?.viewH, big }));
  await waitScreen(page, 'arena.result', 60000);
  await sleep(2600);
  const result = await page.evaluate(() => ({
    score: document.querySelector('.arena-score-big [data-score]')?.textContent?.replace(/\D/g, ''),
    unit: document.querySelector('.arena-score-big span')?.textContent,
    stats: [...document.querySelectorAll('.arena-stats li')].map((li) => ({ v: li.querySelector('b')?.textContent?.replace(/\D/g, ''), l: li.querySelector('small')?.textContent })),
    failed: !!document.querySelector('.arena-result-note.is-error'),
  }));
  rep.check('Skor ekranı: kat sayısı + "kat"', Number(result.score) === floorsBefore && result.unit === 'kat' && !result.failed, JSON.stringify({ ...result, floorsBefore }));
  const labels = result.stats.map((s) => s.l);
  const values = result.stats.map((s) => Number(s.v));
  rep.check('Skor ekranı: 3 istatistik (Kat, Mükemmel, En uzun mükemmel serisi) doğru değerlerle', JSON.stringify(labels) === JSON.stringify(['Kat', 'Mükemmel', 'En uzun mükemmel serisi']) && values[0] === floorsBefore && values[1] === over.perfects && values[2] === over.longestStreak, JSON.stringify({ labels, values, perfects: over.perfects, longest: over.longestStreak }));
  const lb = await api(page, `leaderboard/${GAME}?scope=today&limit=10`);
  const mine = (lb.body?.entries || []).find((e) => e.name === name);
  rep.check('Aynı skor liderlik tablosunda (GET /api/arena/leaderboard/gofret-kulesi?scope=today)', lb.status === 200 && mine?.score === floorsBefore && mine?.tieBreaker === over.perfects, JSON.stringify({ status: lb.status, mine }));

  // ---------- 6. Aynı oyuncu "Tekrar oyna": "Rekorun"; "Çık" → onay → skor kaydedilmez ----------
  log('oyun: skor ekranı tamam, Tekrar oyna');
  const countRuns = (r) => (r.body?.entries || []).filter((e) => e.gameId === GAME).length;
  const runsBefore = countRuns(await adminPost(page, srvEnv.pin, 'recent', { limit: 50 }));
  await page.click('[data-act="again"]');
  await waitScreen(page, 'arena.play', 60000);
  await waitPhase(page, 'playing', 60000);
  await page.waitForFunction(() => window.ArenaBoot?.debug?.kule?.state()?.phase === 'running', null, { timeout: 30000 });
  const mineBox = await page.evaluate(() => ({ label: document.querySelector('.arena-hud-score small')?.textContent, value: document.querySelector('.arena-hud-score b')?.textContent?.replace(/\D/g, ''), sub: document.querySelector('.arena-hud-score .arena-hud-sub')?.textContent }));
  await sleep(600);
  await shot('20-rekorun', { inGame: true });
  const top = (await api(page, `leaderboard/${GAME}?scope=today&limit=10`)).body?.entries?.[0];
  const meLeader = top?.name === name;
  rep.check('Tekrar oyna (aynı oyuncu lider): sağ üstte "Rekorun: N kat"', meLeader ? mineBox.label === 'Rekorun' && Number(mineBox.value) === floorsBefore : mineBox.label === 'Lider' && Number(mineBox.value) === top?.score, JSON.stringify({ ...mineBox, lider: top?.name, meLeader }));
  await inPageTap(page, 'perfect');
  await page.click('[data-act="exit"]');
  await page.waitForSelector('#modal-root [data-mi="1"]', { timeout: 15000 });
  await sleep(500);
  const p1 = await state(page);
  await shot('21-cikis-diyalogu');
  await sleep(1200);
  const p2 = await state(page);
  rep.check('"Çık" diyaloğu kuleyi dondurur (oyun saati akmaz, kayma sabit)', p1?.paused && p2?.paused && p1.gameTime === p2.gameTime && p1.layer?.offsetNow === p2.layer?.offsetNow, JSON.stringify({ a: p1?.gameTime, b: p2?.gameTime }));
  await page.click('#modal-root [data-mi="1"]');
  await waitScreen(page, 'arena.intro', 60000);
  await sleep(1500);
  const runsAfter = countRuns(await adminPost(page, srvEnv.pin, 'recent', { limit: 50 }));
  const gone = await page.evaluate(() => ({ dbg: !!window.ArenaBoot?.debug?.kule, canvases: document.querySelectorAll('canvas').length, teardown: window.ArenaBoot?.debug?.kuleTeardown || null }));
  rep.check('"Çık" → onay: skor kaydedilmedi, oyun tamamen kapandı (GPU geometri / doku 0)', runsAfter === runsBefore && !gone.dbg && gone.canvases === 0 && gone.teardown?.after?.geometries === 0 && gone.teardown?.after?.textures === 0, JSON.stringify({ runsBefore, runsAfter, ...gone }));
}

async function leaderPhase({ page, rep, shot, server }) {
  // ---------- 7. Başka oyuncu: "Lider: N kat" + "LİDERİ GEÇTİN!" ----------
  await ensureLobby(page, server);
  const lb = await api(page, `leaderboard/${GAME}?scope=today&limit=10`);
  const top = lb.body?.entries?.[0];
  if (!top) {
    rep.check('Lider kutusu: önce tabloda bir kayıt olmalı (oyun bölümü)', false, JSON.stringify(lb));
    return;
  }
  log(`lider: tablo lideri ${top.name} ${top.score} kat`);
  await goPlay(page, 'MERT');
  await waitScreen(page, 'arena.play', 60000);
  await waitPhase(page, 'playing', 60000);
  await page.waitForFunction(() => window.ArenaBoot?.debug?.kule?.state()?.phase === 'running', null, { timeout: 30000 });
  const box = await page.evaluate(() => ({ label: document.querySelector('.arena-hud-score small')?.textContent, value: document.querySelector('.arena-hud-score b')?.textContent?.replace(/\D/g, ''), unit: document.querySelector('.arena-hud-score span')?.textContent, sub: document.querySelector('.arena-hud-score .arena-hud-sub')?.textContent }));
  await sleep(500);
  await shot('22-lider-kutusu', { inGame: true });
  rep.check('Sağ üstte önceki tablo lideri: "Lider: N kat" + lider adı', box.label === 'Lider' && Number(box.value) === top.score && box.unit === 'kat' && box.sub === top.name, JSON.stringify({ box, top: { name: top.name, score: top.score } }));
  let passed = null;
  for (let i = 0; i <= top.score + 1 && !passed; i++) {
    const t = await inPageTap(page, 'perfect');
    if (!t.ok) break;
    if (t.floors > top.score) {
      await sleep(120);
      passed = await page.evaluate(() => ({ floats: [...document.querySelectorAll('.arena-float')].map((f) => f.textContent), sub: document.querySelector('.arena-hud-score .arena-hud-sub')?.textContent }));
      await shot('23-lideri-gectin', { inGame: true });
    }
  }
  const st = await state(page);
  rep.check('Lider geçilince "LİDERİ GEÇTİN!" kutlaması (yazı + "✓ GEÇTİN!")', !!passed && passed.floats.includes('LİDERİ GEÇTİN!') && passed.sub === '✓ GEÇTİN!' && st.leader?.passed, JSON.stringify({ passed, floors: st.floors }));
  await inPageTap(page, 'miss');
  await waitScreen(page, 'arena.result', 60000);
}

async function memoryPhase({ page, rep, server }) {
  // ---------- 8. 20 kez oyna-çık: JS yığını + WebGL kaynakları ----------
  const heap = async () => page.evaluate(async () => {
    for (let i = 0; i < 4; i++) {
      window.gc?.();
      await new Promise((r) => setTimeout(r, 150));
    }
    return { used: performance.memory?.usedJSHeapSize ?? -1, nodes: document.getElementsByTagName('*').length, canvases: document.querySelectorAll('canvas').length };
  });
  const teardowns = [];
  async function cycle() {
    await goPlay(page, 'NAZİF', { dom: true });
    await waitScreen(page, 'arena.play', 60000);
    await waitPhase(page, 'playing', 60000);
    await page.waitForFunction(() => window.ArenaBoot?.debug?.kule?.state()?.phase === 'running', null, { timeout: 30000 });
    await inPageTap(page, 'perfect');
    const peak = (await state(page))?.scene?.memory;
    await domClick(page, '[data-act="exit"]');
    await page.waitForSelector('#modal-root [data-mi="1"]', { timeout: 60000 });
    await domClick(page, '#modal-root [data-mi="1"]');
    await waitScreen(page, 'arena.intro', 60000);
    const td = await page.evaluate(() => window.ArenaBoot?.debug?.kuleTeardown || null);
    teardowns.push({ peak, td });
    if (teardowns.length % 5 === 0) log(`bellek: ${teardowns.length} tur`);
  }
  await ensureLobby(page, server);
  await page.waitForSelector(`.arena-game-card[data-game="${GAME}"]`, { timeout: 30000 });
  await cycle();
  await cycle();
  await sleep(1500);
  const m0 = await heap();
  const t20 = Date.now();
  let mid = null;
  for (let i = 0; i < CYCLES; i++) {
    await cycle();
    if (i === CYCLES / 2 - 1) {
      await sleep(1500);
      mid = await heap();
    }
  }
  await sleep(1500);
  const m1 = await heap();
  const growth = m1.used - m0.used;
  const mb = (n) => (n / 1048576).toFixed(2);
  rep.check(`${CYCLES} kez oyna-çık: JS yığını büyümüyor (< 1,5 MB), DOM düğümü ve tuval artmıyor`, m0.used > 0 && growth < 1.5 * 1048576 && m1.nodes <= m0.nodes + 20 && m1.canvases <= m0.canvases && m1.canvases === 0,
    `yığın ${mb(m0.used)} MB → ${CYCLES / 2}. turda ${mb(mid?.used ?? -1)} MB → ${CYCLES}. turda ${mb(m1.used)} MB (fark ${mb(growth)} MB), DOM ${m0.nodes} → ${m1.nodes}, tuval ${m0.canvases} → ${m1.canvases}, ${((Date.now() - t20) / 1000).toFixed(0)} sn`);
  const last = teardowns.slice(2);
  const peaks = last.map((x) => `${x.peak?.geometries}/${x.peak?.textures}`);
  const allZero = last.every((x) => x.td?.after?.geometries === 0 && x.td?.after?.textures === 0);
  // Çıkış anındaki kaynak sayısı, maskot görselinin (tembel yüklenir) o ana dek gelip gelmemesine göre ±1 doku oynar;
  // sızıntı ölçütü her çıkışta 0/0'a dönmek ve turlar boyunca yukarı doğru eğilim olmamasıdır (K-90).
  const beforeG = last.map((x) => x.td?.before?.geometries ?? 99), beforeT = last.map((x) => x.td?.before?.textures ?? 99);
  const half = Math.floor(beforeG.length / 2);
  const trendUp = Math.max(...beforeG.slice(half)) > Math.max(...beforeG.slice(0, half)) + 1 || Math.max(...beforeT.slice(half)) > Math.max(...beforeT.slice(0, half)) + 1;
  const flat = !trendUp && Math.max(...beforeG) - Math.min(...beforeG) <= 2 && Math.max(...beforeT) - Math.min(...beforeT) <= 1;
  rep.check(`${CYCLES} kez oyna-çık: WebGL kaynakları büyümüyor (her çıkışta renderer.info.memory geometri / doku → 0, tepe değer sabit)`, allZero && flat,
    `tepe geometri/doku: ${[...new Set(peaks)].join(', ')}; kapanışta önce/sonra: ${[...new Set(last.map((x) => `${x.td?.before?.geometries}/${x.td?.before?.textures} → ${x.td?.after?.geometries}/${x.td?.after?.textures}`))].join(', ')}`);
}

async function contextLossPhase({ page, rep, shot, server, srvEnv }) {
  // ---------- 9. WebGL bağlam kaybı (WEBGL_lose_context) → çökmeden lobiye ----------
  await ensureLobby(page, server);
  const countRuns = (r) => (r.body?.entries || []).filter((e) => e.gameId === GAME).length;
  const runsBefore = countRuns(await adminPost(page, srvEnv.pin, 'recent', { limit: 50 }));
  await goPlay(page, 'AMİNE');
  await waitScreen(page, 'arena.play', 60000);
  await waitPhase(page, 'playing', 60000);
  await page.waitForFunction(() => window.ArenaBoot?.debug?.kule?.state()?.phase === 'running', null, { timeout: 30000 });
  await inPageTap(page, 'perfect');
  const lost = await page.evaluate(() => {
    const c = document.querySelector('.arena-stage canvas');
    const gl = c && (c.getContext('webgl2') || c.getContext('webgl'));
    const ext = gl && gl.getExtension('WEBGL_lose_context');
    if (!ext) return false;
    ext.loseContext();
    return true;
  });
  await waitScreen(page, 'arena.lobby', 60000);
  await sleep(1500);
  const after = await page.evaluate(() => ({ screen: document.body.dataset.screen, dbg: !!window.ArenaBoot?.debug?.kule, stageCanvas: document.querySelectorAll('.arena-stage canvas').length }));
  const runsAfter = countRuns(await adminPost(page, srvEnv.pin, 'recent', { limit: 50 }));
  rep.check('WebGL bağlam kaybı (WEBGL_lose_context): sayfa hatası olmadan lobiye dönüldü, skor kaydedilmedi', lost && after.screen === 'arena.lobby' && !after.dbg && after.stageCanvas === 0 && runsAfter === runsBefore, JSON.stringify({ lost, ...after, runsBefore, runsAfter }));
}

async function tallTowerPhase({ page, rep, server, perf }) {
  // ---------- 10. Yüksek kule: 100+ katta kare maliyeti, gizleme / birleştirme, gökyüzü bandı ----------
  await ensureLobby(page, server);
  await goPlay(page, 'IŞIK');
  await waitScreen(page, 'arena.play', 60000);
  await waitPhase(page, 'playing', 60000);
  await page.waitForFunction(() => window.ArenaBoot?.debug?.kule?.state()?.phase === 'running', null, { timeout: 30000 });
  const samples = {};
  const cuts = [];
  const t0 = Date.now();
  let st = await state(page);
  while (st.floors < 105 && Date.now() - t0 < 9 * 60_000) {
    const t = await inPageTap(page, 'perfect');
    // Tek çekirdekte nadiren pencere kaçar (kesme): kule biraz küçülür, mükemmel serisiyle geri büyür; yalnız ıskalama bölümü bozar
    if (!t.ok || t.kind === 'miss') throw new Error(`ortam takılması: dokunuş ${JSON.stringify(t)}`);
    if (t.kind !== 'perfect') cuts.push(t);
    if ([10, 30, 60, 100].includes(t.floors)) {
      await sleep(600);
      samples[t.floors] = await state(page);
      log(`uzun: ${t.floors} kat (${((Date.now() - t0) / 1000).toFixed(0)} sn)`);
    }
    st = await state(page);
  }
  if (st.floors < 105) throw new Error(`ortam takılması: ${((Date.now() - t0) / 1000).toFixed(0)} sn'de ${st.floors} kat`);
  if (cuts.length) log(`uzun: ${cuts.length} dokunuş mükemmel penceresini kaçırdı (kesme, ortam): ${cuts.slice(0, 3).map((c) => `${c.offset?.toFixed?.(3)} / ${c.lateMs} ms`).join(', ')}`);
  const s = (n) => samples[n]?.scene || {};
  for (const n of [10, 30, 60, 100]) {
    const x = samples[n];
    if (x) perf.push(`${n}. kat: kare işi ${x.frameMs} ms (güncelleme + çizim gönderimi; 60 FPS bütçesi 16,7 ms), ${x.fps} FPS (başsız yazılım çizimi, temsil edici değil), çizim çağrısı ${x.scene.drawCalls}, görünür katman ${x.scene.visibleLayers}, ayrık katman ${x.scene.liveLayers}, birleşik blok ${x.scene.chunks}, GPU geometri ${x.scene.memory.geometries}, doku ${x.scene.memory.textures}, gökyüzü bandı ${x.scene.band}`);
  }
  rep.check('100+ kat: eski katmanlar gizlenip 10\'luk bloklarda birleşiyor; çizim çağrısı ve GPU geometrisi 60. kattaki gibi sabit',
    samples[100] && samples[60] && s(100).chunks >= 5 && s(100).drawCalls <= s(60).drawCalls + 1 && s(100).memory.geometries <= s(60).memory.geometries + 2 && s(100).visibleLayers <= 45,
    JSON.stringify({ 60: { calls: s(60).drawCalls, geo: s(60).memory?.geometries, live: s(60).liveLayers, chunks: s(60).chunks }, 100: { calls: s(100).drawCalls, geo: s(100).memory?.geometries, live: s(100).liveLayers, chunks: s(100).chunks } }));
  rep.check('Gökyüzü yolculuğu: 10. katta gün batımı, 30+ uzay', samples[10]?.scene?.band === 1 && samples[30]?.scene?.band === 3 && samples[100]?.scene?.band === 3, JSON.stringify({ 10: samples[10]?.scene?.band, 30: samples[30]?.scene?.band, 100: samples[100]?.scene?.band }));
  // Başsız yazılım çiziminde mutlak süre temsil edici değil (K-54); ölçülen: kare işi kule boyuyla büyümüyor
  const early = Math.max(samples[10]?.frameMs ?? 0, samples[30]?.frameMs ?? 0);
  const frameMs = samples[100]?.frameMs ?? -1;
  rep.check('100+ katta oyunun kare işi (güncelleme + çizim gönderimi) kule boyuyla büyümüyor', frameMs >= 0 && frameMs <= early * 1.6 + 1.5, `10./30. kat ${early} ms, 100. kat ${frameMs} ms`);
  await inPageTap(page, 'miss');
  // Oyun sonu yakınlaşması 2,0 sn oyun saati sürer (K-75); çok yavaş makinede oyun saati yavaş akar: sabit bekleme yerine
  // görüş yüksekliği artmayı bırakana dek beklenir (Q3-10; en çok 40 sn)
  let over = await state(page);
  for (let i = 0, prev = -1; i < 80; i++) {
    await sleep(500);
    over = await state(page);
    const h = over.scene?.viewH ?? 0;
    if (over.scene?.allVisible && h > 0 && Math.abs(h - prev) < 1e-3) break;
    prev = h;
  }
  rep.check('Yüksek kulede oyun sonu: tüm kule (birleşik bloklar dahil) görünür, kamera uzaklaştı', over.scene?.allVisible && over.scene?.visibleChunks === over.scene?.chunks && over.scene?.viewH > s(100).viewH * 2, JSON.stringify({ viewH: [s(100).viewH, over.scene?.viewH], allVisible: over.scene?.allVisible, chunks: over.scene?.chunks, visibleChunks: over.scene?.visibleChunks, drawCalls: over.scene?.drawCalls }));
  await waitScreen(page, 'arena.result', 60000);
  await sleep(2400);
  const final = await page.evaluate(() => document.querySelector('.arena-score-big [data-score]')?.textContent?.replace(/\D/g, ''));
  const failed = await page.evaluate(() => !!document.querySelector('.arena-result-note.is-error'));
  rep.check('Yüksek kule skoru kaydedildi (maxPlausible içinde, 422 yok)', Number(final) === st.floors && !failed, `${final} / ${st.floors}`);
}

async function visualPhase({ page, server, shot }) {
  // ---------- Görsel bölüm (isteğe bağlı): kiosk çözünürlüğü, tam efektler ----------
  await ensureLobby(page, server);
  await page.click(`.arena-game-card[data-game="${GAME}"]`);
  await waitScreen(page, 'arena.intro', 60000);
  await sleep(600);
  await page.click('[data-act="play"]');
  await waitScreen(page, 'arena.mascot', 60000);
  await sleep(500);
  await page.click('[data-mascot="kalp"]');
  await waitScreen(page, 'arena.name', 60000);
  await sleep(400);
  await typeName(page, 'AMİNE');
  await page.click('.arena-kbd [data-key="go"]');
  await waitScreen(page, 'arena.play', 60000);
  await page.waitForFunction(() => document.querySelector('.arena-play')?.dataset.phase === 'countdown' && window.ArenaBoot?.debug?.kule?.state()?.ready, null, { polling: 50, timeout: 30000 }).catch(() => {});
  await sleep(300);
  await shot('03-geri-sayim', { inGame: true });
  await waitPhase(page, 'playing', 60000);
  await page.waitForFunction(() => window.ArenaBoot?.debug?.kule?.state()?.phase === 'running', null, { timeout: 30000 });
  log('görsel: oyun başladı');
  for (let i = 0; i < 3; i++) await inPageTap(page, 'perfect');
  await sleep(500);
  await shot('04-erken-kule', { inGame: true });
  await inPageTap(page, 'perfect');
  await shot('05-mukemmel', { inGame: true });
  const marks = { 10: ['06-kilometre-tasi-10', 0], 12: ['07-gun-batimi', 1900], 22: ['08-gece', 1900], 32: ['09-uzay', 1900] };
  let st = await state(page);
  while (st.floors < 32) {
    const t = await inPageTap(page, 'perfect');
    if (!t.ok) throw new Error(`ortam takılması: ${JSON.stringify(t)}`);
    const m = marks[t.floors];
    if (m) {
      await sleep(m[1]);
      await shot(m[0], { inGame: true });
      log(`görsel: ${t.floors} kat`);
    }
    st = await state(page);
  }
  await inPageTap(page, 'miss');
  await sleep(1300);
  await shot('10-oyun-sonu', { inGame: true });
  await waitScreen(page, 'arena.result', 60000);
  await sleep(2600);
  await shot('11-sonuc');
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
