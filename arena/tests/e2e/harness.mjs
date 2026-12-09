/**
 * Uçtan uca testlerin ortak yardımcıları (K-53): gerçek `local_server.py` + Playwright (isteğe bağlı, K-23).
 * Oyun e2e testleri (`arena/games/<id>/tests/<id>.e2e.mjs`) bunu kullanır; `npm run test:arena:e2e` hepsini sırayla koşar.
 *   PLAYWRIGHT_MODULE=<playwright paket yolu>  PLAYWRIGHT_CHROMIUM=<chrome yolu>  ARENA_E2E_SHOTS=<ekran görüntüsü klasörü>
 * Jeton sırrı her koşuda rastgele üretilir; dosyaya yazılmaz.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Madde madde sonuç toplayıcı. `summary()` çıkış kodunu döner (0 = hepsi geçti). */
export function reporter(title) {
  const results = [];
  return {
    results,
    check(name, ok, detail = '') { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); return !!ok; },
    summary(extra = '') {
      const failed = results.filter((r) => !r.ok);
      console.log(`\n${title}: ${results.length - failed.length}/${results.length} madde geçti.${extra ? ` ${extra}` : ''}`);
      return failed.length ? 1 : 0;
    },
  };
}

export async function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const c of [process.env.PLAYWRIGHT_MODULE, 'playwright'].filter(Boolean)) {
    try { const m = require(c); if (m?.chromium) return m; } catch { /* sıradaki aday */ }
  }
  return null;
}

export const python = ['python3', 'python', 'py'].find((c) => spawnSync(c, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)']).status === 0);
export const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

/** Geçici veri klasörü ve rastgele jeton sırrı ile sunucu ortamı. `cleanup()` klasörü siler. */
export function serverEnv(extra = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-e2e-data-'));
  const pin = JSON.parse(fs.readFileSync(path.join(ROOT, 'arena', 'arena.config.json'), 'utf8')).arena.admin.localModePin;
  const env = { ARENA_DATA_DIR: dataDir, ARENA_NAME_TOKEN_SECRET: crypto.randomBytes(32).toString('hex'), ARENA_STORE: 'file', ARENA_ENABLED: 'true', ...extra };
  return { env, pin, dataDir, cleanup: () => fs.rmSync(dataDir, { recursive: true, force: true }) };
}

export async function startServer(env) {
  const port = await freePort();
  const proc = spawn(python, ['local_server.py', '--port', String(port)], { cwd: ROOT, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 50; i++) { if (/Kiosk: http/.test(log)) break; await sleep(100); }
  return { port, proc, url: `http://localhost:${port}/`, log: () => log, stop: () => { try { proc.kill(); } catch { /* zaten kapalı */ } } };
}

/**
 * `exposeGc`: bellek ölçümü için `window.gc()`. Başsız Chromium WebGL'i ek bayrak olmadan (SwiftShader/ANGLE) sağlar;
 * `--use-angle=swiftshader` gibi bayraklar bu ortamda animasyon saatini kilitlediği için kullanılmaz.
 */
export function launchBrowser(pw, { exposeGc = false, args = [] } = {}) {
  const flags = ['--no-sandbox', ...args];
  if (exposeGc) flags.push('--js-flags=--expose-gc', '--enable-precise-memory-info');
  return pw.chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: flags });
}

/** Sayfa + hata toplayıcı (konsol hataları, yakalanmamış istisnalar, 4xx/5xx statik dosyalar). */
export async function newKioskPage(browser, { width = 1920, height = 1080, hasTouch = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url()) && !/\/api\/arena\//.test(r.url())) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  return { page, context, errors };
}

/** Ekran etkin ve içeriği çizilmiş (tembel modül yüklenirken duran `.arena-loading` yer tutucusu kalkmış; PT-04). */
export const waitScreen = (page, id, timeout = 30000) => page.waitForFunction((s) => { const el = document.querySelector(`.screen[data-screen="${s}"]:not(.is-leaving)`); return document.body.dataset.screen === s && !!el?.children.length && !el.querySelector('.arena-loading'); }, id, { timeout });
export const phase = (page) => page.evaluate(() => document.querySelector('.arena-play')?.dataset.phase || null);
export const waitPhase = (page, p, timeout = 20000) => page.waitForFunction((x) => document.querySelector('.arena-play')?.dataset.phase === x, p, { timeout });

