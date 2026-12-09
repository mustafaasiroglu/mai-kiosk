/**
 * Faz 3 QA yardımcıları (regression, kabul, kabul-ekran, kabul-oyunlar). harness.mjs'i genişletir, değiştirmez.
 *  - Tarayıcı: harness.launchBrowser; tam Chromium profil kilidini (SingletonLock, sembolik bağ) oluşturamazsa
 *    aynı sürümün headless shell'ine düşer (ör. sembolik bağ desteklemeyen çalışma klasörü + TMPDIR).
 *  - Belirlenimci çizim: tohumlu Math.random + ağ/görsel/FileReader sonuçlarını sahte saat adımları arasında
 *    sırayla teslim eden "kapı" (page.clock ile birlikte; iki tarafta aynı adımlar → aynı pikseller).
 *  - Python PIL ile piksel farkı ve WCAG kontrast ölçümü (Python kodu bu dosyada; ayrı .py dosyası yok).
 * Gizli değer yazmaz: test değerleri çalışma anında rastgele üretilir.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser, python, freePort, sleep, ROOT } from './harness.mjs';

export { ROOT };

/**
 * Tam Chromium başlatılamazsa (profil kilidi) aynı sürümün headless shell'i.
 * Not: Playwright `--disable-dev-shm-usage` ile başlatır; Chromium'un paylaşılan belleği TMPDIR'dedir. TMPDIR ağ / FUSE
 * dosya sistemindeyse bellek baskısında ara sıra SIGBUS ile çöker — testler bu yüzden bölüm başına taze tarayıcı açar
 * ve çöken bölümü yeniden dener.
 */
let fallbackExe = null; // bir kez düşüldüyse sonraki başlatmalar doğrudan headless shell ile
export async function launchQaBrowser(pw, opts = {}) {
  try {
    if (fallbackExe) throw new Error('ProcessSingleton: önceki başlatmada headless shell seçildi');
    const b = await launchBrowser(pw, opts);
    return { browser: b, note: '' };
  } catch (e) {
    const msg = String(e?.message || e);
    if (!/SingletonLock|ProcessSingleton|profile directory/i.test(msg)) throw e;
    const exe = process.env.PLAYWRIGHT_CHROMIUM || '';
    const candidates = [
      process.env.ARENA_QA_CHROMIUM_FALLBACK,
      exe.replace(/chromium-(\d+)[\\/]chrome-linux64[\\/]chrome$/, 'chromium_headless_shell-$1/chrome-headless-shell-linux64/chrome-headless-shell'),
    ].filter((p) => p && p !== exe && fs.existsSync(p));
    if (!candidates.length) throw e;
    const flags = ['--no-sandbox', ...(opts.args || [])];
    if (opts.exposeGc) flags.push('--js-flags=--expose-gc', '--enable-precise-memory-info');
    const b = await pw.chromium.launch({ executablePath: candidates[0], args: flags });
    fallbackExe = candidates[0];
    return { browser: b, note: `tam Chromium profil kilidi oluşturamadı (TMPDIR sembolik bağ desteklemiyor); aynı sürümün headless shell'i kullanıldı: ${path.basename(candidates[0])}` };
  }
}

/**
 * Ekran görüntüsü (yeniden denemeli). Sembolik bağ / tmpfs olmayan TMPDIR'de Chromium'un paylaşılan belleği yavaş
 * dosya sistemindedir; büyük görüntülerde ara sıra "Unable to capture screenshot" döner.
 */
export async function safeShot(page, file, opts = {}, tries = 3) {
  for (let i = 1; ; i++) {
    try { await page.screenshot({ path: file, timeout: 90000, ...opts }); return true; } catch (e) {
      if (i >= tries || /closed|crashed/i.test(e.message)) throw e;
      await sleep(1500 * i);
    }
  }
}

/**
 * Kanıt görüntüleri için çizim bayrakları: kare yalnız tüm raster bitince çizilir, görseller rasterda eşzamanlı çözülür
 * (yazılım çiziminde yarım karo / boş ekran görüntüsü olmasın). GPU modu değişmez (K-57).
 */
export const RASTER_FLAGS = ['--run-all-compositor-stages-before-draw', '--disable-checker-imaging', '--disable-low-res-tiling', '--disable-partial-raster', '--disable-new-content-rendering-timeout'];

/**
 * Etkin ekranın girişi bitti: opaklık 1, çıkan ekran yok ve sonlu tüm animasyonlar (geçişler, `.rise` kademeli girişleri)
 * tamamlandı; sonsuz animasyonlar (kayan bant vb.) beklenmez. Zaman aşımında sessizce devam eder.
 */
