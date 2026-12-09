#!/usr/bin/env node
/**
 * Faz 3 kabul — ekran kontrolleri (06 §H ve §I-5), gerçek oyun gerektirmeyen platform ekranları:
 *  H1 oyun alanında pinch / çift dokunma zoom'u, metin seçimi, uzun basma menüsü yok (dokunmatik + mobil emülasyon)
 *  H2 her Arena ekranında etkileşimli hedefler ≥ 64 px: kutu + isabet testiyle etkin alan (1920×1080; 1366×768 bilgi)
 *  H3 1366×768, 1920×1080, 3840×2160'ta taşma yok (ekran görüntüleri)
 *  H4 WCAG AA metin kontrastı (en iyi çaba: hesaplanan metin rengi + görüntüde metni çevreleyen arka plan halkası, PIL)
 *  I5 Türkçe: Arena kodunda yerel ayarsız büyük/küçük harf yok; CSS büyük harfte tr-TR kuralı; ASCII'leşmiş Türkçe kelime yok
 * Gerçek `local_server.py`; test oyunu (`?arena-dev=1`). Her boyutta tur üç parçada (lobi → isim; doğrulama → skor;
 * TV → yönetim), her parça taze tarayıcıda ve ayrı yeniden denemeyle. Ölçüm anında sahte saat (page.clock) ve CSS
 * animasyonları durdurulur (oyun sırasında saat durdurulmaz: sunucu süreyi gerçek saatle denetler).
 *   PLAYWRIGHT_MODULE=…  PLAYWRIGHT_CHROMIUM=…  ARENA_E2E_SHOTS=<klasör>  node arena/tests/e2e/kabul-ekran.e2e.mjs
 *   ARENA_QA_SIZES=3840x2160 (yalnız seçilen boyutlar) · ARENA_QA_TOUR_ONLY=1 (yalnız turlar; H1 / I5 / H2 / H4 atlanır)
 */
import fs from 'node:fs';
import path from 'node:path';
import { reporter, loadPlaywright, python, serverEnv, startServer, sleep, shotsDir, ROOT } from './harness.mjs';
import { launchQaBrowser, contrastSummary, collectTextItems, collectTargets, collectOverflow, hasPil, ensureDir, safeShot, settled, withTimeout, arenaRoute, lobbyViaHub, effectiveTouch, casingIssues, spellingScan } from './qa-helpers.mjs';
import { T as TXT } from '../../core/text.js';

const rep = reporter('Kabul — ekranlar (06 §H, §I-5)');
const VECTORS = JSON.parse(fs.readFileSync(path.join(ROOT, 'arena/moderation/test-vectors.json'), 'utf8'));
// 3840×2160 CSS düzeni deviceScaleFactor 0,25 ile çizilir (görüntü 960×540 piksel; büyük bit eşlemi bu makinede sekmeyi
// çökertiyordu). Taşma denetimi CSS geometrisiyle yapılır, ölçekten bağımsızdır.
// ARENA_QA_SIZES=3840x2160 → yalnız seçilen boyutlar (yeniden koşu); ARENA_QA_TOUR_ONLY=1 → yalnız ekran turları (H1 / I5 atlanır).
const SIZES = [{ width: 1920, height: 1080, full: true }, { width: 1366, height: 768 }, { width: 3840, height: 2160, dsf: 0.25 }]
  .filter((z) => !process.env.ARENA_QA_SIZES || process.env.ARENA_QA_SIZES.split(',').includes(`${z.width}x${z.height}`));
const TOUR_ONLY = !!process.env.ARENA_QA_TOUR_ONLY;
const cleanups = [];
const onExit = () => { for (const c of cleanups.splice(0)) { try { c(); } catch { /* yok */ } } };
process.on('SIGINT', () => { onExit(); process.exit(130); });
process.on('SIGTERM', () => { onExit(); process.exit(143); });
process.on('unhandledRejection', (e) => { console.log(`  ! işlenmemiş ret: ${String(e?.message || e).split('\n')[0].slice(0, 160)}`); });

async function waitScreen(page, id, timeout = 40000) {
  try {
    await page.waitForFunction((sc) => {
      if (document.body.dataset.screen !== sc) return false;
      const el = document.querySelector(`.screen[data-screen="${sc}"]:not(.is-leaving)`);
      return !!el && el.children.length > 0 && !el.querySelector(':scope > .arena-loading');
    }, id, { timeout });
  } catch (e) {
    const st = await page.evaluate(() => `${document.body.dataset.screen}/${document.querySelector('.arena-play')?.dataset.phase || '-'}`).catch(() => '?');
    throw new Error(`ekran gelmedi: ${id} · şu an ${st}`);
  }
}

