#!/usr/bin/env node
/**
 * KAPI 1 uçtan uca testi (05_AGENT_ORCHESTRA §2): Hub → kart → lobi → intro → maskot → isim (uygunsuz isim reddedilir,
 * düzgün isim geçer) → 3-2-1 → test oyunu → skor (sıralama doğru) → tekrar oyna → TV'de kayıt → yönetimden gizle/sıfırla,
 * ayrıca ARENA_ENABLED=false, jetonsuz runs/start (403) ve maxPlausibleScore üstü (422).
 *
 * Gerçek `local_server.py` geçici veri klasörüyle başlatılır; Content Safety / Foundry tanımsızdır (moderasyon 'local').
 * Playwright bağımlılık olarak eklenmez (karar K-23): kuruluysa çalışır, değilse kendini atlar.
 *   PLAYWRIGHT_MODULE=<playwright paket yolu>  PLAYWRIGHT_CHROMIUM=<chrome yolu>  ARENA_E2E_SHOTS=<ekran görüntüsü klasörü>
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };

async function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const c of [process.env.PLAYWRIGHT_MODULE, 'playwright'].filter(Boolean)) {
    try { const m = require(c); if (m?.chromium) return m; } catch { /* sıradaki aday */ }
  }
  return null;
}

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const python = ['python3', 'python', 'py'].find((c) => spawnSync(c, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)']).status === 0);

async function startServer(env) {
  const port = await freePort();
  const proc = spawn(python, ['local_server.py', '--port', String(port)], { cwd: ROOT, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 50; i++) { if (/Kiosk: http/.test(log)) break; await sleep(100); }
  return { port, proc, url: `http://localhost:${port}/`, log: () => log };
}

async function main() {
  const pw = await loadPlaywright();
  if (!pw || !python) { console.log(`KAPI 1 e2e atlandı: ${!pw ? 'Playwright yok' : 'Python 3.10+ yok'} (K-23).`); return 0; }
  const shots = process.env.ARENA_E2E_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'arena-e2e-shots-'));
  fs.mkdirSync(shots, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-e2e-data-'));
  const pin = JSON.parse(fs.readFileSync(path.join(ROOT, 'arena', 'arena.config.json'), 'utf8')).arena.admin.localModePin;
  const env = { ARENA_DATA_DIR: dataDir, ARENA_NAME_TOKEN_SECRET: crypto.randomBytes(32).toString('hex'), ARENA_STORE: 'file', ARENA_ENABLED: 'true' };
  let server = await startServer(env);
  const browser = await pw.chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: ['--no-sandbox'] });
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url()) && !/\/api\/arena\//.test(r.url())) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  const shot = (n) => page.screenshot({ path: path.join(shots, `${n}.png`) });
  const screen = () => page.evaluate(() => document.body.dataset.screen);
  const waitScreen = (id, timeout = 30000) => page.waitForFunction((s) => { const el = document.querySelector(`.screen[data-screen="${s}"]:not(.is-leaving)`); return document.body.dataset.screen === s && !!el?.children.length && !el.querySelector('.arena-loading'); }, id, { timeout });
  const settle = () => sleep(900);
  try {
    await page.goto(`${server.url}?arena-dev=1`, { waitUntil: 'load' });
    await waitScreen('home');
    await settle();
    const hub = await page.evaluate(() => ({ cards: document.querySelectorAll('.exp-card').length, mode: window.ArenaBoot?.state?.mode }));
    check('Hub: 5. kart (Yıldız Arena) ve sunucu modu', hub.cards === 5 && hub.mode === 'server', JSON.stringify(hub));
    await shot('01-hub');
    // Başsız tarayıcı yazılımla çizdiği için kiosk kendiliğinden "lite" moda geçer (performans modu → statik kart görseli).
    // Lobi önizlemesini denemek için yönetimden performans modu "Kapalı" yapılır.
    await page.evaluate(async (p) => { await fetch('/api/arena/admin/settings', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-arena-admin-pin': p }, body: JSON.stringify({ perfMode: 'off' }) }); }, pin);
    await page.reload({ waitUntil: 'load' });
    await waitScreen('home'); await settle();

    await page.click('.exp-card[data-go="arena.lobby"]');
    await waitScreen('arena.lobby'); await settle();
    check('Lobi açıldı (#/arena) + Copilot chip\'i', await page.evaluate(() => location.hash === '#/arena' && !!document.querySelector('.arena-copilot')));
    await shot('02-lobby');
    await page.waitForFunction(() => document.querySelector('.arena-game-card[data-game="_test"] .arena-attract.is-on canvas'), null, { timeout: 8000 }).catch(() => {});
    const attractOn = await page.evaluate(() => ({ live: window.ArenaBoot?.debug?.attractLive ?? -1, canvas: !!document.querySelector('.arena-game-card[data-game="_test"] .arena-attract canvas') }));
    check('Lobi kartında canlı önizleme (attract) çalışıyor', attractOn.live >= 1 && attractOn.canvas, JSON.stringify(attractOn));

    await page.click('.arena-game-card[data-game="_test"]');
    await waitScreen('arena.intro'); await settle();
    const attractOff = await page.evaluate(() => ({ live: window.ArenaBoot?.debug?.attractLive ?? -1, hosts: document.querySelectorAll('.arena-attract').length }));
    check('Lobiden çıkınca önizlemeler tamamen durdu', attractOff.live === 0 && attractOff.hosts === 0, JSON.stringify(attractOff));
    check('INTRO: 3 "Nasıl oynanır" kartı + ilk 10 tablosu', await page.evaluate(() => document.querySelectorAll('.arena-howto-card').length === 3 && !!document.querySelector('.arena-board')));
    await shot('03-intro');

    await page.click('[data-act="play"]');
    await waitScreen('arena.mascot'); await settle();
    check('Maskot: 6 seçenek', (await page.locator('[data-mascot]').count()) === 6);
    await shot('04-mascot');
    await page.click('[data-mascot="kalp"]');
    await waitScreen('arena.name'); await settle();

    const type = async (text) => { for (const ch of text) await page.click(`.arena-kbd [data-key="${ch === ' ' ? ' ' : ch}"]`); };
    await type('S1KT1R');
    await page.click('.arena-kbd [data-key="go"]');
    await waitScreen('arena.name', 20000); await settle();
    const rejected = await page.evaluate(() => ({ screen: document.body.dataset.screen, msg: document.querySelector('.arena-name-msg')?.textContent || '' }));
    check('Uygunsuz isim reddedildi, mesaj kelimeyi söylemiyor', rejected.screen === 'arena.name' && /uygun değil/.test(rejected.msg) && !/S1KT1R|siktir/i.test(rejected.msg), rejected.msg);
    await shot('05-name-rejected');
    for (let i = 0; i < 8; i++) await page.click('.arena-kbd [data-key="back"]');
    await type('MİRSAT');
    await shot('06-name');
    await page.click('.arena-kbd [data-key="go"]');
    await waitScreen('arena.validating');
    check('Doğrulama ekranında "Azure AI Content Safety · Microsoft Foundry"', await page.evaluate(() => document.querySelector('.screen[data-screen="arena.validating"]')?.textContent.includes('Azure AI Content Safety · Microsoft Foundry')));
    await shot('07-validating');
    await waitScreen('arena.play', 20000);
    const tokenOk = await page.evaluate(() => { const p = JSON.parse(sessionStorage.getItem('arena.player') || 'null'); return !!p?.nameToken && p.name === 'MİRSAT'; });
    check('İsim sunucuda onaylandı, jeton alındı', tokenOk);
    await page.waitForFunction(() => ['countdown', 'playing'].includes(document.querySelector('.arena-play')?.dataset.phase), null, { timeout: 15000 });
    if (await page.evaluate(() => document.querySelector('.arena-play').dataset.phase === 'countdown')) await shot('08-countdown');
    await page.waitForFunction(() => document.querySelector('.arena-play')?.dataset.phase === 'playing', null, { timeout: 15000 });
    for (let i = 0; i < 24; i++) { await page.mouse.click(960 + (i % 4) * 25, 540 + (i % 3) * 25); await sleep(90); }
    await shot('09-playing');
    await waitScreen('arena.result', 30000); await sleep(1800);
    const res = await page.evaluate(() => ({ rows: [...document.querySelectorAll('.arena-board .arena-row')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()), me: document.querySelectorAll('.arena-board .arena-row.is-me').length, ranks: document.querySelector('.arena-ranks')?.textContent.replace(/\s+/g, ' ') }));
    check('Skor ekranı: oyuncu satırı vurgulu, sıra #1', res.me === 1 && /#1/.test(res.ranks || '') && res.rows.some((r) => r.includes('MİRSAT')), JSON.stringify(res));
    await shot('10-result');

    await page.click('[data-act="again"]');
    await waitScreen('arena.play');
    check('"Tekrar oyna" maskot/isim adımlarını atlıyor', (await screen()) === 'arena.play');
    await page.waitForFunction(() => document.querySelector('.arena-play')?.dataset.phase === 'playing', null, { timeout: 15000 });
    for (let i = 0; i < 6; i++) { await page.mouse.click(960, 540); await sleep(120); }
    await waitScreen('arena.result', 30000); await sleep(1500);
    const best = await page.evaluate(() => [...document.querySelectorAll('.arena-board .arena-row')].filter((r) => r.textContent.includes('MİRSAT')).length);
    check('Aynı oyuncunun yalnız en iyi skoru listeleniyor', best === 1);

    const api = (p, init) => page.evaluate(async ([p2, i2]) => { const r = await fetch(`/api/arena/${p2}`, i2); let b = null; try { b = await r.json(); } catch { /* yok */ } return { status: r.status, body: b }; }, [p, init]);
    const post = (p, body, headers = {}) => api(p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const pid = crypto.randomUUID();
    const noToken = await post('runs/start', { gameId: '_test', playerId: pid, name: 'KEMAL', mascotId: 'gunes' });
    check('Jetonsuz runs/start → 403', noToken.status === 403, String(noToken.status));
    const fake = await post('runs/start', { gameId: '_test', playerId: pid, name: 'KEMAL', mascotId: 'gunes', nameToken: `v1.${Math.floor(Date.now() / 1000) + 600}.full.${'x'.repeat(43)}` });
    check('Sahte jetonla runs/start → 403', fake.status === 403, String(fake.status));
    const mod = await post('moderate-name', { name: 'KEMAL' });
    const start = await post('runs/start', { gameId: '_test', playerId: pid, name: mod.body?.name, mascotId: 'gunes', nameToken: mod.body?.nameToken });
    await sleep(1200);
    const big = await post('runs/finish', { runId: start.body?.runId, score: 9999, tieBreaker: 0, durationMs: 1200, stats: {} });
    check('maxPlausibleScore üstü skor → 422', big.status === 422, `${start.status}/${big.status}`);

    const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await tv.goto(`${server.url}?arena-dev=1#/arena/tv`, { waitUntil: 'load' });
    // TV oyunlar arasında 12 sn'de bir döner (kayıtlı oyunlar + geliştirme oyunu): Test Oyunu panosu gelene dek beklenir.
    const tvOnTest = () => tv.waitForFunction(() => document.body.dataset.screen === 'arena.tv' && document.querySelector('.arena-tv-game')?.textContent === 'Test Oyunu', null, { timeout: 90000 });
    await tvOnTest();
    await tv.waitForFunction(() => document.querySelector('.arena-tv-rows .arena-row'), null, { timeout: 20000 });
    await sleep(1500);
    check('TV modunda kayıt görünüyor', await tv.evaluate(() => document.querySelector('.arena-tv-rows').textContent.includes('MİRSAT')));
    await tv.screenshot({ path: path.join(shots, '11-tv.png') });

    await page.click('[data-act="home"]');
    await waitScreen('home'); await settle();
    check('Ana sayfaya dönünce oyuncu silindi', await page.evaluate(() => !sessionStorage.getItem('arena.player')));
    await page.click('.settings-fab');
    const settings = page.frameLocator('dialog.shared-settings-host iframe');
    await settings.locator('[data-settings-tab="arena"]').click({ timeout: 15000 });
    await shot('12-settings-arena-tab');
    check('⚙ ayar panelinde "Yıldız Arena" sekmesi', await settings.locator('#settingsArena').isVisible());
    await settings.locator('#arenaAdminOpen').click();
    await waitScreen('arena.admin'); await settle();
    for (const d of '0000') await page.click(`.arena-pad [data-key="${d}"]`);
    await page.click('.arena-pad [data-key="go"]');
    await sleep(900);
    check('Yanlış PIN ile panel açılmıyor', await page.evaluate(() => !!document.querySelector('.arena-pin') && !document.querySelector('.arena-admin')));
    for (const d of pin) await page.click(`.arena-pad [data-key="${d}"]`);
    await page.click('.arena-pad [data-key="go"]');
    await page.waitForSelector('.arena-admin-recent li[class], .arena-admin-recent li', { timeout: 10000 });
    await sleep(1200);
    await shot('13-admin');
    const rowsFor = (hidden) => page.locator('.arena-admin-recent li', { hasText: 'MİRSAT' }).locator(`[data-hide][data-hidden="${hidden}"]`);
    for (let i = 0; i < 6 && (await rowsFor(false).count()); i++) { await rowsFor(false).first().click(); await sleep(900); }
    const lb1 = await api('leaderboard/_test?scope=today&limit=10');
    check('Gizlenen kayıt tablodan kalktı', lb1.status === 200 && !lb1.body.entries.some((e) => e.name === 'MİRSAT'), JSON.stringify(lb1.body?.entries?.map((e) => e.name)));
    await sleep(11000);
    await tv.waitForFunction(() => document.querySelector('.arena-tv-game')?.textContent !== 'Test Oyunu', null, { timeout: 30000 }).catch(() => {});
    await tvOnTest();
    await sleep(800);
    check('Gizlenen kayıt TV modundan da kalktı', await tv.evaluate(() => document.querySelector('.arena-tv-game')?.textContent === 'Test Oyunu' && !document.querySelector('.arena-tv-rows').textContent.includes('MİRSAT')));
    for (let i = 0; i < 6 && (await rowsFor(true).count()); i++) { await rowsFor(true).first().click(); await sleep(900); }
    const lb1b = await api('leaderboard/_test?scope=today&limit=10');
    check('Gösterilen kayıt tabloya geri döndü', lb1b.body?.entries?.some((e) => e.name === 'MİRSAT'));
    await page.click('[data-reset="_test"]');
    await page.click('#modal-root [data-mi="1"]');
    await sleep(500);
    await page.click('#modal-root [data-mi="1"]');
    await sleep(1500);
    const lb2 = await api('leaderboard/_test?scope=event&limit=10');
    check('İki adımlı sıfırlama yalnız seçilen oyunu sildi', lb2.status === 200 && lb2.body.entries.length === 0);
    await tv.close();

    await browser.close().catch(() => {});
    server.proc.kill();
    server = await startServer({ ...env, ARENA_ENABLED: 'false' });
    const b2 = await pw.chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: ['--no-sandbox'] });
    const p2 = await b2.newPage({ viewport: { width: 1920, height: 1080 } });
    await p2.goto(`${server.url}#/arena`, { waitUntil: 'load' });
    await p2.waitForFunction(() => document.querySelector('.screen.is-in'), null, { timeout: 15000 });
    await sleep(800);
    const off = await p2.evaluate(() => ({ cards: document.querySelectorAll('.exp-card').length, screen: document.body.dataset.screen, hash: location.hash }));
    check('ARENA_ENABLED=false: kart yok, #/arena hub\'a döner', off.cards === 4 && off.screen === 'home' && off.hash === '', JSON.stringify(off));
    await b2.close();
  } catch (e) {
    check('beklenmeyen hata', false, e.message);
    try { await shot('99-error'); } catch { /* yok */ }
  } finally {
    server.proc.kill();
    await browser.close().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  const bad = errors.filter((t) => !/favicon/.test(t));
  check('Konsolda hata yok', bad.length === 0, bad.slice(0, 3).join(' | '));
  const failed = results.filter((r) => !r.ok);
  console.log(`\nKAPI 1 e2e: ${results.length - failed.length}/${results.length} madde geçti. Ekran görüntüleri: ${shots}`);
  return failed.length ? 1 : 0;
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
