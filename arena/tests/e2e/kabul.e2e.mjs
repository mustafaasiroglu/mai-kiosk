#!/usr/bin/env node
/**
 * Faz 3 kabul testleri (06_KABUL_TESTLERI) — gerçek oyun gerektirmeyen platform maddeleri:
 * A2, A3, B (akış, stepper, tekrar / başka oyun, çık, boşta süreleri; K-80 düzeltmeleri: gecikmeli sunucu yapılandırması
 * B-1 → B1G, yönetim paneli 45 sn → B6, açık bırakılan "Çık" diyaloğu 45 sn → B6D), C (maskot, klavye, isim kuralları),
 * D (moderasyon, yerel liste, jeton, gizli değer), E (sıralama, bugün / tüm etkinlik, 422, outbox, eşzamanlı yazım,
 * lobi / TV yenileme), F4 (platform: lobi önizlemesi), H5 (ses), I (Copilot chip'i, doğrulama satırı, "Biliyor muydun?",
 * yalnız repo varlıkları, ⚙ sekmesinin harf dönüşümü), J (yönetim; çok kiosk yansıması J3 bölümünde).
 * Ekran düzeni, dokunma hedefleri, kontrast ve Türkçe metin taraması (H1–H4, I-5): kabul-ekran.e2e.mjs.
 * Üç gerçek oyun (F4, G2, G5 kısa, H / I oyun ekranları): kabul-oyunlar.e2e.mjs.
 *
 * Gerçek `local_server.py`; Content Safety ve Foundry uç noktaları ERİŞİLEMEZ (kapalı yerel port) ve anahtarlar
 * çalışma anında rastgele üretilir (dosyaya yazılmaz). Test oyunu (`_test`, `?arena-dev=1`) kullanılır; yan akışlarda
 * süresi config yanıtı üzerinden kısaltılır (oyunun kendi ayarı, kod değişmez).
 *   PLAYWRIGHT_MODULE=…  PLAYWRIGHT_CHROMIUM=…  ARENA_E2E_SHOTS=<klasör>  node arena/tests/e2e/kabul.e2e.mjs
 *   ARENA_QA_SECTIONS=A,B1G,D,C,B,B4,H5,E8,J,J2,J3,E,E7,B6,B6D,F4,Z  yalnız seçilen bölümler; ARENA_QA_MERGE=1 ile önceki
 *   kabul-sonuclari.json'daki öteki bölümlerin sonuçları korunur. Playwright / Python yoksa kendini atlar.
 * Her bölüm taze tarayıcıda koşar; sekme / tarayıcı çökerse (bu makinede FUSE TMPDIR → SIGBUS) bölüm en fazla 2 kez
 * baştan denenir. Bölüm başında ortak sunucunun Arena ayarları varsayılana döndürülür.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { reporter, loadPlaywright, python, serverEnv, startServer, sleep, waitPhase, freePort, shotsDir, ROOT } from './harness.mjs';
import { launchQaBrowser, istanbulMidnightUtcMs, safeShot, settled, withTimeout, arenaRoute, lobbyViaHub } from './qa-helpers.mjs';
import { T as TXT } from '../../core/text.js';
import { MESSAGES, displayName } from '../../moderation/normalize.js';

const rep = reporter('Kabul (06)');
const VIEW = { width: 1920, height: 1080 };
const FAKE_MEDIA = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
const SECTIONS = (process.env.ARENA_QA_SECTIONS || 'A,B1G,D,C,B,B4,H5,E8,J,J2,J3,E,E7,B6,B6D,F4,Z').split(',');
const on = (s) => SECTIONS.includes(s);
const VECTORS = JSON.parse(fs.readFileSync(path.join(ROOT, 'arena/moderation/test-vectors.json'), 'utf8'));
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'arena/arena.config.json'), 'utf8')).arena;
const OTHER_GAMES = /\/arena\/games\/(?!_test\/)[^/]+\//;
const cleanups = [];
const onExit = () => { for (const c of cleanups.splice(0)) { try { c(); } catch { /* yok */ } } };
process.on('SIGINT', () => { onExit(); process.exit(130); });
process.on('SIGTERM', () => { onExit(); process.exit(143); });
// Kapanan bağlamdaki rota / olay işleyicilerinden kaçan retler tüm koşuyu düşürmesin (kaydedilir).
process.on('unhandledRejection', (e) => { console.log(`  ! işlenmemiş ret: ${String(e?.message || e).split('\n')[0].slice(0, 160)}`); });

const ctx = {
  shots: null, browser: null, s1: null, envFlow: null, secrets: [], secretHits: [], scanned: new Set(), responses: 0,
  errors: [], requests: [], soundLog: [], pages: new Set(), crashes: [],
};

const screenOf = (page) => page.evaluate(() => document.body.dataset.screen);
/** Ekran geldi ve Arena içeriği çizildi (tembel modül yükleme yer tutucusu `.arena-loading` gitti). */
let failN = 0;
async function waitScreen(page, id, timeout = 45000) {
  try {
    await page.waitForFunction((sc) => {
      if (document.body.dataset.screen !== sc) return false;
      const el = document.querySelector(`.screen[data-screen="${sc}"]:not(.is-leaving)`);
      return !!el && el.children.length > 0 && !el.querySelector(':scope > .arena-loading');
    }, id, { timeout });
  } catch (e) {
    const st = await page.evaluate(() => `${document.body.dataset.screen}/${document.querySelector('.arena-play')?.dataset.phase || '-'}/${document.querySelector('.screen:not(.is-leaving) .arena-name-msg')?.textContent || ''}/${document.querySelector('.screen:not(.is-leaving)')?.innerText.slice(0, 80).replace(/\s+/g, ' ')}`).catch((x) => `değerlendirilemedi: ${x.message.slice(0, 60)}`);
    const f = `HATA-${id}-${++failN}`;
    await shot(page, f);
    throw new Error(`ekran gelmedi: ${id} (${timeout} ms) · şu an ${st} · ${f}.png`);
  }
}
/** Fiziksel klavyeden gerçek tuş olayı (Türkçe Q: ı, ş, ğ… e.key olarak gelir). */
async function physicalKeys(page, text) {
  const cdp = await page.context().newCDPSession(page);
  for (const ch of text) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
  }
  await cdp.detach();
}
const shot = async (page, name) => { await settled(page, 4000); await safeShot(page, path.join(ctx.shots, `${name}.png`)).catch(() => {}); };

/** Yanıtları gizli değer için tarar (statik dosyalar bir kez; /api ve /local-config her seferinde). */
function watch(page, tag) {
  // Sekme çökünce bekleyen adımlar her zaman reddedilmiyor: bölüm hemen yeniden denensin.
  page.on('crash', () => { ctx.crashes.push(tag); ctx.onCrash?.(new Error(`Target crashed (${tag})`)); });
  page.on('pageerror', (e) => { if (!OTHER_GAMES.test(e.stack || '')) ctx.errors.push(`${tag}: ${e.message}`); });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/^Failed to load resource/.test(t) || OTHER_GAMES.test(m.location()?.url || '')) return;
    ctx.errors.push(`${tag}: ${t.slice(0, 200)}`);
  });
  page.on('request', (r) => ctx.requests.push({ url: r.url(), type: r.resourceType() }));
  page.on('response', async (r) => {
    try {
      const u = new URL(r.url());
      const dynamic = u.pathname.startsWith('/api/') || u.pathname === '/local-config';
      const hdr = JSON.stringify(r.headers());
      for (const [name, val] of ctx.secrets) if (hdr.includes(val)) ctx.secretHits.push({ name, url: u.pathname, where: 'başlık' });
      if (!dynamic && ctx.scanned.has(u.pathname)) return;
      ctx.scanned.add(u.pathname);
      const buf = await r.body();
      ctx.responses++;
      const text = buf.toString('utf8') + buf.toString('latin1');
      for (const [name, val] of ctx.secrets) if (text.includes(val)) ctx.secretHits.push({ name, url: u.pathname, where: 'gövde' });
    } catch { /* yönlendirme / gövdesiz */ }
  });
}

/** Test oyununun süresini config yanıtında değiştirir (yalnız bu bağlam). */
async function shortGame(context, ms) {
  await context.route('**/arena/arena.config.json*', async (route) => {
    try {
      const res = await route.fetch();
      const j = await res.json();
      j.arena.games._test.settings = { ...(j.arena.games._test.settings || {}), durationMs: ms };
      await route.fulfill({ response: res, json: j });
    } catch { await route.continue().catch(() => {}); } // bağlam kapanırken
  });
}

/**
 * Gerçekten çalan sesler (06 §H5): kiosk `Sound` ve Arena ses motoru Web Audio düğümleriyle çalar; `start()` çağrıları
 * ekran kimliğiyle kaydedilir. (`Sound.*` çağrılarını saymak yetmez: Arena ses ayarı kapalıyken sarmalayıcı onları
 * içeride susturur, K-80 / B-5.)
 */
function AUDIO_HOOK() {
  if (window.__qaAudio) return;
  const log = (window.__qaAudio = []);
  for (const C of [window.OscillatorNode, window.AudioBufferSourceNode]) {
    if (!C) continue;
    const start = C.prototype.start;
    C.prototype.start = function qaStart(...a) { log.push({ k: C.name, screen: document.body?.dataset.screen || '' }); return start.apply(this, a); };
  }
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function qaPlay(...a) { log.push({ k: 'media', screen: document.body?.dataset.screen || '' }); return play.apply(this, a); };
}

async function openPage(url, { hash = '', dev = true, size = VIEW, gameMs = 0, clock = false, tag = 'sayfa', hasTouch = false, wait = true, init = [] } = {}) {
  // Lobi ilk ekran olarak doğrudan açılmaz (bu makinede sekmeyi sık çökertiyor): hub'dan App.go ile gidilir.
  const viaHub = hash === '#/arena';
  if (viaHub) hash = '';
  const context = await ctx.browser.newContext({ viewport: size, locale: 'tr-TR', timezoneId: 'Europe/Istanbul', colorScheme: 'dark', hasTouch, acceptDownloads: true });
  for (const fn of init) await context.addInitScript(fn);
  if (gameMs) await shortGame(context, gameMs);
  if (clock) await context.clock.install();
  const page = await context.newPage();
  watch(page, tag);
  ctx.pages.add(page);
  page.on('close', () => ctx.pages.delete(page));
  await page.goto(`${url}${dev ? '?arena-dev=1' : ''}${hash}`, { waitUntil: 'load', timeout: 60000 });
  if (wait) await page.waitForFunction(() => document.querySelector('.screen') && document.body.dataset.screen, null, { timeout: 60000 });
  if (wait && hash.startsWith('#/arena') && (await arenaRoute(page, hash)).late) ctx.facts.arenaLate = (ctx.facts.arenaLate || 0) + 1;
  if (viaHub) await lobbyViaHub(page);
  return { page, context, close: () => context.close().catch(() => {}) };
}

