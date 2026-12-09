#!/usr/bin/env node
/**
 * Lezzet Kesici uçtan uca testi (KAPI 2, spec 02 §10 + 06 §F/G/H): gerçek `local_server.py` + gerçek lobi.
 *  - Lobi kartı 'ready', canlı önizleme çiziyor ve lobiden çıkınca tamamen duruyor (K-52, K-54: önce performans modu kapalı).
 *  - Lobi → INTRO → maskot → isim → 3-2-1 → oyun: gerçek fare kaydırmaları (page.mouse, adımlı) + bir 3 parmaklı CDP dokunma
 *    kaydırması → oyun 60 sn sonra kendiliğinden biter → skor ekranında skor + 3 istatistik → aynı skor liderlik tablosunda.
 *  - Oyun içinde "Çık" → onay → skor kaydedilmez.
 *  - 20 kez oyna-çık: JS yığını büyümüyor (window.gc + performance.memory; sayılar yazdırılır).
 *  - Konsolda hata yok.
 * Her bölüm (lobi, tam oyun, çık, bellek) kendi temiz tarayıcısında koşar; ortam kaynaklı sekme çökmesinde yalnız o bölüm
 * yeniden koşulur (en fazla 3 kez, bkz. `runPhase`). Playwright kurulu değilse kendini atlar (K-23). Ortam: PLAYWRIGHT_MODULE, PLAYWRIGHT_CHROMIUM, ARENA_E2E_SHOTS.
 */
import {
  loadPlaywright, python, reporter, serverEnv, startServer, launchBrowser, newKioskPage, waitScreen, waitPhase,
  typeName, api, adminPost, setPerfMode, shooter, shotsDir, sleep,
} from '../../../tests/e2e/harness.mjs';

const GAME = 'lezzet-kesici';
const HUD_SAFE_TOP = 150; // sol üstteki "Çık" / oyuncu chip'i ve üst HUD'a dokunma
const CYCLES = 20;

/** Takılan bir tarayıcı çağrısı testi sonsuza dek bekletmesin. */
function withTimeout(promise, ms, what) {
  let timer = 0;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`zaman aşımı: ${what}`)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

const state = (page) => withTimeout(page.evaluate(() => window.ArenaBoot?.debug?.kesici?.state() || null), 30000, 'durum');

/**
 * Ekran görüntüsü için sayfa içi PointerEvent dizisi (8 ms aralıkla, gerçek zaman damgalarıyla): başsız tarayıcı yazılımla
 * çizdiği için (≈ 2–10 FPS) fare olaylarıyla 120 ms'lik bıçak izi kareye nadiren denk gelir. İşlevsel denetimler gerçek
 * fare (page.mouse) ve CDP dokunma olaylarıyla yapılır; bu yalnız görüntü içindir.
 */
function inPageStroke(page, x1, y1, x2, y2, ms) {
  return page.evaluate(async ([a, b, c, d, dur]) => {
    const el = document.querySelector('.arena-stage');
    const fire = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
    fire('pointerdown', a, b);
    const t0 = performance.now();
    await new Promise((resolve) => {
      const tick = () => {
        const k = Math.min(1, (performance.now() - t0) / dur);
        const bend = Math.sin(k * Math.PI * 3) * 110;
        fire('pointermove', a + (c - a) * k, b + (d - b) * k - bend);
        if (k < 1) setTimeout(tick, 8);
        else resolve();
      };
      tick();
    });
    fire('pointerup', c, d);
  }, [x1, y1, x2, y2, ms]);
}

/**
 * Yalnız ekran görüntüsü bölümü için: kuyruklu yıldızın önünden ona doğru, oyunun canlı durumundan yüksekliğini izleyen
 * sayfa içi hamle (konum zamandan hesaplanır, yük altında da hız eşiğin üstünde kalır). İşlevsel denetimler page.mouse ile.
 */
function cometStroke(page) {
  return page.evaluate(async () => {
    const el = document.querySelector('.arena-stage');
    const find = () => window.ArenaBoot?.debug?.kesici?.state()?.objects.find((o) => o.kind === 'comet');
    let c = find();
    if (!el || !c) return false;
    const dir = Math.sign(c.vx) || 1;
    const x0 = c.x + dir * 240;
    const fire = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 78, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
    fire('pointerdown', x0, c.y);
    const t0 = performance.now();
    let x = x0;
    while (performance.now() - t0 < 700) {
      await new Promise((r) => setTimeout(r, 8));
      c = find() || c;
      x = x0 - dir * 2600 * ((performance.now() - t0) / 1000);
      fire('pointermove', x, c.y);
      if ((x - c.x) * dir < -160) break;
    }
    fire('pointerup', x, c.y);
    return true;
  });
}