export async function settled(page, timeout = 6000) {
  await page.waitForFunction(() => {
    const s = document.querySelector('.screen.is-in');
    if (!s || getComputedStyle(s).opacity !== '1' || document.querySelector('.screen.is-leaving')) return false;
    return document.getAnimations().every((a) => a.playState !== 'running' || !Number.isFinite(a.effect?.getComputedTiming?.().endTime ?? Infinity));
  }, null, { timeout, polling: 100 }).catch(() => {});
}

/**
 * Bekçi: sekme sessizce çökerse (Playwright bazen bekleyen `evaluate`'i reddetmiyor) adım sonsuza dek beklemesin.
 * Hata iletisi "crashed" içerir → çağıran taraf çökme gibi yeniden dener.
 */
export function withTimeout(promise, ms, label) {
  let timer;
  const guard = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`zaman aşımı: ${label} ${Math.round(ms / 1000)} sn içinde bitmedi (sekme yanıt vermiyor; crashed?)`)), ms); });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

/**
 * `#/arena…` ile açılan sayfa: önyükleyici config'i 1,8 sn sınırında alamazsa (K-43) hub kartsız çizilir ve rota hub'a
 * düşer; Arena sonra açılır ama rota kaybolur. Bu durumda Arena'nın açılması beklenip rota yeniden verilir.
 * Döner: { late: boolean } (rapor: yük altında geç açılma sayısı).
 */
export async function arenaRoute(page, hash, timeout = 30000) {
  const ready = () => page.waitForFunction(() => document.body.dataset.screen && document.querySelector('.screen'), null, { timeout: 60000 });
  await ready();
  if (!hash || (await page.evaluate(() => document.body.dataset.screen)) !== 'home') return { late: false };
  for (let i = 0; i < 2; i++) {
    const on = await page.waitForFunction(() => window.ArenaBoot?.state?.enabled, null, { timeout }).then(() => true, () => false);
    if ((await page.evaluate(() => document.body.dataset.screen)) !== 'home') return { late: true };
    if (on) { await page.evaluate((h) => { location.hash = ''; location.hash = h; }, hash); return { late: true }; }
    // config hiç alınamadı (arena.config.json zaman aşımı → Arena bu oturumda kapalı): sayfa yenilenir.
    await page.reload({ waitUntil: 'load', timeout: 60000 });
    await ready();
    if ((await page.evaluate(() => document.body.dataset.screen)) !== 'home') return { late: true };
  }
  return { late: true };
}

/**
 * Lobiye kullanıcı gibi hub üzerinden gider (sayfa hub'da açılmış olmalı): Arena'nın açılmasını bekler (gerekirse sayfayı
 * yeniler), sonra `App.go('arena.lobby')`. Lobiyi doğrudan `#/arena` ile ilk ekran olarak açmak bu makinede sekmeyi
 * sık sık çökertiyordu (ilk yükte lobi + tüm Arena modülleri aynı anda).
 */
export async function lobbyViaHub(page) {
  await page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 60000 });
  for (let i = 0; i < 2; i++) {
    if (await page.waitForFunction(() => window.ArenaBoot?.state?.enabled, null, { timeout: 30000 }).then(() => true, () => false)) break;
    await page.reload({ waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => document.body.dataset.screen === 'home', null, { timeout: 60000 });
  }
  await page.evaluate(() => App.go('arena.lobby'));
}

