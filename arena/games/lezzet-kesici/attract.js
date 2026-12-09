/**
 * Lezzet Kesici — lobi önizlemesi (attract, spec 02 §8; sözleşme K-52). Sessiz, düşük yoğunluk, en fazla 30 FPS; bulut ve
 * kuyruklu yıldız yok. Gerçek oyunun simülasyonu ve çizicisi kullanılır; hayalet bıçak (bot) ürünlerin gelecekteki
 * konumunu hesaplayıp onları keser. HUD ve ağ isteği yok; `destroy()` tüm kaynakları bırakır.
 */
import { createLoop, createCanvasStage, createRng } from '../../engine/index.js';
import { DEFAULTS } from './defaults.js';
import { createSim } from './sim.js';
import { createBot } from './bot.js';
import { createArt, loadProductArt, readTokens } from './art.js';
import { createRenderer } from './render.js';

/** Kart görsel alanı için düşük yoğunluk ve daha büyük ürünler (kart küçük). */
const ATTRACT = {
  wave1Until: 1e9,
  wave1Every: 1.05,
  wave1Min: 1,
  wave1Max: 2,
  wave1Cloud: 0,
  firstWaveSec: 0.05,
  productRadius: 0.17,
  apexMin: 0.22,
  apexMax: 0.48,
};
const WARMUP_SEC = 1.3;

export default {
  mount(container, props) {
    const doc = container.ownerDocument;
    const cw = container.clientWidth || 580;
    const ch = container.clientHeight || 200;
    const aspect = Math.min(4, Math.max(1, cw / Math.max(1, ch)));
    const VH = 1080;
    const VW = Math.round(VH * aspect);
    const cfg = { ...DEFAULTS, ...(props.config || {}), ...ATTRACT };
    const products = Array.isArray(props.products) && props.products.length ? props.products : [{ id: 'urun', color: '#E8B56A', image: '' }];
    const tokens = readTokens(container);
    let destroyed = false;
    let simNowMs = 0;

    /** @type {ReturnType<typeof createRenderer> | null} */
    let renderer = null;
    const stage = createCanvasStage(container, {
      width: VW,
      height: VH,
      perfMode: false,
      onResize() {
        if (renderer) renderer.resize();
      },
    });
    const root = createRng(props.seed >>> 0);
    const sim = createSim(cfg, { seed: root.seed, productCount: products.length, W: aspect, endless: true, clouds: false, comets: false });
    const bot = createBot(sim, { rng: root.fork('bot'), W: aspect, U: VH, gravity: cfg.gravity, trailMs: cfg.trailMs });
    const art = createArt(doc, {
      productColors: products.map((p) => p.color),
      tokens,
      productRadius: cfg.productRadius,
      cloudRadius: cfg.cloudRadius,
      cometRadius: cfg.cometRadius,
      U: VH,
    });
    renderer = createRenderer(stage, {
      art,
      productColors: products.map((p) => p.color),
      tokens,
      cfg,
      bladeColor: tokens.acc1,
      perfMode: false,
      attract: true,
      seed: root.seed,
    });

    const onEvent = (e) => renderer?.onEvent(e);
    function advance(dt) {
      bot.update(dt, sim.simTime + dt);
      renderer.update(dt, sim);
      sim.step(dt);
    }
    const loop = createLoop({
      maxFps: props.maxFps || 30,
      update(dt) {
        advance(dt);
      },
      render(alpha) {
        simNowMs = (sim.simTime + alpha * loop.step) * 1000;
        sim.drainEvents(onEvent);
        renderer.draw(sim, alpha, simNowMs, bot);
      },
      onError(error) {
        console.warn('[lezzet-kesici] önizleme durdu', error);
      },
    });

    // Isınma: ilk karede ekranda uçan ürünler olsun
    for (let t = 0; t < WARMUP_SEC; t += 1 / 120) advance(1 / 120);
    sim.drainEvents(onEvent);
    renderer.draw(sim, 0, sim.simTime * 1000, bot);

    Promise.all(products.map((p) => loadProductArt(p, props.loadProductImage).catch(() => null))).then((imgs) => {
      if (destroyed) return;
      art.setImages(imgs);
      if (!loop.running || loop.paused) renderer.draw(sim, 0, sim.simTime * 1000, bot);
    });

    return {
      start() {
        if (!destroyed) loop.start();
      },
      pause() {
        loop.pause();
      },
      resume() {
        loop.resume();
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        loop.destroy();
        renderer.destroy();
        art.destroy();
        sim.destroy();
        stage.destroy();
        renderer = null;
        container.innerHTML = '';
      },
    };
  },
};