/** Ekran sınırları içinde, HUD düğmelerinden uzak tut. */
const clampX = (x) => Math.max(12, Math.min(1908, x));
const clampY = (y) => Math.max(HUD_SAFE_TOP, Math.min(1066, y));

const COL_TOP = HUD_SAFE_TOP + 5;
const COL_BOTTOM = 1060;

/**
 * Hedef seçimi: dikey (sütun) kaydırma. Parmak `COL_TOP`tan `COL_BOTTOM`a `timing.sweep` sn'de iner ve ürünün yüksekliğine
 * yaklaşık `timing.l0 + f·sweep` sn sonra ulaşır; ürünün o andaki konumu balistik olarak tahmin edilir (iki yineleme).
 * Yatay hızı küçük ve tepe noktasına yakın ürünler önce; bulutların tahmini sütunlarından uzak durulur.
 */
function pickColumns(st, timing, count) {
  const g = st.gravity;
  // Yük altında kare 0,25 sn'yi aşarsa oyun saati duvar saatinden yavaş akar (motorun koruması): süreler `rate` ile ölçeklenir
  const rate = timing.rate ?? 1;
  const at = (o, tw) => {
    const t = tw * rate;
    return [o.x + o.vx * t, o.y + o.vy * t + 0.5 * g * t * t];
  };
  const clouds = st.objects.filter((o) => o.kind === 'cloud');
  const safe = (x, t) => clouds.every((c) => Math.abs(c.x + c.vx * t * rate - x) > c.r + 140);
  const cand = [];
  for (const o of st.objects) {
    if (o.kind !== 'product') continue;
    let t = timing.l0 + timing.sweep * 0.5;
    let [x, y] = at(o, t);
    for (let i = 0; i < 2; i++) {
      const f = Math.max(0, Math.min(1, (y - COL_TOP) / (COL_BOTTOM - COL_TOP)));
      t = timing.l0 + f * timing.sweep;
      [x, y] = at(o, t);
    }
    if (y < 210 || y > 1000 || x < 60 || x > 1860 || !safe(x, t)) continue;
    cand.push({ o, x, y, t, cost: Math.abs(o.vx) + 0.35 * Math.abs(o.vy + g * t * rate) });
  }
  cand.sort((a, b) => a.cost - b.cost);
  const picks = [];
  for (const c of cand) {
    if (picks.length >= count) break;
    if (picks.some((q) => Math.abs(q.x - c.x) < 90)) continue;
    picks.push(c);
  }
  return picks;
}

/** Ölçülen gecikmelerin kayan ortalaması (sn). */
function timingTracker(l0, sweep) {
  const t = { l0, sweep };
  return {
    t,
    sweepDone(sec) { t.sweep = Math.min(3, t.sweep * 0.6 + sec * 0.4); },
    stateAge(sec) { t.l0 = Math.min(1, Math.max(0.05, t.l0 * 0.6 + sec * 0.4)); },
  };
}

async function mouseColumn(page, x) {
  await withTimeout((async () => {
    await page.mouse.move(clampX(x), COL_TOP);
    await page.mouse.down();
    await page.mouse.move(clampX(x), COL_BOTTOM, { steps: 9 });
    await page.mouse.up();
  })(), 60000, 'fare hamlesi');
}

/**
 * Görünür ilk eşleşmeye DOM tıklaması (eylem bekleme yok). Yalnız bellek turlarında gezinme için: yazılımla çizen,
 * yük altındaki başsız tarayıcıda Playwright'ın "kararlı öğe" beklemesi (iki rAF) dakikalarca sürebiliyor.
 */
const domClick = (page, sel) => page.evaluate((s) => {
  const el = [...document.querySelectorAll(s)].find((e) => e.offsetParent !== null && !e.closest('.is-leaving'));
  el?.click();
  return !!el;
}, sel);

/** Hangi ekranda olunursa olunsun oyunu (3-2-1'e kadar) başlatır: skor → Tekrar oyna, INTRO → Oyna, lobi → kart, maskot / isim. */
async function goPlay(page, { dom = false } = {}) {
  const click = (sel) => (dom ? domClick(page, sel) : page.click(sel, { timeout: 60000 }));
  for (let i = 0; i < 8; i++) {
    const scr = await page.evaluate(() => document.body.dataset.screen);
    if (scr === 'arena.play') return;
    if (scr === 'arena.result') await click('[data-act="again"]');
    else if (scr === 'arena.intro') await click('[data-act="play"]');
    else if (scr === 'arena.lobby') await click(`.arena-game-card[data-game="${GAME}"]`);
    else if (scr === 'arena.mascot') await click('[data-mascot="kalp"]');
    else if (scr === 'arena.validating') { /* isim kontrolü kendiliğinden geçer */ }
    else if (scr === 'arena.name') {
      await typeName(page, 'KEMAL');
      await click('.arena-kbd [data-key="go"]');
    } else await page.goto(`${page.url().split('#')[0]}#/arena`, { waitUntil: 'load' });
    await page.waitForFunction((x) => document.body.dataset.screen !== x, scr, { timeout: 60000 }).catch(() => {});
    await sleep(600);
  }
}