/** Belirli bir klasördeki local_server.py'yi başlatır (taban kopyası için; harness.startServer yalnız ROOT). */
export async function startServerAt(dir, env = {}) {
  const port = await freePort();
  const proc = spawn(python, ['local_server.py', '--port', String(port)], { cwd: dir, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 150; i++) { if (/Kiosk: http/.test(log)) break; await sleep(100); }
  return { port, proc, url: `http://localhost:${port}/`, log: () => log, stop: () => { try { proc.kill(); } catch { /* kapalı */ } } };
}

/** Tohumlu Math.random + async sonuç kapısı (init script). `window.__qa`: seed(n), state(), flush(). */
export const DETERMINISM_INIT = `(() => {
  if (window.__qa) return;
  let s = 0x2545F491;
  Math.random = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const G = { seq: 0, started: 0, done: 0, queue: [] };
  window.__qa = G;
  G.seed = (n) => { s = n >>> 0; return true; };
  G.state = () => ({ pending: G.started - G.done, queued: G.queue.length });
  G.flush = () => { const q = G.queue.sort((a, b) => a.id - b.id); G.queue = []; for (const it of q) { try { it.run(); } catch (e) { try { reportError(e); } catch { /* yok */ } } } return q.length; };
  const gate = (p) => new Promise((res, rej) => {
    const id = ++G.seq; G.started++;
    p.then((v) => { G.done++; G.queue.push({ id, run: () => res(v) }); }, (e) => { G.done++; G.queue.push({ id, run: () => rej(e) }); });
  });
  const ofetch = window.fetch;
  window.fetch = function (...a) { let p; try { p = ofetch.apply(window, a); } catch (e) { return Promise.reject(e); } return gate(p); };
  for (const m of ['json', 'text', 'blob', 'arrayBuffer', 'formData']) {
    const o = Response.prototype[m];
    if (o) Response.prototype[m] = function () { return gate(o.call(this)); };
  }
  const add = EventTarget.prototype.addEventListener;
  const hold = (el, types, withEnd) => {
    if (el.__qaGate) return;
    el.__qaGate = true;
    const fire = (type) => { const e = new Event(type); e.__qaReplay = true; el.dispatchEvent(e); };
    const h = (ev) => {
      if (ev.__qaReplay) return;
      if (el.__qaPending) {
        el.__qaPending = false; el.__qaHeld = true; G.done++;
        const type = ev.type, id = ++G.seq;
        G.queue.push({ id, run: () => { el.__qaHeld = false; fire(type); if (withEnd && type !== 'loadend') fire('loadend'); } });
        ev.stopImmediatePropagation();
        return;
      }
      if (el.__qaHeld) ev.stopImmediatePropagation();
    };
    for (const t of types) add.call(el, t, h, true);
  };
  const start = (el) => { if (!el.__qaPending) { el.__qaPending = true; G.started++; } };
  const IP = HTMLImageElement.prototype;
  const srcDesc = Object.getOwnPropertyDescriptor(IP, 'src');
  Object.defineProperty(IP, 'src', { configurable: true, enumerable: true, get() { return srcDesc.get.call(this); }, set(v) { hold(this, ['load', 'error'], false); start(this); srcDesc.set.call(this, v); } });
  const odecode = IP.decode;
  IP.decode = function () { return gate(odecode.call(this)); };
  const FP = FileReader.prototype;
  for (const m of ['readAsDataURL', 'readAsArrayBuffer', 'readAsText', 'readAsBinaryString']) {
    const o = FP[m];
    if (o) FP[m] = function (...a) { hold(this, ['load', 'error', 'loadend'], true); start(this); return o.apply(this, a); };
  }
  if (window.createImageBitmap) { const ocib = window.createImageBitmap; window.createImageBitmap = function (...a) { return gate(ocib.apply(window, a)); }; }
})();`;

/** CSS animasyon/geçişleri ve Web Animations süresini sıfırlar (iki tarafta aynı; ekran görüntüsü anında son durum). */
export const NO_ANIMATION_INIT = `(() => {
  // will-change katmanları animasyon başındaki ölçekte rasterlanıp öyle kalabiliyor (yük altında belirsiz); kapatılır.
  const css = '*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition-duration: 0s !important; transition-delay: 0s !important; scroll-behavior: auto !important; will-change: auto !important; }';
  const put = () => { if (document.getElementById('qa-no-anim')) return true; const root = document.head || document.documentElement; if (!root) return false; const st = document.createElement('style'); st.id = 'qa-no-anim'; st.textContent = css; root.appendChild(st); return true; };
  if (!put()) new MutationObserver((m, o) => { if (put()) o.disconnect(); }).observe(document, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', put);
  const oa = Element.prototype.animate;
  Element.prototype.animate = function (k, o) { const opts = typeof o === 'number' || o == null ? { duration: 0, fill: 'forwards' } : { ...o, duration: 0, delay: 0, endDelay: 0 }; return oa.call(this, k, opts); };
})();`;

/** Sayfadaki ağ isteklerini sayar (medya akışları hariç). */
export function trackNetwork(page) {
  const live = new Set();
  const on = (r) => { if (r.resourceType() !== 'media' && !r.url().startsWith('data:')) live.add(r); };
  const off = (r) => live.delete(r);
  page.on('request', on);
  page.on('requestfinished', off);
  page.on('requestfailed', off);
  return { inflight: () => live.size, urls: () => [...live].map((r) => r.url()) };
}

async function qaState(page) {
  let pending = 0, queued = 0;
  for (const f of page.frames()) {
    try {
      const st = await f.evaluate(() => (window.__qa ? window.__qa.state() : { pending: 0, queued: 0 }));
      pending += st.pending; queued += st.queued;
    } catch { /* çerçeve gitti */ }
  }
  return { pending, queued };
}
async function qaFlush(page) {
  for (const f of page.frames()) { try { await f.evaluate(() => window.__qa && window.__qa.flush()); } catch { /* çerçeve gitti */ } }
}

/**
 * Sahte saatle adım adım ilerleme: her adımdan sonra gerçek zamanda bekleyen işler biter, sonuçlar sırayla teslim edilir.
 * İki tarafta aynı adımlar uygulanınca ekranlar aynı sahte anda aynı durumda olur.
 */
export function stepper(page, net, { chunk = 200, quietMaxMs = 8000 } = {}) {
  async function quiet() {
    const t0 = Date.now();
    let stable = 0;
    for (;;) {
      const st = await qaState(page);
      // Sahte saat dururken tamamlanan işler hemen teslim edilir (gerçek zamanlı zaman aşımlarını tetiklemeden).
      if (st.queued) { await qaFlush(page); stable = 0; continue; }
      if (st.pending === 0 && net.inflight() === 0) {
        if (++stable >= 2) return true;
        await sleep(6);
        continue;
      }
      stable = 0;
      if (Date.now() - t0 > quietMaxMs) { await qaFlush(page); return false; }
      await sleep(10);
    }
  }
  async function run(ms) {
    let left = ms;
    while (left > 0) {
      const d = Math.min(chunk, left);
      await page.clock.runFor(d);
      left -= d;
      await quiet();
    }
  }
  /**
   * `predicate` (sayfa içi) doğru olana kadar sahte zamanı ilerletir; geçen sahte süreyi döner (bulamazsa -1).
   * `ff`: runFor yerine fastForward (her zamanlayıcı adım başına en çok bir kez; uzun yapay zekâ beklemeleri için).
   */
  async function until(predicate, arg, { maxMs = 30000, step = chunk, ff = false } = {}) {
    await quiet();
    let spent = 0;
    for (;;) {
      if (await page.evaluate(predicate, arg).catch(() => false)) return spent;
      if (spent >= maxMs) return -1;
      if (ff) await page.clock.fastForward(step); else await page.clock.runFor(step);
      spent += step;
      await quiet();
    }
  }
  return { quiet, run, until };
}

/** Ekrandaki (iframe'ler dahil: ör. Örnekler / Ayarlar paneli) tüm görsellerin ve fontların yüklenmesini bekler (gerçek zaman). */
export async function assetsReady(page, timeout = 15000) {
  const t0 = Date.now();
  for (const f of page.frames()) {
    const left = Math.max(1000, timeout - (Date.now() - t0));
    await f.waitForFunction(() => [...document.images].every((i) => i.complete) && document.fonts.status === 'loaded', null, { timeout: left, polling: 100 }).catch(() => {});
  }
}

export function runPython(code, input) {
  if (!python) throw new Error('Python 3.10+ yok');
  const r = spawnSync(python, ['-c', code], { input: JSON.stringify(input), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  if (r.status !== 0) throw new Error(`python: ${(r.stderr || '').split('\n').slice(-4).join(' ')}`);
  return JSON.parse(r.stdout || 'null');
}

export const hasPil = () => !!python && spawnSync(python, ['-c', 'import PIL'], { encoding: 'utf8' }).status === 0;

const PIXEL_DIFF_PY = String.raw`
import sys, json
from PIL import Image, ImageChops
job = json.load(sys.stdin)
res = []
for j in job:
    A = Image.open(j['a']).convert('RGB'); B = Image.open(j['b']).convert('RGB')
    r = {'name': j['name']}
    if A.size != B.size:
        r.update(strict=-1, tolerant=-1, size=[list(A.size), list(B.size)])
        res.append(r); continue
    d = ImageChops.difference(A, B)
    c = d.split()
    m = ImageChops.lighter(ImageChops.lighter(c[0], c[1]), c[2])
    h = m.histogram()
    r.update(strict=sum(h[1:]), tolerant=sum(h[17:]), maxDelta=max([i for i, v in enumerate(h) if v] or [0]), bbox=m.getbbox(), size=list(A.size))
    on = m.point(lambda v: 255 if v else 0)
    allow = j.get('allow')
    if allow:
        mask = Image.new('L', A.size, 255)
        mask.paste(0, tuple(int(round(v)) for v in allow))
        outside = ImageChops.multiply(on, mask)
        r['outside'] = sum(outside.histogram()[1:])
        r['outsideBbox'] = outside.getbbox()
    # Bölgeli karşılaştırma: her bölgede ("within" içi ya da "notWithin" dışı) "allow" kutuları dışındaki farklı pikseller.
    regs = j.get('regions')
    if regs:
        outs = []
        for rg in regs:
            if rg.get('within'):
                m2 = Image.new('L', A.size, 0)
                m2.paste(255, tuple(int(round(v)) for v in rg['within']))
            else:
                m2 = Image.new('L', A.size, 255)
            if rg.get('notWithin'):
                m2.paste(0, tuple(int(round(v)) for v in rg['notWithin']))
            for al in rg.get('allow') or []:
                m2.paste(0, tuple(int(round(v)) for v in al))
            cnt = ImageChops.multiply(on, m2)
            outs.append({'name': rg.get('name', ''), 'n': sum(cnt.histogram()[1:]), 'bbox': cnt.getbbox()})
        r['regions'] = outs
    if r['strict'] and j.get('out'):
        base = B.point(lambda v: v // 3)
        base.paste(Image.new('RGB', A.size, (255, 0, 64)), mask=on)
        base.save(j['out'])
    res.append(r)
json.dump(res, sys.stdout)
`;

/**
 * [{ name, a, b, out?, allow?: [x0,y0,x1,y1], regions?: [{ name, within?, notWithin?, allow?: [[x0,y0,x1,y1]…] }] }]
 * → [{ name, strict, tolerant (Δ>16), maxDelta, bbox, outside?, regions?: [{ name, n, bbox }] }]
 */
export function pixelDiff(pairs) {
  return pairs.length ? runPython(PIXEL_DIFF_PY, pairs) : [];
}

const CONTRAST_PY = String.raw`
import sys, json
from PIL import Image
job = json.load(sys.stdin)
img = Image.open(job['bg']).convert('RGB')
W, H = img.size
sx, sy = job.get('scale', 1), job.get('scale', 1)
px = img.load()
def lin(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
def lum(r, g, b):
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
boxes = [[v * sx for v in it['box']] for it in job['items']]
def in_other(xx, yy, me):
    for k, (bx, by, bw, bh) in enumerate(boxes):
        if k != me and bx - 1 <= xx <= bx + bw + 1 and by - 1 <= yy <= by + bh + 1:
            return True
    return False
out = []
for idx, it in enumerate(job['items']):
    x, y, w, h = boxes[idx]
    r, g, b, a = it['color']
    # Metin kutusunun hemen dışındaki halka (yatay 6, dikey 4 px): metnin arka planı; komşu metin kutuları hariç.
    X0, Y0, X1, Y1 = int(x - 6), int(y - 4), int(x + w + 6), int(y + h + 4)
    ix0, iy0, ix1, iy1 = x - 1, y - 1, x + w + 1, y + h + 1
    ratios = []
    per = max(1, int(((X1 - X0) * (Y1 - Y0) / 3000) ** 0.5))
    for yy in range(max(0, Y0), min(H, Y1), per):
        for xx in range(max(0, X0), min(W, X1), per):
            if ix0 <= xx <= ix1 and iy0 <= yy <= iy1:
                continue
            if in_other(xx, yy, idx):
                continue
            br, bg, bb = px[xx, yy]
            tr, tg, tb = r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)
            l1, l2 = lum(tr, tg, tb), lum(br, bg, bb)
            hi, lo = max(l1, l2), min(l1, l2)
            ratios.append((hi + 0.05) / (lo + 0.05))
    if len(ratios) < 6:
        continue
    ratios.sort()
    q = lambda f: round(ratios[min(len(ratios) - 1, int(len(ratios) * f))], 2)
    out.append({'id': it['id'], 'p10': q(0.10), 'p25': q(0.25), 'median': q(0.5), 'min': round(ratios[0], 2), 'n': len(ratios)})
json.dump(out, sys.stdout)
`;

/** Ekran görüntüsü + metin kutuları → kutu başına kontrast (metnin hemen çevresindeki halka; p10 / p25 / medyan). */
export function contrastFromBackground(bgPath, items, scale = 1) {
  return items.length ? runPython(CONTRAST_PY, { bg: bgPath, items, scale }) : [];
}

/** Sayfa içi: görünür metin öğeleri (doğrudan metin düğümü olan) + renk, boyut, ağırlık, kutu. */
export function collectTextItems(rootSel = 'body') {
  const root = document.querySelector(rootSel) || document.body;
  const vw = innerWidth, vh = innerHeight;
  const parse = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const items = [];
  let n = 0;
  // Örtülme denetimi için `pointer-events: none` öğeler (oyun HUD'u, kaplamalar) de isabet testine girmeli: geçici kural.
  const pe = document.createElement('style');
  pe.textContent = '*, *::before, *::after { pointer-events: auto !important; }';
  (document.head || document.documentElement).appendChild(pe);
  /** Örten öğe: tuval / görsel / çerçeve, yarı opak zemin ya da sabit konumlu (ör. üst çubuk) zeminli kutu. */
  const covers = (top) => {
    const tcs = getComputedStyle(top);
    if (tcs.visibility !== 'visible') return false;
    let o = 1;
    for (let p = top; p && p !== document.documentElement; p = p.parentElement) o *= Number(getComputedStyle(p).opacity);
    if (o < 0.05) return false; // ör. kapalı diyalog kökü (#modal-root, opaklık 0)
    if (/^(CANVAS|IMG|VIDEO|IFRAME)$/.test(top.tagName)) return true;
    const bg = parse(tcs.backgroundColor);
    if (bg && bg[3] >= 0.5) return true;
    return (tcs.position === 'fixed' || tcs.position === 'sticky') && ((bg && bg[3] > 0) || tcs.backgroundImage !== 'none');
  };
  /** Metin o noktada görünmüyor: kaydırma kabının kırptığı alanda ya da üstünde örten bir öğe var (şeffaf kaplamalar örtmez). */
  const coveredAt = (el, x, y) => {
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const pcs = getComputedStyle(p);
      if (!/(auto|scroll|hidden|clip)/.test(pcs.overflowX + pcs.overflowY)) continue;
      const r = p.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return true;
    }
    for (const top of document.elementsFromPoint(x, y)) {
      if (top === el || el.contains(top) || top.contains(el)) return false;
      if (covers(top)) return true;
    }
    return false;
  };
  try {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let el = walker.currentNode; el; el = walker.nextNode()) {
    if (!(el instanceof HTMLElement) || el.closest('svg, script, style, noscript, [hidden]')) continue;
    const own = [...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('').replace(/\s+/g, ' ').trim();
    if (!own) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible' || cs.display === 'none') continue;
    let op = 1, disabled = false;
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
      op *= Number(getComputedStyle(p).opacity);
      if (p.matches?.('[aria-disabled="true"], :disabled, [data-state="soon"], [data-state="off"]')) disabled = true;
    }
    if (op < 0.05) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length) continue;
    const x0 = Math.max(0, Math.min(...rects.map((r) => r.left))), y0 = Math.max(0, Math.min(...rects.map((r) => r.top)));
    const x1 = Math.min(vw, Math.max(...rects.map((r) => r.right))), y1 = Math.min(vh, Math.max(...rects.map((r) => r.bottom)));
    if (x1 - x0 < 2 || y1 - y0 < 2) continue;
    // Üstü opak bir öğeyle örtülü metin (ör. kaydırılan içerik sabit üst çubuğun altında, diyalog arkası) ölçülmez.
    if (coveredAt(el, (x0 + x1) / 2, (y0 + y1) / 2)) continue;
    const fill = cs.webkitTextFillColor && cs.webkitTextFillColor !== cs.color ? cs.webkitTextFillColor : cs.color;
    const clip = cs.backgroundClip === 'text' || cs.webkitBackgroundClip === 'text';
    const col = parse(fill);
    if (!col) continue;
    const size = parseFloat(cs.fontSize), weight = Number(cs.fontWeight) || 400;
    const id = `t${n++}`;
    el.dataset.qaText = id;
    // Marka monogramı: kioskun "Biliyor muydun?" bandındaki ürün karoları (ör. "BI", ürünün marka renginde). WCAG 1.4.3
    // logotype istisnası; aynı bilgi yanındaki etiket metninde (o metin ölçülür). Ayrıca raporlanır, eşiğe tabi değildir.
    const logo = !!el.closest('.tips .tile');
    items.push({ id, text: own.slice(0, 60), cls: String(el.className || el.tagName).slice(0, 60), box: [x0, y0, x1 - x0, y1 - y0], color: [col[0], col[1], col[2], col[3] * op], size, weight, large: size >= 24 || (size >= 18.66 && weight >= 700), gradient: clip || col[3] === 0, disabled, logo });
  }
  } finally { pe.remove(); }
  return items;
}

