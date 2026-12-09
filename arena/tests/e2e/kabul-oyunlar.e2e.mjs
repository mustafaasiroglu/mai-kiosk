#!/usr/bin/env node
/**
 * Faz 3 kabul testleri — üç gerçek oyun (06_KABUL_TESTLERI §F4, §G2, §G5 kısaltılmış, §H1 / §H3 / §I oyun ekranları):
 *  - F4: lobide kayıtlı her oyunun canlı önizlemesi (attract) çiziyor (kartın görüntüsü zamanla değişiyor); lobiden çıkınca
 *    hepsi tamamen duruyor: önizleme / tuval / WebGL kancası kalmıyor ve ana iş parçacığı boşta (CDP Performance).
 *  - G2: CPU 4× yavaşlatılınca her oyunda otomatik performans düşürme devreye giriyor (`degraded`; Kesici DPR 2 → 1) ve oyun
 *    oynanabilir kalıyor: oyun saati akıyor, yavaşken verilen girdi işleniyor (Kesici: dokunma izleniyor, Kule: katman
 *    yerleşiyor, Koşu: şerit değişiyor).
 *  - Aynı oyunlarda: H1 oyun alanı (touch-action / user-select / bağlam menüsü), H3 tuval en-boy oranı (bozulmadan ölçek),
 *    I1 INTRO ve skor ekranında Copilot chip'i, I3 skor ekranında "Biliyor muydun?", I5 oyun / HUD / skor metinlerinde
 *    tr-TR büyük harf ve ASCII'leşmiş Türkçe kelime yok. Oyun 20 sn girişsizlikle (ya da Koşu'da çarpmayla) biter.
 *  - G5 (kısa): lobi önizlemeleri dönerken `ARENA_QA_SOAK_MIN` dakika (varsayılan 8) JS yığını, DOM ve tuval sayısı
 *    büyümüyor. 4 saatlik tam koşu gerçek kioskta yapılır (🖐).
 *  - I4: oyun ve önizleme akışlarında yalnız aynı kökenli repo dosyaları; dış kaynak ve ses dosyası yok (sesler sentez).
 * Gerçek `local_server.py`; performans modu yönetimden 'off' (başsız tarayıcı kendiliğinden 'lite' olur, K-54).
 * Her bölüm (G2'de her oyun) taze tarayıcıda; sekme çökerse en çok 2 kez yeniden denenir (çöken denemenin maddeleri atılır).
 *   PLAYWRIGHT_MODULE=…  PLAYWRIGHT_CHROMIUM=…  ARENA_E2E_SHOTS=<klasör>  node arena/tests/e2e/kabul-oyunlar.e2e.mjs
 *   ARENA_QA_GAME_SECTIONS=F4,G2,G5 yalnız seçilen bölümler; ARENA_QA_GAMES=gofret-kulesi yalnız seçilen oyunlar (G2). Playwright / Python yoksa kendini atlar (K-23).
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT, loadPlaywright, python, reporter, serverEnv, startServer, launchBrowser, waitScreen, waitPhase,
  typeName, setPerfMode, shotsDir, sleep,
} from './harness.mjs';
import { casingIssues, spellingScan, safeShot, collectTextItems, contrastSummary } from './qa-helpers.mjs';
import { T as TXT } from '../../core/text.js';

const rep = reporter('Kabul — oyunlar (06 §F4, §G2, §G5, §H, §I)');
const SECTIONS = (process.env.ARENA_QA_GAME_SECTIONS || 'F4,G2,G5').split(',');
const on = (s) => SECTIONS.includes(s);
const SOAK_MIN = Math.max(1, Number(process.env.ARENA_QA_SOAK_MIN) || 8);
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'arena/arena.config.json'), 'utf8')).arena;
/** Oyun kimliği → salt okunur hata ayıklama kancası (K-69, K-78, K-89) ve lobi önizlemesi kancası. */
const HOOK = { 'lezzet-kesici': 'kesici', 'gofret-kulesi': 'kule', 'yildiz-kosusu': 'kosu' };
const PREVIEW_HOOKS = ['kuleOnizleme', 'kosuOnizleme'];
const crashLike = (e) => /Target page, context or browser has been closed|Target crashed|Page crashed|has been closed|crashed/i.test(String(e?.message || e));
const facts = { attempts: {} };