/**
 * Bu paylaşılan test makinesinde Chromium'un paylaşılan bellek dosyaları TMPDIR'deki ağ bağlamasında (FUSE) duruyor;
 * bellek baskısında sekme SIGBUS ile çöküyor ("Target crashed", `/dev/shm` 64 MB ile de yetmiyor). Bu bir oyun hatası
 * değil: her bölüm kendi temiz tarayıcısında koşar, çökerse yalnız o bölüm (en fazla 3 kez) yeniden koşulur.
 * Sunucu ve verisi bölümler arasında ortaktır.
 */
const RETRY_RE = /Target crashed|Target page, context or browser has been closed|ortam takılması|zaman aşımı|Timeout \d+ms exceeded/;
const NAMES = ['KEMAL', 'MERT', 'ONUR', 'BURAK'];
/** Geliştirme kolaylığı: `LK_E2E_ONLY=oyun,cik` yalnız seçilen bölümleri koşar (lobi, oyun, cik, bellek, gorsel). */
const ONLY = (process.env.LK_E2E_ONLY || '').split(',').filter(Boolean);
const want = (key) => !ONLY.length || ONLY.includes(key);

async function main() {
  const pw = await loadPlaywright();
  if (!pw || !python) {
    console.log(`Lezzet Kesici e2e atlandı: ${!pw ? 'Playwright yok' : 'Python 3.10+ yok'} (K-23).`);
    return 0;
  }
  const rep = reporter('Lezzet Kesici e2e (KAPI 2)');
  const dir = shotsDir(GAME);
  const srvEnv = serverEnv();
  const server = await startServer(srvEnv.env);
  for (let i = 0; i < 80 && !/Kiosk: http/.test(server.log()); i++) await sleep(250);
  const shared = { server, srvEnv, dir, shots: new Set(), consoleErrors: [], mouseT: timingTracker(0.12, 0.8), touchT: timingTracker(0.12, 0.8) };
  try {
    if (want('lobi')) await runPhase(pw, rep, shared, 'Lobi, önizleme, INTRO', lobbyPhase);
    if (want('oyun')) await runPhase(pw, rep, shared, 'Tam oyun, skor, liderlik', fullGamePhase, { attempts: 4, shots: false });
    if (want('cik')) await runPhase(pw, rep, shared, 'Çık akışı', exitPhase);
    if (want('bellek')) await runPhase(pw, rep, shared, `${CYCLES} kez oyna-çık`, memoryPhase);
    // Oyun içi ekran görüntüleri ayrı bir oyunda (denetimler yukarıda; burada yalnız görüntü)
    if (want('gorsel')) await runPhase(pw, rep, shared, 'Oyun ekran görüntüleri', fullGamePhase, { attempts: 3, optional: true, name: 'KAMERA' });
    const expected = ['01-lobi-canli-onizleme', '02-tanitim', '03-geri-sayim', '04-oyun-bicak-izi', '06-yildiz-yagmuru', '08-sonuc', '09-cikis-diyalogu'];
    const missing = ONLY.length ? [] : expected.filter((n) => !shared.shots.has(n));
    if (missing.length) console.log(`  (alınamayan ekran görüntüleri: ${missing.join(', ')}; Yıldız Yağmuru yalnız kuyruklu yıldız kesilirse olur)`);
  } finally {
    server.stop();
    srvEnv.cleanup();
  }
  const bad = shared.consoleErrors.filter((t) => !/favicon/.test(t));
  rep.check('Konsolda hata yok', bad.length === 0, bad.slice(0, 3).join(' | '));
  return rep.summary(`Ekran görüntüleri (${shared.shots.size}): ${dir}`);
}

/**
 * Bir bölümü temiz tarayıcıda koşar; denetimler bölüm çökmeden biterse rapora yazılır.
 * @param {{ attempts?: number, shots?: boolean, optional?: boolean, name?: string }} [opts] `shots: false` → bölüm ekran
 *   görüntüsü almaz (1920×1080 yakalama en sık çökme anı); `optional` → denetimler rapora yazılmaz, yalnız görüntü üretir.
 */