async function post(page, p, body, headers = {}) {
  return page.evaluate(async ([p2, b2, h2]) => {
    const r = await fetch(`/api/arena/${p2}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h2 }, body: JSON.stringify(b2) });
    let b = null; try { b = await r.json(); } catch { /* yok */ }
    return { status: r.status, body: b };
  }, [p, body, headers]);
}
const get = (page, p) => page.evaluate(async (p2) => { const r = await fetch(`/api/arena/${p2}`); let b = null; try { b = await r.json(); } catch { /* yok */ } return { status: r.status, body: b }; }, p);
const admin = (page, pin, p, body = {}) => post(page, `admin/${p}`, body, { 'x-arena-admin-pin': pin });

/** Sunucuda tamamlanmış koşu (API): moderate → start → (bekle) → finish. */
async function apiRun(page, { name, gameId = '_test', score, tieBreaker = 0, durationMs = 1200, mascotId = 'gunes', playerId = crypto.randomUUID() }) {
  const mod = await post(page, 'moderate-name', { name });
  const start = await post(page, 'runs/start', { gameId, playerId, name: mod.body?.name, mascotId, nameToken: mod.body?.nameToken });
  await sleep(durationMs + 60);
  const fin = await post(page, 'runs/finish', { runId: start.body?.runId, score, tieBreaker, durationMs, stats: {} });
  return { mod, start, fin, playerId };
}

/**
 * Hub'da Arena kartı: önyükleyici config'i 1,8 sn'de alamazsa hub kartsız çizilir (K-43) ve kart ancak hub yeniden
 * çizilince gelir. Yük altındaki bu ortamda bu olursa hub yeniden çizilir ve olay sayılır (rapor: bulgu).
 */
async function hubCard(page) {
  await page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 60000 });
  if (await page.locator('.exp-card[data-go="arena.lobby"]').count()) return;
  await page.waitForFunction(() => window.ArenaBoot?.state?.enabled, null, { timeout: 30000 }).catch(() => {});
  ctx.facts.hubCardLate = (ctx.facts.hubCardLate || 0) + 1;
  await page.evaluate(() => App.go('home'));
  await page.waitForSelector('.exp-card[data-go="arena.lobby"]', { timeout: 15000 });
  await sleep(600);
}
/** TV birden çok oyun arasında döner (12 sn); Test Oyunu tablosu gösterilirken satırları okur. */
async function tvTestRows(tvPage, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const r = await tvPage.evaluate(() => ({ title: document.querySelector('.arena-tv-game')?.textContent, names: [...document.querySelectorAll('.arena-tv-rows .ar-name')].map((x) => x.textContent) }));
    if (r.title === 'Test Oyunu') return r.names;
    await sleep(300);
  }
  return null;
}
/** Hub/lobi → oyun kartı → INTRO. */
async function toIntro(page, gameId = '_test') {
  if ((await screenOf(page)) === 'home') { await hubCard(page); await page.click('.exp-card[data-go="arena.lobby"]'); }
  if ((await screenOf(page)) !== 'arena.lobby' && (await screenOf(page)) !== 'arena.intro') await waitScreen(page, 'arena.lobby', 30000);
  if ((await screenOf(page)) === 'arena.lobby') {
    await sleep(500);
    await page.click(`.arena-game-card[data-game="${gameId}"]`);
  }
  await waitScreen(page, 'arena.intro', 20000);
  await sleep(500);
}
/** Tıklama; hedef gelmezse ekran durumunu ve görüntüsünü hataya ekler. */
async function tap(page, sel, timeout = 30000) {
  try { await page.click(sel, { timeout }); } catch (e) {
    const st = await page.evaluate(() => `${document.body.dataset.screen}/${document.querySelector('.arena-play')?.dataset.phase || '-'}`).catch(() => '?');
    const f = `HATA-tik-${++failN}`;
    await shot(page, f);
    throw new Error(`tıklanamadı: ${sel} · şu an ${st} · ${f}.png`);
  }
}
async function typeKeys(page, text) { for (const ch of text) await page.click(`.arena-kbd [data-key="${ch}"]`); }
async function nameValue(page) { return page.evaluate(() => document.querySelector('.arena-name-input .ni-text')?.textContent ?? null); }
async function clearName(page) { for (let i = 0; i < 16 && (await nameValue(page)); i++) await page.click('.arena-kbd [data-key="back"]'); }
/** INTRO'dan isim ekranına (maskot seçerek). */
async function toName(page, mascot = 'kalp') {
  await page.click('.screen.is-in [data-act="play"]');
  await waitScreen(page, 'arena.mascot');
  await sleep(500);
  await page.click(`.screen.is-in [data-mascot="${mascot}"]`);
  await waitScreen(page, 'arena.name');
  await sleep(400);
}
/** İsim ekranından oyuna. */
async function submitName(page, name) {
  await clearName(page);
  await typeKeys(page, name);
  await page.click('.arena-kbd [data-key="go"]');
}
async function playTaps(page, taps = 6) {
  await page.waitForFunction(() => document.querySelector('.arena-play')?.dataset.phase !== 'loading' && document.querySelector('.arena-play')?.dataset.phase !== 'countdown' || document.body.dataset.screen === 'arena.result', null, { timeout: 30000 });
  for (let i = 0; i < taps; i++) {
    if (!(await page.evaluate(() => document.querySelector('.arena-play')?.dataset.phase === 'playing'))) break;
    await page.mouse.click(960 + (i % 4) * 20, 560 + (i % 3) * 20);
    await sleep(70);
  }
}
async function finishGame(page, taps = 6) {
  await playTaps(page, taps);
  await waitScreen(page, 'arena.result', 40000);
  await sleep(1200);
}
async function fullRun(page, { name, mascot = 'kalp', taps = 6, gameId = '_test' }) {
  await toIntro(page, gameId);
  await toName(page, mascot);
  await submitName(page, name);
  await waitScreen(page, 'arena.play', 25000);
  await finishGame(page, taps);
}
const player = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('arena.player') || 'null'));
async function adminLogin(page, pin) {
  await page.evaluate(() => App.go('arena.admin'));
  await waitScreen(page, 'arena.admin');
  await sleep(500);
  for (const d of pin) await page.click(`.arena-pad [data-key="${d}"]`);
  await page.click('.arena-pad [data-key="go"]');
  await page.waitForSelector('.arena-admin', { timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('.arena-admin-recent .arena-empty')?.textContent.includes('Yükleniyor'), null, { timeout: 15000 }).catch(() => {});
  await sleep(600);
}

/** Önceki bölüm yarıda kalsa da ortak sunucu varsayılan durumda: Arena ve tüm oyunlar açık, ses açık (Node fetch, sayfasız). */
async function resetArenaSettings() {
  if (!ctx.s1) return;
  try {
    await fetch(new URL('api/arena/admin/settings', ctx.s1.url), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: new URL(ctx.s1.url).origin, 'x-arena-admin-pin': ctx.envFlow.pin }, body: JSON.stringify({ enabled: true, audio: true, games: { _test: true } }) });
  } catch { /* sunucu kapalı */ }
}
const crashLike = (e) => /Target page, context or browser has been closed|Target crashed|Page crashed|has been closed|crashed/.test(String(e?.message || e));
/** Tarayıcı yanıt vermiyorsa (çökme sonrası isConnected() bir süre true kalabiliyor) kapatıp yeniden başlatır. */
async function ensureBrowser(force = false) {
  if (!force) {
    try { const c = await ctx.browser.newContext(); await c.close(); return; } catch { /* yeniden başlat */ }
  }
  await ctx.browser.close().catch(() => {});
  ctx.browser = (await launchQaBrowser(ctx.pw, { args: FAKE_MEDIA })).browser;
}
async function section(name, fn) {
  if (!on(name)) return;
  const t0 = Date.now();
  console.log(`\n— ${name} —`);
  const mark = rep.results.length;
  const tagResults = () => { for (const r of rep.results.slice(mark)) r.section = name; };
  // Her bölüm taze tarayıcıda: Chromium'un paylaşılan belleği TMPDIR'deki (ör. FUSE) dosyalardadır ve uzun ömürlü
  // tarayıcıda bellek baskısıyla SIGBUS çökmesi olasılığı artar.
  await ensureBrowser(true);
  await resetArenaSettings();
  const SECTION_MS = 9 * 60000;
  const guarded = () => {
    const crash = new Promise((_, reject) => { ctx.onCrash = reject; });
    crash.catch(() => {});
    ctx.browser.once?.('disconnected', () => ctx.onCrash?.(new Error('Target page, context or browser has been closed (tarayıcı kapandı)')));
    return withTimeout(Promise.race([fn(), crash]), SECTION_MS, `bölüm ${name}`).finally(() => { ctx.onCrash = null; });
  };
  try { await guarded(); } catch (e0) {
    let e = e0;
    // Sekme / tarayıcı çöktüyse bölüm baştan denenir (en fazla 2 kez); önceki denemenin maddeleri atılır.
    for (let retry = 1; e && crashLike(e) && retry <= 2; retry++) {
      console.log(`  ! ${name}: sekme kapandı/çöktü (${ctx.crashes.join(', ') || 'kapanma'}); bölüm yeniden deneniyor (${retry}/2)`);
      ctx.facts.retried = [...(ctx.facts.retried || []), name];
      ctx.crashes = [];
      rep.results.splice(mark);
      try {
        for (const pg of [...ctx.pages]) await pg.context().close().catch(() => {});
        await ensureBrowser(true);
        await resetArenaSettings();
        await guarded(); e = null;
      } catch (e1) { e = e1; }
    }
    if (!e) { tagResults(); console.log(`  (${((Date.now() - t0) / 1000).toFixed(0)} sn)`); return; }
    let where = '';
    let i = 0;
    for (const pg of ctx.pages) { try { where += ` [${await pg.evaluate(() => `${document.body.dataset.screen}/${document.querySelector('.arena-play')?.dataset.phase || '-'}/${document.querySelector('.arena-name-msg')?.textContent || ''}`)}]`; await shot(pg, `HATA-${name}-${i++}`); } catch { /* kapalı */ } }
    rep.check(`${name}: beklenmeyen hata`, false, `${(e.stack || e.message).split('\n').slice(0, 3).join(' | ')} · ekranlar:${where}`);
  }
  tagResults();
  console.log(`  (${((Date.now() - t0) / 1000).toFixed(0)} sn)`);
}

/* ======================================================================== A2 / A3 */
async function sectionA() {
  // A3 — statik bütçe (arena:check) + çalışma anı (hub ilk yükünde Arena payı, tembel yükleme)
  const chk = spawnSync(process.execPath, ['scripts/arena/check.mjs'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  const line = /ilk yük: mevcut (\d+) KB, Arena eki ([\d.]+) KB \(%([\d.]+); sınır %5\)/.exec(chk.stdout || '');
  rep.check('A3 arena:check temiz ve ilk yük eki ≤ %5', chk.status === 0 && line && Number(line[3]) <= 5, line ? line[0] : (chk.stderr || chk.stdout).slice(0, 200));
  const { page, close } = await openPage(ctx.s1.url, { tag: 'A3' });
  try {
    await page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 30000 });
    await sleep(2000);
    const rows = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => ({ url: e.name, bytes: e.decodedBodySize || e.encodedBodySize || 0 })).concat([{ url: location.href, bytes: performance.getEntriesByType('navigation')[0]?.decodedBodySize || 0 }]));
    const isArena = (u) => /\/(arena\/|api\/arena\/)/.test(new URL(u).pathname);
    const arena = rows.filter((r) => isArena(r.url)).reduce((s, r) => s + r.bytes, 0);
    const base = rows.filter((r) => !isArena(r.url)).reduce((s, r) => s + r.bytes, 0);
    const lazy = rows.filter((r) => /\/arena\/(vendor\/|games\/|engine\/|core\/|ui\/(?!glyphs))/.test(r.url));
    rep.check('A3 çalışma anı: hub ilk yükünde Arena payı ≤ %5', arena / base <= 0.05, `Arena ${(arena / 1024).toFixed(1)} KB / mevcut ${(base / 1024).toFixed(0)} KB = %${((arena / base) * 100).toFixed(2)}`);
    rep.check('A3 hub açılışında oyun / three.js / Arena ekran kodu yüklenmiyor', lazy.length === 0, lazy.map((r) => r.url).join(', '));
  } finally { await close(); }

  // A2 — ARENA_ENABLED=false
  const envOff = serverEnv({ ARENA_ENABLED: 'false' });
  const off = await startServer(envOff.env);
  cleanups.push(() => { off.stop(); envOff.cleanup(); });
  try {
    const p = await openPage(off.url, { tag: 'A2' });
    try {
      await p.page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 30000 });
      await sleep(1500);
      const hub = await p.page.evaluate(() => ({ cards: document.querySelectorAll('.exp-card').length, arena: !!document.querySelector('.exp-card[data-go="arena.lobby"]'), state: window.ArenaBoot?.state }));
      rep.check('A2 ARENA_ENABLED=false: hub kartı görünmüyor', hub.cards === 4 && !hub.arena && hub.state?.enabled === false && hub.state?.mode === 'server', JSON.stringify(hub));
      await shot(p.page, 'a2-hub-arena-kapali');
      const routes = [];
      for (const h of ['#/arena', '#/arena/liderler', '#/arena/tv', '#/arena/_test', '#/arena/lezzet-kesici']) {
        await p.page.goto(`${off.url}?arena-dev=1${h}`, { waitUntil: 'load' });
        await p.page.waitForFunction(() => document.body.dataset.screen, null, { timeout: 30000 });
        await sleep(900);
        routes.push(await p.page.evaluate((hh) => ({ h: hh, screen: document.body.dataset.screen, hash: location.hash }), h));
      }
      rep.check('A2 /arena* rotaları (açılışta) hub\'a yönleniyor', routes.every((r) => r.screen === 'home' && r.hash === ''), JSON.stringify(routes));
      await p.page.evaluate(() => { location.hash = '#/arena/tv'; });
      await sleep(900);
      const live = await p.page.evaluate(() => { App.go('arena.lobby'); return new Promise((r) => setTimeout(() => r({ screen: document.body.dataset.screen, hash: location.hash }), 600)); });
      rep.check('A2 uygulama içinden #/arena ve App.go(\'arena.lobby\') da hub\'da kalıyor', live.screen === 'home' && live.hash === '', JSON.stringify(live));
      const cfg = await get(p.page, 'config');
      const mod = await post(p.page, 'moderate-name', { name: 'KEMAL' });
      const st = await post(p.page, 'runs/start', { gameId: '_test', playerId: crypto.randomUUID(), name: 'KEMAL', mascotId: 'gunes', nameToken: 'x' });
      rep.check('A2 sunucu: config.enabled=false, moderate-name ve runs/start 409', cfg.body?.enabled === false && mod.status === 409 && st.status === 409, `${cfg.body?.enabled}/${mod.status}/${st.status}`);
      // Ayar panelindeki "Yıldız Arena" sekmesi Arena kapalıyken de ekleniyor mu (bilgi)
      await p.page.click('.settings-fab');
      const frame = p.page.frameLocator('dialog.shared-settings-host iframe');
      await frame.locator('#settings .settings-nav').waitFor({ timeout: 20000 });
      await sleep(800);
      const tab = await frame.locator('[data-settings-tab="arena"]').count();
      ctx.facts.settingsTabWhenOff = tab > 0;
      const tabs = await frame.locator('[data-settings-tab]').count();
      rep.check('A2/B-7 ARENA_ENABLED=false iken ⚙ panelinde "Yıldız Arena" sekmesi yok (yönetim Arena\'yı açamaz; config yanıtında enabledEnv)', tab === 0 && tabs > 0, `${tab ? 'sekme görünüyor' : 'sekme yok'} · paneldeki diğer sekmeler ${tabs}`);
      await shot(p.page, 'a2-ayarlar-arena-kapali');
    } finally { await p.close(); }

    // Sunucu config yanıtı 1,2 sn'den geç gelirse (yavaş kiosk PC): istemci ne yapıyor?
    const slow = await ctx.browser.newContext({ viewport: VIEW });
    try {
      await slow.route('**/api/arena/config*', async (route) => { await sleep(1600); await route.continue().catch(() => {}); });
      const sp = await slow.newPage();
      watch(sp, 'A2-yavaş');
      await sp.goto(off.url, { waitUntil: 'load' });
      await sp.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 30000 });
      await sleep(2500);
      const st2 = await sp.evaluate(() => ({ cards: document.querySelectorAll('.exp-card').length, state: window.ArenaBoot?.state }));
      ctx.facts.slowConfig = st2;
      rep.check('A2 sunucu config yanıtı geç (1,6 sn) gelse de ARENA_ENABLED=false korunuyor', st2.cards === 4 && st2.state?.enabled === false, JSON.stringify(st2));
      await shot(sp, 'a2-yavas-config-arena-kapali');
    } finally { await slow.close(); }
  } finally { off.stop(); envOff.cleanup(); }
}

/* ======================================================================== B-1 (K-80): sunucu yapılandırması gecikmeli */
/** Sayfa içi kayıt (gerçek saat): Arena kartının ilk görünüşü, ekran / rota geçişleri ve `ArenaBoot.state` değişimleri. */
function B1_LOG() {
  if (window.__qaB1) return;
  const log = (window.__qaB1 = { card: null, screens: [], modes: [] });
  const tick = () => {
    const now = Date.now();
    if (log.card === null && document.querySelector('.exp-card[data-go="arena.lobby"]')) log.card = now;
    const s = document.body?.dataset.screen || '';
    if (s && log.screens[log.screens.length - 1]?.s !== s) log.screens.push({ s, t: now, hash: location.hash });
    const st = window.ArenaBoot?.state;
    const m = st ? `${st.enabled ? 'açık' : 'kapalı'}/${st.mode}` : 'yok';
    if (log.modes[log.modes.length - 1]?.m !== m) log.modes.push({ m, t: now });
  };
  setInterval(tick, 40);
  new MutationObserver(tick).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-screen'] });
}

/**
 * `/api/arena/config` yanıtı `delayMs` geciktirilir (ya da `status` ile hemen o kodla yanıtlanır). İlk istek istemcinin
 * 1,2 sn sınırında iptal edilir; arka plandaki yeniden deneme (2 / 5 / 10 … sn) gecikmeli yanıtı alır. `answers`: sayfaya
 * ulaşan config yanıtlarının (Node) zamanları; sayfa içi kayıtla aynı saat.
 */
async function configDelayPage(url, hash, tag, { delayMs = 2500, status = 0 } = {}) {
  const context = await ctx.browser.newContext({ viewport: VIEW, locale: 'tr-TR', timezoneId: 'Europe/Istanbul', colorScheme: 'dark' });
  const served = [];
  await context.route('**/api/arena/config*', async (route) => {
    const tReq = Date.now();
    if (status) {
      served.push({ tReq, status });
      await route.fulfill({ status, contentType: 'application/json', body: '{"error":"not_found"}' }).catch(() => {});
      return;
    }
    await sleep(delayMs);
    try { await route.continue(); served.push({ tReq, ok: true }); } catch { served.push({ tReq, ok: false }); }
  });
  await context.addInitScript(B1_LOG);
  const page = await context.newPage();
  watch(page, tag);
  ctx.pages.add(page);
  page.on('close', () => ctx.pages.delete(page));
  const answers = [];
  page.on('requestfinished', (r) => { if (/\/api\/arena\/config/.test(r.url())) answers.push(Date.now()); });
  const tNav = Date.now();
  await page.goto(`${url}${hash}`, { waitUntil: 'load', timeout: 60000 });
  const rel = (t) => (t ? `${((t - tNav) / 1000).toFixed(1)} sn` : '—');
  return { page, served, answers, tNav, rel, close: () => context.close().catch(() => {}) };
}

async function sectionB1G() {
  const DELAY = 2500;
  // 1) ARENA_ENABLED=true: hub Arena'sız açılır (yerel moda düşmeden), yanıt gelince kart eklenir.
  const a = await configDelayPage(ctx.s1.url, '', 'B1-açık', { delayMs: DELAY });
  try {
    await a.page.waitForFunction(() => window.__qaB1?.card !== null, null, { timeout: 40000 }).catch(() => {});
    await sleep(800);
    const log = await a.page.evaluate(() => window.__qaB1);
    const fin = await a.page.evaluate(() => ({ cards: document.querySelectorAll('.exp-card').length, state: window.ArenaBoot?.state, screen: document.body.dataset.screen }));
    const hubAt = log.screens.find((s) => s.s === 'home')?.t || null;
    const ans = a.answers[0] || null;
    const localSeen = log.modes.some((m) => m.m === 'açık/local');
    ctx.facts.b1Enabled = { hub: a.rel(hubAt), answer: a.rel(ans), card: a.rel(log.card), modes: log.modes.map((m) => `${m.m}@${a.rel(m.t)}`), requests: a.served.length };
    await shot(a.page, 'b1g-1-gecikmeli-config-kart-geldi');
    rep.check(`B1/K-80 sunucu config yanıtı ${DELAY / 1000} sn gecikince (ARENA_ENABLED=true): hub Arena'sız açılıyor, yerel moda hiç düşülmüyor; kart yanıt gelince (≤ 3 sn) ekleniyor`,
      !!(hubAt && ans && log.card) && hubAt < ans && log.card >= ans && log.card - ans <= 3000 && !localSeen && fin.cards === 5 && fin.state?.enabled === true && fin.state?.mode === 'server',
      `hub ${a.rel(hubAt)} · yanıt ${a.rel(ans)} · kart ${a.rel(log.card)} · durum ${log.modes.map((m) => `${m.m}@${a.rel(m.t)}`).join(' → ')} · config isteği ${a.served.length}, sayfaya ulaşan yanıt ${a.answers.length} (ilki 1,2 sn sınırında iptal) · son ${JSON.stringify(fin)}`);
  } finally { await a.close(); }

  // 2) Bekleyen #/arena/tv rotası: yanıt gelene dek hub, gelince TV açılır.
  const b = await configDelayPage(ctx.s1.url, '#/arena/tv', 'B1-tv', { delayMs: DELAY });
  try {
    await b.page.waitForFunction(() => document.body.dataset.screen === 'arena.tv', null, { timeout: 40000 }).catch(() => {});
    await b.page.waitForFunction(() => document.querySelector('.arena-tv'), null, { timeout: 40000 }).catch(() => {});
    await sleep(1500);
    const log = await b.page.evaluate(() => window.__qaB1);
    const fin = await b.page.evaluate(() => ({ screen: document.body.dataset.screen, hash: location.hash, tv: !!document.querySelector('.arena-tv') }));
    const tvAt = log.screens.find((s) => s.s === 'arena.tv')?.t || null;
    const first = log.screens[0] || {};
    const ans = b.answers[0] || null;
    await shot(b.page, 'b1g-2-bekleyen-tv-rotasi');
    rep.check(`B1/K-80 config ${DELAY / 1000} sn gecikmeli açılışta bekleyen #/arena/tv: yanıt gelene dek hub (rota korunur), yanıt gelince (≤ 3 sn) TV açılıyor`,
      first.s === 'home' && first.hash === '#/arena/tv' && !!(tvAt && ans) && tvAt >= ans && tvAt - ans <= 3000 && fin.screen === 'arena.tv' && fin.hash === '#/arena/tv' && fin.tv,
      `ilk ekran ${first.s} (${first.hash}) ${b.rel(first.t)} · yanıt ${b.rel(ans)} · TV ${b.rel(tvAt)} · son ${JSON.stringify(fin)}`);
  } finally { await b.close(); }

  // 3) ARENA_ENABLED=false: kart hiç görünmez, #/arena… rotaları hub'da biter (yanıt geldikten sonra rota temizlenir).
  const envOff = serverEnv({ ARENA_ENABLED: 'false' });
  const off = await startServer(envOff.env);
  cleanups.push(() => { off.stop(); envOff.cleanup(); });
  try {
    const res = [];
    for (const h of ['', '#/arena', '#/arena/tv']) {
      const c = await configDelayPage(off.url, h, 'B1-kapalı', { delayMs: DELAY });
      try {
        const t0 = Date.now();
        while (!c.answers.length && Date.now() - t0 < 30000) await sleep(200);
        await sleep(3000);
        const log = await c.page.evaluate(() => window.__qaB1);
        const fin = await c.page.evaluate(() => ({ screen: document.body.dataset.screen, hash: location.hash, cards: document.querySelectorAll('.exp-card').length, state: window.ArenaBoot?.state }));
        const arenaScreens = log.screens.filter((s) => s.s.startsWith('arena.')).map((s) => s.s);
        res.push({ h: h || '(hub)', ok: c.answers.length > 0 && log.card === null && !arenaScreens.length && fin.screen === 'home' && fin.hash === '' && fin.cards === 4 && fin.state?.enabled === false && fin.state?.mode === 'server', yanit: c.rel(c.answers[0]), kart: log.card ? c.rel(log.card) : 'hiç', arena: arenaScreens, son: `${fin.screen}${fin.hash} · ${fin.cards} kart · ${fin.state?.enabled ? 'açık' : 'kapalı'}/${fin.state?.mode}` });
        if (h === '#/arena/tv') await shot(c.page, 'b1g-3-arena-kapali-gecikmeli-tv-rotasi');
      } finally { await c.close(); }
    }
    rep.check(`B1/K-80 ARENA_ENABLED=false + config yanıtı ${DELAY / 1000} sn gecikmeli: Arena kartı hiç görünmüyor; #/arena ve #/arena/tv hub'da bitiyor (rota temizleniyor)`, res.every((r) => r.ok), JSON.stringify(res));
  } finally { off.stop(); envOff.cleanup(); }

  // 4) Yalnız HTTP 404 (backend yok, ör. statik barındırma) yerel mod demektir: kart açılışta, yeniden deneme yok.
  const d = await configDelayPage(ctx.s1.url, '', 'B1-404', { status: 404 });
  try {
    await d.page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 40000 });
    await sleep(4000);
    const log = await d.page.evaluate(() => window.__qaB1);
    const fin = await d.page.evaluate(() => ({ cards: document.querySelectorAll('.exp-card').length, state: window.ArenaBoot?.state }));
    const hubAt = log.screens.find((s) => s.s === 'home')?.t || null;
    rep.check('B1/K-80 config HTTP 404 (backend yok) → yerel mod: kart açılışta görünüyor, durum açık/local, yeniden deneme yok',
      fin.cards === 5 && fin.state?.enabled === true && fin.state?.mode === 'local' && log.card !== null && hubAt !== null && log.card - hubAt <= 1500 && d.served.length === 1,
      `hub ${d.rel(hubAt)} · kart ${d.rel(log.card)} · config isteği ${d.served.length} · son ${JSON.stringify(fin)}`);
  } finally { await d.close(); }
}