/** Kayıtlı (lobide 'ready') gerçek oyunlar. */
async function readyGames(page) {
  return page.evaluate(() => [...document.querySelectorAll('.arena-game-card[data-state="ready"]')].map((c) => c.dataset.game).filter((g) => g !== '_test'));
}

/** Oyunun kancasından özet durum (alan adları oyuna göre: Kesici simTime, Kule / Koşu gameTime). */
function hookState(page, gameId) {
  return page.evaluate((name) => {
    const h = window.ArenaBoot?.debug?.[name];
    if (!h || typeof h.state !== 'function') return null;
    const st = h.state() || {};
    return {
      state: st.phase ?? st.state ?? null, running: st.running, degraded: st.degraded, dpr: st.dpr, fps: st.fps, sampleFps: st.sampleFps,
      t: st.simTime ?? st.gameTime ?? null, score: st.score ?? st.floors ?? null, maxPointers: st.maxPointers ?? null,
      floors: st.floors ?? null, lastTap: st.lastTap ? st.lastTap.kind ?? true : null, lane: st.player?.lane ?? null,
    };
  }, HOOK[gameId]);
}

/** Bölüm / oyun denemesi: maddeler yerel listede toplanır, yalnız tamamlanan denemenin maddeleri rapora yazılır. */
async function attempt(title, fn, tries = 3) {
  let last = '';
  for (let i = 1; i <= tries; i++) {
    const local = [];
    const check = (n, ok, d = '') => { local.push([n, !!ok, d]); console.log(`  ${ok ? '·' : '✗'} ${n}`); };
    try {
      await fn(check);
      for (const [n, ok, d] of local) rep.check(n, ok, d);
      facts.attempts[title] = i;
      return true;
    } catch (e) {
      last = String(e?.message || e).split('\n')[0].slice(0, 220);
      console.log(`  ! ${title}: ${last}${crashLike(e) && i < tries ? ' — yeniden deneniyor' : ''}`);
      if (!crashLike(e) || i >= tries) { for (const [n, ok, d] of local) rep.check(n, ok, d); rep.check(`${title}: beklenmeyen hata`, false, last); facts.attempts[title] = i; return false; }
    }
  }
  return false;
}

/** Bağlam + sayfa (hata toplayıcı newKioskPage ile aynı; DPR ve dokunma seçilebilir). */
async function newPage(browser, { width = 1920, height = 1080, dsf = 1, hasTouch = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dsf, hasTouch, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url()) && !/\/api\/arena\//.test(r.url())) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  let crashed = null;
  const crash = new Promise((_, reject) => { crashed = reject; });
  crash.catch(() => {});
  page.on('crash', () => crashed(new Error('Target crashed (sayfa)')));
  return { page, context, errors, crash };
}

/** Ekrandaki görünür metin + tr-TR büyük harf denetimi (I5). */
async function texts(page) {
  return { text: await page.evaluate(() => document.body.innerText), casing: await page.evaluate(casingIssues) };
}

/** Açık lobiden oyuna: kart → INTRO (I1 bilgisi) → maskot → isim → doğrulama → "arena.play". */
async function enter(page, gameId, name) {
  await waitScreen(page, 'arena.lobby', 60000);
  await sleep(600);
  await page.click(`.arena-game-card[data-game="${gameId}"]`);
  await waitScreen(page, 'arena.intro', 30000);
  await sleep(900);
  const intro = await page.evaluate(() => ({ chip: document.querySelector('.arena-copilot')?.textContent.trim() || null, title: document.querySelector('#topbar .tb-exp b')?.textContent || null, howto: document.querySelectorAll('.arena-howto-card').length }));
  const introText = await texts(page);
  await page.click('[data-act="play"]');
  await waitScreen(page, 'arena.mascot', 30000);
  await sleep(400);
  await page.click('[data-mascot="katman"]');
  await waitScreen(page, 'arena.name', 30000);
  await typeName(page, name);
  await page.click('.arena-kbd [data-key="go"]');
  await waitScreen(page, 'arena.play', 40000);
  return { intro, introText };
}

/**
 * Yavaşlatılmış CPU'da oyuna özgü girdi (gönderir, sonucu beklemez); işlendiği `inputOk` ile oyunun kancasından okunur.
 *  - Kesici: gerçek fare sürüklemesi → simülasyon dokunmayı izliyor (`maxPointers` ≥ 1).
 *  - Kule: kayan katman merkeze yakınken (|kayma| < 0,5) sahneye sayfa içi PointerEvent → katman yerleşir (`floors` ≥ 1).
 *  - Koşu: gerçek ← tuşu (hemen; orta şeritteki ilk engelden önce) → oyuncu sol şeride geçer.
 */