/**
 * WCAG AA kontrastı (en iyi çaba, hesaplanan renkler): metin rengi `getComputedStyle` (opaklık dahil; `collectTextItems`
 * ile görüntüden hemen önce toplanır), arka plan normal ekran görüntüsünde metin kutusunu çevreleyen halkadaki pikseller
 * (cam kartın arkasındaki gerçek çizim dahil). Karar ölçüsü halkadaki oranların alt çeyreği (p25): komşu ikon / kenarlık
 * pikselleri tek başına düşürmesin. (Metni gizleyip ikinci görüntü almak tüm sayfayı yeniden rasterlıyor ve bu ortamda
 * sekmeyi çökertiyordu.)
 */
export function contrastSummary(items, shotPath, scale = 1) {
  const measurable = items.filter((i) => !i.gradient);
  const res = contrastFromBackground(shotPath, measurable.map(({ id, box, color }) => ({ id, box, color })), scale);
  const byId = new Map(res.map((r) => [r.id, r]));
  const rows = measurable.map((i) => ({ ...i, ...(byId.get(i.id) || {}) })).filter((i) => i.p25 !== undefined);
  const fails = rows.filter((i) => !i.disabled && !i.logo && i.p25 < (i.large ? 3 : 4.5));
  const logos = rows.filter((i) => i.logo && i.p25 < (i.large ? 3 : 4.5));
  return { total: items.length, measured: rows.length, gradient: items.filter((i) => i.gradient).length, disabledCount: rows.filter((i) => i.disabled).length, fails, logos, rows };
}

