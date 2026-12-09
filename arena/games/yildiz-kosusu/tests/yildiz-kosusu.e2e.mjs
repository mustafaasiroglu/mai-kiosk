#!/usr/bin/env node
/**
 * Yıldız Koşusu uçtan uca testi (KAPI 2, spec 03 §13 + 06 §F/G/H/I): gerçek `local_server.py` + gerçek lobi.
 *  - Lobi kartı 'ready', canlı WebGL önizlemesi koşuyor (bot) ve lobiden çıkınca tamamen duruyor (K-52, K-54).
 *  - Lobi → INTRO → maskot → isim → 3-2-1 (sahne bulanık, oyun başlamamış) → oyun: gerçek fare kaydırması (adımlı
 *    `page.mouse`; karar parmak kalkmadan, `mouseup`'tan ÖNCE verilir) ve gerçek klavye (← → Boşluk ↓); salt okunur
 *    kancayla (K-69/K-78 kalıbı) okunan engellerden sayfa içi tuş olaylarıyla kaçınma; ulaşılabilirse en az bir güç
 *    (chip + duyuru) → bilerek çarpma ("ÇARPTIN!") → skor ekranında puan + 3 istatistik → aynı skor
 *    GET /api/arena/leaderboard/yildiz-kosusu?scope=today'de.
 *  - "Tekrar oyna" → gerçek tuşlar boş başlangıç yolunda → "Çık" → onay → skor kaydedilmez, oyun tamamen kapanır
 *    (GPU geometri / doku 0).
 *  - 20 kez oyna-çık: JS yığını ve WebGL kaynakları (renderer.info.memory) büyümüyor; tuval kalmıyor.
 *  - WEBGL_lose_context ile bağlam kaybı: sayfa hatası olmadan lobiye dönülür, skor kaydedilmez.
 *  - Kare maliyeti / çizim çağrısı ölçümü (60 FPS'nin gerçek ölçümü kioskta, K-54); konsolda hata yok.
 * Her bölüm kendi temiz tarayıcısında koşar; ortam kaynaklı sekme çökmesinde yalnız o bölüm yeniden koşulur (Kesici /
 * Kule e2e `runPhase` kalıbı). Playwright yoksa kendini atlar (K-23). Ortam: PLAYWRIGHT_MODULE, PLAYWRIGHT_CHROMIUM,
 * ARENA_E2E_SHOTS. Geliştirme: `KOSU_E2E_ONLY=oyun,bellek` (lobi, oyun, bellek, baglam, gorsel). Kısıtlı makinede:
 * `KOSU_E2E_VIEWPORT=1366x768` (06 §H çözünürlüğü), `KOSU_E2E_PERF=on`; görsel bölüm için `KOSU_E2E_VISUAL_*`.
 * `KOSU_E2E_DEV_SHM=1` Chromium'a /dev/shm kullandırır (TMPDIR ağ bağlamasındayken SIGBUS çökmelerini önler; PT-04,
 * PT-11) — yalnız /dev/shm büyükse: 64 MB'ta modül yüklemesi `net::ERR_INSUFFICIENT_RESOURCES` ile düşer. TMPDIR ağ
 * bağlamasındaysa Chromium'un tam sürümü profil kilidini kuramaz; PLAYWRIGHT_CHROMIUM için headless shell kullanılır.
 */
import {
  loadPlaywright, python, reporter, serverEnv, startServer, launchBrowser, newKioskPage, waitScreen, waitPhase,
  typeName, api, adminPost, setPerfMode, shooter, shotsDir, sleep,
} from '../../../tests/e2e/harness.mjs';

const GAME = 'yildiz-kosusu';
const CYCLES = 20;
const sizeOf = (v) => { const [w, h] = String(v || '1920x1080').split('x').map(Number); return { width: w || 1920, height: h || 1080 }; };
const PLAY_PERF = ['on', 'off', 'auto'].includes(process.env.KOSU_E2E_PERF) ? process.env.KOSU_E2E_PERF : 'off';
const PLAY = { viewport: sizeOf(process.env.KOSU_E2E_VIEWPORT), perf: PLAY_PERF };
const LOBBY_VIEW = sizeOf(process.env.KOSU_E2E_LOBBY_VIEWPORT);
const VISUAL = { viewport: sizeOf(process.env.KOSU_E2E_VISUAL_VIEWPORT), perf: ['on', 'off', 'auto'].includes(process.env.KOSU_E2E_VISUAL_PERF) ? process.env.KOSU_E2E_VISUAL_PERF : 'off' };
const log = (msg) => console.log(`    · ${msg}`);
const ONLY = (process.env.KOSU_E2E_ONLY || '').split(',').filter(Boolean);
const want = (key) => !ONLY.length || ONLY.includes(key);
const RETRY_RE = /Target crashed|Target page, context or browser has been closed|ortam takılması|zaman aşımı|Timeout \d+ms exceeded/;

function launch(pw) {
  if (process.env.KOSU_E2E_DEV_SHM !== '1') return launchBrowser(pw, { exposeGc: true });
  return pw.chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
    args: ['--no-sandbox', '--js-flags=--expose-gc', '--enable-precise-memory-info'],
    ignoreDefaultArgs: ['--disable-dev-shm-usage'],
  });
}

function withTimeout(promise, ms, what) {
  let timer = 0;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`zaman aşımı: ${what}`)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

const state = (page) => withTimeout(page.evaluate(() => window.ArenaBoot?.debug?.kosu?.state() || null), 30000, 'durum');