const visibleText = () => document.body.innerText;

const state = { results: {}, texts: [], casing: [], shots: null, timing: {} };

async function analyse(page, name, size, { full, freeze = true }) {
  const tag = `${size.width}x${size.height}`;
  const dir = ensureDir(path.join(state.shots, tag));
  const t0 = Date.now();
  await settled(page, 5000);
  await sleep(250);
  const work = async () => {
    // CSS / WAAPI hareketi (ör. "Biliyor muydun?" kayan bandı) ölçüm boyunca durdurulur: kutular görüntüyle hizalı kalsın.
    await page.evaluate(() => { window.__qaPaused = document.getAnimations().filter((a) => a.playState === 'running'); for (const a of window.__qaPaused) a.pause(); });
    try {
      const items = full ? await page.evaluate(collectTextItems) : null;
      const file = path.join(dir, `${name}.png`);
      await safeShot(page, file);
      const overflow = await page.evaluate(collectOverflow, '.screen.is-in, .screen:not(.is-leaving)');
      const modalOverflow = await page.evaluate(collectOverflow, '#modal-root.is-open .modal').catch(() => []);
      const targets = await page.evaluate(collectTargets);
      const r = { overflow: [...overflow, ...modalOverflow], targets };
      if (full) {
        r.contrast = contrastSummary(items, file, size.dsf || 1);
        state.casing.push(...(await page.evaluate(casingIssues)).map((c) => ({ ...c, screen: name })));
        state.texts.push(await page.evaluate(visibleText));
      }
      (state.results[tag] ||= {})[name] = r;
    } finally {
      await page.evaluate(() => { for (const a of window.__qaPaused || []) { try { a.play(); } catch { /* bitti */ } } window.__qaPaused = null; }).catch(() => {});
    }
  };
  // Sahte saat de durdurulur (zamanlayıcılar, rAF); oyun sırasında durdurulmaz (sunucu süreyi gerçek saatle denetler).
  if (freeze) await frozen(page, work); else await work();
  state.timing[`${tag}/${name}`] = Date.now() - t0;
}

/** Sahte saati dondurup ekranı inceler (doğrulama, 3-2-1 gibi kısa ekranlar), sonra sürdürür. */
async function frozen(page, fn) {
  // pauseAt geçmişe gidemez: sayfa saati okunduktan sonra ilerlemiş olabilir (yüklü makine) → payı büyüterek yeniden dene.
  for (let i = 0; ; i++) {
    const now = await page.evaluate(() => Date.now());
    try { await page.clock.pauseAt(now + 80 + i * 250); break; } catch (e) { if (i >= 3 || !/past/i.test(e.message)) throw e; }
  }
  try { await fn(); } finally { await page.clock.resume(); }
}

/**
 * Ekran turu üç bağımsız parçada (her biri taze tarayıcıda, ayrı yeniden denemeyle; bu makinede uzun ömürlü sekme
 * SIGBUS ile çökebiliyor): 1) lobi → liderlik → INTRO → maskot → isim, 2) INTRO → … → doğrulama → 3-2-1 → oyun →
 * Çık diyaloğu → skor, 3) TV → yönetim PIN → yönetim paneli.
 */