async function runPhase(pw, rep, shared, title, fn, { attempts = 3, shots = true, optional = false, name = '' } = {}) {
  let last = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const checks = [];
    const local = { check: (n, ok, d = '') => { checks.push([n, ok, d]); return !!ok; } };
    const browser = await launchBrowser(pw, { exposeGc: true });
    const { page, context, errors } = await newKioskPage(browser, { hasTouch: true });
    let crashed = false;
    page.on('crash', () => { crashed = true; });
    const rawShot = shooter(page, shared.dir);
    /** Yazılımla çizen başsız tarayıcıda yakalama ara sıra başarısız olur. Oyun sırasında tek ve kısa deneme (20 sn hareketsizlik kuralı). */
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
      await fn({ ...shared, page, context, rep: local, shot, visual: shots, name: name || NAMES[(attempt - 1) % NAMES.length] });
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
    if (retry) {
      last = retry;
      console.log(`  ↻ ${title}: ${retry} (ortam) — bölüm temiz tarayıcıda yeniden koşuluyor (${attempt}/${attempts})`);
      continue;
    }
    if (!optional) for (const [n, ok, d] of checks) rep.check(n, ok, d);
    shared.consoleErrors.push(...errors);
    return;
  }
  if (optional) console.log(`  (${title}: ${attempts} denemede de tamamlanamadı — ${last})`);
  else rep.check(`${title}: ${attempts} denemede de tamamlanamadı`, false, last);
}

async function lobbyPhase({ page, rep, shot, server, srvEnv }) {
  // ---------- 1. Lobi: kart hazır, canlı önizleme ----------
  await page.goto(`${server.url}#/arena`, { waitUntil: 'load', timeout: 60000 });
  await waitScreen(page, 'arena.lobby', 60000);
  await setPerfMode(page, srvEnv.pin, 'off'); // K-54: başsız tarayıcı kendiliğinden "lite" olur
  await waitScreen(page, 'arena.lobby', 60000);
  await page.waitForSelector(`.arena-game-card[data-game="${GAME}"]`, { timeout: 30000 });
  const cardState = await page.evaluate((id) => document.querySelector(`.arena-game-card[data-game="${id}"]`)?.dataset.state, GAME);
  rep.check("Lobi: Lezzet Kesici kartı hazır ('ready')", cardState === 'ready', String(cardState));
  await page.waitForFunction((id) => window.ArenaBoot?.debug?.attractLive >= 1 && document.querySelector(`.arena-game-card[data-game="${id}"] .arena-attract.is-on canvas`), GAME, { timeout: 30000 }).catch(() => {});
  const preview = await page.evaluate(async (id) => {
    const c = document.querySelector(`.arena-game-card[data-game="${id}"] .arena-attract canvas`);
    if (!c) return { live: window.ArenaBoot?.debug?.attractLive ?? -1, canvas: false };
    const hash = () => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 37) h = (h * 31 + d[i]) >>> 0;
      return h;
    };
    const a = hash();
    let b = a;
    for (let i = 0; i < 20 && b === a; i++) {
      await new Promise((r) => setTimeout(r, 250));
      b = hash();
    }
    return { live: window.ArenaBoot?.debug?.attractLive ?? -1, canvas: true, changed: a !== b, w: c.width, h: c.height };
  }, GAME);
  rep.check('Lobi kartında canlı önizleme çiziyor (hayalet bıçak, attract)', preview.live >= 1 && preview.canvas && preview.changed, JSON.stringify(preview));
  await sleep(1200);
  await shot('01-lobi-canli-onizleme');

  // ---------- 2. Lobi → INTRO: önizleme durur ----------
  await page.click(`.arena-game-card[data-game="${GAME}"]`);
  await waitScreen(page, 'arena.intro', 60000);
  await sleep(600);
  const stopped = await page.evaluate(() => ({ live: window.ArenaBoot?.debug?.attractLive ?? -1, hosts: document.querySelectorAll('.arena-attract').length, canvases: document.querySelectorAll('canvas').length }));
  rep.check('Lobiden çıkınca önizleme tamamen durdu (attractLive 0, tuval yok)', stopped.live === 0 && stopped.hosts === 0, JSON.stringify(stopped));
  const intro = await page.evaluate(() => ({ title: document.querySelector('.arena-intro-title')?.textContent, cards: [...document.querySelectorAll('.arena-howto-card p')].map((p) => p.textContent), copilot: !!document.querySelector('.arena-copilot') }));
  rep.check('INTRO: başlık + spec\'teki 3 "Nasıl oynanır" metni + Copilot chip\'i', intro.title === 'Lezzet Kesici' && intro.cards.length === 3 && /hızlıca kaydır/.test(intro.cards[0]) && /KOMBO/.test(intro.cards[1]) && /Fırtına bulutuna/.test(intro.cards[2]) && intro.copilot, JSON.stringify(intro));
  await sleep(1500);
  await shot('02-tanitim');
}

