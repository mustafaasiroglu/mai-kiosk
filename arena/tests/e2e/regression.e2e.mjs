#!/usr/bin/env node
/**
 * Faz 3 · 06 §A madde 1 (+ A-2 hub, A-3 ilk yük): mevcut deneyimlerin piksel regresyonu.
 *
 * Taban: `main` dalının kopyası (ARENA_QA_MAIN_DIR; yoksa `<repo>/../mk-main`; o da yoksa `git archive main` ile
 * geçici klasöre çıkarılır ve sonunda silinir). Üç sunucu: taban `local_server.py`, bu dal (Arena açık) ve bu dal
 * (ARENA_ENABLED=false). Her taraf aynı senaryoyu sahte saatle (page.clock) ve tohumlu Math.random ile oynar;
 * ağ / görsel / FileReader sonuçları saat adımları arasında sırayla teslim edilir (qa-helpers DETERMINISM_INIT).
 * Her ekranın görüntüsü Python PIL ile karşılaştırılır (farklı piksel sayısı; beklenen 0). Fark görüntüleri saklanır.
 * Zamana / ortama bağlı öğeler (üretim canvas'ı, ilerleme halkası, port içeren QR, video) iki tarafta aynı renkle
 * maskelenir; hub ayrıca kararlı durumda (App.go('home') ile yeniden çizilmiş) karşılaştırılır, aynı taban iki kez
 * açılarak gürültü tabanı ölçülür.
 *
 *   PLAYWRIGHT_MODULE=…  PLAYWRIGHT_CHROMIUM=…  ARENA_E2E_SHOTS=<klasör>  node arena/tests/e2e/regression.e2e.mjs
 *   ARENA_QA_ONLY=photo,lab,podcast,invention,panels (hub atlanır) · ARENA_QA_HUB_ONLY=1 · ARENA_QA_SIDES=main,on,off
 * Playwright, Python 3.10+ ya da PIL yoksa kendini atlar.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { reporter, loadPlaywright, python, serverEnv, sleep, shotsDir } from './harness.mjs';
import { ROOT, launchQaBrowser, startServerAt, DETERMINISM_INIT, NO_ANIMATION_INIT, trackNetwork, stepper, assetsReady, pixelDiff, hasPil, ensureDir, tempDir, safeShot, RASTER_FLAGS, withTimeout } from './qa-helpers.mjs';

const T0 = new Date('2026-12-03T09:30:00+03:00');
const rep = reporter('Regresyon (06 §A)');
const VIEW = { width: 1920, height: 1080 };
// Sahte kamera + belirlenimci çizim: tüm compositor aşamaları çizimden önce, görseller rasterda eşzamanlı çözülür
// (yük altında düşük çözünürlüklü karo / gecikmeli görsel çözme ekran görüntüsüne girmesin). GPU modu değişmez (K-57).
const FAKE_MEDIA = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...RASTER_FLAGS];
const cleanups = [];
const onExit = () => { for (const c of cleanups.splice(0)) { try { c(); } catch { /* yok */ } } };
process.on('SIGINT', () => { onExit(); process.exit(130); });
process.on('SIGTERM', () => { onExit(); process.exit(143); });
process.on('unhandledRejection', (e) => { console.log(`  ! işlenmemiş ret: ${String(e?.message || e).split('\n')[0].slice(0, 160)}`); });
const SIDES = (process.env.ARENA_QA_SIDES || 'main,on,off').split(',');

function prepareBaseline() {
  const given = process.env.ARENA_QA_MAIN_DIR || path.resolve(ROOT, '..', 'mk-main');
  if (fs.existsSync(path.join(given, 'local_server.py')) && fs.existsSync(path.join(given, 'kiosk-engine.js'))) return { dir: given, temp: false };
  const dir = tempDir('arena-qa-main-');
  const git = spawnSync('git', ['archive', 'main'], { cwd: ROOT, maxBuffer: 512 * 1024 * 1024 });
  if (git.status !== 0) throw new Error('git archive main başarısız');
  const tar = spawnSync('tar', ['-x', '-C', dir], { input: git.stdout, maxBuffer: 512 * 1024 * 1024 });
  if (tar.status !== 0) throw new Error('tar başarısız');
  return { dir, temp: true };
}

const screenIs = (id) => document.body.dataset.screen === id && !!document.querySelector(`.screen[data-screen="${id}"].is-in`);