async function tour(browser, server, pin, size, part) {
  const { full } = size;
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.dsf || 1, locale: 'tr-TR', timezoneId: 'Europe/Istanbul', colorScheme: 'dark' });
  await context.route('**/arena/arena.config.json*', async (route) => {
    try {
      const res = await route.fetch();
      const j = await res.json();
      j.arena.games._test.settings = { durationMs: 40000 };
      await route.fulfill({ response: res, json: j });
    } catch { await route.continue().catch(() => {}); }
  });
  await context.clock.install();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const A = (name, o = {}) => analyse(page, name, size, { full, ...o });
  // Sekme çökerse bekleyen adımlar her zaman reddedilmiyor: parça hemen yeniden denensin.
  const crashed = new Promise((_, reject) => { page.on('crash', () => reject(new Error('Target crashed (sayfa)'))); });
  crashed.catch(() => {});
  const run = async () => {
    if (part === 1) {
      await page.goto(`${server.url}?arena-dev=1`, { waitUntil: 'load', timeout: 60000 });
      await lobbyViaHub(page);
      await waitScreen(page, 'arena.lobby', 60000);
      await sleep(1800);
      await A('01-lobi');
      await page.click('[data-act="leaders"]');
      await waitScreen(page, 'arena.leaders');
      await sleep(1500);
      await A('02-liderlik');
      await page.click('[data-act="back"]');
      await waitScreen(page, 'arena.lobby');
      await sleep(700);
      await page.click('.arena-game-card[data-game="_test"]');
      await waitScreen(page, 'arena.intro');
      await sleep(1500);
      await A('03-intro');
      await page.click('.screen.is-in [data-act="play"]');
      await waitScreen(page, 'arena.mascot');
      await sleep(1200);
      await A('04-maskot');
      await page.click('.screen.is-in [data-mascot="tac"]');
      await waitScreen(page, 'arena.name');
      await sleep(1000);
      if (full) {
        const bad = VECTORS.check.find((v) => v.expect === 'blocked' && /^[A-ZÇĞİÖŞÜ0-9]+$/.test(v.input));
        for (const ch of bad.input) await page.click(`.arena-kbd [data-key="${ch}"]`);
        await page.click('.arena-kbd [data-key="go"]');
        await page.waitForFunction(() => document.body.dataset.screen === 'arena.name' && document.querySelector('.screen.is-in .arena-name-msg.is-error')?.textContent, null, { timeout: 20000 });
        await sleep(900);
        await A('05b-isim-red');
        await page.click('[data-act="kvkk"]');
        await page.waitForSelector('#modal-root.is-open .kvkk-text .arena-kvkk', { timeout: 5000 });
        await sleep(700);
        await A('05c-aydinlatma-metni');
        await page.click('#modal-root [data-mi="0"]');
        await sleep(600);
        for (let i = 0; i < 14; i++) await page.click('.arena-kbd [data-key="back"]');
      }
      for (const ch of 'GOFRET USTASI') await page.click(`.arena-kbd [data-key="${ch}"]`);
      await sleep(300);
      await A('05-isim');
    } else if (part === 2) {
      await page.goto(`${server.url}?arena-dev=1#/arena/_test`, { waitUntil: 'load', timeout: 60000 });
      if ((await arenaRoute(page, '#/arena/_test')).late) state.arenaLate = (state.arenaLate || 0) + 1;
      await waitScreen(page, 'arena.intro', 60000);
      await sleep(600);
      await page.click('.screen.is-in [data-act="play"]');
      await waitScreen(page, 'arena.mascot');
      await page.click('.screen.is-in [data-mascot="tac"]');
      await waitScreen(page, 'arena.name');
      await sleep(500);
      for (const ch of 'GOFRET USTASI') await page.click(`.arena-kbd [data-key="${ch}"]`);
      // Doğrulama: yanıt geciktirilir (ekran incelenirken sahte saat de durur)
      await page.route('**/api/arena/moderate-name', async (route) => { await sleep(full ? 4000 : 1500); await route.continue().catch(() => {}); });
      await page.click('.arena-kbd [data-key="go"]');
      await waitScreen(page, 'arena.validating');
      await sleep(500);
      if (full) await A('06-dogrulama');
      await waitScreen(page, 'arena.play', 30000);
      await page.waitForFunction(() => document.querySelector('.arena-play')?.dataset.phase === 'countdown', null, { timeout: 20000 });
      if (full) await A('07-geri-sayim');
      await page.waitForFunction(() => document.querySelector('.arena-play')?.dataset.phase === 'playing', null, { timeout: 20000 });
      for (let i = 0; i < 5; i++) { await page.mouse.click(size.width / 2, size.height / 2); await sleep(80); }
      await A('08-oyun', { freeze: false }); // sunucunun süre denetimi gerçek zamanlı: oyun sırasında saat dondurulmaz
      if (full) {
        await page.click('[data-act="exit"]');
        await page.waitForSelector('#modal-root.is-open .modal', { timeout: 5000 });
        await sleep(500);
        await A('09-cik-diyalogu', { freeze: false });
        await page.click('#modal-root [data-mi="0"]');
        await sleep(500);
      }
      await page.waitForFunction(() => document.body.dataset.screen === 'arena.result', null, { timeout: 60000 }); // 20 sn girişsizlikle biter
      await waitScreen(page, 'arena.result');
      await sleep(2500);
      await A('10-skor');
    } else {
      await page.goto(`${server.url}?arena-dev=1#/arena/tv`, { waitUntil: 'load', timeout: 60000 });
      if ((await arenaRoute(page, '#/arena/tv')).late) state.arenaLate = (state.arenaLate || 0) + 1;
      await page.waitForFunction(() => document.body.dataset.screen === 'arena.tv' && document.querySelector('.arena-tv-rows .arena-row'), null, { timeout: 40000 });
      await sleep(1500);
      await A('11-tv');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 10000 });
      await page.evaluate(() => App.go('arena.admin'));
      await waitScreen(page, 'arena.admin');
      await sleep(900);
      await A('12-yonetim-pin');
      for (const d of pin) await page.click(`.arena-pad [data-key="${d}"]`);
      await page.click('.arena-pad [data-key="go"]');
      await page.waitForSelector('.arena-admin', { timeout: 15000 });
      await sleep(1500);
      await A('13-yonetim-paneli');
      await page.locator('.arena-admin-recent').scrollIntoViewIfNeeded();
      await sleep(500);
      await A('13b-yonetim-paneli-asagi');
    }
  };
  try {
    await Promise.race([run(), crashed]);
  } finally {
    await context.close().catch(() => {});
  }
  return errors;
}