async function sendInput(page, gameId, ms = 22000) {
  if (gameId === 'lezzet-kesici') {
    await page.mouse.move(300, 420);
    await page.mouse.down();
    await page.mouse.move(1060, 450, { steps: 6 });
    await page.mouse.up();
  } else if (gameId === 'yildiz-kosusu') {
    await page.keyboard.press('ArrowLeft');
  } else if (gameId === 'gofret-kulesi') {
    await page.evaluate(async (limit) => {
      const dbg = window.ArenaBoot?.debug?.kule;
      const el = document.querySelector('.arena-stage');
      const end = performance.now() + limit;
      while (dbg && el && performance.now() < end) {
        await new Promise((r) => requestAnimationFrame(() => r()));
        const st = dbg.state();
        if (st.phase !== 'running' || !st.layer || Math.abs(st.layer.offsetNow) >= 0.5) continue;
        const o = { bubbles: true, cancelable: true, pointerId: 52, pointerType: 'touch', isPrimary: true, clientX: 683, clientY: 500, button: 0, buttons: 1 };
        el.dispatchEvent(new PointerEvent('pointerdown', o));
        el.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
        return true;
      }
      return false;
    }, ms);
  }
}
const inputOk = (gameId, st) => (gameId === 'lezzet-kesici' ? st?.maxPointers >= 1 : gameId === 'gofret-kulesi' ? st?.floors >= 1 : st?.lane === 0);