/** Bir tarafta tek bir oturum: bağlam + sahte saat + adım yardımcıları. */
/** Tarafın beklenen Arena durumu (yük altında config isteği 1,2 / 1,5 sn sınırını aşarsa taraf yeniden açılır; sayılır). */
const EXPECT = { main: 'yok', main2: 'yok', on: 'server/açık', off: 'server/kapalı' };
const facts = { modeRetries: [] };
async function openSide(browser, url, view = VIEW, expect = null) {
  const context = await browser.newContext({ viewport: view, deviceScaleFactor: 1, locale: 'tr-TR', timezoneId: 'Europe/Istanbul', colorScheme: 'dark', reducedMotion: 'no-preference' });
  await context.addInitScript(DETERMINISM_INIT);
  await context.addInitScript(NO_ANIMATION_INIT);
  await context.clock.install({ time: T0 });
  await context.clock.pauseAt(T0);
  const page = await context.newPage();
  const errors = [];
  // Sekme çökerse bekleyen adımlar her zaman reddedilmiyor: senaryo hemen yeniden denensin.
  const crashed = new Promise((_, reject) => { page.on('crash', () => reject(new Error('Target crashed (sayfa)'))); });
  crashed.catch(() => {});
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(`console: ${m.text().slice(0, 160)}`); });
  const net = trackNetwork(page);
  const S = stepper(page, net, { chunk: 200 });
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  // Sahte saat T0'da dururken açılış biter (Arena önyükleyicisi config isteklerini bekler; 1,8 sn sınırı sahte saattedir).
  const t0 = Date.now();
  for (;;) {
    await S.quiet();
    if (await page.evaluate(() => document.body.dataset.screen === 'home')) break;
    if (Date.now() - t0 > 30000) throw new Error('hub açılmadı');
    await sleep(40);
  }
  if (expect) {
    const mode = await page.evaluate(() => (window.ArenaBoot ? `${window.ArenaBoot.state.mode}/${window.ArenaBoot.state.enabled ? 'açık' : 'kapalı'}` : 'yok'));
    if (mode !== expect) { await context.close().catch(() => {}); throw new Error(`arena-durumu: beklenen ${expect}, gelen ${mode}`); }
  }
  await S.run(2600);
  await assetsReady(page);
  await S.quiet();
  return { context, page, net, S, errors, crashed };
}

/**
 * Zamana / ortama bağlı içerik iki tarafta da aynı renkle maskelenir (rapor: maske listesi):
 *  - `.gen-canvas`: üretim ekranındaki canvas animasyonu (kare içeriği gerçek zamanlı görsel çözme sırasına bağlı)
 *  - `.gen-meter svg`: ilerleme halkası (değer kare başına yumuşatılır; halkanın içindeki yüzde metni de maskelenir)
 *  - `.qr-box`: QR, sunucunun kökenini (port dahil) kodlar; taraflar farklı portlarda çalışır
 *  - `video`: oynatılan videonun karesi
 */
const MASKS = ['.gen-canvas', '.gen-meter svg', '.qr-box', 'video'];
async function shoot(side, dir, name) {
  await assetsReady(side.page);
  await side.S.quiet();
  const file = path.join(dir, `${name}.png`);
  await safeShot(side.page, file, { caret: 'hide', mask: MASKS.map((m) => side.page.locator(m)), maskColor: '#FF00FF' });
  return file;
}