/** H1: oyun alanı + Arena ekranları (dokunmatik ve mobil emülasyon; CDP jestleri). */
async function touchChecks(browser, server) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, locale: 'tr-TR' });
  await context.route('**/arena/arena.config.json*', async (route) => { try { const res = await route.fetch(); const j = await res.json(); j.arena.games._test.settings = { durationMs: 30000 }; await route.fulfill({ response: res, json: j }); } catch { await route.continue().catch(() => {}); } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const scale = () => page.evaluate(() => window.visualViewport?.scale ?? 1);
  const resetZoom = async () => { await cdp.send('Emulation.resetPageScaleFactor').catch(() => {}); await sleep(300); };
  const pinch = async (x, y) => { await cdp.send('Input.synthesizePinchGesture', { x, y, scaleFactor: 2.2, relativeSpeed: 800, gestureSourceType: 'touch' }).catch((e) => e.message); await sleep(700); return scale(); };
  const dbl = async (x, y) => { await cdp.send('Input.synthesizeTapGesture', { x, y, tapCount: 2, gestureSourceType: 'touch' }).catch(() => {}); await sleep(900); return scale(); };
  const out = {};
  try {
    await page.goto(`${server.url}?arena-dev=1`, { waitUntil: 'load', timeout: 60000 });
    await lobbyViaHub(page);
    await waitScreen(page, 'arena.lobby', 60000);
    await sleep(1500);
    out.lobbyPinch = await pinch(960, 300);
    await resetZoom();
    out.lobbyDouble = await dbl(960, 200);
    await resetZoom();
    // Metin seçimi: başlık üzerinde sürükleme
    const h = await page.locator('.screen.is-in h2').boundingBox();
    await page.mouse.move(h.x + 4, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width - 4, h.y + h.height / 2, { steps: 8 });
    await page.mouse.up();
    out.lobbySelection = await page.evaluate(() => String(getSelection()));
    out.lobbyStyle = await page.evaluate(() => { const cs = getComputedStyle(document.body); return { touchAction: cs.touchAction, userSelect: cs.userSelect, callout: cs.webkitTouchCallout }; });
    await page.click('.arena-game-card[data-game="_test"]');
    await waitScreen(page, 'arena.intro');
    await page.click('.screen.is-in [data-act="play"]');
    await waitScreen(page, 'arena.mascot');
    await page.click('.screen.is-in [data-mascot="gunes"]');
    await waitScreen(page, 'arena.name');
    for (const ch of 'KEMAL') await page.click(`.arena-kbd [data-key="${ch}"]`);
    // Klavye tuşunda uzun basma menüsü yok
    out.keyMenu = await page.evaluate(() => { const k = document.querySelector('.arena-kbd [data-key="K"]'); const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); k.dispatchEvent(e); return e.defaultPrevented; });
    await page.click('.arena-kbd [data-key="go"]');
    await waitScreen(page, 'arena.play', 30000);
    await page.waitForFunction(() => document.querySelector('.arena-play')?.dataset.phase === 'playing', null, { timeout: 25000 });
    out.playStyle = await page.evaluate(() => { const cs = getComputedStyle(document.querySelector('.arena-play')); return { touchAction: cs.touchAction, userSelect: cs.userSelect, callout: cs.webkitTouchCallout }; });
    out.playMenu = await page.evaluate(() => { const st = document.querySelector('.arena-stage'); const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); st.dispatchEvent(e); return e.defaultPrevented; });
    // Uzun basma (dokunmatik): CDP ile 1,1 sn basılı tut; tarayıcı bağlam menüsü olayı gelirse engellenmiş olmalı
    await page.evaluate(() => { window.__qaCtx = []; window.addEventListener('contextmenu', (e) => window.__qaCtx.push(e.defaultPrevented)); });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 700, y: 700 }] });
    await sleep(1100);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(300);
    out.longPress = await page.evaluate(() => window.__qaCtx);
    out.playPinch = await pinch(960, 600);
    await resetZoom();
    out.playDouble = await dbl(960, 600);
    out.playSelection = await page.evaluate(() => String(getSelection()));
  } finally {
    await context.close().catch(() => {});
  }
  return out;
}