/* ======================================================================== D (API) */
async function sectionD() {
  const { page, close } = await openPage(ctx.s1.url, { tag: 'D' });
  try {
    const cfg = await get(page, 'config');
    rep.check('D4 kurulum: Content Safety ve Foundry "tanımlı" ama erişilemez (kapalı port, rastgele anahtar)', cfg.body?.moderation?.contentSafety === 'configured' && cfg.body?.moderation?.foundry === 'configured', JSON.stringify(cfg.body?.moderation));
    const rejected = VECTORS.check.filter((v) => v.expect === 'blocked' || v.expect === 'reserved');
    const accepted = ['IŞIK', 'NAZİF', 'KEMAL', 'AMİNE', 'MİRSAT', 'GOFRET USTASI', 'HALLEY FAN', 'TAKIM 7'];
    const bad = [], leaks = [];
    for (const v of rejected) {
      const r = await post(page, 'moderate-name', { name: v.input });
      if (r.status !== 200 || r.body?.allowed !== false || r.body?.code !== v.expect || r.body?.checks?.contentSafety !== 'not_run' || r.body?.checks?.foundry !== 'not_run') bad.push(`#${rejected.indexOf(v)}:${r.status}/${r.body?.code}/${r.body?.checks?.contentSafety}`);
      const msg = String(r.body?.message || '');
      const tokens = displayName(v.input).split(/[^A-Za-zÇĞİÖŞÜçğıöşü0-9]+/).filter((t) => t.length >= 3);
      if (![MESSAGES.blocked, MESSAGES.reserved].includes(msg) || tokens.some((t) => msg.toLocaleUpperCase('tr-TR').includes(t))) leaks.push(`#${rejected.indexOf(v)}`);
    }
    const reservedNames = rejected.filter((v) => v.expect === 'reserved').map((v) => v.input);
    rep.check(`D1 06 §D red örnekleri (test-vectors: ${rejected.length - reservedNames.length} uygunsuz + ${reservedNames.length} ayrılmış: ${reservedNames.join(', ')}) API'de reddedildi, dış katman çağrılmadı`, !bad.length, bad.join(' '));
    rep.check('D3 red mesajı yalnız iki sabit metinden biri; takılan kelimeyi içermiyor', !leaks.length, leaks.join(' '));
    const accBad = [];
    for (const n of accepted) {
      const r = await post(page, 'moderate-name', { name: n });
      if (!(r.status === 200 && r.body?.allowed === true && r.body.name === n && r.body.moderation === 'local' && /^v1\.\d+\.local\./.test(r.body.nameToken || '') && ['error', 'timeout'].includes(r.body.checks?.contentSafety) && ['error', 'timeout'].includes(r.body.checks?.foundry))) accBad.push(`${n}:${r.status}/${r.body?.code}/${r.body?.moderation}/${r.body?.checks?.contentSafety}`);
    }
    rep.check(`D2+D4 kabul örnekleri (${accepted.join(', ')}) erişilemeyen K2/K3 ile moderation 'local' ve jetonla kabul`, !accBad.length, accBad.join(' '));
    // C3/C4 API tarafı
    const fmt = {};
    for (const [n, exp] of [['A', 'min'], ['ABCDEFGHIJKLM', 'max'], ['ALİ😀', 'chars'], ['ALİ#VELİ', 'chars'], ['A B C D', 'spaces']]) {
      const r = await post(page, 'moderate-name', { name: n });
      fmt[n] = `${r.body?.code}/${r.body?.reason}`;
      if (!(r.body?.allowed === false && r.body?.code === 'format' && r.body?.reason === exp)) fmt[n] += ' ✗';
    }
    rep.check('C3 API: 1 karakter, 13 karakter, emoji / sembol, 3 boşluk reddediliyor (biçim)', !Object.values(fmt).some((x) => x.endsWith('✗')), JSON.stringify(fmt));
    const sp = await post(page, 'moderate-name', { name: '  GOFRET    USTASI ' });
    const up = { mirsat: (await post(page, 'moderate-name', { name: 'mirsat' })).body?.name, isik: (await post(page, 'moderate-name', { name: 'ışık' })).body?.name, ilk: (await post(page, 'moderate-name', { name: 'iğde ılık' })).body?.name };
    rep.check('C3 API: ardışık / baş-son boşluklar teke iniyor', sp.body?.allowed && sp.body?.name === 'GOFRET USTASI', String(sp.body?.name));
    rep.check('C4 API: tr-TR büyük harf ("mirsat"→MİRSAT, "ışık"→IŞIK)', up.mirsat === 'MİRSAT' && up.isik === 'IŞIK' && up.ilk === 'İĞDE ILIK', JSON.stringify(up));

    // D5 — süre (bu ortamda dış katmanlar erişilemez: yerel ölçüm, bilgi amaçlı)
    const times = [];
    for (let i = 0; i < 10; i++) { const t0 = Date.now(); await post(page, 'moderate-name', { name: `KEMAL ${i}` }); times.push(Date.now() - t0); }
    times.sort((a, b) => a - b);
    ctx.facts.moderationMedianMs = times[5];
    rep.check('D5 (bilgi) moderate-name medyanı bu ortamda < 1,5 sn (canlı Azure ile kioskta ölçülmeli)', times[5] < 1500, `medyan ${times[5]} ms (10 deneme; K2/K3 bağlantı reddi)`);

    // D6 — jeton
    const pid = crypto.randomUUID();
    const mod = await post(page, 'moderate-name', { name: 'KEMAL' });
    const other = await post(page, 'moderate-name', { name: 'NAZİF' });
    const tok = mod.body.nameToken;
    const [, exp, lvl, sig] = /^v1\.(\d+)\.(\w+)\.(.+)$/.exec(tok);
    const flip = (s) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    const cases = {
      yok: { gameId: '_test', playerId: pid, name: 'KEMAL', mascotId: 'gunes' },
      sahte: { gameId: '_test', playerId: pid, name: 'KEMAL', mascotId: 'gunes', nameToken: `v1.${exp}.${lvl}.${crypto.randomBytes(32).toString('base64url')}` },
      imzaBozuk: { gameId: '_test', playerId: pid, name: 'KEMAL', mascotId: 'gunes', nameToken: `v1.${exp}.${lvl}.${flip(sig)}` },
      duzeyDegisik: { gameId: '_test', playerId: pid, name: 'KEMAL', mascotId: 'gunes', nameToken: `v1.${exp}.full.${sig}` },
      sureUzatilmis: { gameId: '_test', playerId: pid, name: 'KEMAL', mascotId: 'gunes', nameToken: `v1.${Number(exp) + 3600}.${lvl}.${sig}` },
      baskaIsim: { gameId: '_test', playerId: pid, name: 'KEMAL', mascotId: 'gunes', nameToken: other.body.nameToken },
    };
    const st = {};
    for (const [k, body] of Object.entries(cases)) { const r = await post(page, 'runs/start', body); st[k] = `${r.status}/${r.body?.error}`; }
    const ok = await post(page, 'runs/start', { ...cases.yok, nameToken: tok });
    rep.check('D6 runs/start: jetonsuz, sahte, imzası/düzeyi/süresi değiştirilmiş ve başka isme ait jeton → 403', Object.values(st).every((x) => x === '403/name_token') && ok.status === 201, `${JSON.stringify(st)} · geçerli jeton ${ok.status}`);

    // D4 — K2/K3 yanıt vermeyen (kara delik) uç noktalarla: bütçe ve 'local'
    const hole = net.createServer((sock) => { sock.on('error', () => {}); /* hiç yanıt yok */ });
    await new Promise((r) => hole.listen(0, '127.0.0.1', r));
    const hp = hole.address().port;
    const envBh = serverEnv({ CONTENT_SAFETY_ENDPOINT: `https://127.0.0.1:${hp}`, CONTENT_SAFETY_KEY: crypto.randomBytes(24).toString('hex'), FOUNDRY_ENDPOINT: `https://127.0.0.1:${hp}`, FOUNDRY_API_KEY: crypto.randomBytes(24).toString('hex'), ARENA_MODERATION_DEPLOYMENT: `qa-${crypto.randomBytes(3).toString('hex')}` });
    const bh = await startServer(envBh.env);
    try {
      const p2 = await openPage(bh.url, { tag: 'D4-karadelik', wait: false });
      try {
        await p2.page.waitForFunction(() => document.body.dataset.screen, null, { timeout: 30000 });
        const times = [];
        let r = null;
        for (const n of ['AYŞE', 'KEMAL']) {
          const t0 = Date.now();
          r = await post(p2.page, 'moderate-name', { name: n });
          times.push({ rt: Date.now() - t0, server: r.body?.ms });
        }
        const t1 = Date.now();
        const blk = await post(p2.page, 'moderate-name', { name: rejected[0].input });
        const blkMs = Date.now() - t1;
        ctx.facts.blackHole = times;
        rep.check('D4 K2/K3 hiç yanıt vermezken: temiz isim sunucu bütçesi (3 sn) içinde moderation \'local\' ile kabul, uygunsuz isim anında red', r.body?.allowed && r.body.moderation === 'local' && times.every((t) => t.server <= 3200 && t.rt < 4500) && blk.body?.allowed === false && blkMs < 1000, `${times.map((t) => `sunucu ${t.server} ms / tur ${t.rt} ms`).join(' · ')} · ${r.body?.checks?.contentSafety}/${r.body?.checks?.foundry} · red ${blk.body?.code} ${blkMs} ms`);
      } finally { await p2.close(); }
    } finally { bh.stop(); envBh.cleanup(); hole.close(); }
  } finally { await close(); }
}

/* ======================================================================== C (maskot + isim) */
async function sectionC() {
  const { page, close } = await openPage(ctx.s1.url, { hash: '#/arena/_test', tag: 'C' });
  try {
    await waitScreen(page, 'arena.intro', 30000);
    await sleep(600);
    await page.click('.screen.is-in [data-act="play"]');
    await waitScreen(page, 'arena.mascot');
    await sleep(900);
    await shot(page, 'c1-maskot');
    const m = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('[data-mascot]')];
      const norm = (h) => h.replace(/(id="|url\(#|href="#)[^")]+/g, '$1X');
      const glyph = (id) => { const d = document.createElement('div'); d.innerHTML = personaGlyph(id); return norm(d.innerHTML); };
      const persona = ['sun', 'layers', 'heart', 'comet'];
      const hues = PRODUCTS.map((p) => p.persona.hue.join(','));
      return {
        ids: cards.map((c) => c.dataset.mascot),
        sizes: cards.map((c) => { const r = c.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }),
        same: cards.slice(0, 4).map((c, i) => norm(c.querySelector('.persona-orb').innerHTML) === glyph(persona[i])),
        hues: cards.slice(0, 4).map((c, i) => { const st = c.querySelector('.persona-orb').getAttribute('style'); return st.includes(PRODUCTS[i].persona.hue[0]) && st.includes(PRODUCTS[i].persona.hue[1]); }),
        productHues: hues,
      };
    });
    rep.check('C1 6 maskot görünüyor (config sırasıyla)', m.ids.join() === CONFIG.mascots.map((x) => x.id).join(), m.ids.join());
    rep.check('C1 ilk 4 maskot Tatlı Anı Stüdyosu karakter küreleri (aynı SVG + aynı renk çifti)', m.same.every(Boolean) && m.hues.every(Boolean), `svg ${m.same} · renk ${m.hues}`);
    rep.check('C1 maskot kartları ≥ 220×220 px', m.sizes.every(([w, h]) => w >= 220 && h >= 220), JSON.stringify(m.sizes));

    await page.click('.screen.is-in [data-mascot="kuyruklu"]');
    await waitScreen(page, 'arena.name');
    await sleep(800);
    // C2 — klavye düzeni
    const rows = await page.evaluate(() => [...document.querySelectorAll('.arena-kbd .kbd-row')].map((r) => [...r.querySelectorAll('[data-key]')].map((k) => k.dataset.key)));
    const expect = [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'], ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', 'Ğ', 'Ü'], ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Ş', 'İ'], ['Z', 'X', 'C', 'V', 'B', 'N', 'M', 'Ö', 'Ç'], [' ', 'back', 'go']];
    rep.check('C2 ekran klavyesi spec 01 §3.2 Türkçe Q düzeni (rakam satırı + BOŞLUK / SİL / TAMAM)', JSON.stringify(rows) === JSON.stringify(expect), JSON.stringify(rows.map((r) => r.join(''))));
    const keyH = await page.evaluate(() => Math.min(...[...document.querySelectorAll('.arena-kbd .key')].map((k) => k.getBoundingClientRect().height)));
    rep.check('C2 klavye tuşları ≥ 72 px', keyH >= 72, `en kısa ${keyH.toFixed(1)} px`);
    await typeKeys(page, 'I');
    const v1 = await nameValue(page);
    await typeKeys(page, 'İ');
    const v2 = await nameValue(page);
    rep.check('C2 I ve İ ayrı tuş ve doğru harf', v1 === 'I' && v2 === 'Iİ', `${v1} → ${v2}`);
    // ⌫ kısa basış 1 siler; basılı tutunca seri siler
    await typeKeys(page, 'ABCDEFGH');
    const before = (await nameValue(page)).length;
    await page.click('.arena-kbd [data-key="back"]');
    const afterTap = (await nameValue(page)).length;
    const box = await page.locator('.arena-kbd [data-key="back"]').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await sleep(1100);
    await page.mouse.up();
    const afterHold = (await nameValue(page)).length;
    rep.check('C2 ⌫ kısa basış 1 harf, basılı tutunca seri siliyor', before - afterTap === 1 && afterHold <= Math.max(0, afterTap - 6), `${before} → ${afterTap} → ${afterHold}`);
    await clearName(page);
    // Fiziksel klavye: tr-TR büyük harf, Backspace, emoji / sembol girilemez, Enter = Tamam, Esc = Geri
    await page.keyboard.type('mirsat');
    const phys = await nameValue(page);
    await page.keyboard.type('😀@#!.,-_*');
    await physicalKeys(page, '€$|');
    const physSym = await nameValue(page);
    for (let i = 0; i < 6; i++) await page.keyboard.press('Backspace');
    await physicalKeys(page, 'ışık');
    const isik = await nameValue(page);
    rep.check('C4 fiziksel klavye: "mirsat" → MİRSAT, "ışık" → IŞIK (tr-TR)', phys === 'MİRSAT' && isik === 'IŞIK', `${phys} / ${isik}`);
    rep.check('C3 emoji ve semboller girilemiyor (fiziksel klavye; ekran klavyesinde sembol tuşu yok)', physSym === 'MİRSAT' && !rows.flat().some((k) => /[^A-ZÇĞİÖŞÜ0-9]/.test(k) && !['back', 'go', ' '].includes(k)), physSym);
    await clearName(page);
    // C3 — 1 karakter, 13 karakter, ardışık boşluk
    await typeKeys(page, 'A');
    const one = await page.evaluate(() => ({ disabled: document.querySelector('.arena-kbd .key.go').disabled, msg: document.querySelector('.arena-name-msg').textContent, counter: document.querySelector('.arena-counter').textContent }));
    await shot(page, 'c3-isim-1-karakter');
    await page.click('.arena-kbd [data-key="go"]', { force: true });
    await page.keyboard.press('Enter');
    await sleep(600);
    const stay1 = await screenOf(page);
    await typeKeys(page, 'BCDEFGHIJKLM');
    const thirteen = await page.evaluate(() => ({ v: document.querySelector('.arena-name-input .ni-text').textContent, counter: document.querySelector('.arena-counter').textContent, disabled: document.querySelector('.arena-kbd .key.go').disabled }));
    await shot(page, 'c3-isim-13-karakter');
    rep.check('C3 1 karakter kabul edilmiyor (Tamam pasif, "En az 2 karakter.")', one.disabled && one.msg === MESSAGES.min && stay1 === 'arena.name', JSON.stringify(one));
    rep.check('C3 13. karakter girilmiyor (12/12) — 13 karakterli isim oluşamaz', thirteen.v === 'ABCDEFGHIJKL' && thirteen.counter === '12/12' && !thirteen.disabled, JSON.stringify(thirteen));
    await clearName(page);
    await page.click('.arena-kbd [data-key=" "]');
    await typeKeys(page, 'GOFRET');
    await page.click('.arena-kbd [data-key=" "]');
    await page.click('.arena-kbd [data-key=" "]');
    await page.keyboard.press('Space');
    await typeKeys(page, 'USTASI');
    const spaced = await nameValue(page);
    rep.check('C3 baştaki ve ardışık boşluklar teke iniyor (ekran + fiziksel klavye)', spaced === 'GOFRET USTASI', JSON.stringify(spaced));
    await page.keyboard.press('Escape');
    await waitScreen(page, 'arena.mascot');
    rep.check('C2 fiziksel klavye Esc = Geri (maskot ekranı)', (await screenOf(page)) === 'arena.mascot');
    await page.click('.screen.is-in [data-mascot="kalp"]');
    await waitScreen(page, 'arena.name');
    await sleep(400);

    // D1/D3 UI — klavyeyle yazılabilen uygunsuz / ayrılmış örnekler
    // Ekran klavyesiyle yazılabilenler: izinli harfler, ≤ 12 karakter (boşluk hariç) ve ≤ 2 boşluk (K-41; daha çok boşluklu
    // örnekler — ör. harfleri boşlukla ayrılmış küfür — klavyeyle oluşamaz, API'de D1 ile denenir).
    const typable = VECTORS.check.filter((v) => (v.expect === 'blocked' || v.expect === 'reserved') && /^[A-ZÇĞİÖŞÜ0-9 ]+$/.test(v.input) && displayName(v.input).replace(/ /g, '').length <= 12 && (displayName(v.input).match(/ /g) || []).length <= 2);
    const pick = [...typable.filter((v) => v.expect === 'blocked').slice(0, 4), ...typable.filter((v) => v.expect === 'reserved' && ['ADMIN', 'MICROSOFT', 'ÜLKER'].includes(v.input))];
    const ui = [];
    for (const v of pick) {
      await page.evaluate(() => { document.querySelector('.screen[data-screen="arena.name"]:not(.is-leaving)').dataset.qaOld = '1'; });
      await submitName(page, v.input);
      await page.waitForFunction(() => { const sc = document.querySelector('.screen[data-screen="arena.name"]:not(.is-leaving):not([data-qa-old])'); return sc && document.body.dataset.screen === 'arena.name' && sc.querySelector('.arena-name-msg')?.textContent; }, null, { timeout: 20000 }).catch(() => {});
      const st = await page.evaluate(() => ({ screen: document.body.dataset.screen, msg: document.querySelector('.arena-name-msg')?.textContent || '', kept: document.querySelector('.arena-name-input .ni-text')?.textContent || '' }));
      const want = v.expect === 'reserved' ? MESSAGES.reserved : MESSAGES.blocked;
      ui.push({ ok: st.screen === 'arena.name' && st.msg === want && st.kept === v.input, kind: v.expect, n: v.input.length });
      if (v === pick[0]) await shot(page, 'd1-isim-reddedildi');
      if (v.expect === 'reserved' && !ui.some((x) => x.shot)) { await shot(page, 'd1-isim-ayrilmis'); ui[ui.length - 1].shot = true; }
    }
    rep.check(`D1 UI: ${pick.length} uygunsuz / ayrılmış isim ekranda reddedildi (ADMIN, MICROSOFT, ÜLKER dahil); isim alanı temizlenmedi`, ui.length >= 5 && ui.every((x) => x.ok), JSON.stringify(ui));
    rep.check('D3 UI: red mesajı sabit; kelimeyi göstermiyor', ui.every((x) => x.ok));

    // D2 UI — "GOFRET USTASI" (boşluklu) ve "TAKIM 7" (rakamlı) ekrandan kabul
    await submitName(page, 'TAKIM 7');
    await waitScreen(page, 'arena.validating', 20000);
    const val = await page.evaluate(() => ({ line: document.querySelector('.gen-model b')?.textContent, lead: document.querySelector('.arena-validating-lead')?.textContent }));
    await page.waitForFunction(() => document.querySelectorAll('.gen-stage.is-skip').length === 2, null, { timeout: 15000 }).catch(() => {});
    const skips = await page.evaluate(() => [...document.querySelectorAll('.gen-stage')].map((li) => `${li.className.replace('gen-stage', '').trim()}:${li.querySelector('.arena-stage-note')?.textContent || ''}`));
    await shot(page, 'd4-dogrulama-katmanlar-atlandi');
    rep.check('I2 doğrulama ekranında "Azure AI Content Safety · Microsoft Foundry" satırı', val.line === 'Azure AI Content Safety · Microsoft Foundry' && /Azure AI Content Safety ve Microsoft Foundry/.test(val.lead || ''), JSON.stringify(val));
    rep.check('D4 doğrulama ekranı: K2/K3 erişilemezken "atlandı" görünüyor, isim yine de kabul', skips[0].startsWith('is-done') && skips.slice(1).every((x) => x.includes('is-skip') && x.endsWith(TXT.validating.skipped)), skips.join(' | '));
    await waitScreen(page, 'arena.play', 20000);
    const pl = await player(page);
    rep.check('D2 UI: "TAKIM 7" kabul; oyuncu jetonu moderation \'local\'', pl?.name === 'TAKIM 7' && pl.moderation === 'local' && !!pl.nameToken, JSON.stringify({ name: pl?.name, moderation: pl?.moderation }));
  } finally { await close(); }
  // Tatlı Anı Stüdyosu karakterleriyle yan yana kanıt görüntüsü (yalnız kanıt; C1 denetimi DOM'dan). Ana sekme kapandıktan
  // sonra açılır: bu makinede iki sekme aynı anda açıkken sekme çökebiliyordu.
  const ref = await ctx.browser.newContext({ viewport: VIEW });
  try {
    const rp = await ref.newPage();
    await rp.goto(ctx.s1.url, { waitUntil: 'load' });
    await rp.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 30000 });
    await rp.evaluate(() => App.go('photo.quiz'));
    await sleep(1800);
    await safeShot(rp, path.join(ctx.shots, 'c1-referans-tatli-ani-karakterleri.png'));
  } catch { /* kanıt görüntüsü alınamadı */ } finally { await ref.close().catch(() => {}); }
}