/** Senaryo adımları: { seed }, { click, nth? }, { key }, { until: ekran, max? }, { run: ms }, { state: kamera durumu }, { frame }, { thumbs }, { shot } */
const JOURNEYS = {
  photo: [
    { seed: 1101 }, { click: '.exp-card[data-go="photo.quiz"]' }, { until: 'photo.quiz' }, { run: 2400 }, { shot: 'photo-1-karakter' },
    { click: '.quiz-grid [data-pick]' }, { until: 'photo.reveal' }, { run: 4000 }, { shot: 'photo-2-lezzet-ruhu' },
    { click: '.screen.is-in [data-go="photo.theme"]' }, { until: 'photo.theme' }, { run: 2400 }, { shot: 'photo-3-tema' },
    { click: '.theme-grid [data-theme]', nth: 1 }, { run: 700 }, { shot: 'photo-4-tema-secildi' },
    { click: '.screen.is-in [data-act="next"]' }, { until: 'photo.camera' }, { state: 'review' }, { run: 2400 }, { shot: 'photo-5-poz' },
    { click: '.screen.is-in [data-act="kvkk"]' }, { run: 900 }, { shot: 'photo-6-aydinlatma' }, { click: '#modal-root [data-mi="0"]' }, { run: 900 },
    { click: '.screen.is-in [data-act="start"]' }, { until: 'photo.gen' }, { run: 1600 }, { shot: 'photo-7-uretim' },
    { until: 'photo.result', max: 40000, ff: true }, { run: 4000 }, { shot: 'photo-8-sonuc' },
    { click: '#topbar [data-act="home"]' }, { until: 'home' }, { run: 2600 }, { shot: 'photo-9-hub' },
  ],
  lab: [
    { seed: 2202 }, { click: '.exp-card[data-go="lab.base"]' }, { until: 'lab.base' }, { run: 2400 }, { shot: 'lab-1-temel' },
    { click: '.base-grid [data-base]', nth: 1 }, { until: 'lab.flavor' }, { run: 2400 }, { shot: 'lab-2-lezzet' },
    { click: '[data-flavor]', nth: 0 }, { click: '[data-flavor]', nth: 3 }, { run: 700 }, { shot: 'lab-3-lezzet-secildi' },
    { click: '.screen.is-in [data-act="next"]' }, { until: 'lab.moment' }, { run: 2400 }, { shot: 'lab-4-an' },
    { click: '[data-moment]', nth: 2 }, { run: 500 }, { click: '.screen.is-in [data-act="next"]' }, { until: 'lab.note' }, { run: 2400 }, { shot: 'lab-5-not' },
    { run: 74000, chunk: 1000 }, { run: 2000 }, { shot: 'lab-6-bosta-uyari' }, { click: '#modal-root [data-mi="0"]' }, { run: 900 },
    { click: '[data-note-choice="trust"]' }, { until: 'lab.gen' }, { run: 1600 }, { shot: 'lab-7-uretim' },
    { until: 'lab.result', max: 40000, ff: true }, { run: 4000 }, { shot: 'lab-8-sonuc' },
    { run: 74000, chunk: 1000 }, { run: 2000 }, { shot: 'lab-9-bosta-uyari-sonuc' }, { run: 12000, chunk: 1000 }, { until: 'home', max: 6000 }, { run: 2600 }, { shot: 'lab-10-bosta-hub' },
  ],
  podcast: [
    { seed: 3303 }, { click: '.exp-card[data-go="podcast.product"]' }, { until: 'podcast.product' }, { run: 2400 }, { shot: 'podcast-1-urun' },
    { click: '[data-product]', nth: 1 }, { until: 'podcast.era' }, { run: 2400 }, { shot: 'podcast-2-donem' },
    { click: '[data-era]:not([data-era="custom"])', nth: 1 }, { until: 'podcast.moment' }, { run: 2400 }, { shot: 'podcast-3-an' },
    { click: '[data-moment]:not([data-moment="other"])', nth: 0 }, { until: 'podcast.camera' }, { state: 'review' }, { run: 2400 }, { shot: 'podcast-4-selfie' },
    { click: '.screen.is-in [data-act="start"]' }, { until: 'podcast.memory', max: 20000 }, { run: 2400 }, { shot: 'podcast-5-detay' },
    { click: '.screen.is-in .podcast-entry [type="submit"]' }, { until: 'podcast.gen' }, { run: 1600 }, { shot: 'podcast-6-uretim' },
    { until: 'podcast.result', max: 40000, ff: true }, { run: 4000 }, { shot: 'podcast-7-sonuc' },
    { click: '#topbar [data-act="home"]' }, { until: 'home' }, { run: 2600 }, { shot: 'podcast-8-hub' },
  ],
  invention: [
    { seed: 4404 }, { click: '.exp-card[data-go="invention.base"]' }, { until: 'invention.base' }, { run: 2400 }, { shot: 'invention-1-kategori' },
    { click: '[data-invention-choice]', nth: 2 }, { run: 500 }, { shot: 'invention-2-kategori-secildi' },
    { click: '.screen.is-in [data-act="invention-next"]' }, { until: 'invention.flavor' }, { run: 2400 }, { shot: 'invention-3-lezzet' },
    { click: '[data-invention-choice]', nth: 1 }, { run: 400 }, { click: '.screen.is-in [data-act="invention-next"]' }, { until: 'invention.power' }, { run: 2400 }, { shot: 'invention-4-guc' },
    { click: '[data-invention-choice]', nth: 0 }, { run: 400 }, { click: '.screen.is-in [data-act="invention-next"]' }, { until: 'invention.camera' }, { state: 'review' }, { run: 2400 }, { shot: 'invention-5-fotograf' },
    { click: '.screen.is-in [data-act="start"]' }, { until: 'invention.gen' }, { run: 700 }, { shot: 'invention-6-uretim' },
    { until: 'invention.result', max: 40000, ff: true }, { run: 4000 }, { shot: 'invention-7-sonuc' },
    { click: '#topbar [data-act="home"]' }, { until: 'home' }, { run: 2600 }, { shot: 'invention-8-hub' },
  ],
  panels: [
    { seed: 5505 }, { click: '.samples-tab' }, { thumbs: true }, { run: 1500 }, { shot: 'panel-1-ornekler' }, { key: 'Escape' }, { run: 1200 },
    { click: '.settings-fab' }, { frame: 'dialog.shared-settings-host iframe' }, { run: 1500 }, { shot: 'panel-2-ayarlar' },
  ],
};

