/**
 * Yıldız Koşusu — lobi önizlemesi (attract, spec 03 §11; sözleşme K-52). Gerçek simülasyon + sahne; bot önündeki 30 m'yi
 * okuyup en güvenli şeride geçer, gerektiğinde zıplar / kayar. Koşu ~75 sn'de bir (ya da olası bir çarpışmadan sonra)
 * yeni tohumla baştan başlar. Sessiz, parıltı katmanı (bloom karşılığı) kapalı, en fazla 30 FPS, düşük DPR (1), HUD ve
 * ağ isteği yok. `destroy()` WebGL bağlamını tamamen bırakır (lobide birden çok WebGL önizlemesi olabilir). Bağlam
 * kaybolursa önizleme kendini sessizce kapatır; statik görsel kalır (K-58).
 */
import { createThreeStage } from '../../engine/three-stage.js';
import { createLoop } from '../../engine/loop.js';
import { createRng } from '../../engine/rng.js';
import { DEFAULTS } from './defaults.js';
import { createSim, RUNNING, CRASHED } from './sim.js';
import { createBot } from './bot.js';
import { createRunScene } from './scene.js';
import { readTokens } from './palette.js';

/** Çarpışma / tamamlanma sonrası yeni koşuya geçiş (sn, oyun saati). */
const RESTART_AFTER_SEC = 1.6;
/** İlk karede yol boş görünmesin: koşu biraz ilerletilmiş başlar (görüntüsüz). */
const WARM_SEC = 6;

/**
 * Önizleme bileşeni. `deps.createStage` yalnız testler içindir.
 * @param {HTMLElement} container
 * @param {import('../contract.js').ArenaAttractProps} props
 * @param {{ createStage?: typeof createThreeStage }} [deps]
 */
export function createAttract(container, props, deps = {}) {
  const cfg = { ...DEFAULTS, ...(props.config || {}) };
  const doc = container.ownerDocument;
  const win = doc.defaultView || globalThis;
  const cw = container.clientWidth || 580;
  const ch = container.clientHeight || 200;
  const aspect = Math.min(4, Math.max(1, cw / Math.max(1, ch)));
  const tokens = readTokens(container);
  const root = createRng(props.seed >>> 0);
  const bot = createBot(cfg, { lookahead: cfg.attractLookahead, greed: 1 });
  let destroyed = false;
  let started = false;
  let paused = false;
  /** @type {any} */
  let stage = null;
  /** @type {ReturnType<typeof createRunScene> | null} */
  let scene = null;
  let run = 0;
  let sim = newSim();
  let endAt = NaN;
  let frames = 0;
  let lastNow = NaN;
  let crashes = 0;
  let maxMeters = 0;

  function newSim() {
    const s = createSim(cfg, root.fork(`kosu:${run}`).seed);
    // Isınma: ilk saniyeler görüntüsüz ilerletilir (önizleme hemen hareketli ve dolu başlasın)
    for (let i = 0; i < WARM_SEC * 120; i++) {
      const c = bot.think(s);
      if (c) s.command(c);
      s.step(1 / 120);
    }
    s.drainEvents(() => {});
    return s;
  }

  function onEvent(e) {
    scene?.onEvent(e, sim);
  }

  const loop = createLoop({
    maxFps: props.maxFps > 0 ? props.maxFps : 30,
    update(dt) {
      if (!scene) return;
      if (sim.phase === RUNNING) {
        const c = bot.think(sim);
        if (c) sim.command(c);
      }
      sim.step(dt);
      sim.drainEvents(onEvent);
      if (sim.phase !== RUNNING && !Number.isFinite(endAt)) {
        endAt = sim.t + RESTART_AFTER_SEC;
        if (sim.phase === CRASHED) crashes++;
      }
      if (sim.meters > maxMeters) maxMeters = sim.meters;
      if (sim.t >= cfg.attractRestartSec || (Number.isFinite(endAt) && sim.t >= endAt)) {
        run++;
        sim = newSim();
        endAt = NaN;
        scene.reset();
      }
    },
    render(alpha, nowMs) {
      if (!scene) return;
      frames++;
      const dt = Number.isFinite(lastNow) ? (nowMs - lastNow) / 1000 : 0;
      lastNow = nowMs;
      scene.render(alpha, sim, dt);
    },
    onError(error) {
      console.warn('[yildiz-kosusu] önizleme durdu', error);
    },
  });

  const createStage = typeof deps.createStage === 'function' ? deps.createStage : createThreeStage;
  createStage(container, {
    aspect,
    maxDpr: 1,
    perfMode: false,
    antialias: true,
    onContextLost() {
      api.destroy();
    },
    onResize(st) {
      scene?.resize(st.height);
    },
  }).then((st) => {
    if (destroyed) {
      st.destroy();
      return;
    }
    stage = st;
    scene = createRunScene(st.THREE, { renderer: st.renderer, aspect: st.aspect, cfg, tokens, doc, products: props.products, mascotColor: props.mascot?.color, attract: true, rng: root.fork('efekt') });
    scene.resize(st.height);
    scene.setGlow(false);
    scene.render(1, sim, 0);
    const mascot = props.mascot;
    if (mascot && typeof props.loadMascotImage === 'function') {
      Promise.resolve()
        .then(() => props.loadMascotImage(mascot, { size: 128, orb: false }))
        .then((img) => {
          if (!destroyed && scene) scene.setMascotImage(img);
        })
        .catch(() => { /* maskot isteğe bağlı */ });
    }
    if (typeof props.loadProductImage === 'function' && Array.isArray(props.products)) {
      Promise.all(props.products.slice(0, 4).map((p) => Promise.resolve().then(() => props.loadProductImage(p)).catch(() => null)))
        .then((imgs) => {
          if (!destroyed && scene) scene.setProductImages(imgs);
        });
    }
    if (started && !paused) loop.start();
  }).catch((error) => {
    if (destroyed) return;
    console.warn('[yildiz-kosusu] önizleme başlatılamadı (statik görsel kalır)', error);
    api.destroy();
  });

  // Salt okunur hata ayıklama kancası (lobi e2e: önizleme çiziyor mu, lobiden çıkınca kapandı mı)
  const dbgRoot = win.ArenaBoot?.debug;
  const dbg = {
    state() {
      return { frames, run, crashes, gameTime: sim.t, meters: sim.meters, maxMeters, stars: sim.stars, lane: sim.player.lane, running: loop.running && !loop.paused, scene: scene ? scene.stats() : null, dpr: stage ? stage.dpr : 0 };
    },
  };
  if (dbgRoot) dbgRoot.kosuOnizleme = dbg;

  const api = {
    start() {
      if (destroyed) return;
      started = true;
      if (scene && !paused) loop.start();
    },
    pause() {
      paused = true;
      loop.pause();
    },
    resume() {
      paused = false;
      lastNow = NaN;
      if (scene && started && !destroyed) {
        if (!loop.running) loop.start();
        else loop.resume();
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      loop.destroy();
      if (scene) {
        try {
          scene.dispose();
        } catch (error) {
          console.warn('[yildiz-kosusu] önizleme sahnesi bırakılamadı', error);
        }
      }
      scene = null;
      if (stage) stage.destroy();
      stage = null;
      if (dbgRoot && dbgRoot.kosuOnizleme === dbg) delete dbgRoot.kosuOnizleme;
    },
  };
  return api;
}

export default {
  mount(container, props) {
    return createAttract(container, props);
  },
};