/** I5: kod taraması (yerel ayarsız büyük/küçük harf), iframe dili, ASCII'leşmiş Türkçe kelimeler. */
function codeScan() {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!/^(vendor|tests|__pycache__)$/.test(e.name)) walk(p); } else if (/\.(m?js)$/.test(e.name)) files.push(p); } };
  walk(path.join(ROOT, 'arena'));
  // Platform (oyun klasörleri hariç, test oyunu dahil) ve üç oyunun klasörleri ayrı raporlanır.
  const isGame = (f) => /arena[\\/]games[\\/](?!_test[\\/])[^\\/]+[\\/]/.test(f);
  const hits = [], gameHits = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/\.to(Upper|Lower)Case\(|\.toLocale(Upper|Lower)Case\(\s*\)|\.toLocale(Upper|Lower)Case\(\s*['"](?!tr)/.test(line)) (isGame(f) ? gameHits : hits).push(`${path.relative(ROOT, f)}:${i + 1}`);
    });
  }
  return { files: files.filter((f) => !isGame(f)).length, gameFiles: files.filter(isGame).length, hits, gameHits };
}

async function main() {
  const pw = await loadPlaywright();
  if (!pw || !python || !hasPil()) { console.log(`Kabul ekran e2e atlandı: ${!pw ? 'Playwright yok' : !python ? 'Python 3.10+ yok' : 'PIL yok'} (K-23).`); return 0; }
  state.shots = shotsDir('kabul-ekran');
  const t0 = Date.now();
  const env = serverEnv({});
  const server = await startServer(env.env);
  cleanups.push(() => { server.stop(); env.cleanup(); });
  // Yavaş dosya sisteminde ilk Arena açılışı için modülleri önceden oku (önbellek ısıtma).
  const files = ['', 'index.html', 'kiosk-engine.js', 'copilot/index.html', 'copilot/app.js'];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) { const r = `${d}/${e.name}`; if (e.isDirectory()) { if (!/^(vendor|tests|server|__pycache__)$/.test(e.name)) walk(r); } else if (/\.(m?js|json|css)$/.test(e.name)) files.push(r); } };
  walk('arena');
  await Promise.all(files.map(async (f) => { try { await (await fetch(new URL(f, server.url))).arrayBuffer(); } catch { /* yok say */ } }));
  const FAKE = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
  let { browser, note } = await launchQaBrowser(pw, { args: FAKE });
  cleanups.push(() => browser.close().catch(() => {}));
  if (note) console.log(`Not: ${note}`);
  console.log(`Görüntüler: ${state.shots}`);
  try {
    // Tablolarda örnek kayıt olsun. Arena performans modu varsayılanda ("auto"): bu başsız ortamda lobi önizlemeleri
    // statik kalır (K-52, K-54) — canlı önizleme çizimi bu makinede sekmeyi çökertiyor; F4 kabul.e2e.mjs'te ayrıca denenir.
    // Kayıtlar sayfasız, doğrudan API ile (Node fetch): kurulum tarayıcı çökmesinden etkilenmez.
    for (const [i, n] of ['ÇAĞLA', 'İLKER', 'ŞÜKRÜ ÖZ'].entries()) {
      await (async ([name, score, i2]) => {
        // Sunucu POST'ta aynı köken (Origin) ister.
        const post = (p, b) => fetch(new URL(`api/arena/${p}`, server.url), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: new URL(server.url).origin }, body: JSON.stringify(b) }).then((r) => r.json());
        const m = await post('moderate-name', { name });
        const s = await post('runs/start', { gameId: '_test', playerId: crypto.randomUUID(), name: m.name, mascotId: ['roket', 'kalp', 'katman'][i2], nameToken: m.nameToken });
        await new Promise((r) => setTimeout(r, 1150));
        return post('runs/finish', { runId: s.runId, score, tieBreaker: 1, durationMs: 1100, stats: {} });
      })([n, 50 - i * 7, i]);
    }

    const allErrors = [];
    // Çökme sonrası isConnected() bir süre true kalabiliyor: bağlam açılamıyorsa tarayıcıyı yeniden başlat.
    const ensure = async (force = false) => { try { if (force) throw new Error('taze'); const c = await browser.newContext(); await c.close(); } catch { await browser.close().catch(() => {}); browser = (await launchQaBrowser(pw, { args: FAKE })).browser; } };
    const SCREENS = { 1: ['01-lobi', '02-liderlik', '03-intro', '04-maskot', '05b-isim-red', '05c-aydinlatma-metni', '05-isim'], 2: ['06-dogrulama', '07-geri-sayim', '08-oyun', '09-cik-diyalogu', '10-skor'], 3: ['11-tv', '12-yonetim-pin', '13-yonetim-paneli', '13b-yonetim-paneli-asagi'] };
    for (const size of SIZES) {
      const ts = Date.now();
      const tag = `${size.width}x${size.height}`;
      for (const part of [1, 2, 3]) {
        for (let attempt = 1; attempt <= 3; attempt++) {
          await ensure(true); // her parça taze tarayıcıda (paylaşılan bellek TMPDIR'de; uzun ömürde SIGBUS riski)
          try { allErrors.push(...(await withTimeout(tour(browser, server, env.pin, size, part), 6 * 60000, `tur ${tag} / parça ${part}`))); break; } catch (e) {
            const crashed = /closed|crashed|Unable to capture/i.test(e.message);
            for (const n of SCREENS[part]) if (state.results[tag]) delete state.results[tag][n];
            if (attempt < 3 && crashed) { console.log(`  ! tur ${size.width}×${size.height} / parça ${part}: sekme çöktü / görüntü alınamadı; yeniden deneniyor`); state.crashes = (state.crashes || 0) + 1; continue; }
            rep.check(`Tur ${size.width}×${size.height} / parça ${part}: beklenmeyen hata`, false, (e.stack || e.message).split('\n').slice(0, 2).join(' | '));
            break;
          }
        }
      }
      console.log(`  · tur ${size.width}×${size.height}: ${((Date.now() - ts) / 1000).toFixed(0)} sn`);
    }
    const full = state.results['1920x1080'] || {};
    // H2 — dokunma hedefleri: kutu ≥ 64 px VE isabet testiyle etkin alan ≥ 64 px (komşu öğe örtmüyor; K-80 satır içi bağlantılar)
    const small = [], kiosk = [], covered = [];
    let tested = 0, notNow = 0;
    for (const [screen, r] of Object.entries(full)) for (const t of r.targets) {
      const e = effectiveTouch(t);
      if (t.owner === 'arena') { if (e.touchable) tested++; else notNow++; }
      if (Math.min(t.w, t.h) < 63.5) (t.owner === 'arena' ? small : kiosk).push({ screen, ...t });
      else if (t.owner === 'arena' && e.touchable && e.size < 63.5) covered.push({ screen, ...t, eff: e.size });
    }
    const uniq = (arr) => [...new Map(arr.map((t) => [`${t.cls}|${t.label}`, t])).values()];
    const smallU = uniq(small), kioskU = uniq(kiosk), coveredU = uniq(covered);
    state.targetsTested = { tested, notNow };
    if (!TOUR_ONLY) rep.check(`H2 1920×1080: Arena ekranlarındaki tüm dokunma hedefleri ≥ 64 px — kutu ve isabet testiyle etkin dokunma alanı (${Object.keys(full).length} ekran, ${tested} hedef isabet testinde; ${notNow} hedef o an örtülü, ör. diyalog arkası)`, smallU.length === 0 && coveredU.length === 0, [...smallU.map((t) => `${t.screen}: "${t.label}" ${t.w}×${t.h} (${t.cls})`), ...coveredU.map((t) => `${t.screen}: "${t.label}" kutu ${t.w}×${t.h}, örtülü → etkin ≈ ${t.eff} px (${t.cls})`)].slice(0, 12).join(' · '));
    rep.check('H2 (bilgi) kioska ait ortak hedefler (üst bar / ⚙ / Samples)', true, kioskU.map((t) => `"${t.label}" ${t.w}×${t.h}`).join(' · ') || 'hepsi ≥ 64 px');
    const small1366 = uniq(Object.entries(state.results['1366x768'] || {}).flatMap(([screen, r]) => r.targets.filter((t) => t.owner === 'arena' && (Math.min(t.w, t.h) < 63.5 || (effectiveTouch(t).touchable && effectiveTouch(t).size < 63.5))).map((t) => ({ screen, ...t }))));
    rep.check('H2 (bilgi) 1366×768\'de 64 px altına inen Arena hedefleri (vmin ölçüler küçülür)', true, `${small1366.length} hedef${small1366.length ? ': ' : ''}${small1366.slice(0, 8).map((t) => `${t.screen} "${t.label}" ${t.w}×${t.h}`).join(' · ')}`);
    // H3 — taşma
    for (const [tag, screens] of Object.entries(state.results)) {
      const issues = Object.entries(screens).flatMap(([screen, r]) => r.overflow.map((o) => `${screen}: ${o.kind} ${o.cls} "${o.text || ''}" ${JSON.stringify(o.rect || o.size)}`));
      rep.check(`H3 ${tag}: düzen taşmıyor / metin kırpılmıyor (${Object.keys(screens).length} ekran, görüntüler kabul-ekran/${tag}/)`, issues.length === 0, issues.slice(0, 8).join(' · '));
    }
    if (!TOUR_ONLY) {
    // H4 — kontrast
    const fails = Object.entries(full).flatMap(([screen, r]) => (r.contrast?.fails || []).map((f) => ({ screen, ...f })));
    const measured = Object.values(full).reduce((s, r) => s + (r.contrast?.measured || 0), 0);
    const failU = [...new Map(fails.map((f) => [`${f.cls}|${f.text}`, f])).values()].sort((a, b) => a.p25 - b.p25);
    state.contrastFails = failU;
    rep.check(`H4 WCAG AA metin kontrastı (küçük metin 4,5:1, büyük 3:1; ${measured} metin kutusu, arka plan halkasının alt çeyreği)`, failU.length === 0, failU.slice(0, 10).map((f) => `${f.screen}: "${f.text}" ${f.p25}:1 (${Math.round(f.size)}px ${f.cls})`).join(' · '));
    const logos = Object.entries(full).flatMap(([screen, r]) => (r.contrast?.logos || []).map((f) => ({ screen, ...f })));
    state.contrastLogos = [...new Map(logos.map((f) => [`${f.cls}|${f.text}`, f])).values()];
    rep.check('H4 (bilgi) kioskun "Biliyor muydun?" bandındaki marka monogramı karoları (WCAG 1.4.3 logotype istisnası; aynı bilgi yanındaki etikette ve o etiket ölçülüyor)', true, state.contrastLogos.map((f) => `${f.screen}: "${f.text}" ${f.p25}:1 (${Math.round(f.size)}px, karo rengi kioskun COPILOT_TIPS kaydından)`).join(' · ') || 'eşik altında karo görülmedi (bant döndüğü için ölçüm anına bağlı)');
    // I5 — Türkçe
    const scan = codeScan();
    rep.check(`I5 Arena platform kodunda tr-TR'siz toUpperCase / toLowerCase yok (${scan.files} JS dosyası; vendor ve testler hariç)`, scan.hits.length === 0, scan.hits.join(', '));
    rep.check(`I5 üç oyunun klasöründe tr-TR'siz toUpperCase / toLowerCase yok (${scan.gameFiles} JS dosyası; oyun ekranı metinleri kabul-oyunlar.e2e.mjs'te)`, scan.gameHits.length === 0, scan.gameHits.join(', ') || 'yok');
    const casing = [...new Map(state.casing.map((c) => [c.text, c])).values()];
    rep.check('I5 CSS büyük harf dönüşümleri tr-TR kuralında (html lang="tr"; innerText = toLocaleUpperCase(\'tr-TR\'))', casing.length === 0, casing.slice(0, 6).map((c) => `${c.screen}: "${c.shown}" ≠ "${c.want}"`).join(' · '));
    const textsT = JSON.stringify(TXT);
    const sp = spellingScan([...state.texts, textsT]);
    rep.check(`I5 Türkçe yazım taraması: ASCII'leşmiş Türkçe kelime yok (ğ/ş/ı/İ/ç/ö/ü; ${sp.words} farklı kelime)`, sp.bad.length === 0, sp.bad.join(', '));
    // Ayar penceresindeki Arena sekmesi (copilot iframe'i lang="en")
    await ensure();
    const sctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    try {
      // (iç try: bu adım başarısız olsa da H1 dokunma kontrolleri çalışır)
      const sp2 = await sctx.newPage();
      await sp2.goto(server.url, { waitUntil: 'load' });
      await sp2.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 60000 });
      await sleep(1500);
      await sp2.locator('.settings-fab').click({ timeout: 45000, force: true });
      // Sekme, iframe içinde doğrudan tıklanır (ortak pencerede birden çok iframe olabilir; frameLocator katı eşleşme ister).
      let frame = null;
      for (const t0 = Date.now(); !frame && Date.now() - t0 < 45000; await sleep(400)) {
        for (const f of sp2.frames()) if (/copilot\//.test(f.url()) && await f.evaluate(() => !!document.getElementById('arenaTab')).catch(() => false)) { frame = f; break; }
      }
      if (!frame) throw new Error('ayar penceresinde "Yıldız Arena" sekmesi bulunamadı');
      await frame.evaluate(() => document.getElementById('arenaTab').click());
      await sleep(600);
      const ifr = await frame.evaluate(() => ({ lang: document.documentElement.lang, tab: getComputedStyle(document.getElementById('arenaTab')).textTransform, tabText: document.getElementById('arenaTab').innerText, btn: getComputedStyle(document.getElementById('arenaAdminOpen')).textTransform, btnText: document.getElementById('arenaAdminOpen').innerText, h3: getComputedStyle(document.querySelector('#settingsArena h3')).textTransform }));
      await safeShot(sp2, path.join(state.shots, 'ayarlar-arena-sekmesi.png')).catch(() => {});
      const wrongCase = [ifr.tab, ifr.btn, ifr.h3].includes('uppercase') && ifr.lang !== 'tr';
      state.iframe = ifr;
      rep.check('I5 ⚙ penceresindeki "Yıldız Arena" sekmesi (iframe lang="' + ifr.lang + '"): büyük harf dönüşümü yok ya da tr-TR', !wrongCase && !/YÖNETIM|PANELINI/.test(ifr.btnText + ifr.tabText), JSON.stringify(ifr));
    } catch (e) {
      rep.check('I5 ⚙ penceresindeki "Yıldız Arena" sekmesi incelenemedi', false, e.message.split('\n')[0]);
    } finally { await sctx.close().catch(() => {}); }
    // H1 — dokunma / zoom / seçim / uzun basma
    await ensure(true);
    let t = {};
    for (let attempt = 1; attempt <= 2; attempt++) {
      try { t = await withTimeout(touchChecks(browser, server), 5 * 60000, 'dokunma kontrolleri'); break; } catch (e) {
        if (attempt === 2 || !/closed|crashed/i.test(e.message)) { rep.check('H1 dokunma kontrolleri tamamlandı', false, e.message.split('\n')[0]); break; }
        await browser.close().catch(() => {});
        browser = (await launchQaBrowser(pw, { args: FAKE })).browser;
      }
    }
    state.touch = t;
    // Chromium -webkit-touch-callout'u uygulamaz (hesaplanan değer yok); uzun basma menüsü contextmenu olayıyla ayrıca denenir.
    rep.check('H1 oyun alanı: touch-action none, user-select none (-webkit-touch-callout: Chromium\'da yok; CSS\'te tanımlı)', t.playStyle?.touchAction === 'none' && t.playStyle?.userSelect === 'none' && (t.playStyle?.callout === 'none' || t.playStyle?.callout === undefined), JSON.stringify(t.playStyle));
    rep.check('H1 oyun alanında pinch ve çift dokunma zoom\'u yok (mobil + dokunmatik emülasyon, CDP jestleri)', t.playPinch === 1 && t.playDouble === 1, `pinch ${t.playPinch} · çift dokunma ${t.playDouble}`);
    rep.check('H1 oyun alanında ve klavyede uzun basma / sağ tık menüsü engelli, metin seçilemiyor', t.playMenu === true && t.keyMenu === true && (t.longPress || []).every(Boolean) && !t.playSelection && !t.lobbySelection, JSON.stringify({ play: t.playMenu, key: t.keyMenu, longPress: t.longPress, sel: t.playSelection, lobbySel: t.lobbySelection }));
    rep.check('H1 (bilgi) oyun dışı Arena ekranında (lobi) pinch-zoom; lobide de ölçek 1 ise CDP jesti bu ortamda yakınlaştırmıyor demektir (gerçek ekranda 🖐)', true, `lobi pinch → ölçek ${t.lobbyPinch} · çift dokunma → ${t.lobbyDouble} · body touch-action ${t.lobbyStyle?.touchAction}`);
    }
    const errs = [...new Set(allErrors)].filter((e) => !/arena\/games\/(?!_test)/.test(e));
    rep.check('Turlarda sayfa hatası yok', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    rep.check('beklenmeyen hata', false, e.stack || e.message);
  } finally {
    onExit();
  }
  fs.writeFileSync(path.join(state.shots, 'kabul-ekran-sonuclari.json'), JSON.stringify({ results: rep.results, contrastFails: state.contrastFails, touch: state.touch, iframe: state.iframe, targetsTested: state.targetsTested, crashes: state.crashes || 0, arenaLate: state.arenaLate || 0, timing: state.timing, detail: state.results }, null, 1));
  return rep.summary(`Süre ${((Date.now() - t0) / 1000).toFixed(0)} sn · görüntüler: ${state.shots}`);
}

main().then((code) => process.exit(code), (e) => { console.error(e); onExit(); process.exit(1); });