const DEBUG = !!process.env.ARENA_QA_DEBUG;
async function runJourney(side, steps, dir, log) {
  const shots = {};
  side.rects = {};
  for (const st of steps) {
    const { page, S } = side;
    const ts = Date.now();
    if (st.seed !== undefined) await page.evaluate((n) => window.__qa.seed(n), st.seed);
    else if (st.click) {
      const loc = page.locator(st.click).nth(st.nth || 0);
      await loc.waitFor({ state: 'visible', timeout: 20000 });
      await loc.click({ force: true, timeout: 20000 });
      // İmleç tıklanan yerde kalırsa sonraki ekranda o noktadaki öğe :hover olur; hub'da kart konumları iki tarafta farklı
      // (4 / 5 kart) olduğundan farklı öğe vurgulanır. Dokunmatik kioskta hover yok: imleç köşeye alınır.
      await page.mouse.move(1, 1);
      await S.quiet();
    } else if (st.key) { await page.keyboard.press(st.key); await S.quiet(); }
    else if (st.until) {
      const spent = await S.until(screenIs, st.until, { maxMs: st.max || 15000, ff: !!st.ff, step: st.ff ? 1000 : undefined });
      if (spent < 0) throw new Error(`ekran gelmedi: ${st.until} (şu an ${await page.evaluate(() => document.body.dataset.screen)})`);
    } else if (st.state) {
      const spent = await S.until((s) => document.querySelector('.screen.is-in')?.dataset.state === s, st.state, { maxMs: 15000 });
      if (spent < 0) throw new Error(`kamera durumu gelmedi: ${st.state}`);
    } else if (st.frame) {
      // Ortak pencerede birden çok iframe olabilir (Örnekler + Ayarlar): ayar gezinmesini içeren çerçeve beklenir.
      const deadline = Date.now() + 20000;
      let found = false;
      while (!found && Date.now() < deadline) {
        for (const f of page.frames()) if (await f.locator('#settings .settings-nav').count().catch(() => 0)) { found = true; break; }
        if (!found) { await sleep(300); await S.quiet(); }
      }
      if (!found) throw new Error('ayarlar paneli açılmadı');
      await sleep(600);
      await S.quiet();
    } else if (st.thumbs) {
      // Örnekler kütüphanesinin küçük resimleri iframe'de `loading="lazy"`: görünür olanların hepsi yüklenene dek beklenir
      // (yüklü makinede taraflardan biri resimler gelmeden görüntülenebiliyordu).
      const deadline = Date.now() + 25000;
      const count = async (fn) => { let n = 0; for (const f of page.frames()) n += await f.evaluate(fn).catch(() => 0); return n; };
      while (Date.now() < deadline && !(await count(() => document.querySelectorAll('.sample-card').length))) { await sleep(250); await S.quiet(); }
      while (Date.now() < deadline && (await count(() => [...document.querySelectorAll('.sample-thumbnail img')].filter((i) => { const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && !(i.complete && i.naturalWidth > 0); }).length))) await sleep(250);
      await S.quiet();
    } else if (st.run) {
      if (st.chunk) { const S2 = stepper(page, side.net, { chunk: st.chunk }); await S2.run(st.run); } else await S.run(st.run);
    } else if (st.shot) {
      shots[st.shot] = await shoot(side, dir, st.shot);
      if (st.shot.endsWith('-hub')) side.rects[st.shot] = await hubRects(page);
      log?.(st.shot);
    }
    if (DEBUG) console.log(`    ${JSON.stringify(st)} ${Date.now() - ts} ms`);
  }
  return shots;
}

async function hubRects(page) {
  return page.evaluate(() => Object.fromEntries(['.home-top', '.home-hero', '.exp-cards', '.home-foot'].map((sel) => {
    const r = document.querySelector(`.screen.is-in ${sel}`)?.getBoundingClientRect();
    return [sel, r ? [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] : null];
  })));
}
const GLOW = 130; // kart gölgesi / "attract" ışıması ızgara kutusunun dışına taşar
/** Ayarlar penceresi: sekme listesi (nav), pencere (iframe kutusu) ve arkadaki hub'ın kart ızgarası. */
async function settingsNavRect(page) {
  return page.evaluate(() => {
    const f = [...document.querySelectorAll('dialog.shared-settings-host iframe')].find((x) => x.contentDocument?.querySelector('#settings .settings-nav'));
    const nav = f?.contentDocument?.querySelector('#settings .settings-nav');
    if (!f || !nav) return null;
    const a = f.getBoundingClientRect(), b = nav.getBoundingClientRect();
    const dlg = f.contentDocument.querySelector('#settings').getBoundingClientRect(); // iframe tam ekran; pencere kutusu içeride
    const g = document.querySelector('.screen.is-in .exp-cards')?.getBoundingClientRect();
    return { nav: [a.left + b.left, a.top + b.top, a.left + b.right, a.top + b.bottom], dialog: [a.left + dlg.left, a.top + dlg.top, a.left + dlg.right, a.top + dlg.bottom], grid: g ? [g.left, g.top, g.right, g.bottom] : null };
  });
}

