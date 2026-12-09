/**
 * Gofret Kulesi — lobi önizlemesi (attract, spec 04 §6; sözleşme K-52). Gerçek kule çekirdeği ve sahnesi; bot dizer
 * (%70 mükemmel, %30 küçük hata), 25–35 kat sonra bilerek ıskalar, kısa oyun sonu anından sonra kuleyi sıfırlayıp yeniden
 * başlar. Sessiz, en fazla 30 FPS, düşük DPR (1), HUD ve ağ isteği yok. `destroy()` WebGL bağlamını tamamen bırakır
 * (lobide iki WebGL önizlemesi olabilir). Bağlam kaybolursa önizleme kendini sessizce kapatır; statik görsel kalır (K-58).
 */
import { createThreeStage } from '../../engine/three-stage.js';
import { createLoop } from '../../engine/loop.js';
import { createRng } from '../../engine/rng.js';
import { DEFAULTS } from './defaults.js';
import { createStack } from './stack.js';
import { createKuleBot } from './bot.js';
import { createTowerScene } from './scene.js';
import { derivePalette, readTokens } from './palette.js';

/** Önizleme oyun sonu: düşüş + kısa uzaklaşma (1,6 sn) + bekleme, sonra yeni kule. */
const RESTART_AFTER_SEC = 2.8;
/** İlk karede kule boş görünmesin: birkaç kat önceden dizilir (animasyonsuz). */
const WARM_FLOORS = 4;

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
  const palette = derivePalette(props.products, tokens);
  const root = createRng(props.seed >>> 0);
  let destroyed = false;
  let started = false;
  let paused = false;
  /** @type {any} */
  let stage = null;
  /** @type {ReturnType<typeof createTowerScene> | null} */
  let scene = null;
  /** @type {ReturnType<typeof createStack>} */
  let stack = createStack(cfg);
  /** @type {ReturnType<typeof createKuleBot>} */
  let bot = createKuleBot(root.fork('bot:0'), cfg);
  /** @type {null | { t: number, intent: string }} */
  let plan = null;
  let cycle = 0;
  let overAt = NaN;
  /** Oyun saati = döngü saati + taban (ısınma ve döngü yeniden başlangıçları için). */
  let base = 0;
  let frames = 0;
  let maxFloors = 0;

  const loop = createLoop({
    maxFps: props.maxFps > 0 ? props.maxFps : 30,
    update(dt, simTime) {
      if (!scene) return;
      const t = simTime + base;
      step(t);
      scene.update(dt, t);
    },
    render(alpha) {
      if (!scene) return;
      frames++;
      scene.render(loop.simTime + alpha * loop.step + base, stack);
    },
    onError(error) {
      console.warn('[gofret-kulesi] önizleme durdu', error);
    },
  });

  /** Bot zamanı gelen dokunuşu tam planlanan anda yapar (kare hızından bağımsız). */
  function step(t) {
    if (stack.over) {
      if (t - overAt >= RESTART_AFTER_SEC) newCycle(t);
      return;
    }
    if (!plan && stack.active) plan = bot.plan(stack);
    if (!plan || t < plan.t) return;
    const r = stack.tap(plan.t);
    plan = null;
    if (r.kind === 'miss') {
      scene.miss(r);
      scene.startGameOver(r.t);
      overAt = r.t;
    } else if (r.kind !== 'ignored') {
      scene.place(r);
      if (r.floors > maxFloors) maxFloors = r.floors;
      if (r.milestone) scene.confetti();
    }
  }

  function newCycle(t) {
    cycle++;
    stack = createStack(cfg);
    bot = createKuleBot(root.fork(`bot:${cycle}`), cfg);
    plan = null;
    overAt = NaN;
    scene.reset();
    scene.addBase();
    stack.begin(t + 0.35);
    scene.syncMoving(stack);
  }

  /** Isınma: birkaç kat animasyonsuz dizilir, kamera ve gökyüzü oraya oturur. */
  function warmUp() {
    scene.addBase();
    stack.begin(0);
    let t = 0;
    while (stack.floors < WARM_FLOORS && !stack.over) {
      const p = bot.plan(stack);
      t = p.t;
      const r = stack.tap(t);
      if (r.kind === 'perfect' || r.kind === 'cut') scene.place(r);
      else break;
    }
    for (let i = 0; i < 240; i++) scene.update(1 / 120, t + 0.15);
    base = stack.bornAt;
    scene.syncMoving(stack);
  }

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
    scene = createTowerScene(st.THREE, { renderer: st.renderer, aspect: st.aspect, cfg, palette, tokens, doc, attract: true, viewHalfHeight: 1.3, topFrac: 0.5, rng: root.fork('efekt') });
    scene.resize(st.height);
    warmUp();
    scene.render(base, stack);
    if (started && !paused) loop.start();
  }).catch((error) => {
    if (destroyed) return;
    console.warn('[gofret-kulesi] önizleme başlatılamadı (statik görsel kalır)', error);
    api.destroy();
  });

  // Salt okunur hata ayıklama kancası (lobi e2e: önizleme çiziyor mu, lobiden çıkınca kapandı mı)
  const dbgRoot = win.ArenaBoot?.debug;
  const dbg = {
    state() {
      return { frames, cycle, floors: stack.floors, maxFloors, missAt: bot.missAt, over: stack.over, running: loop.running && !loop.paused, scene: scene ? scene.stats() : null, dpr: stage ? stage.dpr : 0 };
    },
  };
  if (dbgRoot) dbgRoot.kuleOnizleme = dbg;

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
          console.warn('[gofret-kulesi] önizleme sahnesi bırakılamadı', error);
        }
      }
      scene = null;
      if (stage) stage.destroy();
      stage = null;
      if (dbgRoot && dbgRoot.kuleOnizleme === dbg) delete dbgRoot.kuleOnizleme;
    },
  };
  return api;
}

export default {
  mount(container, props) {
    return createAttract(container, props);
  },
};