/* ======================================================================== B (akış) + I1/I3 + H5 */
async function sectionB() {
  const { page, context, close } = await openPage(ctx.s1.url, { tag: 'B', init: [AUDIO_HOOK] });
  try {
    await page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 30000 });
    await sleep(1200);
    // Arena performans modu kapalı (kurulumda). Kioskun yazılım-çizim "lite" sınıfı (K-54) korunur: ekran geçişleri aynıdır,
    // yalnız ortam animasyonları ve backdrop-filter kapalıdır (bu makinede çizim yükünü ve çökme riskini azaltır).
    await page.evaluate(() => {
      window.__qaScreens = [];
      window.__qaTrans = [];
      window.__qaSounds = [];
      const fp = () => `${document.body.dataset.screen}|${document.querySelector('.screen.is-in')?.innerText.length || 0}|${document.querySelectorAll('.is-selected,.is-press,.is-shake,.is-error,.is-done,.is-active,.is-skip,.is-hit,.is-bump').length}|${document.querySelector('#modal-root')?.className}|${document.querySelector('.cam-count')?.textContent || ''}|${document.querySelector('.arena-name-msg')?.textContent || ''}|${document.querySelector('[data-phase]')?.dataset.phase || ''}`;
      // Görsel değişiklik sesten hemen önce de olabilir (ör. seçim sınıfı aynı işleyicide, sesten önce eklenir):
      // 100 ms'lik parmak izi geçmişi tutulur; sesin ±500 ms çevresinde değişiklik varsa ses tek bilgi kaynağı değildir.
      const hist = [];
      setInterval(() => { hist.push({ t: performance.now(), f: fp() }); if (hist.length > 60) hist.shift(); }, 100);
      for (const k of Object.keys(Sound)) {
        const o = Sound[k];
        Sound[k] = function (...a) {
          const t = performance.now(), at = fp();
          const rec = { k, screen: document.body.dataset.screen, changed: hist.some((h) => h.t >= t - 600 && h.f !== at) };
          window.__qaSounds.push(rec);
          setTimeout(() => { rec.changed = rec.changed || fp() !== at; }, 500);
          return o.apply(this, a);
        };
      }
      new MutationObserver(() => { const s = document.body.dataset.screen; const l = window.__qaScreens; if (l[l.length - 1] !== s) l.push(s); }).observe(document.body, { attributes: true, attributeFilter: ['data-screen'] });
      // B-8: ilk Arena ekranı tembel modüller yüklenirken boş kalmasın (kioskun .spinner'ı + "Yükleniyor…").
      window.__qaLoading = [];
      new MutationObserver((muts) => {
        for (const m of muts) for (const n of m.addedNodes) {
          const el = n instanceof HTMLElement ? (n.matches('.arena-loading') ? n : n.querySelector?.('.arena-loading')) : null;
          if (!el) continue;
          const cs = getComputedStyle(el), sp = el.querySelector('.spinner');
          window.__qaLoading.push({ screen: document.body.dataset.screen, spinner: !!sp && getComputedStyle(sp).display !== 'none', text: el.textContent.trim(), visible: cs.display !== 'none' && cs.visibility === 'visible' && el.getBoundingClientRect().height > 0 });
        }
      }).observe(document.getElementById('stage'), { childList: true, subtree: true });
      window.__qaPhases = []; window.__qaCount = []; window.__qaCd = null;
      new MutationObserver(() => {
        const play = document.querySelector('.arena-play');
        const ph = play?.dataset.phase;
        if (ph && window.__qaPhases[window.__qaPhases.length - 1] !== ph) {
          window.__qaPhases.push(ph);
          if (ph === 'countdown' && !window.__qaCd) window.__qaCd = { topbar: getComputedStyle(document.getElementById('topbar')).visibility, blur: getComputedStyle(play.querySelector('.arena-stage')).filter };
        }
        const t = document.querySelector('.cam-count')?.textContent;
        if (t && window.__qaCount[window.__qaCount.length - 1] !== t) window.__qaCount.push(t);
      }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-phase'], childList: true, characterData: true });
      new MutationObserver((muts) => {
        for (const m of muts) for (const n of m.addedNodes) {
          if (!(n instanceof HTMLElement) || !n.classList.contains('screen')) continue;
          const rec = { id: n.dataset.screen, dur: getComputedStyle(n).transitionDuration, start: getComputedStyle(n).opacity, anims: [], leaving: 0, ops: [] };
          window.__qaTrans.push(rec);
          // Etkin animasyonlar (Web Animations API): ekranın opaklık/konum geçişi, eski ekranın çıkışı ve .rise girişleri.
          // Pencere ilk örnekten başlar: ilk Arena ekranında modüller yüklenirken ana iş parçacığı saniyelerce meşgul olabilir.
          let t0 = null;
          const look = setInterval(() => {
            if (t0 === null) t0 = performance.now();
            const op = Number(getComputedStyle(n).opacity);
            if (rec.ops[rec.ops.length - 1] !== op) rec.ops.push(op);
            for (const a of document.getAnimations()) {
              const t = a.effect?.target;
              if (!t) continue;
              const k = a.transitionProperty ? `geçiş:${a.transitionProperty}` : `animasyon:${a.animationName}`;
              if ((t === n || n.contains(t)) && !rec.anims.includes(k)) rec.anims.push(k);
              else if (t.classList?.contains('is-leaving') && a.transitionProperty) rec.leaving++;
            }
            if (n.classList.contains('is-leaving') || !n.isConnected || performance.now() - t0 > 8000) clearInterval(look);
          }, 120);
        }
      }).observe(document.getElementById('stage'), { childList: true });
    });
    await hubCard(page);
    const hubCards = await page.locator('.exp-card').count();
    await shot(page, 'b1-01-hub');
    await page.click('.exp-card[data-go="arena.lobby"]');
    const tLobby = Date.now();
    await waitScreen(page, 'arena.lobby', 60000);
    ctx.facts.firstLobbyMs = Date.now() - tLobby;
    const loading = await page.evaluate(() => window.__qaLoading);
    ctx.facts.firstLoading = loading;
    rep.check('B1/B-8 ilk Arena ekranı yüklenirken boş değil: kioskun yükleniyor göstergesi (.spinner) + "Yükleniyor…"', loading.length > 0 && loading[0].screen === 'arena.lobby' && loading[0].spinner && loading[0].visible && loading[0].text === 'Yükleniyor…', `${JSON.stringify(loading[0] || null)} · ilk lobi ${ctx.facts.firstLobbyMs} ms`);
    await sleep(1500);
    const lobby = await page.evaluate(() => ({ hash: location.hash, chip: document.querySelector('.arena-copilot')?.textContent.trim(), chipLogo: !!document.querySelector('.arena-copilot svg, .arena-copilot .ms-logo'), test: document.querySelector('.arena-game-card[data-game="_test"]')?.dataset.state }));
    await shot(page, 'b1-02-lobi');
    rep.check('B1 hub (5 kart) → Yıldız Arena kartı → lobi (#/arena)', hubCards === 5 && lobby.hash === '#/arena' && lobby.test === 'ready', JSON.stringify({ hubCards, ...lobby }));
    rep.check(`I1 lobi: "${TXT.copilotChip}" chip'i (Microsoft logosuyla)`, lobby.chip === TXT.copilotChip && lobby.chipLogo, String(lobby.chip));
    await page.click('.arena-game-card[data-game="_test"]');
    await waitScreen(page, 'arena.intro');
    await sleep(1300);
    const intro = await page.evaluate(() => ({ chip: document.querySelector('.arena-copilot')?.textContent.trim(), howto: document.querySelectorAll('.arena-howto-card').length, board: !!document.querySelector('.arena-board .arena-tabs'), title: document.querySelector('#topbar .tb-exp b')?.textContent }));
    await shot(page, 'b1-03-intro');
    rep.check('I1 INTRO: Copilot chip\'i; 3 "Nasıl oynanır" kartı + ilk 10 (Bugün / Tüm etkinlik)', intro.chip === TXT.copilotChip && intro.howto === 3 && intro.board, JSON.stringify(intro));
    rep.check('B1 başlıkta "Yıldız Arena · {Oyun adı}"', intro.title === 'Yıldız Arena · Test Oyunu', String(intro.title));
    await page.click('.screen.is-in [data-act="play"]');
    await waitScreen(page, 'arena.mascot');
    await sleep(1000);
    const steps = {};
    const stepState = () => page.evaluate(() => [...document.querySelectorAll('#topbar .steps .step')].map((s) => `${s.className.replace('step', '').trim() || '-'}${s.querySelector('svg') && s.classList.contains('is-done') ? '✓' : ''}${s.getAttribute('aria-current') ? '*' : ''}`).join(' '));
    steps.mascot = await stepState();
    await shot(page, 'b1-04-maskot');
    await page.click('.screen.is-in [data-mascot="roket"]');
    await waitScreen(page, 'arena.name');
    await sleep(900);
    steps.name = await stepState();
    await typeKeys(page, 'AYŞE');
    await shot(page, 'b1-05-isim');
    await page.click('.arena-kbd [data-key="go"]');
    await waitScreen(page, 'arena.validating');
    steps.validating = await stepState();
    await shot(page, 'b1-06-dogrulama');
    await waitScreen(page, 'arena.play', 20000);
    await playTaps(page, 14);
    await shot(page, 'b1-08-oyun');
    await waitScreen(page, 'arena.result', 30000);
    await sleep(1800);
    steps.result = await stepState();
    const res = await page.evaluate(() => ({ chip: document.querySelector('.arena-copilot')?.textContent.trim(), tips: [...document.querySelectorAll('.arena-tips .tip p b')].map((b) => b.textContent), head: document.querySelector('.arena-tips .tips-head')?.textContent, me: document.querySelectorAll('.arena-board .arena-row.is-me').length, ranks: document.querySelector('.arena-ranks')?.textContent.replace(/\s+/g, ' ') }));
    await shot(page, 'b1-09-skor');
    const seq = await page.evaluate(() => window.__qaScreens);
    const phases = await page.evaluate(() => window.__qaPhases);
    const counts = await page.evaluate(() => window.__qaCount);
    const cd = (await page.evaluate(() => window.__qaCd)) || {};
    const want = ['arena.lobby', 'arena.intro', 'arena.mascot', 'arena.name', 'arena.validating', 'arena.play', 'arena.result'];
    rep.check('B1 akış sırası: lobi → INTRO → maskot → isim → doğrulama → 3-2-1 → oyun → skor', JSON.stringify(seq.slice(-want.length)) === JSON.stringify(want) && JSON.stringify(phases.filter((x) => x !== 'loading')) === '["countdown","playing","submitting"]' && JSON.stringify(counts.slice(0, 4)) === JSON.stringify(['3', '2', '1', TXT.play.start]), `${seq.join(' → ')} · evre ${phases.join('→')} · sayaç ${counts.join(' ')}`);
    const trans = await page.evaluate(() => window.__qaTrans);
    const animated = trans.filter((t) => want.includes(t.id));
    // Ara opaklık örneği ya da etkin opaklık geçişi (ağır ekranlarda — oyun yüklenirken — 120 ms örnekleme ara değeri kaçırabilir).
    const okAnim = (t) => t.start === '0' && t.ops.includes(1) && (t.ops.some((o) => o > 0 && o < 1) || t.anims.includes('geçiş:opacity')) && /0\.55s/.test(t.dur) && t.anims.some((a) => /geçiş:(opacity|transform)/.test(a)) && (t.id === 'arena.play' || t.anims.includes('animasyon:rise'));
    rep.check('B1 her geçiş animasyonlu (yeni ekran 0 → ara opaklık → 1 geçişi 0,55–0,75 sn, eski ekran solarak çıkıyor, içerik .rise ile kademeli giriyor)', animated.length >= 7 && animated.every(okAnim), JSON.stringify(animated.map((t) => `${t.id}: ${t.ops.map((o) => o.toFixed(2)).slice(0, 5).join('→')}${t.ops.length > 5 ? '…' : ''} ${t.anims.filter((a) => /opacity|transform|rise/.test(a)).join('+')}${t.leaving ? ' +çıkış' : ''}`)));
    rep.check('B1 (🖐) "takılmasız" — kare süresi bu ortamda ölçülemez (1 CPU, yazılım çizimi); gerçek kioskta Chrome Performance ile', true, 'akıcılık gerçek donanımda ölçülecek');
    rep.check('B1 3-2-1 sırasında header gizli, sahne bulanık', cd.topbar === 'hidden' && /blur/.test(cd.blur), JSON.stringify(cd));
    const okSteps = steps.mascot === 'is-active* - - -' && steps.name === 'is-done✓ is-active* - -' && steps.validating === 'is-done✓ is-active* - -' && steps.result === 'is-done✓ is-done✓ is-done✓ is-active*';
    rep.check('B2 stepper: tamamlanan ✓, aktif vurgulu (maskot 1 · isim 2 · doğrulama 2 · skor 4)', okSteps, JSON.stringify(steps));
    rep.check('I1 skor ekranı: Copilot chip\'i', res.chip === TXT.copilotChip, String(res.chip));
    const pool = await page.evaluate(() => [...COPILOT_TIPS, ...BRAND_FACTS].map((t) => t.label));
    rep.check('I3 skor ekranında "Biliyor muydun?" bandı mevcut içerik havuzundan (COPILOT_TIPS + BRAND_FACTS)', res.tips.length >= 3 && res.tips.every((l) => pool.includes(l)) && /Biliyor muydun\?/.test(res.head || ''), `${res.tips.length} ipucu · ${res.tips.slice(0, 3).join(' / ')}`);
    const tx0 = await page.evaluate(() => getComputedStyle(document.querySelector('.arena-tips .tips-track')).transform);
    await sleep(5200);
    const tx1 = await page.evaluate(() => getComputedStyle(document.querySelector('.arena-tips .tips-track')).transform);
    rep.check('I3 bant kayıyor (4,3 sn)', tx0 !== tx1, `${tx0} → ${tx1}`);
    // Sunucu yanıtı istemci süresini aşarsa skor outbox'a gider ve sıra "tahmini" gösterilir (satır henüz tabloda değil; E6).
    const pendingRank = /tahmini/.test(res.ranks || '');
    if (pendingRank) ctx.facts.resultPending = (ctx.facts.resultPending || 0) + 1;
    rep.check('B1 skor ekranı: oyuncu satırı vurgulu, sıra gösteriliyor', (res.me === 1 || pendingRank) && /#\d/.test(res.ranks || ''), `${JSON.stringify(res.ranks)}${pendingRank ? ' — skor bu koşuda outbox\'ta bekledi (yüklü sunucu), sıra tahmini' : ''}`);
    const id1 = (await player(page))?.id;

    // B3 — Tekrar oyna → doğrudan geri sayım, aynı oyuncu
    await page.evaluate(() => { window.__qaScreens = []; });
    await page.click('[data-act="again"]');
    await waitScreen(page, 'arena.play');
    const ph = await page.evaluate(() => document.querySelector('.arena-play')?.dataset.phase);
    await page.waitForFunction(() => ['countdown', 'playing'].includes(document.querySelector('.arena-play')?.dataset.phase), null, { timeout: 15000 });
    const id2 = (await player(page))?.id;
    const seq2 = await page.evaluate(() => window.__qaScreens);
    rep.check('B3 "Tekrar oyna" aynı oyuncuyla doğrudan 3-2-1\'e gidiyor (maskot / isim yok)', JSON.stringify(seq2) === '["arena.play"]' && id1 && id1 === id2 && ['loading', 'countdown'].includes(ph), `${seq2.join(' → ')} · ${ph} · aynı id ${id1 === id2}`);
    // B5 — Çık diyaloğu; onaylanınca skor kaydedilmez
    const finishes = [];
    const onReq = (r) => { if (r.method() === 'POST' && /runs\/finish/.test(r.url())) finishes.push(r.url()); };
    page.on('request', onReq);
    const recentBefore = (await admin(page, ctx.envFlow.pin, 'recent', { limit: 50 })).body?.entries?.length;
    await waitPhase(page, 'playing', 15000);
    await page.mouse.click(960, 560);
    await page.click('[data-act="exit"]');
    await page.waitForSelector('#modal-root.is-open .modal', { timeout: 5000 });
    const dlg = await page.evaluate(() => ({ title: document.querySelector('#modal-root .modal h3')?.textContent, text: document.querySelector('#modal-root .modal .lead')?.textContent, btns: [...document.querySelectorAll('#modal-root [data-mi]')].map((b) => b.textContent.trim()) }));
    await shot(page, 'b5-cik-diyalogu');
    await page.click('#modal-root [data-mi="0"]');
    await sleep(700);
    const resumed = await page.evaluate(() => ({ phase: document.querySelector('.arena-play')?.dataset.phase, modal: document.querySelector('#modal-root').classList.contains('is-open') }));
    await page.click('[data-act="exit"]');
    await page.waitForSelector('#modal-root.is-open .modal', { timeout: 5000 });
    await page.click('#modal-root [data-mi="1"]');
    await waitScreen(page, 'arena.intro', 10000);
    await sleep(2500);
    page.off('request', onReq);
    const recentAfter = (await admin(page, ctx.envFlow.pin, 'recent', { limit: 50 })).body?.entries?.length;
    rep.check('B5 oyunda "Çık" → "Oyundan çıkılsın mı? Skor kaydedilmez." diyaloğu; "Oyuna dön" devam ettiriyor', dlg.title === TXT.play.exitTitle && dlg.text === TXT.play.exitText && resumed.phase === 'playing' && !resumed.modal, JSON.stringify({ ...dlg, ...resumed }));
    rep.check('B5 onaylanınca INTRO\'ya dönülüyor ve skor kaydedilmiyor (runs/finish yok, kayıt sayısı aynı)', finishes.length === 0 && recentBefore === recentAfter, `finish ${finishes.length} · kayıt ${recentBefore} → ${recentAfter}`);

    // H5 — ses olaylarının görsel karşılığı
    const sounds = await page.evaluate(() => window.__qaSounds);
    const silent = sounds.filter((s) => !s.changed && !['key', 'tick'].includes(s.k));
    ctx.facts.sounds = { total: sounds.length, kinds: [...new Set(sounds.map((s) => s.k))], silent: silent.map((s) => `${s.k}@${s.screen}`) };
    rep.check('H5 akıştaki her ses olayına görsel bir değişiklik eşlik ediyor (ses tek bilgi kaynağı değil)', silent.length === 0, `${sounds.length} ses olayı (${ctx.facts.sounds.kinds.join(', ')})${silent.length ? ` · görselsiz: ${silent.map((s) => `${s.k}@${s.screen}`).slice(0, 6).join(', ')}` : ''}`);
    // Ölçüm aracının sağlaması: ses açıkken Arena ekranlarında gerçekten Web Audio düğümü başlıyor (H5 "ses kapalı" denetimi bunu sayar).
    const audioOn = await page.evaluate(() => (window.__qaAudio || []).filter((a) => a.screen.startsWith('arena.')).length);
    ctx.facts.audioNodesWhenOn = audioOn;
    rep.check('H5 (ölçüm sağlaması) Arena sesi açıkken Arena ekranlarında Web Audio sesleri gerçekten çalıyor', audioOn > 0, `${audioOn} ses düğümü başladı (OscillatorNode / AudioBufferSourceNode.start)`);
  } finally { await close(); }
}