/**
 * Sayfa içi otomatik pilot (yalnız okur, tuş olayı gönderir): kancanın `ahead` listesinden önündeki engelleri okur,
 * şimdiki konumu oyun saatiyle ileri kestirir (yazılımla çizen tarayıcıda kareler seyrek), en güvenli şeride geçer,
 * zıplar / kayar; `seekPower` ise yakın güce yönelir. Komutlar `keydown` olayıdır (olayın zaman damgası = an; oturum
 * komutu oyun saatinde tam o anda uygular). Kararlar her karede (`requestAnimationFrame`; tek çekirdekli yazılım
 * çiziminde zamanlayıcılar aç kalır) ve zamanlayıcıyla verilir. Pilot kendi komutlarının beklenen etkisini (şerit,
 * havada / kayıyor) izler; şerit değiştirdiği adımda yeni şeritteki zıplama / kaymayı da değerlendirir ve bunları geçerli
 * pencerenin en erken anında verir: iki karar arasında 0,25 sn oyun saati geçse de pencere kaçmaz (Node'da seyrek kare
 * benzetimiyle denendi).
 */
function startPilot(page, opts) {
  return page.evaluate((o) => {
    const dbg = window.ArenaBoot?.debug?.kosu;
    if (!dbg) return false;
    const KEYS = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown' };
    const pilot = {
      on: true, mode: 'dodge', lanes: o.lanes !== false, seekPower: !!o.seekPower, cmds: 0, log: [],
      lane: -1, laneUntil: -1, lastLaneT: -9, jumpT: -9, slideUntil: -9, lastT: -9,
      powerups: 0, power: null, crash: null, crashEta: 99, calm: 0, ticks: 0, lastTick: 0, maxGapMs: 0, maxGapGt: 0, lastGt: -1, aliveAt: performance.now(),
    };
    window.__kosuPilot = pilot;
    const press = (cmd, gt, why) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: KEYS[cmd], key: KEYS[cmd], bubbles: true, cancelable: true }));
      pilot.cmds++;
      pilot.lastT = gt;
      pilot.log.push(`${gt.toFixed(2)} ${cmd} ${why}`);
      if (pilot.log.length > 60) pilot.log.shift();
    };
    const blocking = (t) => t === 'wall' || t === 'mover';
    const hudShout = () => document.querySelector('.arena-hud-shout:not([hidden]) b')?.textContent || '';
    function step() {
      let s = null;
      try { s = window.ArenaBoot?.debug?.kosu === dbg ? dbg.state(70) : null; } catch { s = null; }
      if (!s) { pilot.on = false; return; }
      // Güç ve çarpışma anları sayfa içinde, olduğu karede kaydedilir (duyuru 0,8 sn, oyun sonu anı 1,6 sn sürer)
      if (s.powerups > pilot.powerups) {
        pilot.powerups = s.powerups;
        if (!pilot.power) pilot.power = { t: s.gameTime, shout: hudShout(), powers: s.powers, chips: [...document.querySelectorAll('.arena-hud-power')].map((c) => ({ id: c.dataset.power, label: c.querySelector('small')?.textContent || '' })) };
      }
      if (s.simPhase === 'crashed' && !pilot.crash) {
        pilot.crash = { t: s.gameTime, type: s.crashType, maxGapMs: Math.round(pilot.maxGapMs), maxGapGt: Math.round(pilot.maxGapGt * 1000) / 1000, ticks: pilot.ticks, timeScale: s.timeScale, shout: hudShout(), scene: s.scene ? { crashed: s.scene.crashed, shards: s.scene.shards } : null, meters: s.meters };
      }
      if (s.phase !== 'running' || s.simPhase !== 'running' || s.paused) { pilot.lastTick = 0; return; }
      const nowMs = performance.now();
      const gt = dbg.timeAt(nowMs);
      // Platformun 20 sn'lik hareketsizlik sayacı duvar saatiyle işler; saniyede 1–2 karelik yazılım çiziminde bu yalnız
      // 5–10 sn oyun saatidir. Gerçek oyuncu sürekli dokunur: pilot 4 sn'de bir oyunun yok saydığı bir tuşla etkinlik bildirir.
      if (nowMs - pilot.aliveAt > 4000) {
        pilot.aliveAt = nowMs;
        document.querySelector('.arena-play')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', code: 'ShiftLeft', bubbles: true }));
      }
      // Teşhis: iki karar arasındaki en uzun duvar / oyun saati boşluğu
      if (pilot.lastTick) {
        pilot.maxGapMs = Math.max(pilot.maxGapMs, nowMs - pilot.lastTick);
        pilot.maxGapGt = Math.max(pilot.maxGapGt, gt - pilot.lastGt);
      }
      pilot.lastTick = nowMs;
      pilot.lastGt = gt;
      pilot.ticks++;
      const v = Math.max(1, s.speed);
      const shift = v * Math.max(0, gt - s.gameTime);
      const pd = s.box.pd;
      let lane = gt < pilot.laneUntil && pilot.lane >= 0 ? pilot.lane : s.player.lane;
      const airborne = s.player.airborne || gt < pilot.jumpT + s.jumpSec;
      const slideEnd = Math.max(s.player.sliding ? gt + 0.05 : -9, pilot.slideUntil);
      const rows = new Map();
      for (const a of s.ahead) {
        if (a.smashed) continue;
        const z = a.z - shift;
        if (z + a.len + pd < 0 || z > 50) continue;
        const key = a.z.toFixed(3);
        if (!rows.has(key)) rows.set(key, { z, len: a.len, cells: [null, null, null] });
        const r = rows.get(key);
        r.len = Math.max(r.len, a.len);
        for (const l of a.lanes) r.cells[l] = a.type;
      }
      const list = [...rows.values()].sort((a, b) => a.z - b.z);
      if (pilot.mode === 'crash') {
        // Bilerek çarpma: en yakın engelin şeridine geç; zıplama / kayma yok
        const next = list.find((r) => r.z - pd > 0.3 && r.cells.some(Boolean));
        if (next) {
          let goal = lane;
          let d = 9;
          for (let l = 0; l < 3; l++) if (next.cells[l] && Math.abs(l - lane) < d) { d = Math.abs(l - lane); goal = l; }
          pilot.crashEta = (next.z - pd) / v;
          if (goal !== lane && gt - pilot.lastT > 0.05) {
            press(goal < lane ? 'left' : 'right', gt, 'çarpmaya');
            pilot.lane = lane + (goal < lane ? -1 : 1);
            pilot.laneUntil = gt + 0.6;
          }
        }
        return;
      }
      const cost = (l) => {
        let c = Math.abs(l - lane) * 0.5;
        let seen = 0;
        for (const r of list) {
          if (seen >= 2) break;
          seen++;
          const t = r.cells[l];
          if (t && blocking(t)) c += seen === 1 ? 1000 : 200;
          else if (t) c += 1;
        }
        if (pilot.seekPower && s.nextPower && s.nextPower.z - shift < 45 && s.nextPower.z - shift > 0 && s.nextPower.lane === l) c -= 3;
        return c;
      };
      let best = lane;
      for (const l of [0, 1, 2]) if (cost(l) < cost(best) - 0.01) best = l;
      // Şerit değişimi (gerekirse iki şerit birden); aynı adımda yeni şeritteki zıplama / kayma da değerlendirilir
      while (pilot.lanes && best !== lane && gt - pilot.lastLaneT > 0.05) {
        const side = lane + (best < lane ? -1 : 1);
        const busy = list.some((r) => r.z - pd < v * 0.2 && r.z + r.len + pd > -0.2 && r.cells[side] && r.cells[side] !== 'gap');
        if (busy) break;
        press(best < lane ? 'left' : 'right', gt, `şerit ${lane}→${side}`);
        lane = side;
        pilot.lane = side;
        pilot.laneUntil = gt + 0.6;
        if (best === lane) pilot.lastLaneT = gt;
      }
      const first = list.find((r) => r.cells[lane] && r.z + r.len + pd > 0);
      // Sakin süre (oyun saniyesi): şimdiki şeritte bir sonraki eylem penceresine kalan süre; turboda engeller parçalanır
      pilot.calm = s.powers.turbo > 0.4 ? 99 : first ? Math.max(0, (first.z - pd) / v - 0.7) : 99;
      if (!first) return;
      const t = first.cells[lane];
      const tNear = (first.z - pd) / v;
      const tFar = (first.z + first.len + pd) / v;
      if (t === 'low' && !airborne && tFar <= 0.53) {
        press('up', gt, `alçak ${tNear.toFixed(2)}–${tFar.toFixed(2)}`);
        pilot.jumpT = gt;
      } else if (t === 'gap' && !airborne && (first.z + first.len - 0.25) / v <= 0.56) {
        press('up', gt, `boşluk ${tNear.toFixed(2)}`);
        pilot.jumpT = gt;
      } else if (t === 'beam' && tFar <= 0.66 && slideEnd < gt + tFar) {
        press('down', gt, `kiriş ${tNear.toFixed(2)}–${tFar.toFixed(2)}${airborne ? ' (havada)' : ''}`);
        pilot.slideUntil = gt + s.slideSec;
        pilot.jumpT = -9;
      }
    }
    const byTimer = () => { if (!pilot.on) return; step(); setTimeout(byTimer, 8); };
    const byFrame = () => { if (!pilot.on) return; step(); requestAnimationFrame(byFrame); };
    byTimer();
    requestAnimationFrame(byFrame);
    return true;
  }, opts);
}
const stopPilot = (page) => page.evaluate(() => { const p = window.__kosuPilot; if (p) p.on = false; return p ? p.cmds : -1; }).catch(() => -1);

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
    else if (scr === 'arena.mascot') await click('[data-mascot="roket"]');
    else if (scr === 'arena.validating') { /* isim kontrolü kendiliğinden geçer */ }
    else if (scr === 'arena.name') {
      await typeName(page, name);
      await click('.arena-kbd [data-key="go"]');
    } else await page.goto(`${page.url().split('#')[0]}#/arena`, { waitUntil: 'load' });
    await page.waitForFunction((x) => document.body.dataset.screen !== x, scr, { timeout: 60000 }).catch(() => {});
    await sleep(500);
  }
}