async function main() {
  const pw = await loadPlaywright();
  if (!pw || !python) { console.log(`Kabul — oyunlar atlandı: ${!pw ? 'Playwright yok' : 'Python 3.10+ yok'} (K-23).`); return 0; }
  const shots = shotsDir('kabul-oyunlar');
  fs.mkdirSync(shots, { recursive: true });
  const shot = (page, name) => safeShot(page, path.join(shots, `${name}.png`)).catch(() => {});
  const se = serverEnv();
  const server = await startServer(se.env);
  const t00 = Date.now();
  const foreign = [];
  const audio = [];
  const errors = [];
  const watch = (page) => page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.protocol.startsWith('http') && u.host !== new URL(server.url).host) foreign.push(r.url());
    if (/\.(mp3|wav|ogg|m4a|aac|flac)(\?|$)/i.test(u.pathname)) audio.push(r.url());
  });
  let gameTexts = [];
  try {
    // ---------- F4: lobi önizlemeleri ----------
    if (on('F4')) {
      console.log('\n— F4 —');
      await attempt('F4 lobi önizlemeleri', async (check) => {
        const browser = await launchBrowser(pw);
        try {
          const { page, context, errors: e1, crash } = await newPage(browser);
          watch(page);
          const work = (async () => {
            const cdp = await context.newCDPSession(page);
            await cdp.send('Performance.enable');
            const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
            /** Ana iş parçacığı meşguliyeti (sn / sn) ve betik süresi; `ms` boyunca. */
            const busy = async (ms) => { const a = await metrics(); await sleep(ms); const b = await metrics(); return { task: Math.round(((b.TaskDuration - a.TaskDuration) / (ms / 1000)) * 1000) / 1000, script: Math.round(((b.ScriptDuration - a.ScriptDuration) / (ms / 1000)) * 1000) / 1000 }; };
            await page.goto(`${server.url}#/arena`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await waitScreen(page, 'arena.lobby', 60000);
            await setPerfMode(page, se.pin, 'off');
            await waitScreen(page, 'arena.lobby', 60000);
            const games = await readyGames(page);
            await page.waitForFunction((n) => (window.ArenaBoot?.debug?.attractLive ?? 0) >= n, games.length, { timeout: 60000 }).catch(() => {});
            await sleep(3000);
            const live = await page.evaluate((hooks) => ({
              live: window.ArenaBoot?.debug?.attractLive ?? -1,
              cards: [...document.querySelectorAll('.arena-game-card[data-state="ready"]')].map((c) => ({ id: c.dataset.game, canvas: !!c.querySelector('.arena-attract canvas') })),
              hooks: hooks.filter((h) => window.ArenaBoot?.debug?.[h]),
            }), PREVIEW_HOOKS);
            // Kartın görüntüsü zamanla değişiyor mu (WebGL tuvali toDataURL ile okunamayabilir: bileşik ekran görüntüsü).
            const art = (g) => page.locator(`.arena-game-card[data-game="${g}"] .arena-game-art`).screenshot({ timeout: 60000 });
            const a = {}, b = {};
            for (const g of games) a[g] = await art(g);
            await sleep(2000);
            for (const g of games) b[g] = await art(g);
            const moving = games.filter((g) => !a[g].equals(b[g]));
            const lobbyBusy = await busy(4000);
            await shot(page, 'f4-lobi-onizlemeler');
            facts.f4 = { games, live, moving, lobbyBusy };
            check('F4 lobide kayıtlı her oyunun canlı önizlemesi çiziyor (3 oyun; kart görüntüsü 2 sn içinde değişiyor)', games.length === CONFIG.gameOrder.length && live.live >= games.length && live.cards.every((c) => c.canvas) && moving.length === games.length,
              JSON.stringify({ games, live: live.live, canvases: live.cards, moving, hooks: live.hooks, lobbyBusy }));
            await page.click('[data-act="leaders"]');
            await waitScreen(page, 'arena.leaders', 30000);
            await sleep(3000);
            const after = await page.evaluate((hooks) => ({ live: window.ArenaBoot?.debug?.attractLive ?? -1, hosts: document.querySelectorAll('.arena-attract').length, canvases: document.querySelectorAll('canvas').length, hooks: hooks.filter((h) => window.ArenaBoot?.debug?.[h]) }), PREVIEW_HOOKS);
            const idleBusy = await busy(5000);
            facts.f4.after = { ...after, idleBusy };
            check('F4 lobiden çıkınca tüm önizlemeler tamamen duruyor: önizleme / tuval / WebGL kancası kalmıyor, ana iş parçacığı boşta (< %10)', after.live === 0 && after.hosts === 0 && after.canvases === 0 && after.hooks.length === 0 && idleBusy.task < 0.1,
              `${JSON.stringify(after)} · meşguliyet lobide ${lobbyBusy.task} sn/sn (betik ${lobbyBusy.script}) → liderlikte ${idleBusy.task} sn/sn (betik ${idleBusy.script})`);
            await shot(page, 'f4-lobiden-cikinca-liderlik');
            errors.push(...e1);
          })();
          work.catch(() => {});
          await Promise.race([work, crash]);
        } finally { await browser.close().catch(() => {}); }
      });
    }

    // ---------- G2 (+ H1, H3, I1, I3, I5): CPU 4× yavaşlatma → otomatik performans düşürme; oyun ekranları ----------
    if (on('G2')) {
      console.log('\n— G2 —');
      let games = CONFIG.gameOrder;
      const only = (process.env.ARENA_QA_GAMES || '').split(',').filter(Boolean);
      for (const [i, gameId] of CONFIG.gameOrder.entries()) {
        if (only.length && !only.includes(gameId)) continue;
        await attempt(`G2 ${gameId}`, async (check) => {
          const browser = await launchBrowser(pw);
          try {
            // Kesici (Canvas 2D) DPR 2'de: koruma DPR'ı 1'e indirir (spec 01 §12). Three oyunlarında DPR 2 yazılım WebGL'de
            // kare başına > 1 sn sürüyor; FPS izleyici 1 sn'den uzun kare aralığını duraklama sayıp ölçmediği için (engine/fps.js
            // maxGapMs) bu ortamda DPR 1'de ölçülür (raporda bilgi notu). 1366×768 yazılım çizimini taşınabilir tutar.
            const dsf = gameId === 'lezzet-kesici' ? 2 : 1;
            const { page, context, errors: e2, crash } = await newPage(browser, { width: 1366, height: 768, dsf });
            watch(page);
            const run = async () => {
              await page.goto(`${server.url}#/arena`, { waitUntil: 'domcontentloaded', timeout: 60000 });
              await waitScreen(page, 'arena.lobby', 60000);
              if (i === 0 || !facts.perfOff) {
                await setPerfMode(page, se.pin, 'off');
                facts.perfOff = true;
                await waitScreen(page, 'arena.lobby', 60000);
              }
              games = await readyGames(page);
              if (!games.includes(gameId)) { check(`G2 ${gameId}: oyun lobide hazır`, false, `hazır oyunlar: ${games.join(', ')}`); return; }
              const { intro, introText } = await enter(page, gameId, ['KEMAL', 'AMİNE', 'IŞIK'][i % 3]);
              const cdp = await context.newCDPSession(page);
              await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
              await waitPhase(page, 'playing', 120000);
              const s0 = await hookState(page, gameId);
              // Oyun alanı ve tuval ölçümleri başta (Koşu girdisiz kalırsa birkaç saniyede çarpıp biter).
              const h1 = await page.evaluate(() => {
                const play = document.querySelector('.arena-play');
                const cv = document.querySelector('.arena-stage canvas');
                const cs = getComputedStyle(play);
                const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
                (cv || play).dispatchEvent(e);
                return { touchAction: cs.touchAction, userSelect: cs.userSelect, canvasTouchAction: cv ? getComputedStyle(cv).touchAction : null, menuBlocked: e.defaultPrevented, selection: String(getSelection()) };
              });
              const h3 = await page.evaluate(() => {
                const cv = document.querySelector('.arena-stage canvas');
                const st = document.querySelector('.arena-stage').getBoundingClientRect();
                if (!cv) return null;
                const r = cv.getBoundingClientRect();
                return { css: [Math.round(r.width), Math.round(r.height)], buf: [cv.width, cv.height], stage: [Math.round(st.width), Math.round(st.height)], offset: [Math.round(r.left - st.left), Math.round(st.right - r.right), Math.round(r.top - st.top), Math.round(st.bottom - r.bottom)] };
              });
              const playText = await texts(page);
              // H4: oyun sahnesi üstündeki HUD ve platform düğmeleri (Çık, oyuncu chip'i) — gerçek oyun arka planı (ör. Kule'nin
              // açık gündüz göğü) üzerinde; metin kutuları + hemen ardından ekran görüntüsü (arka plan halkası, PIL).
              const items = await page.evaluate(collectTextItems, '.arena-play');
              const cfile = path.join(shots, `g2-${gameId}-kontrast.png`);
              await safeShot(page, cfile);
              const contrast = contrastSummary(items, cfile, dsf);
              const tw = Date.now();
              await sendInput(page, gameId);
              const tSent = Math.round((Date.now() - tw) / 100) / 10;
              // Otomatik koruma (ilk 3 sn ortalaması < 45 FPS) ve girdinin işlenmesi birlikte beklenir.
              let s1 = null, last = s0, tIn = -1, tDeg = -1;
              while (Date.now() - tw < 30000) {
                const st = await hookState(page, gameId);
                if (!st) break; // oyun bitti (kanca kalktı)
                last = st;
                if (tIn < 0 && inputOk(gameId, st)) tIn = Math.round((Date.now() - tw) / 100) / 10;
                if (tDeg < 0 && st.degraded) { tDeg = Math.round((Date.now() - tw) / 100) / 10; s1 = st; await shot(page, `g2-${gameId}-yavas-cpu`); }
                if (tIn >= 0 && tDeg >= 0) break;
                await sleep(300);
              }
              await sleep(1500);
              const s2 = await hookState(page, gameId);
              await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
              facts[gameId] = { s0, s1, s2, last, tSent, tIn, tDeg, h1, h3, intro };
              check(`G2 ${gameId}: CPU 4× yavaşken otomatik performans düşürme devrede (degraded${dsf > 1 ? `, DPR ${dsf} → 1` : ', DPR 1'}) ve oyun oynanabilir: oyun saati akıyor, girdi işleniyor`,
                !!(s0 && s1) && s1.degraded === true && s1.dpr === 1 && (s0.dpr === dsf || s0.degraded === true) && s1.t > s0.t + 1 && tIn >= 0,
                JSON.stringify({ önce: s0 && { dpr: s0.dpr, degraded: s0.degraded, t: s0.t }, koruma: s1 && { sn: tDeg, dpr: s1.dpr, fps: s1.fps, sampleFps: s1.sampleFps, t: s1.t }, '+1,5 sn': s2 && { t: s2.t, score: s2.score }, girdi: { gönderim: tSent, sn: tIn, maxPointers: last?.maxPointers, floors: last?.floors, lane: last?.lane, durum: last?.state } }));
              const cf = contrast.fails.map((f) => `"${f.text}" ${f.p25}:1 (${Math.round(f.size)}px ${f.cls})`);
              facts[gameId].contrast = { measured: contrast.measured, fails: contrast.fails.map((f) => ({ text: f.text, cls: f.cls, p25: f.p25, size: f.size, weight: f.weight })), rows: contrast.rows.map((r) => ({ text: r.text, p25: r.p25, size: r.size })) };
              check(`H4 ${gameId}: oyun ekranında HUD ve platform düğmelerinin metin kontrastı WCAG AA (gerçek oyun sahnesi üstünde; ${contrast.measured} metin kutusu)`, contrast.measured > 0 && contrast.fails.length === 0, cf.join(' · ') || contrast.rows.map((r) => `"${r.text}" ${r.p25}:1`).slice(0, 8).join(' · '));
              check(`H1 ${gameId}: oyun alanında touch-action none, user-select none, bağlam (uzun basma) menüsü engelli`, h1.touchAction === 'none' && h1.userSelect === 'none' && h1.menuBlocked && !h1.selection, JSON.stringify(h1));
              const arCss = h3 ? h3.css[0] / h3.css[1] : 0, arBuf = h3 ? h3.buf[0] / h3.buf[1] : 0;
              check(`H3 ${gameId} 1366×768 (DPR ${dsf}): oyun tuvali en-boy oranını koruyor (CSS ve çizim tamponu aynı oran, sahneye sığıyor, ortalı)`,
                !!h3 && Math.abs(arCss - arBuf) / arBuf < 0.01 && h3.css[0] <= h3.stage[0] + 1 && h3.css[1] <= h3.stage[1] + 1 && Math.abs(h3.offset[0] - h3.offset[1]) <= 2 && Math.abs(h3.offset[2] - h3.offset[3]) <= 2,
                `${JSON.stringify(h3)} · oran CSS ${arCss.toFixed(3)} / tampon ${arBuf.toFixed(3)}`);
              // Oyun sonu: 20 sn girişsizlik (Koşu'da daha önce çarpma) → skor ekranı (I1, I3, I5).
              await page.waitForFunction(() => document.body.dataset.screen === 'arena.result', null, { timeout: 90000 });
              await waitScreen(page, 'arena.result', 30000);
              await sleep(2500);
              const res = await page.evaluate(() => ({ chip: document.querySelector('.arena-copilot')?.textContent.trim() || null, tipsHead: document.querySelector('.arena-tips .tips-head')?.textContent || null, tips: document.querySelectorAll('.arena-tips .tip').length, score: document.querySelector('.arena-score-big [data-score]')?.textContent.trim() || null, unit: document.querySelector('.arena-score-big span')?.textContent.trim() || null, stats: [...document.querySelectorAll('.arena-stats li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()), failed: !!document.querySelector('.arena-result-note.is-error') }));
              const resText = await texts(page);
              await shot(page, `g2-${gameId}-skor-ekrani`);
              facts[gameId].result = res;
              check(`I1 ${gameId}: INTRO ve skor ekranında "${TXT.copilotChip}" chip'i`, intro.chip === TXT.copilotChip && res.chip === TXT.copilotChip, JSON.stringify({ intro, result: { chip: res.chip, score: res.score, unit: res.unit, stats: res.stats, failed: res.failed } }));
              check(`I3 ${gameId}: skor ekranında "Biliyor muydun?" bandı (mevcut içerik havuzu)`, /Biliyor muydun\?/.test(res.tipsHead || '') && res.tips >= 3, `${res.tipsHead} · ${res.tips} ipucu`);
              const casing = [...introText.casing, ...playText.casing, ...resText.casing];
              const sp = spellingScan([introText.text, playText.text, resText.text]);
              gameTexts.push(introText.text, playText.text, resText.text);
              check(`I5 ${gameId}: INTRO / oyun (HUD) / skor metinlerinde büyük harf dönüşümleri tr-TR, ASCII'leşmiş Türkçe kelime yok (${sp.words} kelime)`, casing.length === 0 && sp.bad.length === 0, [...casing.map((c) => `"${c.shown}" ≠ "${c.want}"`), ...sp.bad].slice(0, 6).join(' · ') || 'temiz');
              errors.push(...e2);
            };
            const work = run();
            work.catch(() => {});
            await Promise.race([work, crash]);
          } finally { await browser.close().catch(() => {}); }
        });
      }
    }

    // ---------- G5 (kısa): lobide uzun bekleme ----------
    if (on('G5')) {
      console.log('\n— G5 —');
      await attempt('G5 lobi bekleme', async (check) => {
        const browser = await launchBrowser(pw, { exposeGc: true });
        try {
          const { page, errors: e3, crash } = await newPage(browser);
          watch(page);
          let crashedTab = null;
          page.on('crash', () => { crashedTab = new Error('Target crashed (sayfa)'); });
          const work = (async () => {
            await page.goto(`${server.url}#/arena`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await waitScreen(page, 'arena.lobby', 60000);
            await setPerfMode(page, se.pin, 'off');
            await waitScreen(page, 'arena.lobby', 60000);
            // Lobi 90 sn boşta kalınca hub'a döner (spec 01 §8): lobi açık kalsın diye 30 sn'de bir üst çubuğun boş
            // ortasına zararsız dokunuş; her 30 sn'de bir örnek (gc sonrası).
            const sample = () => page.evaluate(() => { window.gc?.(); return { heap: performance.memory?.usedJSHeapSize || 0, nodes: document.getElementsByTagName('*').length, canvases: document.querySelectorAll('canvas').length, live: window.ArenaBoot?.debug?.attractLive ?? -1, mounted: window.ArenaBoot?.debug?.attractMounted ?? -1, screen: document.body.dataset.screen }; });
            await sleep(5000);
            const samples = [await sample()];
            const t0 = Date.now();
            while (Date.now() - t0 < SOAK_MIN * 60000) {
              await sleep(30000);
              if (crashedTab) throw crashedTab;
              await page.mouse.move(960, 40);
              await page.mouse.down(); await page.mouse.up();
              samples.push(await sample());
            }
            samples.push(await sample());
            await shot(page, 'g5-lobi-uzun-bekleme-sonu');
            const first = samples[0], last = samples[samples.length - 1];
            const half = Math.floor(samples.length / 2);
            const maxEarly = Math.max(...samples.slice(0, Math.max(1, half)).map((x) => x.heap));
            const maxLate = Math.max(...samples.slice(half).map((x) => x.heap));
            const mb = (x) => (x / 1048576).toFixed(2);
            facts.g5 = { minutes: SOAK_MIN, samples };
            check(`G5 (kısa, ${SOAK_MIN} dk) lobi önizlemeleri dönerken JS yığını, DOM ve tuval sayısı büyümüyor`,
              last.screen === 'arena.lobby' && samples.every((x) => x.screen === 'arena.lobby') && last.live === first.live && last.canvases <= first.canvases && last.nodes <= first.nodes + 40 && maxLate <= maxEarly + 3 * 1048576,
              `yığın ${mb(first.heap)} → ${mb(last.heap)} MB (ilk yarı en çok ${mb(maxEarly)}, ikinci yarı ${mb(maxLate)}), DOM ${first.nodes} → ${last.nodes}, tuval ${first.canvases} → ${last.canvases}, önizleme ${first.live} → ${last.live} (toplam kurulan ${first.mounted} → ${last.mounted}), ${samples.length} örnek`);
            errors.push(...e3);
          })();
          work.catch(() => {});
          await Promise.race([work, crash]);
        } finally { await browser.close().catch(() => {}); }
      }, 2);
    }

    rep.check('I4 oyun ve önizleme akışlarında yalnız aynı kökenli repo dosyaları; ses dosyası yok (sesler sentez)', foreign.length === 0 && audio.length === 0,
      JSON.stringify({ foreign: foreign.slice(0, 3), audio: audio.slice(0, 3) }));
    const bad = [...new Set(errors)].filter((t) => !/favicon/.test(t));
    rep.check('Konsolda / sayfada hata yok', bad.length === 0, bad.slice(0, 3).join(' | '));
  } catch (e) {
    rep.check('beklenmeyen hata', false, String(e?.message || e).split('\n')[0]);
  } finally {
    server.stop();
    se.cleanup();
  }
  facts.seconds = Math.round((Date.now() - t00) / 1000);
  fs.writeFileSync(path.join(shots, 'kabul-oyunlar-sonuclari.json'), JSON.stringify({ results: rep.results, facts, sections: SECTIONS, gameTextsWords: spellingScan(gameTexts).words }, null, 1));
  return rep.summary(`Süre ${facts.seconds} sn · görüntüler: ${shots}`);
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