/* ======================================================================== B4 (aynı isimle / başka oyun) */
async function sectionB4() {
  const { page, close } = await openPage(ctx.s1.url, { hash: '#/arena/_test', tag: 'B4', gameMs: 3000 });
  try {
    await waitScreen(page, 'arena.intro', 30000);
    await toName(page, 'kalp');
    await submitName(page, 'AYŞE');
    await waitScreen(page, 'arena.play', 25000);
    await finishGame(page, 3);
    // B4 — "Aynı isimle başka oyun oyna" korur; "Başka oyun" siler
    await tap(page, '[data-act="same"]');
    await waitScreen(page, 'arena.lobby');
    await sleep(900);
    const keep = await page.evaluate(() => ({ keep: document.querySelector('.arena-keep')?.textContent.replace(/\s+/g, ' ').trim(), p: JSON.parse(sessionStorage.getItem('arena.player') || 'null')?.name }));
    await shot(page, 'b4-ayni-isimle-lobi');
    await page.click('.arena-game-card[data-game="_test"]');
    await waitScreen(page, 'arena.intro');
    await sleep(500);
    await page.click('.screen.is-in [data-act="play"]');
    await page.waitForFunction(() => ['arena.mascot', 'arena.play'].includes(document.body.dataset.screen), null, { timeout: 10000 });
    const sameNext = await screenOf(page);
    rep.check('B4 "Aynı isimle başka oyun oyna" oyuncuyu koruyor; seçilen oyunda maskot / isim atlanıyor', /AYŞE/.test(keep.keep || '') && keep.p === 'AYŞE' && sameNext === 'arena.play', JSON.stringify({ ...keep, sameNext }));
    await finishGame(page, 3);
    await tap(page, '[data-act="other"]');
    await waitScreen(page, 'arena.lobby');
    await sleep(900);
    const other = await page.evaluate(() => ({ keep: !!document.querySelector('.arena-keep'), p: sessionStorage.getItem('arena.player') }));
    await page.click('.arena-game-card[data-game="_test"]');
    await waitScreen(page, 'arena.intro');
    await sleep(500);
    await page.click('.screen.is-in [data-act="play"]');
    await page.waitForFunction(() => ['arena.mascot', 'arena.play'].includes(document.body.dataset.screen), null, { timeout: 10000 });
    const otherNext = await screenOf(page);
    rep.check('B4 "Başka oyun" oyuncuyu siliyor; sıradaki kişi maskot / isimden başlıyor', !other.keep && other.p === null && otherNext === 'arena.mascot', JSON.stringify({ ...other, otherNext }));
  } finally { await close(); }
}

/* ======================================================================== H5 (Arena sesi kapalı) */
async function sectionH5() {
  // Arena sesi kapalıyken: sfx çağrılmıyor, akış görsel olarak tam (H5); doğrudan Sound.tap çağıran yerler
  const tmp = await openPage(ctx.s1.url, { tag: 'B-ses', wait: false });
  await admin(tmp.page, ctx.envFlow.pin, 'settings', { audio: false });
  await tmp.close();
  const q = await openPage(ctx.s1.url, { hash: '#/arena/_test', tag: 'B-ses', gameMs: 9000, init: [AUDIO_HOOK] });
  try {
    await waitScreen(q.page, 'arena.intro', 30000);
    // Bilgi: hangi Sound.* çağrıları yapıldı (Arena sarmalayıcısı ses kapalıyken bunları içeride susturur).
    await q.page.evaluate(() => { window.__qaSounds = []; window.__qaAudio.length = 0; for (const k of Object.keys(Sound)) { const o = Sound[k]; Sound[k] = function (...a) { window.__qaSounds.push({ k, screen: document.body.dataset.screen }); return o.apply(this, a); }; } });
    await sleep(500);
    await q.page.click('.arena-tab[data-scope="event"]');
    await sleep(400);
    await toName(q.page, 'tac');
    await submitName(q.page, 'NAZİF');
    await waitScreen(q.page, 'arena.play', 20000);
    await q.page.waitForFunction(() => document.querySelector('.cam-count')?.textContent === '2', null, { timeout: 15000 });
    const digit = await q.page.evaluate(() => document.querySelector('.cam-count')?.textContent);
    await playTaps(q.page, 2);
    if (await q.page.evaluate(() => document.querySelector('.arena-play')?.dataset.phase === 'playing')) {
      await q.page.click('.screen.is-in [data-act="exit"]', { timeout: 10000 });
      await q.page.waitForSelector('#modal-root.is-open', { timeout: 5000 });
      await q.page.click('#modal-root [data-mi="0"]');
    }
    await waitScreen(q.page, 'arena.result', 40000);
    await sleep(800);
    const snd = await q.page.evaluate(() => window.__qaSounds);
    const played = (await q.page.evaluate(() => window.__qaAudio)).filter((a) => a.screen.startsWith('arena.'));
    const result = await q.page.evaluate(() => ({ score: !!document.querySelector('.arena-score-big [data-score]'), rank: !!document.querySelector('.arena-ranks') || !!document.querySelector('.arena-result-note') }));
    ctx.facts.soundWhenOff = { played: played.map((s) => `${s.k}@${s.screen}`), calls: snd.map((s) => `${s.k}@${s.screen}`) };
    rep.check('H5 Arena sesi kapalıyken Arena ekranlarında hiçbir ses çalmıyor (Web Audio düğümü başlamıyor) ve akış görsel olarak tam (geri sayım rakamları, skor ekranı)', digit === '2' && played.length === 0 && result.score && result.rank, `${played.length ? `yine çalan sesler: ${played.map((s) => `${s.k}@${s.screen}`).join(', ')}` : 'çalan ses yok'} · Sound.* çağrısı ${snd.length} (${[...new Set(snd.map((s) => `${s.k}@${s.screen}`))].join(', ') || '—'}; Arena sarmalayıcısı susturur)`);
  } finally {
    await q.close();
    const t = await openPage(ctx.s1.url, { tag: 'B-ses', wait: false });
    await admin(t.page, ctx.envFlow.pin, 'settings', { audio: true });
    await t.close();
  }
}