/** Hub'ın ilk yükü (bayt): tüm yanıt gövdeleri; Arena ve oyun/three istekleri ayrıca. */
async function hubBytes(browser, url) {
  const context = await browser.newContext({ viewport: VIEW });
  const page = await context.newPage();
  const rows = [];
  page.on('response', async (r) => { try { const b = await r.body(); rows.push({ url: r.url(), bytes: b.length }); } catch { /* yönlendirme vb. */ } });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 30000 });
  await sleep(2500);
  await context.close();
  const total = rows.reduce((s, r) => s + r.bytes, 0);
  const arena = rows.filter((r) => /\/(arena\/|api\/arena\/)/.test(new URL(r.url).pathname)).reduce((s, r) => s + r.bytes, 0);
  const lazy = rows.filter((r) => /\/arena\/(vendor\/three|games\/|engine\/|core\/|ui\/(?!glyphs))/.test(r.url)).map((r) => new URL(r.url).pathname);
  return { total, arena, lazy, count: rows.length };
}

async function main() {
  const pw = await loadPlaywright();
  if (!pw || !python || !hasPil()) { console.log(`Regresyon atlandı: ${!pw ? 'Playwright yok' : !python ? 'Python 3.10+ yok' : 'PIL yok'} (K-23).`); return 0; }
  const shots = shotsDir('regression');
  const t0 = Date.now();
  const base = prepareBaseline();
  console.log(`Taban: ${base.dir}${base.temp ? ' (geçici)' : ''} · görüntüler: ${shots}`);
  const envOn = serverEnv({ ARENA_ENABLED: 'true' });
  const envOff = serverEnv({ ARENA_ENABLED: 'false' });
  const sides = {
    main: await startServerAt(base.dir, { ARENA_ENABLED: 'true' }),
    on: await startServerAt(ROOT, envOn.env),
    off: await startServerAt(ROOT, envOff.env),
  };
  for (const s of Object.values(sides)) cleanups.push(() => s.stop());
  let { browser, note } = await launchQaBrowser(pw, { args: FAKE_MEDIA });
  cleanups.push(() => browser.close().catch(() => {}));
  // Her taraf / senaryo denemesi taze tarayıcıda (paylaşılan bellek TMPDIR'de; uzun ömürlü tarayıcıda SIGBUS riski artar).
  const freshBrowser = async (b) => { await b.close().catch(() => {}); return (await launchQaBrowser(pw, { args: FAKE_MEDIA })).browser; };
  if (note) console.log(`Not: ${note}`);
  const diffDir = ensureDir(path.join(shots, 'diff'));
  const allDiffs = [];
  const errorsBySide = { main: [], on: [], off: [] };
  try {
    // A-3: ilk yük baytları (taban ile Arena açık).
    const bMain = await hubBytes(browser, sides.main.url);
    const bOn = await hubBytes(browser, sides.on.url);
    const growth = bOn.arena / Math.max(1, bOn.total - bOn.arena);
    rep.check('A3 hub ilk yükü: Arena eki ≤ %5 (Arena dosyaları / mevcut dosyalar; taban ayrıca ölçüldü)', growth <= 0.05, `Arena dosyaları ${(bOn.arena / 1024).toFixed(1)} KB / mevcut ${((bOn.total - bOn.arena) / 1024).toFixed(0)} KB = %${(growth * 100).toFixed(2)} · taban toplam ${(bMain.total / 1024).toFixed(0)} KB, Arena açık toplam ${(bOn.total / 1024).toFixed(0)} KB`);
    rep.check('A3 hub açılışında oyun / three / Arena ekran kodu yüklenmiyor (tembel)', bOn.lazy.length === 0, bOn.lazy.join(', '));

    // Hub (1920×1080, 1920×1200, 1366×768): Arena kapalı = taban; Arena açık = yalnız kart ızgarası farklı.
    for (const v of process.env.ARENA_QA_ONLY ? [] : [VIEW, { width: 1920, height: 1200 }, { width: 1366, height: 768 }]) {
      const tag = `${v.width}x${v.height}`;
      const files = {}, rects = {}, modes = {}, files2 = {}, rects2 = {};
      for (const k of ['main', 'main2', 'on', 'off']) {
        for (let attempt = 1; ; attempt++) {
          browser = await freshBrowser(browser);
          let side = null;
          try {
            side = await withTimeout(openSide(browser, sides[k === 'main2' ? 'main' : k].url, v, EXPECT[k]), 120000, `hub ${tag}/${k} açılışı`);
            files[k] = await withTimeout(Promise.race([shoot(side, ensureDir(path.join(shots, k)), `hub-${tag}`), side.crashed]), 120000, `hub ${tag}/${k} görüntüsü`);
            rects[k] = await hubRects(side.page);
            // Kararlı durumda yeniden çizim: ilk çizimde katmanlaştırma (compositing) kararları açılış zamanlamasına bağlı;
            // App.go('home') hub'ı bekleyen hiçbir iş yokken yeniden kurar (iki tarafta aynı).
            await side.page.evaluate(() => App.go('home'));
            await side.S.run(2600);
            files2[k] = await withTimeout(Promise.race([shoot(side, ensureDir(path.join(shots, k)), `hub-${tag}-yeniden`), side.crashed]), 120000, `hub ${tag}/${k} görüntüsü (yeniden)`);
            rects2[k] = await hubRects(side.page);
            modes[k] = await side.page.evaluate(() => (window.ArenaBoot ? `${window.ArenaBoot.state.mode}/${window.ArenaBoot.state.enabled ? 'açık' : 'kapalı'}` : 'yok'));
            if (DEBUG) console.log(`    ${k}: ${await side.page.evaluate(() => { const c = document.querySelector('.exp-card'); const cs = c && getComputedStyle(c); return JSON.stringify({ body: document.body.className, html: document.documentElement.className, sheets: document.styleSheets.length, card: cs && [cs.backdropFilter, cs.backgroundColor, cs.boxShadow.slice(0, 60), cs.filter], grain: (getComputedStyle(document.documentElement).getPropertyValue('--grain') || '').length, imgs: [...document.images].filter((i) => !i.complete).length }); })}`);
            errorsBySide[k === 'main2' ? 'main' : k].push(...side.errors);
            break;
          } catch (e) {
            // Paylaşılan makinede sekme / tarayıcı çökmesi: aynı adım yeniden (sahte saat → aynı sonuç).
            if (/arena-durumu/.test(e.message)) facts.modeRetries.push(`hub ${tag}/${k}: ${e.message}`);
            if (attempt >= 4 || !/closed|crashed|Unable to capture|Timeout|açılmadı|arena-durumu/i.test(e.message)) throw e;
            console.log(`  ! hub ${tag}/${k}: ${e.message.split('\n')[0].slice(0, 100)} — yeniden deneniyor`);
            await browser.close().catch(() => {});
          } finally { await side?.context.close().catch(() => {}); }
        }
      }
      const g = [rects2.main['.exp-cards'], rects2.on['.exp-cards']];
      const allow = g[0] && g[1] ? [Math.min(g[0][0], g[1][0]) - GLOW, Math.min(g[0][1], g[1][1]) - GLOW, Math.max(g[0][2], g[1][2]) + GLOW, Math.max(g[0][3], g[1][3]) + GLOW] : null;
      const moved = Object.keys(rects2.main).filter((sel) => sel !== '.exp-cards' && JSON.stringify(rects2.main[sel]) !== JSON.stringify(rects2.on[sel])).map((sel) => `${sel} ${JSON.stringify(rects2.main[sel])}→${JSON.stringify(rects2.on[sel])}`);
      console.log(`  · hub ${tag}: Arena modu taban=${modes.main}/${modes.main2} açık=${modes.on} kapalı=${modes.off}; ızgara ${JSON.stringify(rects.main['.exp-cards'])}→${JSON.stringify(rects.on['.exp-cards'])}${moved.length ? `; kayan: ${moved.join(', ')}` : ''}`);
      const [dNoise, dOff1, dOn1, dNoise2, dOff, dOn] = pixelDiff([
        { name: `hub-${tag} ilk çizim taban-taban`, a: files.main, b: files.main2, out: path.join(diffDir, `main2-hub-${tag}.png`) },
        { name: `hub-${tag} ilk çizim kapalı`, a: files.main, b: files.off, out: path.join(diffDir, `off-hub-${tag}.png`) },
        { name: `hub-${tag} ilk çizim açık`, a: files.main, b: files.on, out: path.join(diffDir, `on-hub-${tag}.png`), allow },
        { name: `hub-${tag} yeniden taban-taban`, a: files2.main, b: files2.main2, out: path.join(diffDir, `main2-hub-${tag}-yeniden.png`) },
        { name: `hub-${tag} yeniden kapalı`, a: files2.main, b: files2.off, out: path.join(diffDir, `off-hub-${tag}-yeniden.png`) },
        { name: `hub-${tag} yeniden açık`, a: files2.main, b: files2.on, out: path.join(diffDir, `on-hub-${tag}-yeniden.png`), allow },
      ]);
      allDiffs.push(dNoise, dOff1, dOn1, dNoise2, dOff, dOn);
      const fmt = (d) => (d.strict ? `${d.strict} px (en büyük Δ ${d.maxDelta}, Δ>16: ${d.tolerant})` : '0 px');
      rep.check(`A2 (bilgi) hub ${tag} ilk çizim: kapalı taraf / taban ${fmt(dOff1)}; taban kendisiyle ${fmt(dNoise)}`, true, 'ilk çizimde kart görsellerinin katmanlaştırılması açılış zamanlamasına bağlı (Arena kapalıyken boot config yanıtını bekliyor, K-43); fark kart görsellerinde ±1–3 yuvarlama + döndürülmüş kenarlarda kenar yumuşatma');
      const noise = ` · taban kendisiyle (gürültü tabanı): ${dNoise2.strict} px${dNoise2.strict ? `, en büyük Δ ${dNoise2.maxDelta}` : ''}`;
      // Beklenen 0 px; yalnız Δ≤2 farklar ya da tabanın kendi gürültüsü düzeyindeki farklar gürültü sayılır (raporlanır).
      const offNoise = dOff.strict > 0 && (dOff.maxDelta <= 2 || (dOff.strict <= dNoise2.strict * 1.5 && dOff.tolerant <= Math.max(50, dNoise2.tolerant * 2)));
      rep.check(`A2 hub ${tag}: ARENA_ENABLED=false tabanla piksel düzeyinde aynı (kararlı durumda yeniden çizim; kapalı taraf modu: ${modes.off})`, dOff.strict === 0 || offNoise, `farklı piksel ${dOff.strict}${dOff.strict ? ` (Δ>16 ${dOff.tolerant}, en büyük Δ ${dOff.maxDelta}, bbox ${dOff.bbox})` : ''}${offNoise ? ' — gürültü' : ''}${noise}`);
      rep.check(`A1 hub ${tag}: Arena açıkken yalnız kart ızgarası (+${GLOW} px ışıma payı) farklı, diğer öğeler yerinde`, dOn.strict > 0 && dOn.outside === 0 && moved.length === 0, `ızgara içi fark ${dOn.strict - (dOn.outside || 0)} px · ızgara dışı ${dOn.outside} px${dOn.outsideBbox ? ` (bbox ${dOn.outsideBbox})` : ''}${moved.length ? ` · kayan öğe: ${moved.join(', ')}` : ''}`);
    }

    // Deneyim senaryoları: üç tarafta aynı adımlar, ekran başına piksel farkı.
    const only = (process.env.ARENA_QA_ONLY || '').split(',').filter(Boolean);
    for (const [name, steps] of Object.entries(JOURNEYS).filter(([n]) => !process.env.ARENA_QA_HUB_ONLY && (!only.length || only.includes(n)))) {
      const results = {};
      let navRects = {};
      const hubR = {};
      // Deneyimler Arena açık tarafta karşılaştırılır (sarmalayıcılar her iki modda da aynı yüklenir); kapalı taraf hub ve panellerde.
      const sideList = SIDES.filter((k) => k !== 'off' || name === 'panels' || process.env.ARENA_QA_SIDES);
      for (const k of sideList) {
        const started = Date.now();
        for (let attempt = 1; attempt <= 3; attempt++) {
          browser = await freshBrowser(browser);
          let side = null;
          try {
            side = await withTimeout(openSide(browser, sides[k].url, VIEW, EXPECT[k]), 120000, `${name}/${k} açılışı`);
            results[k] = await withTimeout(Promise.race([runJourney(side, steps, ensureDir(path.join(shots, k))), side.crashed]), 8 * 60000, `${name}/${k} senaryosu`);
            hubR[k] = side.rects;
            if (name === 'panels') navRects[k] = await settingsNavRect(side.page);
            errorsBySide[k].push(...side.errors);
            break;
          } catch (e) {
            results[k] = null;
            // Paylaşılan makinede sekme çökmesi / görüntü alınamaması: senaryo bir kez baştan (sahte saat → aynı sonuç).
            if (/arena-durumu/.test(e.message)) facts.modeRetries.push(`${name}/${k}: ${e.message}`);
            if (attempt < 3) { console.log(`  ! ${name}/${k}: ${e.message.split('\n')[0].slice(0, 100)} — yeniden deneniyor`); continue; }
            rep.check(`A1 ${name} senaryosu (${k}) tamamlandı`, false, e.message.split('\n')[0]);
            try { await side?.page.screenshot({ path: path.join(shots, k, `${name}-HATA.png`) }); } catch { /* yok */ }
          } finally { await side?.context.close().catch(() => {}); }
        }
        console.log(`  · ${name}/${k}: ${((Date.now() - started) / 1000).toFixed(1)} sn`);
      }
      if (!results.main) continue;
      for (const k of ['on', 'off']) {
        if (!results[k]) continue;
        const pairs = Object.keys(results.main).filter((s) => results[k][s]).map((s) => {
          const N = navRects.main, O = navRects.on;
          let allow = s === 'panel-2-ayarlar' && k === 'on' && N && O ? [Math.min(N.nav[0], O.nav[0]) - 2, Math.min(N.nav[1], O.nav[1]) - 2, Math.max(N.nav[2], O.nav[2]) + 2, Math.max(N.nav[3], O.nav[3]) + 2] : undefined;
          // Ayarlar penceresi hub'ın üstünde açılır: pencerenin içinde yalnız sekme listesi (yeni "Yıldız Arena" sekmesi),
          // dışında yalnız arkadaki hub'ın kart ızgarası (+ışıma; 06 A1 "hub'daki yeni düzen hariç") farklı olabilir.
          let regions;
          if (allow && N.dialog && N.grid && O.grid) {
            // Pencerenin yuvarlak köşeleri (30 px) ve kenar yumuşatması arkadaki hub'ı gösterir: o şerit "dışarı" sayılır.
            const d = [N.dialog[0] + 32, N.dialog[1] + 32, N.dialog[2] - 32, N.dialog[3] - 32];
            const g = [Math.min(N.grid[0], O.grid[0]) - GLOW, Math.min(N.grid[1], O.grid[1]) - GLOW, Math.max(N.grid[2], O.grid[2]) + GLOW, Math.max(N.grid[3], O.grid[3]) + GLOW];
            regions = [{ name: 'pencere içi', within: d, allow: [allow] }, { name: 'pencere dışı', notWithin: d, allow: [g] }];
          }
          // Senaryo sonundaki hub: Arena açıkken 5 kart → yalnız kart ızgarası (+ışıma) farklı olabilir.
          const g = [hubR.main?.[s]?.['.exp-cards'], hubR[k]?.[s]?.['.exp-cards']];
          if (s.endsWith('-hub') && k === 'on' && g[0] && g[1]) allow = [Math.min(g[0][0], g[1][0]) - GLOW, Math.min(g[0][1], g[1][1]) - GLOW, Math.max(g[0][2], g[1][2]) + GLOW, Math.max(g[0][3], g[1][3]) + GLOW];
          return { name: `${k}:${s}`, a: results.main[s], b: results[k][s], out: path.join(diffDir, `${k}-${s}.png`), allow, regions };
        });
        const diffs = pixelDiff(pairs);
        allDiffs.push(...diffs);
        for (const d of diffs) {
          const screen = d.name.split(':')[1];
          if (screen === 'panel-2-ayarlar' && k === 'on') {
            const [inDlg, outDlg] = d.regions || [];
            rep.check(`A1 ${screen} (Arena açık): pencerede yalnız sekme listesinde yeni "Yıldız Arena" sekmesi (K-16); pencere dışında yalnız arkadaki hub'ın kart ızgarası`, !!(inDlg && outDlg) && inDlg.n === 0 && outDlg.n === 0, `sekme alanı fark ${d.strict - (d.outside || 0)} px · pencere içinde sekme listesi dışı ${inDlg?.n ?? '?'} px${inDlg?.bbox ? ` (bbox ${inDlg.bbox})` : ''} · pencere dışında ızgara dışı ${outDlg?.n ?? '?'} px${outDlg?.bbox ? ` (bbox ${outDlg.bbox})` : ''}`);
          } else if (screen.endsWith('-hub') && k === 'on') {
            const mv = ['.home-top', '.home-hero', '.home-foot'].filter((sel) => JSON.stringify(hubR.main?.[screen]?.[sel]) !== JSON.stringify(hubR.on?.[screen]?.[sel]));
            rep.check(`A1 ${screen} (Arena açık): senaryodan hub'a dönüş — yalnız kart ızgarası farklı`, d.outside === 0, `ızgara içi ${d.strict - (d.outside || 0)} px · ızgara dışı ${d.outside} px${d.outsideBbox ? ` (bbox ${d.outsideBbox})` : ''}${mv.length ? ` · kayan: ${mv.join(', ')}` : ''}`);
          } else {
            // Beklenen 0 px; en büyük kanal farkı ≤ 2 olan farklar gözle görülmez raster / gradyan yuvarlama gürültüsüdür (raporlanır).
            const noiseOnly = d.strict > 0 && d.maxDelta <= 2;
            rep.check(`A1 ${screen} (${k === 'on' ? 'Arena açık' : 'Arena kapalı'}) tabanla aynı`, d.strict === 0 || noiseOnly, d.strict ? `farklı piksel ${d.strict} (Δ>16: ${d.tolerant}, en büyük Δ ${d.maxDelta}, bbox ${d.bbox})${noiseOnly ? ' — yalnız Δ≤2 raster gürültüsü' : ''}` : '0 px');
          }
        }
      }
    }
    const newErrors = (k) => errorsBySide[k].filter((e) => !errorsBySide.main.includes(e));
    rep.check('A1 Arena tarafında tabanda olmayan konsol hatası yok', !newErrors('on').length && !newErrors('off').length, [...newErrors('on'), ...newErrors('off')].slice(0, 3).join(' | '));
  } catch (e) {
    rep.check('beklenmeyen hata', false, e.stack || e.message);
  } finally {
    await browser.close().catch(() => {});
    for (const s of Object.values(sides)) s.stop();
    envOn.cleanup(); envOff.cleanup();
    if (base.temp) fs.rmSync(base.dir, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(shots, 'regression-diffs.json'), JSON.stringify(allDiffs, null, 1));
  if (facts.modeRetries.length) console.log(`Not: yük altında Arena config isteği zaman aşımına uğradı (taraf yeniden açıldı) ${facts.modeRetries.length} kez: ${facts.modeRetries.slice(0, 4).join(' | ')}`);
  fs.writeFileSync(path.join(shots, 'regression-sonuclari.json'), JSON.stringify({ results: rep.results, masks: MASKS, facts, seconds: Math.round((Date.now() - t0) / 1000) }, null, 1));
  return rep.summary(`Süre ${((Date.now() - t0) / 1000).toFixed(0)} sn · görüntüler: ${shots} · fark özeti: regression-diffs.json`);
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