export async function typeName(page, text) {
  for (const ch of text) await page.click(`.arena-kbd [data-key="${ch}"]`);
}

/**
 * Lobiden oyuna: kart → INTRO → maskot → isim → doğrulama → 3-2-1 → "playing".
 * Oyuncu zaten varsa (Tekrar oyna) maskot/isim adımları atlanır.
 */
export async function enterGame(page, { url, gameId, mascot = 'kalp', name = 'KEMAL', dev = false, shot = null }) {
  if (url) {
    await page.goto(`${url}${dev ? '?arena-dev=1' : ''}#/arena`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }
  await waitScreen(page, 'arena.lobby', 40000);
  await sleep(700);
  await page.click(`.arena-game-card[data-game="${gameId}"]`);
  await waitScreen(page, 'arena.intro');
  await sleep(700);
  if (shot) await shot('intro');
  await page.click('[data-act="play"]');
  await page.waitForFunction(() => ['arena.mascot', 'arena.play'].includes(document.body.dataset.screen), null, { timeout: 15000 });
  if (await page.evaluate(() => document.body.dataset.screen === 'arena.mascot')) {
    await sleep(600);
    await page.click(`[data-mascot="${mascot}"]`);
    await waitScreen(page, 'arena.name');
    await sleep(500);
    await typeName(page, name);
    await page.click('.arena-kbd [data-key="go"]');
  }
  await waitScreen(page, 'arena.play', 25000);
  await waitPhase(page, 'playing', 20000);
}

export async function api(page, p, init) {
  return page.evaluate(async ([p2, i2]) => { const r = await fetch(`/api/arena/${p2}`, i2); let b = null; try { b = await r.json(); } catch { /* gövde yok */ } return { status: r.status, body: b }; }, [p, init]);
}

/** Yönetim uç noktası (PIN başlığıyla). */
export async function adminPost(page, pin, p, body = {}) {
  return page.evaluate(async ([p2, b2, pin2]) => { const r = await fetch(`/api/arena/admin/${p2}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-arena-admin-pin': pin2 }, body: JSON.stringify(b2) }); let b = null; try { b = await r.json(); } catch { /* gövde yok */ } return { status: r.status, body: b }; }, [p, body, pin]);
}

/**
 * Başsız tarayıcı yazılımla çizdiği için kiosk kendiliğinden "lite" moda geçer (perfMode → statik önizleme, az efekt).
 * Gerçek kiosk davranışını denemek için performans modunu yönetimden ayarla: 'off' | 'on' | 'auto'. Sayfayı yeniden yükler.
 */
export async function setPerfMode(page, pin, mode) {
  const r = await adminPost(page, pin, 'settings', { perfMode: mode });
  await page.reload({ waitUntil: 'load' });
  return r.status;
}

/** Skor ekranındaki tablo ve sıra bilgisi. */
export async function readResult(page) {
  return page.evaluate(() => ({
    score: document.querySelector('.arena-score-big [data-score]')?.textContent?.replace(/\s+/g, ' ').trim() || '',
    rows: [...document.querySelectorAll('.arena-board .arena-row')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()),
    me: document.querySelectorAll('.arena-board .arena-row.is-me').length,
    ranks: document.querySelector('.arena-ranks')?.textContent.replace(/\s+/g, ' ') || '',
    stats: [...document.querySelectorAll('.arena-stats li')].map((s) => s.textContent.replace(/\s+/g, ' ').trim()),
  }));
}

/** Ekran görüntüsü yardımcısı; klasör yoksa oluşturur. */
export function shooter(page, dir) {
  fs.mkdirSync(dir, { recursive: true });
  return (n) => page.screenshot({ path: path.join(dir, `${n}.png`) });
}

export function shotsDir(name) {
  return process.env.ARENA_E2E_SHOTS ? path.join(process.env.ARENA_E2E_SHOTS, name) : fs.mkdtempSync(path.join(os.tmpdir(), `arena-e2e-${name}-`));
}