/**
 * Sayfa içi: görünür etkileşimli hedefler ve boyutları.
 * `hit`: gerçek dokunma alanı (isabet testi). Hedefin görünen kutusunun merkezinden dikey ve yatay olarak 3 px adımlarla
 * en çok ±31 px `elementFromPoint` denenir; hedefin kendisine (ya da çocuğuna) değmeyen ilk uzaklık `missV` / `missH`
 * (yoksa null). Merkez başka öğenin altındaysa (`center: false`, ör. açık diyaloğun arkası) hedef o an dokunulamaz.
 * Negatif kenar boşluğuyla büyütülen satır içi bağlantılar gibi hedeflerin komşu öğelerce örtülmediğini doğrular.
 */
export function collectTargets() {
  const SEL = 'button, a[href], [role="button"], [role="tab"], [role="switch"], input, select, textarea, [data-act], [data-key], [data-go], [data-game], [data-mascot], [data-settings-tab]';
  const vw = innerWidth, vh = innerHeight;
  const out = [];
  const visibleRect = (el, r) => {
    let x0 = Math.max(0, r.left), y0 = Math.max(0, r.top), x1 = Math.min(vw, r.right), y1 = Math.min(vh, r.bottom);
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (!/(auto|scroll|hidden|clip)/.test(cs.overflowX + cs.overflowY)) continue;
      const pr = p.getBoundingClientRect();
      x0 = Math.max(x0, pr.left); y0 = Math.max(y0, pr.top); x1 = Math.min(x1, pr.right); y1 = Math.min(y1, pr.bottom);
    }
    return [x0, y0, x1, y1];
  };
  const touches = (el, x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === el || el.contains(h)); };
  const hitTest = (el, r) => {
    const [x0, y0, x1, y1] = visibleRect(el, r);
    const w = x1 - x0, h = y1 - y0;
    if (w < 1 || h < 1) return { center: false, missV: null, missH: null, vis: [0, 0] };
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const res = { center: touches(el, cx, cy), missV: null, missH: null, vis: [Math.round(w), Math.round(h)] };
    if (!res.center) return res;
    for (let d = 3; d <= Math.min(31, h / 2 - 1) && res.missV === null; d += 3) if (!touches(el, cx, cy - d) || !touches(el, cx, cy + d)) res.missV = d;
    for (let d = 3; d <= Math.min(31, w / 2 - 1) && res.missH === null; d += 3) if (!touches(el, cx - d, cy) || !touches(el, cx + d, cy)) res.missH = d;
    return res;
  };
  for (const el of document.querySelectorAll(SEL)) {
    if (el.closest('[hidden], [inert], #topbar.is-hidden')) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible' || cs.display === 'none' || cs.pointerEvents === 'none') continue;
    let op = 1;
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) op *= Number(getComputedStyle(p).opacity);
    if (op < 0.05) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.right < 0 || r.bottom < 0 || r.left > vw || r.top > vh) continue;
    if (el.parentElement?.closest(SEL) && el.parentElement.closest(SEL) !== el) continue; // iç içe: dış hedef sayılır
    const owner = el.closest('#topbar, .samples-tab, .settings-fab, .home-mode-actions') ? 'kiosk' : 'arena';
    const label = (el.getAttribute('aria-label') || el.textContent || el.dataset.key || el.dataset.act || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    out.push({ label, cls: String(el.className || el.tagName).slice(0, 60), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, owner, key: el.dataset.key || null, hit: hitTest(el, r) });
  }
  return out;
}