async function fullGamePhase({ page, context, rep, shot, visual, server, mouseT, touchT, name }) {
  // ---------- 3. Maskot → isim → 3-2-1 → oyun ----------
  await page.goto(`${server.url}#/arena`, { waitUntil: 'load', timeout: 60000 });
  await waitScreen(page, 'arena.lobby', 60000);
  await page.waitForSelector(`.arena-game-card[data-game="${GAME}"]`, { timeout: 30000 });
  await page.click(`.arena-game-card[data-game="${GAME}"]`);
  await waitScreen(page, 'arena.intro', 60000);
  await sleep(800);
  await page.click('[data-act="play"]');
  await waitScreen(page, 'arena.mascot', 60000);
  await sleep(700);
  await page.click('[data-mascot="kalp"]');
  await waitScreen(page, 'arena.name', 60000);
  await sleep(500);
  await typeName(page, name);
  await page.click('.arena-kbd [data-key="go"]');
  await waitScreen(page, 'arena.play', 60000);
  // Geri sayım 3 sn sürer; yazılımla çizen tarayıcıda rAF seyrek olduğundan sabit aralıkla yoklanır
  const pre = await page.waitForFunction(() => {
    const play = document.querySelector('.arena-play');
    const dbg = window.ArenaBoot?.debug?.kesici;
    if (!play || play.dataset.phase !== 'countdown' || !dbg) return null;
    return { phase: play.dataset.phase, state: dbg.state().state, blur: getComputedStyle(play.querySelector('.arena-stage')).filter, canvas: !!play.querySelector('.arena-stage canvas') };
  }, null, { polling: 50, timeout: 20000 }).then((h) => h.jsonValue()).catch(() => ({ phase: 'kaçırıldı' }));
  rep.check('Geri sayımda oyun bağlı ama başlamadı; sahne bulanık bekliyor', pre.phase === 'countdown' && pre.state === 'ready' && /blur/.test(pre.blur) && pre.canvas, JSON.stringify(pre));
  await shot('03-geri-sayim');
  await waitPhase(page, 'playing', 60000);
  const playStart = Date.now();
  const hud = await page.evaluate(() => ({ score: !!document.querySelector('.arena-hud-score'), timer: document.querySelector('.arena-hud-timer b')?.textContent, sub: document.querySelector('.arena-hud-score .arena-hud-sub')?.textContent, canvas: !!document.querySelector('.arena-stage canvas'), touchAction: getComputedStyle(document.querySelector('.arena-stage')).touchAction }));
  rep.check('HUD: süre halkası (60), skor kutusu + "×1 · SERİ 0" chip\'i, tuval; oyun alanında touch-action:none', hud.score && /^(60|59)$/.test(hud.timer || '') && hud.sub === '×1 · SERİ 0' && hud.canvas && hud.touchAction === 'none', JSON.stringify(hud));

  // ---------- 4. Oyun: gerçek kaydırmalar ----------
  const cdp = await context.newCDPSession(page);
  let touchDone = false;
  let touchBest = { ptrs: 0, maxPointers: 0, tries: 0 };
  let touchTries = 0;
  let trailShot = false;
  let rainShot = false;
  let timeUpShot = false;
  let timeUpAt = 0;
  let finalState = null;
  let swipes = 0;
  const mouseCuts = new Set();
  let lastInput = Date.now();
  let maxGap = 0;
  const markInput = () => {
    const now = Date.now();
    maxGap = Math.max(maxGap, now - lastInput);
    lastInput = now;
  };
  let simRate = 1;
  let prevSample = null;
  while (Date.now() - playStart < 300000) {
    const tReq = Date.now();
    const st = await state(page);
    if (!st) break;
    finalState = st;
    for (const c of st.lastCuts) if (c.type === 'mouse' && c.kind === 'product') mouseCuts.add(c.seq);
    if (st.timeUp) {
      if (!timeUpAt) timeUpAt = Date.now();
      if (!timeUpShot) {
        timeUpShot = true;
        await shot('07-sure-bitti', { inGame: true });
      }
      await sleep(200);
      continue;
    }
    if (st.starRain && !rainShot) {
      rainShot = true;
      await shot('06-yildiz-yagmuru', { inGame: true });
    }
    // Oyun saati / duvar saati oranı (yük altında < 1)
    if (prevSample) {
      const dw = (tReq - prevSample.wall) / 1000;
      const ds = st.simTime - prevSample.sim;
      if (dw > 0.05) simRate = Math.max(0.05, Math.min(1.2, simRate * 0.6 + (ds / dw) * 0.4));
    }
    prevSample = { wall: tReq, sim: st.simTime };
    // Durumun yaşı (okuma + yarım kare) ve ilk olayın işlenmesi (bir kare) → hamle gecikmesi
    const frame = 1 / Math.max(1, st.fps || 1);
    const age = (Date.now() - tReq) / 1000 + frame / 2;
    const comet = st.objects.find((o) => o.kind === 'comet' && o.x > 80 && o.x < 1840);
    const wantTouch = !touchDone && st.remainingMs < 42000;
    const cols = wantTouch ? pickColumns(st, { l0: age + frame, sweep: touchT.t.sweep, rate: simRate }, 3) : [];
    if (comet && visual) {
      // Yalnız görüntü bölümü: Yıldız Yağmuru karesi için sayfa içi, kuyruklu yıldızın canlı konumunu izleyen hamle
      await withTimeout(cometStroke(page), 30000, 'kuyruklu yıldız hamlesi (görüntü)');
      markInput();
    } else if (comet) {
      // Kuyruklu yıldıza karşıdan, yolu boyunca yatay hamle
      const dir = Math.sign(comet.vx) || 1;
      const x0 = clampX(comet.x + dir * (Math.abs(comet.vx) * (age + frame) * simRate + 650));
      const y = clampY(comet.y);
      await withTimeout((async () => {
        await page.mouse.move(x0, y);
        await page.mouse.down();
        await page.mouse.move(clampX(x0 - dir * 1100), y, { steps: 9 });
        await page.mouse.up();
      })(), 60000, 'kuyruklu yıldız hamlesi');
      markInput();
    } else if (cols.length === 3) {
      // 3 parmak aynı anda: her parmak kendi ürününün sütununda aşağı iner (CDP dokunma olayları)
      const before = st.lastCuts.length ? st.lastCuts[st.lastCuts.length - 1].seq : 0;
      const pts = (k) => cols.map((c, i) => ({ x: clampX(c.x), y: COL_TOP + (k * (COL_BOTTOM - COL_TOP)) / 9, id: i + 1, radiusX: 6, radiusY: 6, force: 1 }));
      const t1 = Date.now();
      await withTimeout((async () => {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(0) });
        for (let k = 1; k <= 9; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(k) });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      })(), 60000, '3 parmak dokunma');
      touchT.sweepDone((Date.now() - t1) / 1000);
      markInput();
      touchTries++;
      await sleep(250);
      const after = await state(page);
      if (after) {
        const cuts = after.lastCuts.filter((c) => c.seq > before);
        const ptrs = new Set(cuts.filter((c) => c.type === 'touch' && c.kind === 'product').map((c) => c.ptr)).size;
        touchBest = { ptrs: Math.max(ptrs, touchBest.ptrs), maxPointers: Math.max(after.maxPointers, touchBest.maxPointers), tries: touchTries };
        if (ptrs >= 3) {
          touchDone = true;
          await shot('05-uc-parmak', { inGame: true });
        }
        if (after.remainingMs < 4000) touchDone = true;
      }
    } else if (!wantTouch || Date.now() - lastInput > 4000) {
      let [p] = pickColumns(st, { l0: age + frame, sweep: mouseT.t.sweep, rate: simRate }, 1);
      // Uzun süre hedef yoksa (yük altında) 20 sn hareketsizlik kuralına takılmamak için buluttan uzak bir sütun
      if (!p && Date.now() - lastInput > 6000) {
        const clouds = st.objects.filter((o) => o.kind === 'cloud');
        const x = [960, 400, 1500, 700, 1250].find((cx) => clouds.every((c) => Math.abs(c.x - cx) > 260)) ?? 960;
        p = { x, y: 600, keepAlive: true };
      }
      if (p) {
        if (visual && !trailShot && !p.keepAlive && st.remainingMs < 50000) {
          // Bıçak izi kareye girsin diye: sayfa içi sık noktalı hamle sürerken görüntü alınır
          trailShot = true;
          const stroke = inPageStroke(page, clampX(p.x - 760), clampY(p.y + 60), clampX(p.x + 760), clampY(p.y - 40), 1100);
          await sleep(420);
          await shot('04-oyun-bicak-izi', { inGame: true });
          await withTimeout(stroke, 30000, 'iz hamlesi');
        } else {
          const t1 = Date.now();
          await mouseColumn(page, p.x);
          mouseT.sweepDone((Date.now() - t1) / 1000);
        }
        markInput();
        swipes++;
      } else {
        await sleep(100);
      }
    } else {
      await sleep(60);
    }
  }
  const gap = Math.max(maxGap, Date.now() - lastInput);
  if (!timeUpAt && (finalState?.remainingMs ?? 0) > 0 && gap > 15000) {
    // 20 sn hareketsizlik kuralı: test sürücüsü (yazılımla çizen, yük altındaki tarayıcı) uzun süre girdi gönderemedi
    throw new Error(`ortam takılması: oyun ${((finalState?.remainingMs ?? 0) / 1000).toFixed(1)} sn kala hareketsizlikten bitti; sürücü ${(gap / 1000).toFixed(1)} sn girdi gönderemedi`);
  }
  rep.check('3 parmakla aynı anda: 3 eşzamanlı dokunma izlendi ve 3 ayrı parmak ürün kesti', touchBest.maxPointers >= 3 && touchBest.ptrs >= 3, JSON.stringify(touchBest));
  await waitScreen(page, 'arena.result', 60000);
  const endedAfter = (Date.now() - playStart) / 1000;
  const st = finalState?.stats || {};
  const expectedSec = 60 - 5 * (st.cloudsHit || 0);
  const timeUpSec = timeUpAt ? (timeUpAt - playStart) / 1000 : -1;
  rep.check(`Oyun kendiliğinden bitti: süre doldu ("SÜRE BİTTİ!"), ≈ ${expectedSec} sn oyun`, timeUpAt > 0 && finalState?.remainingMs === 0 && timeUpSec >= expectedSec - 3, `oyun saati ${(finalState?.simTime ?? 0).toFixed(1)} sn (60 + 1,2 bant); duvar saatiyle süre bitti ${timeUpSec.toFixed(1)} sn, skor ekranı ${endedAfter.toFixed(1)} sn (yük altında kare > 0,25 sn olunca oyun saati yavaşlar); ${swipes} fare hamlesi, kesilen ${st.sliced}, bulut ${st.cloudsHit}`);
  rep.check('Gerçek fare kaydırmaları (page.mouse) ürün kesti', (finalState?.score || 0) > 0 && mouseCuts.size > 0, `skor ${finalState?.score}, fareyle kesilen ≥ ${mouseCuts.size} ürün`);
  console.log(`  ölçüm (başsız, yazılımla çizim — temsil edici değil, K-54): ${finalState?.fps} FPS, oyunun kare başına çizim + HUD işi ${finalState?.renderMs} ms (60 FPS bütçesi 16,7 ms), DPR ${finalState?.dpr}, otomatik düşürme ${finalState?.degraded ? 'devrede' : 'yok'}`);
  // ---------- 5. Skor ekranı + liderlik tablosu ----------
  await sleep(2600); // count-up
  await shot('08-sonuc');
  const result = await page.evaluate(() => ({
    score: document.querySelector('.arena-score-big [data-score]')?.textContent?.replace(/\D/g, ''),
    unit: document.querySelector('.arena-score-big span')?.textContent,
    stats: [...document.querySelectorAll('.arena-stats li')].map((li) => ({ v: li.querySelector('b')?.textContent?.replace(/\D/g, ''), l: li.querySelector('small')?.textContent })),
    failed: !!document.querySelector('.arena-result-note.is-error'),
  }));
  const finalScore = finalState?.score ?? -1;
  rep.check('Skor ekranı: oyunun skoru + "puan"', Number(result.score) === finalScore && result.unit === 'puan' && !result.failed, JSON.stringify({ ...result, finalScore }));
  const labels = result.stats.map((s) => s.l);
  const values = result.stats.map((s) => Number(s.v));
  rep.check('Skor ekranı: 3 istatistik (Kesilen lezzet, En büyük kombo, En uzun seri) doğru değerlerle', JSON.stringify(labels) === JSON.stringify(['Kesilen lezzet', 'En büyük kombo', 'En uzun seri']) && values[0] === st.sliced && values[1] === st.maxCombo && values[2] === st.longestStreak, JSON.stringify({ labels, values, st }));
  const lb = await api(page, `leaderboard/${GAME}?scope=today&limit=10`);
  const mine = (lb.body?.entries || []).find((e) => e.name === name);
  rep.check('Aynı skor liderlik tablosunda (GET /api/arena/leaderboard/lezzet-kesici?scope=today)', lb.status === 200 && mine?.score === finalScore && mine?.tieBreaker === st.longestStreak, JSON.stringify({ status: lb.status, mine }));
}