/* ======================================================================== D4 (yönetimde ⚠) + J */
async function sectionJ() {
  const pin = ctx.envFlow.pin;
  const { page, close } = await openPage(ctx.s1.url, { tag: 'J', gameMs: 3000 });
  try {
    await page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 30000 });
    // Bölüm tek başına da anlamlı olsun: CSV ve ⚠ denetimleri için Türkçe karakterli, 'local' denetimli iki kayıt.
    await apiRun(page, { name: 'AYŞE', score: 4, durationMs: 1100 });
    await apiRun(page, { name: 'NAZİF', score: 3, durationMs: 1100 });
    await sleep(800);
    // J1 — yanlış PIN (UI + API)
    await page.click('.settings-fab');
    const settings = page.frameLocator('dialog.shared-settings-host iframe');
    await settings.locator('[data-settings-tab="arena"]').click({ timeout: 20000 });
    await sleep(500);
    await shot(page, 'j0-ayarlar-arena-sekmesi');
    // I5 — ⚙ penceresi copilot iframe'i (lang="en"): Arena sekmesindeki metinlerde büyük harf dönüşümü varsa İngilizce
    // kurala göre yapılır (i → I). Sekme, düğme ve başlıkta text-transform olmamalı ya da iframe/öğe tr olmalı.
    const frame = page.frames().find((f) => f.url().includes('copilot/') && f !== page.mainFrame());
    const ifr = frame ? await frame.evaluate(() => { const g = (sel) => { const el = document.querySelector(sel); return el ? { tt: getComputedStyle(el).textTransform, text: el.innerText, lang: el.closest('[lang]')?.getAttribute('lang') } : null; }; return { lang: document.documentElement.lang, tab: g('#arenaTab'), btn: g('#arenaAdminOpen'), h3: g('#settingsArena h3') }; }) : null;
    const upperEn = ifr && [ifr.tab, ifr.btn, ifr.h3].some((x) => x && x.tt === 'uppercase' && !/^tr/.test(x.lang || ''));
    rep.check('I5 ⚙ penceresindeki "Yıldız Arena" sekmesi (copilot iframe\'i lang="en"): İngilizce kurallı büyük harf dönüşümü yok', !!ifr && !upperEn && !/YÖNETIM|PANELINI/.test(`${ifr.tab?.text}${ifr.btn?.text}`), JSON.stringify(ifr));
    await settings.locator('#arenaAdminOpen').click();
    await waitScreen(page, 'arena.admin');
    await sleep(600);
    const wrong = String((Number(pin) + 1) % 1000000).padStart(6, '0');
    for (const d of wrong) await page.click(`.arena-pad [data-key="${d}"]`);
    await page.click('.arena-pad [data-key="go"]');
    await page.waitForFunction(() => document.querySelector('.arena-pin .arena-name-msg')?.textContent, null, { timeout: 10000 }).catch(() => {});
    const w = await page.evaluate(() => ({ panel: !!document.querySelector('.arena-admin'), msg: document.querySelector('.arena-pin .arena-name-msg')?.textContent }));
    await shot(page, 'j1-yanlis-pin');
    const apiWrong = await admin(page, wrong, 'verify');
    rep.check('J1 PIN yanlışken panel açılmıyor ("PIN yanlış."), API 401', !w.panel && w.msg === TXT.admin.pinWrong && apiWrong.status === 401, `${JSON.stringify(w)} · API ${apiWrong.status}`);
    for (const d of pin) await page.click(`.arena-pad [data-key="${d}"]`);
    await page.click('.arena-pad [data-key="go"]');
    await page.waitForSelector('.arena-admin', { timeout: 15000 });
    await sleep(1500);
    // D4 — moderation 'local' kayıtları ⚠ ile
    const recent = await page.evaluate(() => [...document.querySelectorAll('.arena-admin-recent li')].map((li) => ({ n: li.querySelector('.n')?.textContent.trim(), warn: !!li.querySelector('.arena-warn') })));
    const facts = await page.evaluate(() => [...document.querySelectorAll('.arena-admin-facts li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()));
    await shot(page, 'j2-yonetim-paneli');
    rep.check('D4 yönetim panelinde moderation \'local\' kayıtlar ⚠ ile işaretli', recent.length > 0 && recent.every((r) => r.warn), `${recent.length} kayıt · ${recent.slice(0, 3).map((r) => r.n).join(', ')} · ${facts.join(' | ')}`);
    // J6 — moderasyon testi: üç katman ayrı
    const modTest = async (name, physical = false) => {
      for (let i = 0; i < 26; i++) await page.click('.arena-admin .arena-kbd [data-key="back"]');
      if (physical) {
        await page.keyboard.type(`${name}3`);
        await page.keyboard.press('Backspace');
        await page.keyboard.press('Enter');
      } else {
        for (const ch of name) await page.click(`.arena-admin .arena-kbd [data-key="${ch}"]`);
        await page.click('.arena-admin .arena-kbd [data-key="go"]');
      }
      await page.waitForFunction(() => document.querySelectorAll('.arena-admin-layers li').length === 3 || document.querySelector('.arena-admin-modres .is-error'), null, { timeout: 15000 });
      return page.evaluate(() => ({ layers: [...document.querySelectorAll('.arena-admin-layers li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()), decision: document.querySelector('.arena-admin-decision')?.textContent.replace(/\s+/g, ' ').trim() }));
    };
    await page.locator('.arena-admin .arena-kbd').scrollIntoViewIfNeeded();
    const t1 = await modTest('GOFRET USTASI');
    await page.locator('.arena-admin-modres').scrollIntoViewIfNeeded();
    await shot(page, 'j6-moderasyon-testi-kabul');
    const blockedTypable = VECTORS.check.find((v) => v.expect === 'blocked' && /^[A-ZÇĞİÖŞÜ0-9]+$/.test(v.input));
    const t2 = await modTest(blockedTypable.input);
    await shot(page, 'j6-moderasyon-testi-red');
    const okT1 = t1.layers.length === 3 && /^Katman 1 · Yerel liste ?Geçti/.test(t1.layers[0]) && /^Katman 2 · Content Safety ?(Hata|Zaman aşımı)/.test(t1.layers[1]) && /^Katman 3 · Foundry ?(Hata|Zaman aşımı)/.test(t1.layers[2]) && /Kabul · yalnız yerel liste/.test(t1.decision);
    const okT2 = t2.layers.length === 3 && /^Katman 1 · Yerel liste ?Engelledi/.test(t2.layers[0]) && /^Red/.test(t2.decision || '');
    rep.check('J6 moderasyon testi üç katmanı ayrı gösteriyor (temiz isim: K1 geçti, K2/K3 hata → kabul · yalnız yerel; uygunsuz: K1 engelledi → red)', okT1 && okT2, `${JSON.stringify(t1)} · ${JSON.stringify(t2.layers.map((l) => l.split(' ').slice(0, 6).join(' ')))} ${t2.decision}`);
    const t3 = await modTest('TAKIM 2', true);
    rep.check('J6 fiziksel klavyede rakam, Backspace ve Enter yönetim PIN’ini değiştirmiyor',
      t3.layers.length === 3 && /^Kabul/.test(t3.decision || ''), JSON.stringify(t3));

    // J5 — CSV (UI indirme): BOM + Türkçe karakterler
    await page.locator('[data-act="csv"]').scrollIntoViewIfNeeded();
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-act="csv"]')]);
    const csvPath = path.join(ctx.shots, 'j5-yildiz-arena.csv');
    await dl.saveAs(csvPath);
    const csv = fs.readFileSync(csvPath);
    const text = csv.toString('utf8');
    const hasBom = csv[0] === 0xef && csv[1] === 0xbb && csv[2] === 0xbf;
    const names = ['AYŞE', 'NAZİF', 'KEREM 10'].filter((n) => text.includes(n));
    rep.check('J5 CSV: UTF-8 BOM, ";" ayırıcı, Türkçe karakterler bozulmadan (AYŞE, NAZİF)', hasBom && text.slice(1).startsWith('id;eventId;gameId') && names.includes('AYŞE') && names.includes('NAZİF') && !/Ã|Å|Ä°/.test(text), `BOM ${hasBom} · ${dl.suggestedFilename()} · bulunan: ${names.join(', ')}`);

  } finally { await close(); }
}

/* ======================================================================== J4 (gizle: tablo + TV) */
async function sectionJ2() {
  const pin = ctx.envFlow.pin;
  const { page, close } = await openPage(ctx.s1.url, { tag: 'J2', gameMs: 3000 });
  const tv = await openPage(ctx.s1.url, { hash: '#/arena/tv', tag: 'J2-tv' });
  try {
    await page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 30000 });
    await adminLogin(page, pin);
    // J4 — gizle: tablodan ve TV'den kalkıyor. Benzersiz adlı yeni lider kullanılır (aynı adlı başka oyuncular karışmasın).
    const mark = await apiRun(page, { name: 'GİZLE 7', score: 118, tieBreaker: 9, durationMs: 3600, mascotId: 'roket' });
    const topId = mark.fin.body?.entry?.id;
    await tv.page.waitForFunction(() => document.querySelector('.arena-tv-rows .arena-row'), null, { timeout: 20000 });
    let inTv = false;
    const tIn = Date.now();
    while (!inTv && Date.now() - tIn < 26000) { inTv = !!(await tvTestRows(tv.page, 2000))?.includes('GİZLE 7'); if (!inTv) await sleep(300); }
    await page.click('[data-act="reload"]');
    await sleep(900);
    const hideBtn = page.locator(`.arena-admin-recent [data-hide="${topId}"]`);
    await hideBtn.scrollIntoViewIfNeeded();
    const tHide = Date.now();
    await hideBtn.click();
    await sleep(500);
    const lbAfter = (await get(page, 'leaderboard/_test?scope=today&limit=10')).body.entries.map((e) => e.id);
    // TV oyunlar arasında 12 sn'de döner (kayıtlı oyun sayısı arttıkça "Test Oyunu" tablosu daha seyrek görünür) ve tüm
    // oyunların verisini 10 sn'de bir sırayla çeker: gizlemeden 12 sn sonra (10 sn yenileme + 2 sn istek payı) görünen her
    // "Test Oyunu" tablosunda kayıt olmamalı.
    const LIMIT = 12;
    const views = [];
    let tvGone = -1;
    while (Date.now() - tHide < 50000) {
      const names = await tvTestRows(tv.page, 2000);
      if (names) {
        const t = (Date.now() - tHide) / 1000, has = names.includes('GİZLE 7');
        if (!views.length || views[views.length - 1].has !== has || t - views[views.length - 1].t > 6 || (has && t >= LIMIT)) views.push({ t: Math.round(t * 10) / 10, has });
        if (!has && t >= LIMIT) { tvGone = t; break; }
      }
      await sleep(300);
    }
    await safeShot(tv.page, path.join(ctx.shots, 'j4-tv-gizlendikten-sonra.png')).catch(() => {});
    await tv.close(); // TV ölçümü bitti: iki Arena sekmesi aynı anda açık kalmasın (bellek baskısı → çökme)
    rep.check('J4 kayıt gizleme tablodan anında kalkıyor', inTv && !!topId && !lbAfter.includes(topId), `"GİZLE 7" TV'de ${inTv ? 'görüldü' : 'görülmedi'} → gizlendi`);
    const stale = views.filter((v) => v.has && v.t >= LIMIT);
    rep.check('J4 gizlenen kayıt TV modundan kalkıyor (gizlemeden ≥ 12 sn sonraki — 10 sn yenileme + istek payı — her "Test Oyunu" görünümünde yok)', tvGone >= 0 && !stale.length, `TV görünümleri (sn, kayıt var mı): ${views.map((v) => `${v.t}:${v.has ? 'var' : 'yok'}`).join(' · ') || 'yok'}`);
    await page.click(`.arena-admin-recent [data-hide="${topId}"]`);
    await sleep(800);
    rep.check('J4 "Göster" ile tabloya geri dönüyor', (await get(page, 'leaderboard/_test?scope=today&limit=10')).body.entries.some((e) => e.id === topId));
    await admin(page, pin, 'hide', { entryId: topId, hidden: true }).catch(() => {}); // sonraki adımlar için tablodan çıkar

  } finally { await close(); await tv.close(); }
}

/* ======================================================================== J2 (oyun / Arena aç-kapat) + J3 (sıfırlama) */
async function sectionJ3() {
  const pin = ctx.envFlow.pin;
  const { page, close } = await openPage(ctx.s1.url, { tag: 'J3', gameMs: 3000 });
  try {
    await page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 30000 });
    // Bölüm tek başına da anlamlı olsun: sıfırlanacak Test Oyunu tablosunda en az bir kayıt.
    await apiRun(page, { name: 'KEMAL', score: 5, durationMs: 1100 });
    await adminLogin(page, pin);
    // J2 — oyun aç/kapat: aynı sekmede anında; önceden açık ikinci sekme (ikinci kiosk) lobisi sunucu yapılandırmasını
    // 10 sn'de bir tazeler (K-80 / QA J2) → değişiklik kaydedildikten sonra ≤ 12 sn (10 sn + istek / çizim payı).
    const second = await openPage(ctx.s1.url, { hash: '#/arena', tag: 'J-ikinci' });
    await waitScreen(second.page, 'arena.lobby', 30000);
    // İkinci kioskta biri lobide bekliyor: lobinin 90 sn boşta sayacı ölçüm boyunca dolmasın (nötr girdi).
    const keepAlive = setInterval(() => { second.page.evaluate(() => window.dispatchEvent(new WheelEvent('wheel'))).catch(() => {}); }, 15000);
    cleanups.push(() => clearInterval(keepAlive));
    await sleep(1200);
    const serverCfg = async () => (await nodeApi(ctx.s1.url, 'GET', 'config')).body || {};
    /** Sunucu değişikliği kaydetti mi (sayfasız); kayıt anı döner. */
    const saved = async (pred) => { const t0 = Date.now(); while (Date.now() - t0 < 15000) { if (pred(await serverCfg())) return Date.now(); await sleep(150); } return null; };
    /** İkinci sekmede `fn(arg)` gerçekleşene dek (en çok `ms`) bekler; kayıttan bu yana geçen süre (sn) ya da -1. */
    const reflect = async (fn, arg, since, ms = 20000) => { let v = null; while (Date.now() - since < ms) { v = await second.page.evaluate(fn, arg).catch(() => null); if (v?.ok) return { ...v, s: Math.round((Date.now() - since) / 100) / 10 }; await sleep(200); } return { ...v, s: -1 }; };
    const cardIs = (want) => { const s = document.body.dataset.screen === 'arena.lobby' ? document.querySelector('.arena-game-card[data-game="_test"]')?.dataset.state || null : null; return { ok: s === want, state: s, screen: document.body.dataset.screen }; };
    // Yalnız etkin ekran (hub yeniden çizilirken çıkan eski ekran 420 ms DOM'da kalır).
    const hubIs = (withCard) => { const cur = '.screen[data-screen="home"]:not(.is-leaving)'; const card = !!document.querySelector(`${cur} .exp-card[data-go="arena.lobby"]`); const cards = document.querySelectorAll(`${cur} .exp-card`).length; return { ok: document.body.dataset.screen === 'home' && card === withCard && cards === (withCard ? 5 : 4), screen: document.body.dataset.screen, cards }; };
    const before2 = await second.page.evaluate(cardIs, 'ready');
    await page.locator('[data-set-game="_test"]').scrollIntoViewIfNeeded();
    await page.click('[data-set-game="_test"]');
    const tOff = await saved((c) => c.games?._test?.enabled === false);
    await page.evaluate(() => App.go('arena.lobby'));
    await waitScreen(page, 'arena.lobby');
    await sleep(700);
    const offState = await page.evaluate(() => document.querySelector('.arena-game-card[data-game="_test"]')?.dataset.state);
    await page.click('.arena-game-card[data-game="_test"]', { force: true }); // kapalı kart aria-disabled: yine de dokun
    await sleep(800);
    const stillLobby = await screenOf(page);
    await shot(page, 'j2-oyun-kapali-lobi');
    const startClosed = await post(page, 'runs/start', { gameId: '_test', playerId: crypto.randomUUID(), name: 'KEMAL', mascotId: 'gunes', nameToken: 'v1.1.local.x' });
    rep.check('J2 oyun kapatılınca lobide anında pasif ("off"), tıklanınca açılmıyor; sunucu da reddediyor (409)', offState === 'off' && stillLobby === 'arena.lobby' && startClosed.status === 409, `${offState} · ${stillLobby} · runs/start ${startClosed.status}/${startClosed.body?.error}`);
    const offIn2 = tOff ? await reflect(cardIs, 'off', tOff) : { s: -1 };
    await safeShot(second.page, path.join(ctx.shots, 'j2-ikinci-kiosk-oyun-kapali.png')).catch(() => {});
    // Yeniden aç: ikinci sekme "Oyna"ya döner.
    await adminLogin(page, pin);
    await page.locator('[data-set-game="_test"]').scrollIntoViewIfNeeded();
    await page.click('[data-set-game="_test"]');
    const tOn = await saved((c) => c.games?._test?.enabled === true);
    const onIn2 = tOn ? await reflect(cardIs, 'ready', tOn) : { s: -1 };
    ctx.facts.secondTab = { before: before2, off: offIn2, on: onIn2 };
    rep.check('J2 (çok kiosk) önceden açık ikinci sekmenin lobisi oyun kapatma ve yeniden açmayı ≤ 12 sn içinde yansıtıyor (10 sn yenileme + istek payı)', before2?.ok && offIn2.s >= 0 && offIn2.s <= 12 && onIn2.s >= 0 && onIn2.s <= 12, `önce ${before2?.state} · kapatma → ${offIn2.state} ${offIn2.s} sn · açma → ${onIn2.state} ${onIn2.s} sn`);
    // Arena tamamen kapatılır: bu sekmede hub kartı anında kalkar; ikinci kioskun lobisi hub'a döner.
    await page.click('[data-set="enabled"]');
    const tArenaOff = await saved((c) => c.enabled === false);
    // Kaydetme + config yenileme yüklü sunucuda 1 sn'yi aşabiliyor: istemcinin Arena'yı kapattığı beklenir.
    const offApplied = await page.waitForFunction(() => window.ArenaBoot?.state?.enabled === false, null, { timeout: 15000 }).then(() => true, () => false);
    await page.evaluate(() => App.home());
    await waitScreen(page, 'home');
    await sleep(900);
    const arenaOff = await page.evaluate(() => ({ cards: document.querySelectorAll('.exp-card').length }));
    await page.evaluate(() => { location.hash = '#/arena'; });
    await sleep(900);
    const arenaOffRoute = await screenOf(page);
    await shot(page, 'j2-arena-kapali-hub');
    const hubIn2 = tArenaOff ? await reflect(hubIs, false, tArenaOff) : { s: -1 };
    await adminLogin(page, pin);
    await page.click('[data-set="enabled"]');
    const tArenaOn = await saved((c) => c.enabled === true);
    await page.waitForFunction(() => window.ArenaBoot?.state?.enabled === true, null, { timeout: 15000 }).catch(() => {});
    await page.evaluate(() => App.home());
    await waitScreen(page, 'home');
    await sleep(900);
    const arenaOn = await page.evaluate(() => document.querySelectorAll('.exp-card').length);
    rep.check('J2 Arena\'yı kapatınca hub kartı anında kalkıyor, #/arena hub\'da; açınca geri geliyor', arenaOff.cards === 4 && arenaOffRoute === 'home' && arenaOn === 5, `${arenaOff.cards} kart · ${arenaOffRoute} · tekrar ${arenaOn} kart${offApplied ? '' : ' · istemci 15 sn içinde kapanmadı'}`);
    // İkinci kiosk (artık hub'da): Arena yeniden açılınca kart geri gelmeli (hub da sunucu yapılandırmasını izlemeli).
    const cardBack2 = tArenaOn ? await reflect(hubIs, true, tArenaOn, 25000) : { s: -1 };
    await safeShot(second.page, path.join(ctx.shots, 'j2-ikinci-kiosk-arena-yeniden-acik.png')).catch(() => {});
    ctx.facts.secondTabArena = { off: hubIn2, on: cardBack2 };
    rep.check('J2 (çok kiosk) Arena kapatılınca ikinci kioskun lobisi ≤ 12 sn içinde hub\'a dönüyor (kart kalkıyor); yeniden açılınca ikinci kioskun hub\'ında kart ≤ 20 sn içinde geri geliyor', hubIn2.s >= 0 && hubIn2.s <= 12 && cardBack2.s >= 0 && cardBack2.s <= 20, `kapatma → ${hubIn2.screen} (${hubIn2.cards} kart) ${hubIn2.s} sn · açma → ${cardBack2.screen} (${cardBack2.cards} kart) ${cardBack2.s} sn`);
    clearInterval(keepAlive);
    await second.close();

    // J3 — sıfırlama iki adımlı ve yalnız seçilen oyun
    const other = await apiRun(page, { name: 'HALLEY FAN', gameId: 'lezzet-kesici', score: 250, durationMs: 1100 });
    const beforeTest = (await get(page, 'leaderboard/_test?scope=event&limit=50')).body.entries.length;
    await adminLogin(page, pin);
    await page.locator('[data-reset="_test"]').scrollIntoViewIfNeeded();
    await page.click('[data-reset="_test"]');
    await page.waitForSelector('#modal-root.is-open', { timeout: 5000 });
    const m1 = await page.evaluate(() => ({ t: document.querySelector('#modal-root h3')?.textContent, b: [...document.querySelectorAll('#modal-root [data-mi]')].map((x) => x.textContent.trim()) }));
    await page.click('#modal-root [data-mi="1"]');
    await sleep(600);
    const m2 = await page.evaluate(() => ({ t: document.querySelector('#modal-root h3')?.textContent, b: [...document.querySelectorAll('#modal-root [data-mi]')].map((x) => x.textContent.trim()) }));
    await shot(page, 'j3-sifirlama-son-onay');
    const midCount = (await get(page, 'leaderboard/_test?scope=event&limit=50')).body.entries.length;
    await page.click('#modal-root [data-mi="0"]');
    await sleep(600);
    const cancelCount = (await get(page, 'leaderboard/_test?scope=event&limit=50')).body.entries.length;
    await page.click('[data-reset="_test"]');
    await page.waitForSelector('#modal-root.is-open', { timeout: 5000 });
    await page.click('#modal-root [data-mi="1"]');
    await sleep(600);
    await page.click('#modal-root [data-mi="1"]');
    await sleep(1500);
    const afterTest = (await get(page, 'leaderboard/_test?scope=event&limit=50')).body.entries.length;
    const afterOther = (await get(page, 'leaderboard/lezzet-kesici?scope=event&limit=50')).body.entries.length;
    rep.check('J3 sıfırlama iki adımlı onay istiyor (ilk onay + "Son onay"); vazgeçince silinmiyor', m1.t === 'Liderlik tablosu sıfırlansın mı?' && m2.t === 'Son onay' && midCount === beforeTest && cancelCount === beforeTest && beforeTest > 0, `${m1.t} [${m1.b}] → ${m2.t} [${m2.b}] · ${beforeTest}/${midCount}/${cancelCount}`);
    rep.check('J3 yalnız seçilen oyun silindi (Test Oyunu 0, Lezzet Kesici korunuyor)', afterTest === 0 && afterOther >= 1 && other.fin.status === 200, `_test ${beforeTest}→${afterTest} · lezzet-kesici ${afterOther}`);
    await admin(page, pin, 'reset', { gameId: 'lezzet-kesici', confirm: 'SIFIRLA' });
  } finally {
    // Durum sızmasın: bölüm yarıda kesilse de Arena ve Test Oyunu yeniden açılır (sonraki bölümler buna dayanır).
    await admin(page, pin, 'settings', { enabled: true, games: { _test: true } }).catch(() => {});
    await close();
  }
}

/* ======================================================================== E8 (lobi / TV yenileme) */
async function sectionE8() {
  // TV ve lobi ayrı ayrı (tek sayfa): bu makinede iki Arena sekmesi aynı anda bellek baskısıyla çöküyordu.
  const top = async (page) => (await get(page, 'leaderboard/_test?scope=today&limit=1')).body.entries[0]?.score || 0;
  let tTv = -1, celebrate = null, tvChrome = null, run = null, target = 0;
  const tv = await openPage(ctx.s1.url, { hash: '#/arena/tv', tag: 'E8-tv' });
  try {
    await tv.page.waitForFunction(() => document.body.dataset.screen === 'arena.tv', null, { timeout: 30000 });
    await sleep(2500);
    target = Math.min((await top(tv.page)) + 7, 89);
    run = await apiRun(tv.page, { name: 'KEREM 10', score: target, tieBreaker: 3, durationMs: 2600, mascotId: 'tac' });
    const tFin = Date.now();
    while (Date.now() - tFin < 14000 && (tTv < 0 || !celebrate)) {
      if (tTv < 0 && await tv.page.evaluate(() => document.querySelector('.arena-tv-game')?.textContent === 'Test Oyunu' && document.querySelector('.arena-tv-rows')?.textContent.includes('KEREM 10'))) tTv = (Date.now() - tFin) / 1000;
      if (!celebrate) { celebrate = await tv.page.evaluate(() => { const c = document.querySelector('.arena-champion.is-tv'); return c ? c.textContent.replace(/\s+/g, ' ').trim() : null; }); if (celebrate) await safeShot(tv.page, path.join(ctx.shots, 'e8-tv-yeni-lider.png')).catch(() => {}); }
      await sleep(250);
    }
    tvChrome = await tv.page.evaluate(() => ({ topbar: getComputedStyle(document.getElementById('topbar')).visibility, title: document.querySelector('.arena-tv-head h1')?.innerText, tips: !!document.querySelector('.arena-tv .tips') }));
  } finally { await tv.close(); }
  rep.check('E8 TV modu ≤ 10 sn içinde güncelleniyor', run?.fin.status === 200 && tTv >= 0 && tTv <= 10.5, `${tTv} sn (skor ${target})`);
  rep.check('E8 TV modunda yeni lider kutlaması ("Yeni lider: maskot + isim · oyun")', !!celebrate && celebrate.includes(TXT.tv.newLeader) && celebrate.includes('KEREM 10') && celebrate.includes('Test Oyunu'), String(celebrate));
  rep.check('E8 TV: header yok, "YILDIZ ARENA · BUGÜNÜN ŞAMPİYONLARI", altta "Biliyor muydun?"', tvChrome?.topbar === 'hidden' && tvChrome?.title === 'YILDIZ ARENA · BUGÜNÜN ŞAMPİYONLARI' && tvChrome?.tips, JSON.stringify(tvChrome));

  const lobby = await openPage(ctx.s1.url, { hash: '#/arena', tag: 'E8-lobi' });
  try {
    await waitScreen(lobby.page, 'arena.lobby', 30000);
    await sleep(2500);
    const run2 = await apiRun(lobby.page, { name: 'ŞULE 12', score: Math.min((await top(lobby.page)) + 5, 119), tieBreaker: 2, durationMs: 3600, mascotId: 'kalp' });
    const tFin = Date.now();
    let tLobby = -1;
    while (Date.now() - tFin < 14000 && tLobby < 0) {
      if (await lobby.page.evaluate(() => document.querySelector('[data-mini="_test"]')?.textContent.includes('ŞULE 12'))) tLobby = (Date.now() - tFin) / 1000;
      else await sleep(250);
    }
    await safeShot(lobby.page, path.join(ctx.shots, 'e8-lobi-mini-tablo.png')).catch(() => {});
    rep.check('E8 lobi mini tablosu ≤ 10 sn içinde güncelleniyor', run2.fin.status === 200 && tLobby >= 0 && tLobby <= 10.5, `${tLobby} sn`);
  } finally { await lobby.close(); }
}

/* ======================================================================== E (liderlik; tohumlanmış sunucu) */
function seedBoard(dir) {
  const now = Date.now();
  const mid = istanbulMidnightUtcMs(now);
  const iso = (t) => new Date(t).toISOString();
  const rows = [];
  const add = (name, score, tb, finished, extra = {}) => {
    const id = crypto.randomUUID();
    rows.push({ id, eventId: CONFIG.eventId, gameId: '_test', playerId: extra.playerId || crypto.randomUUID(), name, mascotId: extra.mascotId || 'gunes', score, tieBreaker: tb, durationMs: 10000, stats: { taps: score }, moderation: 'full', hidden: !!extra.hidden, startedAt: iso(finished - 10000), finishedAt: iso(finished) });
    return id;
  };
  const recent = Math.min(now - 5 * 60000, Math.max(mid + 2 * 60000, now - 30 * 60000));
  const ids = {};
  ids.tbLow = add('ESİT ÜÇ', 200, 3, recent + 60000);
  ids.tbHighLate = add('ESİT BEŞ GEÇ', 200, 5, recent + 120000);
  ids.tbHighEarly = add('ESİT BEŞ ERKEN', 200, 5, recent + 30000);
  ids.top = add('ZİRVE', 260, 1, recent + 10000);
  const same = crypto.randomUUID();
  ids.same30 = add('AYNI KİŞİ', 150, 2, recent + 1000, { playerId: same });
  ids.same45 = add('AYNI KİŞİ', 180, 2, recent + 2000, { playerId: same });
  ids.same20 = add('AYNI KİŞİ', 120, 2, recent + 3000, { playerId: same });
  ids.hidden = add('GİZLİ REKOR', 290, 9, recent + 4000, { hidden: true });
  for (let i = 0; i < 8; i++) add(`OYUNCU ${i + 1}`, 100 + i, 1, recent + 5000 + i * 1000, { mascotId: CONFIG.mascots[i % 6].id });
  ids.yesterday = add('DÜN GECE', 999, 1, mid - 30000);
  ids.today = add('BU SABAH', 5, 1, mid + 30000);
  fs.writeFileSync(path.join(dir, `runs-${CONFIG.eventId}.json`), JSON.stringify({ version: 1, eventId: CONFIG.eventId, entries: rows }));
  return { ids, mid };
}

async function sectionE() {
  const envB = serverEnv({});
  const seeded = seedBoard(envB.dataDir);
  const sb = await startServer(envB.env);
  cleanups.push(() => { sb.stop(); envB.cleanup(); });
  try {
    const { page, close } = await openPage(sb.url, { hash: '#/arena/_test', tag: 'E', gameMs: 2500 });
    try {
      await waitScreen(page, 'arena.intro', 30000);
      const today = (await get(page, 'leaderboard/_test?scope=today&limit=10')).body;
      const event = (await get(page, 'leaderboard/_test?scope=event&limit=50')).body;
      const order = today.entries.map((e) => e.name);
      const want = ['ZİRVE', 'ESİT BEŞ ERKEN', 'ESİT BEŞ GEÇ', 'ESİT ÜÇ', 'AYNI KİŞİ'];
      rep.check('E1 sıralama: skor ↓ → tieBreaker ↓ → erken bitiren önde (API; birim testleri: arena/tests/ranking.test.js, arena/server/tests/test_ranking.py)', JSON.stringify(order.slice(0, 5)) === JSON.stringify(want), order.slice(0, 6).join(' > '));
      const same = event.entries.filter((e) => e.name === 'AYNI KİŞİ');
      rep.check('E2 aynı playerId\'nin yalnız en iyi skoru listeleniyor', same.length === 1 && same[0].score === 180, JSON.stringify(same.map((e) => e.score)));
      rep.check('J4/E gizli kayıt hiçbir kapsamda listelenmiyor', !event.entries.some((e) => e.name === 'GİZLİ REKOR'));
      const tNames = today.entries.map((e) => e.name), eNames = event.entries.map((e) => e.name);
      const allToday = (await get(page, 'leaderboard/_test?scope=today&limit=50')).body.entries.map((e) => e.name);
      rep.check(`E4 Bugün / Tüm etkinlik İstanbul gece yarısı sınırı (${new Date(seeded.mid).toISOString()}): 23:59:30 kaydı yalnız "Tüm etkinlik"te, 00:00:30 kaydı "Bugün"de (birim: test_istanbul_midnight_boundary, test_today_scope_uses_istanbul_midnight)`, !allToday.includes('DÜN GECE') && allToday.includes('BU SABAH') && eNames[0] === 'DÜN GECE' && eNames.includes('BU SABAH'), `bugün: ${tNames.length} (${allToday.includes('BU SABAH') ? 'BU SABAH var' : 'BU SABAH yok'}) · etkinlik #1 ${eNames[0]}`);
      // UI sekmeleri (tablo satırları yüklenene kadar beklenir; yüklü sunucuda ilk okuma birkaç saniye sürebilir)
      await page.waitForFunction(() => document.querySelectorAll('.arena-board .arena-row .ar-name').length > 0, null, { timeout: 20000 }).catch(() => {});
      await sleep(500);
      const uiToday = await page.evaluate(() => [...document.querySelectorAll('.arena-board .arena-row .ar-name')].map((x) => x.textContent));
      await page.click('.arena-tab[data-scope="event"]');
      await page.waitForFunction(() => document.querySelector('.arena-board .arena-row .ar-name')?.textContent === 'DÜN GECE', null, { timeout: 8000 }).catch(() => {});
      const uiEvent = await page.evaluate(() => [...document.querySelectorAll('.arena-board .arena-row .ar-name')].map((x) => x.textContent));
      await shot(page, 'e4-intro-tum-etkinlik');
      await page.click('.arena-tab[data-scope="today"]');
      await sleep(900);
      await shot(page, 'e4-intro-bugun');
      rep.check('E4 UI: INTRO tablosunda "Bugün" (varsayılan) dünkü kaydı göstermiyor, "Tüm etkinlik" #1 gösteriyor', !uiToday.includes('DÜN GECE') && uiToday[0] === 'ZİRVE' && uiEvent[0] === 'DÜN GECE', `bugün ${uiToday.slice(0, 3)} · etkinlik ${uiEvent.slice(0, 3)}`);

      // E3 — ilk 10 dışındaki oyuncu ayırıcıdan sonra kendi sırasıyla
      await toName(page, 'katman');
      await submitName(page, 'MİRSAT');
      await waitScreen(page, 'arena.play', 25000);
      await finishGame(page, 2);
      await sleep(800);
      const r3 = await page.evaluate(() => ({ sep: !!document.querySelector('.arena-board .arena-sep'), me: [...document.querySelectorAll('.arena-board .arena-row.is-me')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()), rows: document.querySelectorAll('.arena-board .arena-row').length, ranks: document.querySelector('.arena-ranks')?.textContent.replace(/\s+/g, ' ') }));
      await shot(page, 'e3-ilk-10-disinda');
      rep.check('E3 ilk 10 dışındaki oyuncu ayırıcıdan sonra kendi sırasıyla (#n · MİRSAT · skor)', r3.sep && r3.me.length === 1 && /^1[1-9]\b|^[2-9]\d\b/.test(r3.me[0]) && r3.me[0].includes('MİRSAT') && r3.rows === 11, JSON.stringify(r3));

      // E5 — maxPlausibleScore üstü → 422 (API + UI "Skor kaydedilemedi.")
      const big = await apiRun(page, { name: 'AYŞE', score: 9999, durationMs: 1200 });
      rep.check('E5 maxPlausibleScore üstü skor 422 implausible_score (API)', big.fin.status === 422 && big.fin.body?.error === 'implausible_score', `${big.fin.status}/${big.fin.body?.error}`);
      await page.route('**/api/arena/runs/finish', async (route) => { const b = JSON.parse(route.request().postData() || '{}'); b.score = 99999; await route.continue({ postData: JSON.stringify(b) }).catch(() => {}); });
      await page.click('[data-act="again"]');
      await waitScreen(page, 'arena.play');
      await finishGame(page, 2);
      const r5 = await page.evaluate(() => ({ note: document.querySelector('.arena-result-note.is-error')?.textContent.trim(), ranks: !!document.querySelector('.arena-ranks') }));
      await shot(page, 'e5-skor-kaydedilemedi');
      await page.unroute('**/api/arena/runs/finish');
      const stored = (await admin(page, envB.pin, 'recent', { limit: 50 })).body.entries.filter((e) => e.score >= 99999).length;
      rep.check('E5 UI: sunucu 422 dönünce skor ekranında "Skor kaydedilemedi." ve kayıt yok', r5.note === TXT.result.failed && !r5.ranks && stored === 0, JSON.stringify(r5));

      // E6 — ağ kesikken outbox; bağlantı gelince tabloya düşüyor
      await page.route('**/api/arena/runs/finish', (route) => route.abort('internetdisconnected').catch(() => {}));
      await page.click('[data-act="again"]');
      await waitScreen(page, 'arena.play');
      await finishGame(page, 3);
      const r6 = await page.evaluate(() => ({ pending: document.querySelector('.arena-result-note:not(.is-error)')?.textContent.trim(), est: document.querySelector('.arena-ranks em')?.textContent, outbox: JSON.parse(localStorage.getItem('arena.outbox.v1') || '[]').length }));
      await shot(page, 'e6-outbox-baglanti-yok');
      const myId = (await player(page)).id;
      const countMine = async () => (await admin(page, envB.pin, 'recent', { limit: 50 })).body.entries.filter((e) => e.playerId === myId && e.offline).length;
      const before6 = await countMine();
      await page.unroute('**/api/arena/runs/finish');
      const tUn = Date.now();
      let landed = -1;
      while (Date.now() - tUn < 20000) { if ((await countMine()) > before6) { landed = (Date.now() - tUn) / 1000; break; } await sleep(500); }
      const ob = await page.evaluate(() => JSON.parse(localStorage.getItem('arena.outbox.v1') || '[]').length);
      rep.check('E6 ağ kesikken skor outbox\'a yazılıyor; skor ekranında "Bağlantı gelince tabloya eklenecek." + tahmini sıra', r6.pending === TXT.result.pending && r6.est === TXT.result.estimated && r6.outbox === 1, JSON.stringify(r6));
      rep.check('E6 bağlantı gelince outbox kaydı ≤ 16 sn içinde tabloya düşüyor (15 sn yeniden deneme)', landed >= 0 && landed <= 16.5 && ob === 0, `${landed} sn · outbox ${ob}`);

    } finally { await close(); }
  } finally { sb.stop(); envB.cleanup(); }
}

/** Sayfasız API çağrısı (Node fetch; sunucu POST'ta aynı köken ister). */
async function nodeApi(base, method, p, body, headers = {}) {
  const r = await fetch(new URL(`api/arena/${p}`, base), { method, headers: { 'Content-Type': 'application/json', Origin: new URL(base).origin, ...headers }, body: body ? JSON.stringify(body) : undefined });
  let b = null; try { b = await r.json(); } catch { /* gövdesiz */ }
  return { status: r.status, body: b };
}
async function nodeRun(base, { name, score, durationMs = 1100, gameId = '_test' }) {
  const mod = await nodeApi(base, 'POST', 'moderate-name', { name });
  const start = await nodeApi(base, 'POST', 'runs/start', { gameId, playerId: crypto.randomUUID(), name: mod.body?.name, mascotId: 'gunes', nameToken: mod.body?.nameToken });
  await sleep(durationMs + 60);
  return { fin: await nodeApi(base, 'POST', 'runs/finish', { runId: start.body?.runId, score, tieBreaker: 0, durationMs, stats: {} }) };
}

/* ======================================================================== E7 (iki sekme) + J1 kilit */
async function sectionE7() {
  const envB = serverEnv({});
  const sb = await startServer(envB.env);
  cleanups.push(() => { sb.stop(); envB.cleanup(); });
  try {
    // E7 — iki sekme (iki kiosk) aynı anda skor yazıyor: kayıp yok
    const tabs = await Promise.all([openPage(sb.url, { hash: '#/arena/_test', tag: 'E7-a', gameMs: 2500 }), openPage(sb.url, { hash: '#/arena/_test', tag: 'E7-b', gameMs: 2500 })]);
    const names = ['IŞIK', 'AMİNE'];
    try {
      for (const [i, t] of tabs.entries()) { await waitScreen(t.page, 'arena.intro', 30000); await toName(t.page, 'gunes'); await clearName(t.page); await typeKeys(t.page, names[i]); }
      await Promise.all(tabs.map((t) => t.page.click('.arena-kbd [data-key="go"]')));
      await Promise.all(tabs.map((t) => waitScreen(t.page, 'arena.play', 25000)));
      await Promise.all(tabs.map((t) => finishGame(t.page, 4)));
    } finally { for (const t of tabs) await t.close(); }
    const ev = (await nodeApi(sb.url, 'GET', 'leaderboard/_test?scope=event&limit=50')).body.entries.map((e) => e.name);
    // API: 12 eşzamanlı koşu (Node'dan)
    const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => nodeRun(sb.url, { name: `TAKIM ${i}`, score: 10 + i })));
    const all = (await nodeApi(sb.url, 'POST', 'admin/recent', { limit: 50 }, { 'x-arena-admin-pin': envB.pin })).body.entries.map((e) => e.name);
    const got = burst.filter((b, i) => b.fin.status === 200 && all.includes(`TAKIM ${i}`)).length;
    rep.check('E7 iki sekme aynı anda skor yazınca kayıp yok (file store) + 12 eşzamanlı API koşusu (birim: test_concurrent_writes_lose_nothing_and_reload)', names.every((n) => ev.includes(n)) && got === 12, `sekmeler: ${names.filter((n) => ev.includes(n)).join(', ')} · API ${got}/12`);

    // J1b — 5 yanlış PIN → 429 (60 sn kilit)
    const wrong = String((Number(envB.pin) + 7) % 1000000).padStart(6, '0');
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await nodeApi(sb.url, 'POST', 'admin/verify', {}, { 'x-arena-admin-pin': wrong })).status);
    const okAfter = (await nodeApi(sb.url, 'POST', 'admin/verify', {}, { 'x-arena-admin-pin': envB.pin })).status;
    rep.check('J1 5. yanlış PIN denemesinde kilit (4 × 401, sonra 429 pin_locked; doğru PIN de 60 sn bekler)', codes.slice(0, 4).every((c) => c === 401) && codes[4] === 429 && codes[5] === 429 && okAfter === 429, `${codes.join(',')} · doğru PIN ${okAfter}`);
  } finally { sb.stop(); envB.cleanup(); }
}