async function waitRunning(page) {
  await waitScreen(page, 'arena.play', 60000);
  await waitPhase(page, 'playing', 60000);
  await page.waitForFunction(() => window.ArenaBoot?.debug?.kosu?.state()?.phase === 'running', null, { timeout: 30000 });
}

async function main() {
  const pw = await loadPlaywright();
  if (!pw || !python) {
    console.log(`Yıldız Koşusu e2e atlandı: ${!pw ? 'Playwright yok' : 'Python 3.10+ yok'} (K-23).`);
    return 0;
  }
  const rep = reporter('Yıldız Koşusu e2e (KAPI 2)');
  const dir = shotsDir(GAME);
  const srvEnv = serverEnv();
  const server = await startServer(srvEnv.env);
  for (let i = 0; i < 80 && !/Kiosk: http/.test(server.log()); i++) await sleep(250);
  const shared = { server, srvEnv, dir, shots: new Set(), consoleErrors: [], webglWarnings: [], perf: [] };
  try {
    console.log(`Oynanış bölümleri: ${PLAY.viewport.width}×${PLAY.viewport.height}, performans modu '${PLAY.perf}'; lobi ${LOBBY_VIEW.width}×${LOBBY_VIEW.height}; görsel ${VISUAL.viewport.width}×${VISUAL.viewport.height} '${VISUAL.perf}'${process.env.KOSU_E2E_DEV_SHM === '1' ? '; /dev/shm' : ''}`);
    if (want('lobi')) await runPhase(pw, rep, shared, 'Lobi, önizleme, INTRO', lobbyPhase, { shots: true, viewport: LOBBY_VIEW });
    if (want('oyun')) await runPhase(pw, rep, shared, 'Tam oyun, kaydırma + klavye, güç, çarpışma, skor, liderlik, Çık', fullGamePhase, { attempts: 4, shots: true, ...PLAY });
    if (want('bellek')) await runPhase(pw, rep, shared, `${CYCLES} kez oyna-çık`, memoryPhase, PLAY);
    if (want('baglam')) await runPhase(pw, rep, shared, 'WebGL bağlam kaybı', contextLossPhase, PLAY);
    if (want('gorsel')) await runPhase(pw, rep, shared, 'Oyun ekran görüntüleri (turbo)', visualPhase, { attempts: 2, optional: true, shots: true, ...VISUAL });
    const expected = ['01-lobi-canli-onizleme', '02-tanitim', '03-baslangic-yolu-ipuclari', '04-kosu-yildizlar', '05-guc-aktif', '07-carpisma', '08-sonuc'];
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

/** Bir bölümü temiz tarayıcıda koşar; ortam çökmesinde yeniden dener (Kule e2e ile aynı kalıp). */
async function runPhase(pw, rep, shared, title, fn, { attempts = 3, optional = false, shots = false, viewport = null, perf = null } = {}) {
  let last = '';
  console.log(`▶ ${title}`);
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const checks = [];
    let committed = false;
    const local = { check: (n, ok, d = '') => { checks.push([n, ok, d]); console.log(`    ${ok ? '✓' : '✗'} ${n}${ok || !d ? '' : ` — ${String(d).slice(0, 400)}`}`); return !!ok; }, commit: () => { committed = true; } };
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
          await withTimeout(rawShot(file), inGame ? 20000 : 45000, `ekran görüntüsü ${file}`);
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

async function preparePerf(page, { server, srvEnv }, perf) {
  await page.goto(`${server.url}#/arena`, { waitUntil: 'load', timeout: 60000 });
  await waitScreen(page, 'arena.lobby', 60000);
  await setPerfMode(page, srvEnv.pin, perf);
  await waitScreen(page, 'arena.lobby', 60000);
}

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
  rep.check("Lobi: Yıldız Koşusu kartı hazır ('ready')", cardState === 'ready', String(cardState));
  await page.waitForFunction((id) => window.ArenaBoot?.debug?.kosuOnizleme?.state()?.scene && document.querySelector(`.arena-game-card[data-game="${id}"] .arena-attract.is-on canvas`), GAME, { timeout: 60000 }).catch(() => {});
  const p0 = await page.evaluate(() => window.ArenaBoot?.debug?.kosuOnizleme?.state() || null);
  const box = await page.evaluate((id) => {
    const r = document.querySelector(`.arena-game-card[data-game="${id}"] .arena-game-art`)?.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
  }, GAME);
  const a = box ? await withTimeout(page.screenshot({ clip: box }), 30000, 'kart görüntüsü') : null;
  await sleep(2500);
  const b = box ? await withTimeout(page.screenshot({ clip: box }), 30000, 'kart görüntüsü') : null;
  const p1 = await page.evaluate(() => window.ArenaBoot?.debug?.kosuOnizleme?.state() || null);
  const live = await page.evaluate((id) => ({ live: window.ArenaBoot?.debug?.attractLive ?? -1, canvas: !!document.querySelector(`.arena-game-card[data-game="${id}"] .arena-attract canvas`), canvases: document.querySelectorAll('.arena-attract canvas').length }), GAME);
  const changed = !!(a && b && Buffer.compare(a, b) !== 0);
  rep.check('Lobi kartında canlı WebGL önizlemesi: bot koşuyor, kare değişiyor (≤ 30 FPS, DPR 1)', live.live >= 1 && live.canvas && changed && p1 && p0 && p1.frames > p0.frames && (p1.meters > p0.meters || p1.run !== p0.run) && p1.dpr === 1,
    JSON.stringify({ ...live, changed, frames: [p0?.frames, p1?.frames], meters: [p0?.meters, p1?.meters], crashes: p1?.crashes, dpr: p1?.dpr }));
  await sleep(800);
  await shot('01-lobi-canli-onizleme');

  // ---------- 2. Lobi → INTRO: önizlemeler tamamen durur ----------
  await page.click(`.arena-game-card[data-game="${GAME}"]`);
  await waitScreen(page, 'arena.intro', 60000);
  await sleep(700);
  const stopped = await page.evaluate(() => ({ live: window.ArenaBoot?.debug?.attractLive ?? -1, hosts: document.querySelectorAll('.arena-attract').length, canvases: document.querySelectorAll('canvas').length, hook: !!window.ArenaBoot?.debug?.kosuOnizleme }));
  rep.check('Lobiden çıkınca önizleme tamamen durdu (attractLive 0, tuval yok, WebGL bırakıldı)', stopped.live === 0 && stopped.hosts === 0 && stopped.canvases === 0 && !stopped.hook, JSON.stringify(stopped));
  const intro = await page.evaluate(() => ({ title: document.querySelector('.arena-intro-title')?.textContent, cards: [...document.querySelectorAll('.arena-howto-card p')].map((p) => p.textContent), copilot: !!document.querySelector('.arena-copilot') }));
  rep.check('INTRO: başlık + spec\'teki 3 "Nasıl oynanır" metni + Copilot chip\'i', intro.title === 'Yıldız Koşusu' && intro.cards.length === 3 && /Sağa-sola kaydır/.test(intro.cards[0]) && /Mıknatıs, Kalkan, Turbo, Çift Puan/.test(intro.cards[1]) && /Hız giderek artar/.test(intro.cards[2]) && intro.copilot, JSON.stringify(intro));
  await sleep(1200);
  await shot('02-tanitim');
}

async function fullGamePhase({ page, rep, shot, server, srvEnv, attempt, perf }) {
  const name = ['KEMAL', 'ONUR', 'BURAK', 'SELİN'][(attempt - 1) % 4];
  // ---------- 3. Maskot → isim → 3-2-1 → oyun ----------
  await ensureLobby(page, server);
  await page.waitForSelector(`.arena-game-card[data-game="${GAME}"]`, { timeout: 30000 });
  await page.click(`.arena-game-card[data-game="${GAME}"]`);
  await waitScreen(page, 'arena.intro', 60000);
  await sleep(800);
  await page.click('[data-act="play"]');
  await waitScreen(page, 'arena.mascot', 60000);
  await sleep(600);
  await page.click('[data-mascot="roket"]');
  await waitScreen(page, 'arena.name', 60000);
  await sleep(500);
  await typeName(page, name);
  await page.click('.arena-kbd [data-key="go"]');
  await waitScreen(page, 'arena.play', 60000);
  log(`oyun: ${name} geri sayımda`);
  const pre = await page.waitForFunction(() => {
    const play = document.querySelector('.arena-play');
    const dbg = window.ArenaBoot?.debug?.kosu;
    if (!play || play.dataset.phase !== 'countdown' || !dbg || !dbg.state().ready) return null;
    return { phase: play.dataset.phase, state: dbg.state().phase, blur: getComputedStyle(play.querySelector('.arena-stage')).filter, canvas: !!play.querySelector('.arena-stage canvas') };
  }, null, { polling: 50, timeout: 30000 }).then((h) => h.jsonValue()).catch(() => ({ phase: 'kaçırıldı' }));
  rep.check('Geri sayımda koşu sahnesi bağlı ama oyun başlamadı; sahne bulanık bekliyor', pre.phase === 'countdown' && pre.state === 'ready' && /blur/.test(pre.blur) && pre.canvas, JSON.stringify(pre));
  await waitRunning(page);
  const hud = await page.evaluate(() => ({
    score: document.querySelector('.arena-hud-score b')?.textContent, unit: document.querySelector('.arena-hud-score > span')?.textContent,
    sub: document.querySelector('.arena-hud-score .arena-hud-sub')?.textContent, powers: !!document.querySelector('.arena-hud-powers'),
    touchAction: getComputedStyle(document.querySelector('.arena-stage')).touchAction, exit: !!document.querySelector('[data-act="exit"]'),
  }));
  rep.check('HUD: sağ üstte skor (puan) + "⭐ n · m m"; üst ortada güç chip alanı; Çık + chip platformdan; touch-action:none', hud.unit === 'puan' && /^⭐ \d+ · [\d.]+ m$/.test(hud.sub || '') && hud.powers && hud.exit && hud.touchAction === 'none', JSON.stringify(hud));

  // ---------- 4. Gerçek fare kaydırması, ilk 5 sn boş başlangıç yolunda (karar mouseup'tan önce) ----------
  // Yazılımla çizen tarayıcıda her fare / sorgu gidiş-dönüşü yüzlerce ms sürebilir: adım sayısı az, bekleme etkiye göre.
  // Sayfa içi pilot baştan çalışır ama denetim bitene dek şerit değiştirmez (yalnız zıplar / kayar): denetim uzarsa
  // 7,5 sn'deki üç şeritli alçak sıra yine aşılır. Sola geçen oyuncu orta şeritteki ilk alçak bloktan (≈ 5,2 sn) kurtulur.
  log('oyun: gerçek kaydırma');
  await startPilot(page, { seekPower: true, lanes: false });
  const s0 = await state(page);
  const vp = page.viewportSize();
  const cx = Math.round(vp.width * 0.5);
  const cy = Math.round(vp.height * 0.62);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 25, cy + 2, { steps: 2 });
  await sleep(60);
  const mid = await state(page);
  await page.mouse.move(cx - 130, cy + 4, { steps: 3 });
  await page.waitForFunction(() => window.ArenaBoot?.debug?.kosu?.state()?.player?.lane === 0, null, { polling: 20, timeout: 5000 }).catch(() => {});
  const beforeUp = await state(page);
  await page.mouse.move(cx - 260, cy - 80, { steps: 2 });
  await sleep(60);
  const sameTouch = await state(page);
  await page.mouse.up();
  const swipeInfo = { lane0: s0.player.lane, mid: [mid.player.lane, mid.swipes], beforeUp: [beforeUp.player.lane, beforeUp.swipes], sameTouch: [sameTouch.player.lane, sameTouch.swipes], t: sameTouch.gameTime.toFixed(2), phase: sameTouch.simPhase };
  if (sameTouch.simPhase !== 'running') throw new Error(`ortam takılması: kaydırma denetimi ${swipeInfo.t} sn sürdü, oyuncu çarptı`);
  rep.check('Kaydırma parmak kaldırılmadan tepki verir: 25 px\'te karar yok, 40 px\'i geçince (mouseup\'tan önce) sola; aynı dokunuşta ikinci komut yok',
    s0.player.lane === 1 && mid.player.lane === 1 && mid.swipes === 0 && beforeUp.player.lane === 0 && beforeUp.swipes === 1 && sameTouch.player.lane === 0 && sameTouch.swipes === 1, JSON.stringify(swipeInfo));

  // ---------- 5. Engelden kaçma (sayfa içi pilot) + güç ----------
  // Ekran görüntüsü yazılımla çizen tarayıcıyı bir süre dondurur (pilot o sırada tepki veremez): yalnız pilotun "sakin"
  // dediği anda (şimdiki şeritte ≥ 1,2 sn eylem gerekmiyor) alınır.
  log('oyun: engelden kaçma, güç aranıyor');
  await page.evaluate(() => { const p = window.__kosuPilot; if (p) p.lanes = true; });
  const t0 = Date.now();
  let st = await state(page);
  const shots = { start: false, stars: false, power: false };
  let power = null;
  while (Date.now() - t0 < 150_000 && st.simPhase === 'running' && st.gameTime < 50) {
    const pl = await page.evaluate(() => { const p = window.__kosuPilot; return p ? { power: p.power, calm: p.calm } : null; });
    power = pl?.power || null;
    const calm = pl?.calm ?? 0;
    if (calm >= 1.2) {
      if (!shots.start && st.gameTime < 9) shots.start = await shot('03-baslangic-yolu-ipuclari', { inGame: true }) || true;
      else if (!shots.stars && st.stars >= 8 && st.gameTime > 9) shots.stars = await shot('04-kosu-yildizlar', { inGame: true }) || true;
      else if (power && !shots.power && st.powerups > 0) shots.power = await shot('05-guc-aktif', { inGame: true }) || true;
    }
    if (power && (shots.power || st.gameTime - power.t > 6) && st.gameTime - power.t > 2) break;
    await sleep(200);
    st = await state(page);
  }
  // Pilot kaçmayı bırakır ve bilerek çarpar (arada boşluk yok: durdurulan pilot yanlış anda çarpmasın)
  const pilot = await page.evaluate(() => { const p = window.__kosuPilot; if (!p) return null; p.mode = 'crash'; return { cmds: p.cmds, log: p.log.slice(-12) }; }).catch(() => null);
  const pilotCmds = pilot?.cmds ?? -1;
  const perfState = st;
  if (st.simPhase !== 'running' && !power) throw new Error(`ortam takılması: pilot ${st.gameTime.toFixed(1)} sn'de çarptı (${st.crashType}; ${st.fps} FPS, kare işi ${st.frameMs} ms); son komutlar: ${pilot?.log.join(' | ')}`);
  const chipOk = power && power.chips.length >= 1 && power.chips.every((c) => ['Mıknatıs', 'Kalkan', 'Turbo', 'Çift Puan'].includes(c.label));
  rep.check('Engellerden kaçılıyor (hareketsiz oyuncu 5. sn\'de çarpardı) ve güç alındı: chip (ikon + kalan süre) + ortada güç adı', st.gameTime > 12 && st.powerups >= 1 && chipOk && /^(MIKNATIS|KATMAN KALKANI|TURBO|ÇİFT PUAN)!$/.test(power?.shout || ''),
    JSON.stringify({ t: st.gameTime?.toFixed(1), meters: st.meters, stars: st.stars, powerups: st.powerups, pilotCmds, power }));

  // ---------- 6. Bilerek çarpma → ÇARPTIN! → skor ekranı ----------
  log(`oyun: ${st.meters} m, bilerek çarpılıyor`);
  const crashWait = await page.waitForFunction(() => window.__kosuPilot?.crash || (!window.ArenaBoot?.debug?.kosu && { gone: true }), null, { polling: 30, timeout: 90000 }).then((h) => h.jsonValue()).catch(() => null);
  await shot('07-carpisma', { inGame: true });
  const crash = crashWait && !crashWait.gone ? crashWait : await page.evaluate(() => window.__kosuPilot?.crash || null).catch(() => null);
  rep.check('Çarpışma: küre parçalanır, "ÇARPTIN!", ağır çekim; kalkan yoksa oyun biter', crash && crash.shout === 'ÇARPTIN!' && crash.scene?.crashed && crash.scene?.shards > 0 && crash.timeScale < 1, JSON.stringify(crash));
  await waitScreen(page, 'arena.result', 60000);
  const final = await page.waitForFunction(() => window.ArenaBoot?.debug?.kosuTeardown?.result || null, null, { polling: 50, timeout: 10000 }).then((h) => h.jsonValue()).catch(() => null);
  await sleep(2600);
  const result = await page.evaluate(() => ({
    score: document.querySelector('.arena-score-big [data-score]')?.textContent?.replace(/\D/g, ''),
    unit: document.querySelector('.arena-score-big span')?.textContent,
    stats: [...document.querySelectorAll('.arena-stats li')].map((li) => ({ v: li.querySelector('b')?.textContent?.replace(/\D/g, ''), l: li.querySelector('small')?.textContent })),
    failed: !!document.querySelector('.arena-result-note.is-error'),
  }));
  await shot('08-sonuc');
  rep.commit();
  rep.check('Skor ekranı: puan + "puan"', final && Number(result.score) === final.score && result.unit === 'puan' && !result.failed, JSON.stringify({ result, final }));
  const labels = result.stats.map((s) => s.l);
  const values = result.stats.map((s) => Number(s.v));
  rep.check('Skor ekranı: 3 istatistik (Koşulan mesafe (m), Toplanan yıldız, Alınan güç) doğru değerlerle', JSON.stringify(labels) === JSON.stringify(['Koşulan mesafe (m)', 'Toplanan yıldız', 'Alınan güç']) && final && values[0] === final.stats.distance && values[1] === final.stats.stars && values[2] === final.stats.powerups, JSON.stringify({ labels, values, stats: final?.stats }));
  const lb = await api(page, `leaderboard/${GAME}?scope=today&limit=10`);
  const mine = (lb.body?.entries || []).find((e) => e.name === name);
  rep.check('Aynı skor liderlik tablosunda (GET /api/arena/leaderboard/yildiz-kosusu?scope=today)', lb.status === 200 && final && mine?.score === final.score && mine?.tieBreaker === final.tieBreaker && final.tieBreaker === final.stats.stars && mine?.durationMs === final.durationMs, JSON.stringify({ status: lb.status, mine, final }));
  const ps = perfState;
  perf.push(`koşu ${ps.gameTime.toFixed(0)}. sn (${PLAY.viewport.width}×${PLAY.viewport.height}, perf '${PLAY.perf}'): kare işi ${ps.frameMs} ms (simülasyon + sahne güncellemesi + çizim gönderimi; 60 FPS bütçesi 16,7 ms), sahne ${ps.scene?.renderMs} ms, çizim çağrısı ${ps.scene?.drawCalls}, GPU geometri ${ps.scene?.memory?.geometries}, doku ${ps.scene?.memory?.textures}, ${ps.fps} FPS / ilk 3 sn ${ps.sampleFps} FPS (başsız yazılım çizimi, temsil edici değil), DPR ${ps.dpr}, pilot ${pilotCmds} komut`);

  // ---------- 7. "Tekrar oyna" → gerçek klavye (boş başlangıç yolunda) → "Çık" → onay → skor kaydedilmez ----------
  log('oyun: Tekrar oyna → gerçek klavye → Çık');
  const countRuns = (r) => (r.body?.entries || []).filter((e) => e.gameId === GAME).length;
  const runsBefore = countRuns(await adminPost(page, srvEnv.pin, 'recent', { limit: 50 }));
  await page.click('[data-act="again"]');
  await waitRunning(page);
  // Sağ şerit 7,5 sn'deki üç şeritli sıraya dek boş: → (orta → sağ), Boşluk (zıpla), inince ↓ (kay). Her tuştan sonra
  // eylem sayacı beklenir (yazılımla çizimde bir kare 0,6 sn'lik zıplamadan uzun sürebilir; durum anlık görülmeyebilir).
  const waitHook = (expr) => page.waitForFunction(`(() => { const s = window.ArenaBoot?.debug?.kosu?.state(10); return !!s && (${expr}); })()`, null, { polling: 20, timeout: 8000 }).catch(() => {});
  const k0 = await state(page);
  await page.keyboard.press('ArrowRight');
  await waitHook(`s.actions.lanes > ${k0.actions.lanes}`);
  const kRight = await state(page);
  await page.keyboard.press('Space');
  await waitHook(`s.actions.jumps > ${k0.actions.jumps}`);
  const kJump = await state(page);
  await waitHook("s.player.state === 'run'");
  await page.keyboard.press('ArrowDown');
  await waitHook(`s.actions.slides > ${k0.actions.slides}`);
  const kSlide = await state(page);
  const keyInfo = { lane: kRight.player.lane, lanes: kRight.actions.lanes - k0.actions.lanes, jumps: kJump.actions.jumps - k0.actions.jumps, slides: kSlide.actions.slides - k0.actions.slides, keys: kSlide.keys - k0.keys, t: kSlide.gameTime.toFixed(2), phase: kSlide.simPhase, fps: kSlide.fps };
  rep.check('Klavye: → şerit değiştirir, Boşluk zıplar, ↓ kayar (gerçek tuşlar; komut olayın anında uygulanır)', kRight.player.lane === 2 && keyInfo.lanes === 1 && keyInfo.jumps === 1 && keyInfo.slides === 1 && keyInfo.keys === 3 && kSlide.simPhase === 'running', JSON.stringify(keyInfo));
  await startPilot(page, { seekPower: false });
  await page.click('[data-act="exit"]');
  await page.waitForSelector('#modal-root [data-mi="1"]', { timeout: 15000 });
  await sleep(400);
  const p1 = await state(page);
  await sleep(1200);
  const p2 = await state(page);
  rep.check('"Çık" diyaloğu oyunu dondurur (oyun saati ve dünya durur)', p1?.paused && p2?.paused && p1.gameTime === p2.gameTime && p1.dist === p2.dist, JSON.stringify({ a: p1?.gameTime, b: p2?.gameTime }));
  await stopPilot(page);
  await page.click('#modal-root [data-mi="1"]');
  await waitScreen(page, 'arena.intro', 60000);
  await sleep(1500);
  const runsAfter = countRuns(await adminPost(page, srvEnv.pin, 'recent', { limit: 50 }));
  const gone = await page.evaluate(() => ({ dbg: !!window.ArenaBoot?.debug?.kosu, canvases: document.querySelectorAll('canvas').length, teardown: window.ArenaBoot?.debug?.kosuTeardown || null }));
  rep.check('"Çık" → onay: skor kaydedilmedi, oyun tamamen kapandı (GPU geometri / doku 0)', runsAfter === runsBefore && !gone.dbg && gone.canvases === 0 && gone.teardown?.after?.geometries === 0 && gone.teardown?.after?.textures === 0, JSON.stringify({ runsBefore, runsAfter, ...gone }));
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
    await waitRunning(page);
    await sleep(500);
    const peak = (await state(page))?.scene?.memory;
    await domClick(page, '[data-act="exit"]');
    await page.waitForSelector('#modal-root [data-mi="1"]', { timeout: 60000 });
    await domClick(page, '#modal-root [data-mi="1"]');
    await waitScreen(page, 'arena.intro', 60000);
    const td = await page.evaluate(() => window.ArenaBoot?.debug?.kosuTeardown || null);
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
  const allZero = last.every((x) => x.td?.after?.geometries === 0 && x.td?.after?.textures === 0);
  const before = last.map((x) => `${x.td?.before?.geometries}/${x.td?.before?.textures}`);
  const flat = new Set(last.map((x) => x.td?.before?.textures)).size <= 2 && Math.max(...last.map((x) => x.td?.before?.geometries ?? 99)) - Math.min(...last.map((x) => x.td?.before?.geometries ?? -1)) <= 6;
  rep.check(`${CYCLES} kez oyna-çık: WebGL kaynakları büyümüyor (her çıkışta renderer.info.memory geometri / doku → 0, tepe değer sabit)`, allZero && flat,
    `kapanış öncesi geometri/doku: ${[...new Set(before)].join(', ')}; sonrası: ${[...new Set(last.map((x) => `${x.td?.after?.geometries}/${x.td?.after?.textures}`))].join(', ')}`);
}

async function contextLossPhase({ page, rep, server, srvEnv }) {
  // ---------- 9. WebGL bağlam kaybı (WEBGL_lose_context) → çökmeden lobiye ----------
  await ensureLobby(page, server);
  const countRuns = (r) => (r.body?.entries || []).filter((e) => e.gameId === GAME).length;
  const runsBefore = countRuns(await adminPost(page, srvEnv.pin, 'recent', { limit: 50 }));
  await goPlay(page, 'AMİNE');
  await waitRunning(page);
  await sleep(800);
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
  const after = await page.evaluate(() => ({ screen: document.body.dataset.screen, dbg: !!window.ArenaBoot?.debug?.kosu, stageCanvas: document.querySelectorAll('.arena-stage canvas').length }));
  const runsAfter = countRuns(await adminPost(page, srvEnv.pin, 'recent', { limit: 50 }));
  rep.check('WebGL bağlam kaybı (WEBGL_lose_context): sayfa hatası olmadan lobiye dönüldü, skor kaydedilmedi', lost && after.screen === 'arena.lobby' && !after.dbg && after.stageCanvas === 0 && runsAfter === runsBefore, JSON.stringify({ lost, ...after, runsBefore, runsAfter }));
}

async function visualPhase({ page, server, shot }) {
  // ---------- Görsel bölüm (isteğe bağlı): turbo anı — pilot güç toplar; turbo gelmeden oyun biterse "Tekrar oyna" ----------
  await ensureLobby(page, server);
  const t0 = Date.now();
  for (let game = 1; game <= 4 && Date.now() - t0 < 420_000; game++) {
    await goPlay(page, 'IŞIK');
    await waitRunning(page);
    await startPilot(page, { seekPower: true });
    let st = await state(page);
    while (st && st.simPhase === 'running' && Date.now() - t0 < 420_000) {
      if (st.powers.turbo > 2.2) {
        await sleep(300);
        await shot('06-turbo', { inGame: true });
        log(`görsel: turbo ${st.gameTime.toFixed(1)}. sn'de (${game}. oyun)`);
        await stopPilot(page);
        return;
      }
      await sleep(200);
      st = await state(page);
    }
    const pl = await page.evaluate(() => { const p = window.__kosuPilot; if (p) p.on = false; return p ? { crash: p.crash, log: p.log.slice(-6) } : null; }).catch(() => null);
    log(`görsel: ${game}. oyun ${st ? `${st.gameTime.toFixed(1)}. sn'de ${st.simPhase} (güç ${st.powerups}, ${st.fps} FPS)` : 'bitti'}, turbo yok; çarpışma ${JSON.stringify(pl?.crash || null)}; son komutlar: ${pl?.log.join(' | ')}`);
    await page.waitForFunction(() => document.body.dataset.screen === 'arena.result', null, { timeout: 60000 }).catch(() => {});
  }
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