async function exitPhase({ page, rep, shot, server, srvEnv, mouseT }) {
  // ---------- 6. "Çık" → onay → skor kaydedilmez ----------
  await page.goto(`${server.url}#/arena`, { waitUntil: 'load', timeout: 60000 });
  await waitScreen(page, 'arena.lobby', 60000);
  await page.waitForSelector(`.arena-game-card[data-game="${GAME}"]`, { timeout: 30000 });
  const countRuns = (r) => (r.body?.entries || []).filter((e) => e.gameId === GAME).length;
  const runsBefore = countRuns(await adminPost(page, srvEnv.pin, 'recent', { limit: 50 }));
  await goPlay(page);
  await waitScreen(page, 'arena.play', 60000);
  await waitPhase(page, 'playing', 60000);
  await sleep(800);
  for (let i = 0; i < 3; i++) {
    const s2 = await state(page);
    const [p] = s2 ? pickColumns(s2, { l0: 0.3, sweep: mouseT.t.sweep, rate: 0.5 }, 1) : [];
    if (p) await mouseColumn(page, p.x);
    await sleep(300);
  }
  const scoreBeforeExit = (await state(page))?.score ?? 0;
  await page.click('[data-act="exit"]');
  await page.waitForSelector('#modal-root [data-mi="1"]', { timeout: 15000 });
  await sleep(500);
  const paused = await state(page);
  await shot('09-cikis-diyalogu');
  await sleep(1200);
  const pausedLater = await state(page);
  rep.check('"Çık" diyaloğu oyunu dondurur (süre akmaz)', paused?.paused && pausedLater?.paused && paused.remainingMs === pausedLater.remainingMs, JSON.stringify({ a: paused?.remainingMs, b: pausedLater?.remainingMs }));
  await page.click('#modal-root [data-mi="1"]');
  await waitScreen(page, 'arena.intro', 60000);
  await sleep(1500);
  const runsAfter = countRuns(await adminPost(page, srvEnv.pin, 'recent', { limit: 50 }));
  const gone = await page.evaluate(() => ({ dbg: !!window.ArenaBoot?.debug?.kesici, canvases: document.querySelectorAll('.arena-stage canvas').length }));
  rep.check('"Çık" → onay: skor kaydedilmedi, oyun tamamen kapandı', runsAfter === runsBefore && !gone.dbg && gone.canvases === 0, JSON.stringify({ runsBefore, runsAfter, scoreBeforeExit, ...gone }));
}