/* ======================================================================== B6 (boşta süreleri) */
async function sectionB6() {
  const pin = ctx.envFlow.pin;
  // Sahte saat (page.clock): Arena süreleri Date.now + setInterval ile çalışır.
  const c = await openPage(ctx.s1.url, { hash: '#/arena/_test', tag: 'B6', clock: true, gameMs: 2500 });
  const p = c.page;
  try {
    await waitScreen(p, 'arena.intro', 30000);
    // Sahte saat doğal akışta: ölçümden önce durdurulur (pauseAt geçmişe gidemez → pay büyütülerek yeniden denenir).
    const freeze = async () => {
      for (let i = 0; ; i++) {
        const now = await p.evaluate(() => Date.now());
        try { await p.clock.pauseAt(now + 100 + i * 300); return; } catch (e) { if (i >= 3 || !/past/i.test(e.message)) throw e; }
      }
    };
    // Sayaç başlangıcı belirsiz olmasın: saat durdurulur, boşta sayacı nötr bir girdiyle (wheel) sıfırlanır, sonra tam süre ilerletilir.
    const idleAt = async (target, back, ms, { reset = true } = {}) => {
      await freeze();
      if (reset) await p.evaluate(() => window.dispatchEvent(new WheelEvent('wheel')));
      await p.clock.fastForward(ms - 1500);
      await sleep(300);
      const still = await screenOf(p);
      await p.clock.fastForward(2500);
      await sleep(400);
      await p.clock.runFor(600);
      const after = await screenOf(p);
      await p.clock.resume();
      return { still, after, ok: still === target && after === back };
    };
    const r = {};
    r.intro = await idleAt('arena.intro', 'arena.lobby', 45000);
    r.lobby = await idleAt('arena.lobby', 'home', 90000);
    await p.evaluate(() => { location.hash = '#/arena/_test'; });
    await waitScreen(p, 'arena.intro');
    await p.click('.screen.is-in [data-act="play"]');
    await waitScreen(p, 'arena.mascot');
    r.mascot = await idleAt('arena.mascot', 'arena.lobby', 45000);
    await p.click('.arena-game-card[data-game="_test"]');
    await waitScreen(p, 'arena.intro');
    await toName(p, 'gunes');
    await typeKeys(p, 'KEMAL');
    r.name = await idleAt('arena.name', 'arena.lobby', 45000);
    await p.click('[data-act="leaders"]');
    await waitScreen(p, 'arena.leaders');
    r.leaders = await idleAt('arena.leaders', 'arena.lobby', 45000);
    rep.check('B6 Arena ekranları 45 sn → lobi (INTRO, maskot, isim, liderlik); 44 sn\'de hâlâ yerinde', r.intro.ok && r.mascot.ok && r.name.ok && r.leaders.ok, JSON.stringify({ intro: r.intro, mascot: r.mascot, name: r.name, leaders: r.leaders }));
    rep.check('B6 lobi 90 sn → hub; 88,5 sn\'de hâlâ lobide', r.lobby.ok, JSON.stringify(r.lobby));
    // Skor ekranı 30 sn → lobi, görünür geri sayım halkası
    await p.click('.arena-game-card[data-game="_test"]');
    await waitScreen(p, 'arena.intro');
    await toName(p, 'gunes');
    await submitName(p, 'KEMAL');
    await waitScreen(p, 'arena.play', 25000);
    await waitScreen(p, 'arena.result', 40000);
    await freeze();
    const ring0 = await p.evaluate(() => document.querySelector('.arena-autoreturn b')?.textContent);
    await p.clock.fastForward(20000);
    await sleep(300);
    await p.clock.runFor(500);
    const ring1 = await p.evaluate(() => ({ s: document.querySelector('.arena-autoreturn b')?.textContent, off: document.querySelector('.arena-autoreturn .ring-fg')?.style.strokeDashoffset }));
    await shot(p, 'b6-skor-otomatik-donus-halkasi');
    // Skor sayacı ekran açılınca başlar: halkadaki kalan süreye göre 2 sn kala hâlâ skor, 2 sn sonra lobi beklenir.
    await p.clock.fastForward(Math.max(0, (Number(ring1.s) - 2) * 1000));
    await sleep(300);
    const resStill = await screenOf(p);
    await p.clock.fastForward(4000);
    await sleep(400);
    await p.clock.runFor(600);
    const resAfter = await screenOf(p);
    await p.clock.resume();
    const res = { still: resStill, after: resAfter, ok: resStill === 'arena.result' && resAfter === 'arena.lobby' };
    const cleared = await p.evaluate(() => sessionStorage.getItem('arena.player'));
    rep.check('B6 skor ekranı 30 sn → lobi (geri sayım halkası görünür, oyuncu silinir)', Number(ring0) >= 28 && Number(ring1.s) <= 10 && Number(ring1.off) > 0 && res.ok && cleared === null, `halka ${ring0} → ${ring1.s} · ${JSON.stringify(res)}`);
    // B-2 (K-80): yönetim paneli de bir Arena ekranı gibi 45 sn boşta kalınca kapanır (hub); PIN oturumu düşer.
    await adminLogin(p, pin);
    const adm = await idleAt('arena.admin', 'home', 45000);
    await p.evaluate(() => App.go('arena.admin'));
    await waitScreen(p, 'arena.admin');
    await sleep(400);
    const again = await p.evaluate(() => ({ pad: !!document.querySelector('.arena-pin .arena-pad'), panel: !!document.querySelector('.arena-admin') }));
    ctx.facts.adminIdle = { ...adm, again };
    rep.check('B6/B-2 yönetim paneli 45 sn boşta kalınca hub\'a dönüyor (43,5 sn\'de hâlâ açık); yeniden açınca PIN isteniyor', adm.ok && again.pad && !again.panel, JSON.stringify({ ...adm, again }));
    await p.evaluate(() => App.home());
  } finally { await c.close(); }
  // Oyun içi 20 sn girişsiz → oyun biter, skor kaydedilir (gerçek zaman; oyun süresi 60 sn'ye uzatılır)
  const g = await openPage(ctx.s1.url, { hash: '#/arena/_test', tag: 'B6-oyun', gameMs: 60000 });
  try {
    await waitScreen(g.page, 'arena.intro', 30000);
    await toName(g.page, 'gunes');
    await submitName(g.page, 'NAZİF');
    await waitScreen(g.page, 'arena.play', 25000);
    await waitPhase(g.page, 'playing', 20000);
    await g.page.mouse.click(960, 560);
    const t0 = Date.now();
    await g.page.waitForFunction(() => !document.querySelector('.arena-inactive')?.hidden, null, { timeout: 30000 });
    const after = (Date.now() - t0) / 1000;
    await safeShot(g.page, path.join(ctx.shots, 'b6-oyun-hareketsizlik.png')).catch(() => {});
    await waitScreen(g.page, 'arena.result', 20000);
    await sleep(1500);
    const r = await g.page.evaluate(() => ({ failed: !!document.querySelector('.arena-result-note.is-error'), rank: document.querySelector('.arena-ranks b')?.textContent, score: document.querySelector('[data-score]')?.textContent }));
    rep.check('B6 oyun içinde 20 sn girişsiz → "Hareketsizlik" ile biter, skor kaydedilir', after >= 19 && after <= 22.5 && !r.failed && /^#\d+/.test(r.rank || ''), `${after.toFixed(1)} sn · ${JSON.stringify(r)}`);
  } finally { await g.close(); }
}

/* ======================================================================== B-3 (K-80): oyunda "Çık" diyaloğu açık bırakılır */
/** Sahte saati şimdiki andan hemen sonra durdurur (pauseAt geçmişe gidemez → pay büyütülerek yeniden denenir). */
async function freezeClock(p) {
  for (let i = 0; ; i++) {
    const now = await p.evaluate(() => Date.now());
    try { await p.clock.pauseAt(now + 100 + i * 300); return; } catch (e) { if (i >= 3 || !/past/i.test(e.message)) throw e; }
  }
}

async function sectionB6D() {
  const pin = ctx.envFlow.pin;
  // Uzun test oyunu (60 sn): diyalog açıkken oyunun kendiliğinden bitmesiyle yarış olmasın. Sahte saat (page.clock).
  const c = await openPage(ctx.s1.url, { hash: '#/arena/_test', tag: 'B6D', clock: true, gameMs: 60000 });
  const p = c.page;
  try {
    await waitScreen(p, 'arena.intro', 30000);
    await toName(p, 'gunes');
    await submitName(p, 'KEMAL');
    await waitScreen(p, 'arena.play', 25000);
    await waitPhase(p, 'playing', 20000);
    const recent = async () => (await nodeApi(ctx.s1.url, 'POST', 'admin/recent', { limit: 50 }, { 'x-arena-admin-pin': pin })).body?.entries?.length ?? -1;
    const runsBefore = await recent();
    const finishes = [];
    p.on('request', (r) => { if (r.method() === 'POST' && /runs\/finish/.test(r.url())) finishes.push(r.url()); });
    await p.mouse.click(960, 560);
    await p.click('[data-act="exit"]');
    const tOpen = await p.evaluate(() => Date.now()); // diyalog zamanlayıcısı tıklamada (bundan hemen önce) kuruldu
    await p.waitForSelector('#modal-root.is-open .modal', { timeout: 10000 });
    await freezeClock(p);
    const spent = (await p.evaluate(() => Date.now())) - tOpen;
    const look = () => p.evaluate(() => ({ screen: document.body.dataset.screen, modal: document.querySelector('#modal-root').classList.contains('is-open'), phase: document.querySelector('.arena-play')?.dataset.phase || null, inactive: document.querySelector('.arena-inactive') ? !document.querySelector('.arena-inactive').hidden : null }));
    await p.clock.fastForward(Math.max(0, 45000 - 1500 - spent));
    await sleep(300);
    const at435 = await look();
    await shot(p, 'b6d-cik-diyalogu-43sn');
    await p.clock.fastForward(2500);
    await sleep(400);
    await p.clock.runFor(600);
    const at46 = await look();
    await p.clock.resume();
    await waitScreen(p, 'arena.intro', 20000).catch(() => {});
    await sleep(2500);
    await shot(p, 'b6d-cik-diyalogu-45sn-sonra-intro');
    const runsAfter = await recent();
    ctx.facts.exitDialogIdle = { spentMs: spent, at435, at46, finishes: finishes.length, runsBefore, runsAfter };
    rep.check('B5/B6/B-3 oyunda "Çık" diyaloğu 45 sn açık kalınca "Çık" gibi sonuçlanıyor: 43,5 sn\'de diyalog açık ve oyun duraklatılmış; 45 sn\'de INTRO, skor kaydedilmiyor (runs/finish yok, kayıt sayısı aynı)',
      at435.screen === 'arena.play' && at435.modal && at435.phase === 'playing' && at435.inactive === false && at46.screen === 'arena.intro' && !at46.modal && finishes.length === 0 && runsBefore >= 0 && runsAfter === runsBefore,
      JSON.stringify(ctx.facts.exitDialogIdle));
  } finally { await c.close(); }
}

/* ======================================================================== F4 (platform: lobi önizlemesi) */
async function sectionF4() {
  // Gerçek kiosk davranışı: Arena performans modu "Kapalı" → lobide canlı önizleme (K-52). Varsayılan "auto" bu başsız
  // ortamda (yazılım çizimi → lite) önizlemeyi statik tutar; canlı önizleme yalnız bu bölümde açılır (ağır çizim, çökme riski).
  const pin = ctx.envFlow.pin;
  const set = async (perfMode) => { const t = await openPage(ctx.s1.url, { tag: 'F4-ayar', wait: false }); try { await admin(t.page, pin, 'settings', { perfMode }); } finally { await t.close(); } };
  await set('off');
  const { page, close } = await openPage(ctx.s1.url, { hash: '#/arena', tag: 'F4' });
  try {
    await waitScreen(page, 'arena.lobby', 60000);
    await page.waitForFunction(() => document.querySelectorAll('.arena-attract.is-on').length > 0, null, { timeout: 20000 }).catch(() => {});
    await sleep(1200);
    const attractIn = await page.evaluate(() => ({ live: window.ArenaBoot?.debug?.attractLive ?? -1, games: [...document.querySelectorAll('.arena-attract.is-on')].map((a) => a.closest('[data-game]')?.dataset.game) }));
    await shot(page, 'f4-lobi-canli-onizleme');
    await page.click('.arena-game-card[data-game="_test"]');
    await waitScreen(page, 'arena.intro');
    await sleep(1200);
    const attractOut = await page.evaluate(() => ({ live: window.ArenaBoot?.debug?.attractLive ?? -1, hosts: document.querySelectorAll('.arena-attract').length }));
    rep.check('F4 (platform) lobide oyun önizlemeleri canlı, lobiden çıkınca tamamen duruyor (kayıtlı oyunlar)', attractIn.live >= 1 && attractOut.live === 0 && attractOut.hosts === 0, `lobide ${attractIn.live} canlı önizleme (${attractIn.games.join(', ')}) → INTRO'da ${attractOut.live}, sahne ${attractOut.hosts}`);
  } finally { await close(); await set('auto'); }
}

/* ======================================================================== Z (toplu: I4, D7, konsol) */
async function sectionZ() {
  const urls = ctx.requests.map((r) => r.url);
  const foreign = [...new Set(urls.filter((u) => !/^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/|data:|blob:)/.test(u)))];
  const audio = [...new Set(urls.filter((u) => /\.(mp3|ogg|wav|m4a|aac|flac)(\?|$)/i.test(u)))];
  const arenaImgs = [...new Set(ctx.requests.filter((r) => r.type === 'image' && /\/arena\//.test(r.url)).map((r) => new URL(r.url).pathname))];
  rep.check('I4 (platform) Arena akışlarında yalnız aynı kökenli repo dosyaları; dış kaynak ve ses dosyası yok (oyun akışları: kabul-oyunlar.e2e.mjs)', !foreign.length && !audio.length, `${urls.length} istek · dış ${foreign.length} · ses dosyası ${audio.length} · Arena görsel dosyası ${arenaImgs.length}`);
  rep.check('D7 hiçbir yanıtta (JS / JSON / HTML / CSS / API, başlıklar dahil) sunucu ortam değeri yok: PIN, jeton sırrı, CS/Foundry anahtarı, uç noktalar, dağıtım adı, veri klasörü', ctx.secretHits.length === 0, `${ctx.responses} yanıt gövdesi + tüm başlıklar tarandı${ctx.secretHits.length ? ` · BULUNDU: ${ctx.secretHits.slice(0, 4).map((h) => `${h.name}@${h.url}`).join(', ')}` : ''}`);
  const lc = await (async () => { const t = await openPage(ctx.s1.url, { tag: 'Z', wait: false }); try { return await t.page.evaluate(async () => (await fetch('/local-config')).text()); } finally { await t.close(); } })();
  rep.check('D7 /local-config Arena değeri içermiyor (.env yok → {})', !/ARENA|CONTENT_SAFETY|arena/i.test(lc), lc.slice(0, 80));
  const errs = [...new Set(ctx.errors)];
  rep.check('Konsolda / sayfada beklenmeyen hata yok (diğer oyun klasörleri hariç)', errs.length === 0, errs.slice(0, 4).join(' | '));
}

/** Yavaş dosya sisteminde ilk sayfa açılışı için büyük statik dosyaları önceden okur (önbellek ısıtma). */
async function warm(url) {
  const files = ['', 'index.html', 'kiosk-engine.js', 'podcast.js', 'invention.js', 'copilot/index.html', 'copilot/app.js'];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) { const r = `${d}/${e.name}`; if (e.isDirectory()) { if (!/^(vendor|tests|server|__pycache__)$/.test(e.name)) walk(r); } else if (/\.(m?js|json|css)$/.test(e.name)) files.push(r); } };
  walk('arena');
  await Promise.all(files.map(async (f) => { try { await (await fetch(new URL(f, url))).arrayBuffer(); } catch { /* yok say */ } }));
  return files.length;
}

async function main() {
  const pw = await loadPlaywright();
  if (!pw || !python) { console.log(`Kabul e2e atlandı: ${!pw ? 'Playwright yok' : 'Python 3.10+ yok'} (K-23).`); return 0; }
  ctx.shots = shotsDir('kabul');
  ctx.facts = {};
  const t0 = Date.now();
  const closed = [await freePort(), await freePort()];
  ctx.envFlow = serverEnv({
    CONTENT_SAFETY_ENDPOINT: `https://127.0.0.1:${closed[0]}`, CONTENT_SAFETY_KEY: crypto.randomBytes(24).toString('hex'),
    FOUNDRY_ENDPOINT: `https://127.0.0.1:${closed[1]}`, FOUNDRY_API_KEY: crypto.randomBytes(24).toString('hex'),
    ARENA_MODERATION_DEPLOYMENT: `qa-mod-${crypto.randomBytes(4).toString('hex')}`,
  });
  const e = ctx.envFlow.env;
  ctx.secrets = [
    ['ARENA_NAME_TOKEN_SECRET', e.ARENA_NAME_TOKEN_SECRET], ['CONTENT_SAFETY_KEY', e.CONTENT_SAFETY_KEY],
    ['FOUNDRY_API_KEY', e.FOUNDRY_API_KEY], ['CONTENT_SAFETY_ENDPOINT', e.CONTENT_SAFETY_ENDPOINT], ['FOUNDRY_ENDPOINT', e.FOUNDRY_ENDPOINT],
    ['ARENA_MODERATION_DEPLOYMENT', e.ARENA_MODERATION_DEPLOYMENT], ['ARENA_DATA_DIR', e.ARENA_DATA_DIR],
  ];
  ctx.s1 = await startServer(e);
  cleanups.push(() => { ctx.s1.stop(); ctx.envFlow.cleanup(); });
  await warm(ctx.s1.url);
  ctx.pw = pw;
  const { browser, note } = await launchQaBrowser(pw, { args: FAKE_MEDIA });
  ctx.browser = browser;
  cleanups.push(() => ctx.browser.close().catch(() => {}));
  if (note) console.log(`Not: ${note}`);
  console.log(`Görüntüler: ${ctx.shots}`);
  try {
    // Arena performans modu varsayılanda ("auto"): bu başsız ortamda lobi önizlemeleri statik (K-52, K-54); canlı önizleme
    // yalnız F4 bölümünde açılır.
    await section('A', sectionA);
    await section('B1G', sectionB1G);
    await section('D', sectionD);
    await section('C', sectionC);
    await section('B', sectionB);
    await section('B4', sectionB4);
    await section('H5', sectionH5);
    await section('E8', sectionE8);
    await section('J', sectionJ);
    await section('J2', sectionJ2);
    await section('J3', sectionJ3);
    await section('E', sectionE);
    await section('E7', sectionE7);
    await section('B6', sectionB6);
    await section('B6D', sectionB6D);
    await section('F4', sectionF4);
    await section('Z', sectionZ);
  } finally {
    onExit();
  }
  // ARENA_QA_MERGE=1: yalnız seçilen bölümler yeniden koşulduysa önceki sonuç dosyasındaki diğer bölümler korunur.
  const out = path.join(ctx.shots, 'kabul-sonuclari.json');
  let results = rep.results, facts = ctx.facts;
  if (process.env.ARENA_QA_MERGE && fs.existsSync(out)) {
    const old = JSON.parse(fs.readFileSync(out, 'utf8'));
    results = [...old.results.filter((r) => r.section && !SECTIONS.includes(r.section)), ...rep.results];
    facts = { ...old.facts, ...ctx.facts };
  }
  fs.writeFileSync(out, JSON.stringify({ results, facts, sections: SECTIONS }, null, 1));
  return rep.summary(`Süre ${((Date.now() - t0) / 1000).toFixed(0)} sn · görüntüler: ${ctx.shots}`);
}

main().then((code) => process.exit(code), (e) => { console.error(e); onExit(); process.exit(1); });