/**
 * `collectTargets` kaydından etkin dokunma boyutu (px): kutu ölçüsü; isabet testinde merkezin ±31 px'i içinde örtülme
 * varsa ondan küçük (≈ 2·d − 3). Merkezi örtülü hedef o an dokunulamaz (`touchable: false`).
 */
export function effectiveTouch(t) {
  const box = Math.min(t.w, t.h);
  if (!t.hit?.center) return { touchable: false, size: box };
  // Kaydırılabilir alanda kısmen görünen hedef (görünen kısmı < 64 px): isabet testi yalnız görünen şeritte yapılabildiği ve
  // yuvarlak köşelere denk geldiği için yanıltıcıdır; kaydırınca tam görünür → kutu ölçüsüyle değerlendirilir.
  const [vw, vh] = t.hit.vis || [0, 0];
  if (vh < Math.min(64, t.h) - 1 || vw < Math.min(64, t.w) - 1) return { touchable: true, size: box, clipped: true };
  const eff = (miss, full) => (miss === null || miss === undefined ? full : Math.min(full, 2 * miss - 3));
  return { touchable: true, size: Math.min(eff(t.hit.missV, t.h), eff(t.hit.missH, t.w)) };
}

/** Sayfa içi: CSS büyük harf dönüşümü tr-TR kuralına uyuyor mu (innerText = textContent.toLocaleUpperCase('tr-TR')). */
export function casingIssues() {
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg, [hidden]')) continue;
    const cs = getComputedStyle(el);
    if (cs.textTransform !== 'uppercase' || cs.display === 'none' || cs.visibility !== 'visible') continue;
    const own = [...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('').replace(/\s+/g, ' ').trim();
    if (!own) continue;
    const shown = el.innerText.replace(/\s+/g, ' ').trim();
    const want = el.textContent.replace(/\s+/g, ' ').trim().toLocaleUpperCase('tr-TR');
    if (shown && shown !== want) out.push({ text: own.slice(0, 40), shown: shown.slice(0, 40), want: want.slice(0, 40), lang: el.closest('[lang]')?.getAttribute('lang') });
  }
  return out;
}