async function memoryPhase({ page, rep, server, mouseT }) {
  // ---------- 7. 20 kez oyna-çık: bellek ----------
  const heap = async () => page.evaluate(async () => {
    for (let i = 0; i < 4; i++) {
      window.gc?.();
      await new Promise((r) => setTimeout(r, 150));
    }
    return { used: performance.memory?.usedJSHeapSize ?? -1, nodes: document.getElementsByTagName('*').length, canvases: document.querySelectorAll('canvas').length };
  });
  async function cycle() {
    await goPlay(page, { dom: true });
    await waitScreen(page, 'arena.play', 60000);
    await waitPhase(page, 'playing', 60000);
    const s3 = await state(page);
    const [p] = s3 ? pickColumns(s3, { l0: 0.3, sweep: mouseT.t.sweep, rate: 0.5 }, 1) : [];
    await mouseColumn(page, p ? p.x : 960);
    await domClick(page, '[data-act="exit"]');
    await page.waitForSelector('#modal-root [data-mi="1"]', { timeout: 60000 });
    await domClick(page, '#modal-root [data-mi="1"]');
    await waitScreen(page, 'arena.intro', 60000);
  }
  await page.goto(`${server.url}#/arena`, { waitUntil: 'load', timeout: 60000 });
  await waitScreen(page, 'arena.lobby', 60000);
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
  rep.check(`${CYCLES} kez oyna-çık: JS yığını büyümüyor (< 1,5 MB), DOM düğümü ve tuval artmıyor`, m0.used > 0 && growth < 1.5 * 1048576 && m1.nodes <= m0.nodes + 20 && m1.canvases <= m0.canvases,
    `yığın ${mb(m0.used)} MB → ${CYCLES / 2}. turda ${mb(mid?.used ?? -1)} MB → ${CYCLES}. turda ${mb(m1.used)} MB (fark ${mb(growth)} MB), DOM ${m0.nodes} → ${m1.nodes}, tuval ${m0.canvases} → ${m1.canvases}, ${((Date.now() - t20) / 1000).toFixed(0)} sn`);
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
