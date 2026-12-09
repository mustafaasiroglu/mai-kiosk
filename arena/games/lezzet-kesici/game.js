/**
 * Lezzet Kesici — oyun bileşeni (ArenaGameComponent, `arena/games/contract.js`). Tuval sahnesi, dokunma bağdaştırıcısı,
 * ortak HUD, ses ve çizici burada; oyun kuralları DOM'suz `session.js` + `sim.js`'te.
 *
 * Platform: `mount` → (3-2-1, sahne bulanık) → `start()`; "Çık" diyaloğu → `pause()` / `resume()` / `end('exit')`;
 * 20 sn girişsiz → `end('inactive')`; ekrandan çıkınca `destroy()`.
 */
import { createCanvasStage, createPointerTracker, createAudio, createFpsMonitor, fitContain } from '../../engine/index.js';
import { DEFAULTS } from './defaults.js';
import { createSession } from './session.js';
import { INPUT_DOWN, INPUT_MOVE, INPUT_UP, PRODUCT, CLOUD } from './sim.js';
import { createArt, loadProductArt, readTokens } from './art.js';
import { createRenderer } from './render.js';

const HALLEY_NOTE = 'Halley adını 1986’da Dünya’yı ziyaret eden kuyruklu yıldızdan aldı.';

export default {
  mount(container, props) {
    const cfg = { ...DEFAULTS, ...(props.config || {}) };
    const doc = container.ownerDocument;
    const win = doc.defaultView || globalThis;
    const tokens = readTokens(container);
    const products = Array.isArray(props.products) && props.products.length ? props.products : [{ id: 'urun', color: '#E8B56A', image: '' }];
    const hud = props.hud || null;
    let destroyed = false;
    let started = false;

    // Çok soluk büyük "YILDIZ ARENA" yazısı + yumuşak ışıklar (DOM; tuvalin altında, kare başına maliyeti yok)
    const backdrop = doc.createElement('div');
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.textContent = 'YILDIZ ARENA';
    backdrop.style.cssText = [
      'position:absolute', 'inset:0', 'display:grid', 'place-items:center', 'pointer-events:none', 'user-select:none',
      'white-space:nowrap', 'overflow:hidden', `font:800 calc(var(--u, 1vmin) * 15)/1 ${tokens.font}`, 'letter-spacing:.14em',
      'color:rgba(255,255,255,.028)',
      `background:radial-gradient(55% 45% at 18% 88%, ${tokens.acc1}1f, transparent 70%), radial-gradient(50% 45% at 86% 16%, ${tokens.acc2}26, transparent 70%)`,
    ].join(';');
    container.appendChild(backdrop);

    const fit = { width: 0, height: 0, left: 0, top: 0, scale: 0 };
    /** @type {ReturnType<typeof createRenderer> | null} */
    let renderer = null;
    /** @type {ReturnType<typeof createSession> | null} */
    let session = null;
    const stage = createCanvasStage(container, {
      perfMode: !!props.perfMode,
      onResize(st) {
        fitContain(container.clientWidth, container.clientHeight, st.width, st.height, fit);
        if (renderer) {
          renderer.resize();
          if (!session || !session.running) drawStill();
        }
      },
    });
    const U = stage.height;
    const W = stage.width / stage.height;
    fitContain(container.clientWidth, container.clientHeight, stage.width, stage.height, fit);
    const cssX = (vx) => fit.left + vx * fit.scale;
    const cssY = (vy) => fit.top + vy * fit.scale;

    const art = createArt(doc, {
      productColors: products.map((p) => p.color),
      tokens,
      productRadius: cfg.productRadius,
      cloudRadius: cfg.cloudRadius,
      cometRadius: cfg.cometRadius,
      U,
    });
    renderer = createRenderer(stage, {
      art,
      productColors: products.map((p) => p.color),
      tokens,
      cfg,
      bladeColor: props.player?.mascot?.color || tokens.acc1,
      perfMode: !!props.perfMode,
      seed: props.seed,
    });
    const audio = createAudio({ muted: !!props.muted });
    let audioUnlocked = false;
    let renderMs = 0;
    const fps = createFpsMonitor({
      onDegrade() {
        renderer?.degrade();
        if (!props.perfMode) stage.setPerfMode(true);
      },
    });

    // Ortak HUD (spec 02 §7): üst orta süre halkası, sağ üst skor + seri chip'i, halkanın altında Yıldız Yağmuru bandı
    const box = hud ? hud.scoreBox({ unit: 'puan' }) : null;
    const ring = hud ? hud.timerRing({ totalMs: cfg.durationMs, lowMs: cfg.lowTimeSec * 1000 }) : null;
    const banner = hud ? hud.banner() : null;
    let shownScore = -1;
    let shownStreak = -1;
    let shownMult = 1;
    let shownRem = -1;

    const pointerTypes = new Map();
    const lastCuts = [];

    session = createSession({
      config: cfg,
      seed: props.seed,
      productCount: products.length,
      W,
      onFinish(result) {
        if (destroyed) return;
        // Son kare bantsız: platformun kayıt katmanı bandın yazısıyla üst üste binmesin
        renderer?.finish();
        try { renderer?.draw(session.sim, 1, win.performance?.now?.() ?? 0, pointer); } catch { /* son kare isteğe bağlı */ }
        props.onFinish?.(result);
      },
      onStep(dt) {
        renderer?.update(dt, session.sim);
      },
      onFrame(alpha, nowMs) {
        const t0 = win.performance?.now?.() ?? 0;
        fps.frame(nowMs);
        session.sim.drainEvents(onEvent);
        renderer.draw(session.sim, alpha, nowMs, pointer);
        updateHud();
        renderMs = renderMs * 0.95 + ((win.performance?.now?.() ?? 0) - t0) * 0.05;
      },
      onError(error) {
        console.error('[lezzet-kesici]', error);
      },
    });

    function updateHud() {
      const sim = session.sim;
      const score = sim.score;
      if (score !== shownScore) {
        shownScore = score;
        box?.set(score);
        props.onScore?.(score);
      }
      const streak = sim.streak;
      if (streak !== shownStreak) {
        const mult = sim.multiplier;
        box?.sub(`×${mult} · SERİ ${streak}`, { glow: mult > shownMult });
        shownStreak = streak;
        shownMult = mult;
      }
      const rem = sim.remainingMs;
      if (Math.abs(rem - shownRem) >= 100 || (rem === 0 && shownRem !== 0)) {
        shownRem = rem;
        ring?.set(rem);
      }
      if (sim.starRain) banner?.progress(sim.starRainLeft);
    }

    function float(e, text, kind) {
      if (!hud) return;
      hud.float(cssX(e.x * U), cssY(e.y * U) - fit.scale * 0.06 * U, text, { kind });
    }

    function onEvent(e) {
      renderer.onEvent(e);
      switch (e.type) {
        case 'slice':
          audio.play('slice');
          float(e, `+${e.v}`, e.rain ? 'perfect' : 'score');
          rememberCut(e.ptr, 'product');
          break;
        case 'mult':
          audio.play('perfect', { step: e.n * 2 });
          break;
        case 'combo':
          audio.play('ding', { step: Math.min(12, e.n) });
          float(e, `KOMBO ×${e.n}! +${e.v}`, 'combo');
          break;
        case 'cloud':
          audio.play('miss');
          ring?.pulse();
          rememberCut(e.ptr, 'cloud');
          break;
        case 'comet':
          audio.play('ding', { step: 9 });
          float(e, `+${e.v}`, 'perfect');
          rememberCut(e.ptr, 'comet');
          break;
        case 'rainStart':
          audio.play('buff');
          banner?.show('YILDIZ YAĞMURU ×2', { note: HALLEY_NOTE });
          break;
        case 'rainEnd':
          banner?.hide();
          break;
        case 'tick':
          audio.play('tick');
          ring?.pulse();
          break;
        case 'timeUp':
          audio.play('gameOver');
          ring?.set(0);
          break;
        default:
          break;
      }
    }

    let cutSeq = 0;
    function rememberCut(ptr, kind) {
      lastCuts.push({ seq: ++cutSeq, ptr, type: pointerTypes.get(ptr) || '', kind });
      if (lastCuts.length > 24) lastCuts.shift();
    }

    function unlockAudio() {
      if (audioUnlocked) return;
      audioUnlocked = true;
      audio.resume().catch?.(() => {});
    }

    // Dokunma (spec 02 §4): parmak başına iz (en fazla 3), birleştirilmiş olaylar, sağ tık / seçim / uzun basma engelli
    const pointer = createPointerTracker(container, {
      mapPoint: stage.toVirtual,
      maxPointers: cfg.maxPointers,
      trailMs: cfg.trailMs,
      maxTrail: 64,
      onDown(i) {
        props.reportInput?.(true);
        unlockAudio();
        pointerTypes.set(i.pointerId, i.pointerType);
        if (pointerTypes.size > 32) pointerTypes.delete(pointerTypes.keys().next().value);
        session.input(INPUT_DOWN, i.pointerId, i.x / U, i.y / U, i.t);
      },
      onMove(i) {
        props.reportInput?.(true);
        session.input(INPUT_MOVE, i.pointerId, i.x / U, i.y / U, i.t);
      },
      onUp(i) {
        session.input(INPUT_UP, i.pointerId, i.x / U, i.y / U, i.t);
      },
    });
    const blockSelect = (e) => e.preventDefault();
    container.addEventListener('selectstart', blockSelect);

    /** Döngü dışında tek kare (geri sayımda bulanık sahne, duraklamada yeniden boyutlanma, görseller gelince). */
    function drawStill() {
      if (destroyed || !renderer) return;
      renderer.draw(session ? session.sim : null, 0, win.performance?.now?.() ?? 0, null);
    }

    Promise.all(products.map((p) => loadProductArt(p, props.loadProductImage).catch(() => null))).then((imgs) => {
      if (destroyed) return;
      art.setImages(imgs);
      if (!session.running) drawStill();
    });

    box?.set(0);
    box?.sub('×1 · SERİ 0');
    ring?.set(cfg.durationMs);
    drawStill();

    // Uçtan uca testler ve saha hata ayıklaması için salt okunur durum (ArenaBoot.debug varsa)
    const dbgRoot = win.ArenaBoot?.debug;
    const dbg = {
      state() {
        const sim = session.sim;
        const rect = stage.canvas.getBoundingClientRect();
        const k = rect.width / stage.width;
        const objects = [];
        sim.forEachObject((o) => {
          objects.push({ kind: o.kind === PRODUCT ? 'product' : o.kind === CLOUD ? 'cloud' : 'comet', id: o.id, x: rect.left + o.x * U * k, y: rect.top + o.y * U * k, vx: o.vx * U * k, vy: o.vy * U * k, r: o.hr * U * k, rain: o.rain });
        });
        return {
          state: session.state, running: session.running, paused: session.paused, timeUp: sim.timeUp, score: sim.score, simTime: sim.simTime,
          remainingMs: sim.remainingMs, streak: sim.streak, multiplier: sim.multiplier, starRain: sim.starRain,
          stats: sim.stats, maxPointers: sim.maxPointersSeen, objects, lastCuts: lastCuts.slice(), gravity: cfg.gravity * U * k,
          fps: Math.round(fps.fps), sampleFps: Math.round(fps.sampleFps), degraded: fps.degraded, renderMs: Math.round(renderMs * 100) / 100,
          dpr: stage.dpr, particles: renderer.activeParticles,
        };
      },
    };
    if (dbgRoot) dbgRoot.kesici = dbg;

    return {
      start() {
        if (destroyed || started) return;
        started = true;
        shownRem = -1;
        session.start();
      },
      end(reason) {
        if (destroyed) return;
        session.end(reason);
      },
      pause() {
        if (destroyed) return;
        session.pause();
      },
      resume() {
        if (destroyed) return;
        session.resume();
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        session.destroy();
        pointer.destroy();
        container.removeEventListener('selectstart', blockSelect);
        audio.destroy();
        renderer.destroy();
        art.destroy();
        box?.destroy();
        ring?.destroy();
        banner?.destroy();
        stage.destroy();
        backdrop.remove();
        pointerTypes.clear();
        lastCuts.length = 0;
        if (dbgRoot && dbgRoot.kesici === dbg) delete dbgRoot.kesici;
        renderer = null;
      },
    };
  },
};