/**
 * Türkçe karakter içeren yaygın UI kelimeleri (platform + üç oyunun HUD / skor metinleri); ASCII'ye katlanmış hâlleri
 * ekrandaki metinde tam kelime olarak geçmemeli (06 §I5).
 */
export const TR_WORDS = ('başla başlamak çık çıkış çıkılsın dön dönülüyor göster gösterilir sıfırla sıfırlansın yönetim yönetici doğrulama şampiyon şampiyonları günün bugün tüm için değiştir yükleniyor kaydedilemedi kaydediliyor kaydedilmez bağlantı yerleş seç ismini ismin isim ismi yaz geliştirildi kişisel ayrılmış uygun değil dener lütfen içerik güvenliği yapay zekâ onayı atlandı yanlış çok sıran sırası tanımlı dışa sıfırlansın alınamaz silindi kimliği açık kapalı hazırlanıyor yıldız oyununu oyunun parlayacaksın nasıl oynanır dokun dokunuş puanı düşer etsin tabloda görünür silinir aydınlatma boşluk ediliyor gelince eklenecek dönülüyor sahne boş tuşları giriş biçim hatası geçti aşımı çalışmadı yalnız seçimi maskotunu adını sıra güncellenemiyor hareketsizlik tahmini girdin ilk sonuç kayıt kayıtlar düğme ayarlar şu an henüz yıldızı paneli kapat gönderilmeyi gizle sıfırlama oyunlar '
  + 'mükemmel mükemmeli çarptın süre bitti geçtin lideri rekorunu yağmuru yağmur mıknatıs kalkanı çift hızlanıyor kaydır zıpla kay kesilen koşulan koşusu toplanan alınan güç büyük kombo seri dokunarak dizilen yüksekliği kulesi gökyüzü şampiyonu sırası düşen kaçırma tamamlandı').split(' ');
const foldTr = (w) => w.replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u').replace(/â/g, 'a').replace(/î/g, 'i').replace(/û/g, 'u');
/** Metinlerde ASCII'leşmiş Türkçe kelime (ör. "cik", "sure", "yildiz") arar. */
export function spellingScan(texts) {
  const words = new Set(texts.join(' ').toLocaleLowerCase('tr-TR').split(/[^a-zçğıöşüâîû0-9]+/).filter(Boolean));
  const bad = [];
  for (const w of new Set(TR_WORDS)) { const f = foldTr(w); if (f !== w && words.has(f)) bad.push(`${f} (doğrusu: ${w})`); }
  return { words: words.size, bad };
}

/** Sayfa içi: görünüm dışına taşan / kırpılan öğeler (kaydırılabilir kapların içi hariç). */
export function collectOverflow(rootSel = '.screen.is-in') {
  const root = document.querySelector(rootSel) || document.body;
  const vw = innerWidth, vh = innerHeight;
  const scrollable = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll)/.test(cs.overflowY + cs.overflowX) && (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1)) return true; } return false; };
  const issues = [];
  for (const el of root.querySelectorAll('*')) {
    if (el.closest('svg, canvas, [hidden], .tips-track, .arena-attract')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility !== 'visible' || cs.position === 'fixed') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const hasText = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    const outV = r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1 || r.top < -1;
    if (outV && (hasText || el.matches('button, .btn, .choice, .chip, .key')) && !scrollable(el)) issues.push({ kind: 'viewport', cls: String(el.className || el.tagName).slice(0, 50), text: el.textContent.trim().slice(0, 30), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] });
    if (hasText && /(hidden|clip)/.test(cs.overflowX + cs.overflowY) && cs.textOverflow !== 'ellipsis' && (el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2) && el.clientHeight > 0) {
      issues.push({ kind: 'clip', cls: String(el.className || el.tagName).slice(0, 50), text: el.textContent.trim().slice(0, 30), size: [el.clientWidth, el.clientHeight, el.scrollWidth, el.scrollHeight] });
    }
  }
  const doc = document.scrollingElement;
  if (doc.scrollWidth > vw + 1 || doc.scrollHeight > vh + 1) issues.push({ kind: 'document', size: [doc.scrollWidth, doc.scrollHeight] });
  return issues;
}

/** Bugünün İstanbul gece yarısının UTC anı (sabit UTC+03:00, karar K-17). */
export function istanbulMidnightUtcMs(now = Date.now()) {
  const d = new Date(now + 180 * 60000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 180 * 60000;
}

/** Klasör (yoksa oluşturur). */
export function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); return dir; }

/** Geçici klasör (TMPDIR altında). */
export const tempDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
