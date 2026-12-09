/**
 * Yıldız Koşusu — oyun bileşeni (ArenaGameComponent, `arena/games/contract.js`). Three sahnesi, girdi bağdaştırıcısı,
 * ortak HUD ve ses burada; kurallar DOM'suz `sim.js` + `session.js`'te.
 *
 * Platform: `mount` → (3-2-1, sahne bulanık) → `start()`; "Çık" diyaloğu → `pause()` / `resume()` / `end('exit')`;
 * 20 sn girişsiz → `end('inactive')`; WebGL bağlamı kaybı → `props.onAbort('webgl')` (K-58); ekrandan çıkınca `destroy()`.
 * HUD (spec 03 §10): sağ üstte skor + "⭐ 37 · 412 m"; üst ortada etkin güç chip'leri (ikon + dairesel kalan süre);
 * ortada güç adı (0,8 sn), "ÇARPTIN!", "YILDIZ YOLU TAMAMLANDI!". Sol üstteki "Çık" + chip platformun.
 */
import { createThreeStage, loadThree } from '../../engine/three-stage.js';
import { createAudio } from '../../engine/audio.js';
import { createFpsMonitor } from '../../engine/fps.js';
import { createRng } from '../../engine/rng.js';
import { memorySnapshot } from '../../engine/three-kit.js';
import { DEFAULTS } from './defaults.js';
import { createSession } from './session.js';
import { createRunScene } from './scene.js';
import { createInput } from './input.js';
import { readTokens, scenePalette } from './palette.js';
import { MAGNET, SHIELD, TURBO, DOUBLE, POWER_IDS, TYPE_NAMES, OBSTACLE, MOVER, POWER_Y, moverX, levelAt } from './world.js';
import {
  RUNNING, CRASHED, COMPLETE, ST_SLIDE, ST_JUMP, ST_FALL,
  EV_STAR, EV_POWER, EV_SMASH, EV_SHIELD, EV_CRASH, EV_COMPLETE, EV_JUMP, EV_POWER_END, EV_LANE, EV_SLIDE,
} from './sim.js';

// INTRO `def.load()` ile bu modülü önceden yükler: three (~2 MB) geri sayımdan önce ısınır (spec 01 §12, K-79)
loadThree().catch(() => {});

/** Kullanıcıya görünen metinler (tr-TR büyük harfleriyle yazıldı). */
export const TEXT = Object.freeze({
  powers: Object.freeze(['MIKNATIS!', 'KATMAN KALKANI!', 'TURBO!', 'ÇİFT PUAN!']),
  chips: Object.freeze(['Mıknatıs', 'Kalkan', 'Turbo', 'Çift Puan']),
  crash: 'ÇARPTIN!',
  complete: 'YILDIZ YOLU TAMAMLANDI!',
});
/** Güç chip'i ikonları (kioskun `icon()` adları). */
export const POWER_ICONS = Object.freeze(['sparkle', 'shield', 'arrowRight', 'star']);
const NUM = new Intl.NumberFormat('tr-TR');
/** Skorun altındaki satır (spec 03 §10). */
export const subLine = (stars, meters) => `⭐ ${NUM.format(stars)} · ${NUM.format(meters)} m`;

const KINDS = ['accent', 'accent', 'gold', 'gold'];

/**
 * Bileşeni kurar. `deps` yalnız testler içindir (sahte WebGL sahnesi, elle kurulmuş yol): `{ createStage, onScene, world }`.
 * @param {HTMLElement} container
 * @param {import('../contract.js').ArenaGameProps} props
 * @param {{ createStage?: typeof createThreeStage, onScene?: (scene: any) => void, world?: { opening?: any[], patterns?: any[] } }} [deps]
 */
export function createGame(container, props, deps = {}) {
  const cfg = { ...DEFAULTS, ...(props.config || {}) };
  const doc = container.ownerDocument;
  const win = doc.defaultView || globalThis;
  const clock = win.performance || globalThis.performance;
  const tokens = readTokens(container);
  const pal = scenePalette(tokens, props.products, props.player?.mascot?.color);
  const hud = props.hud || null;
  const perfMode = !!props.perfMode;
  const rng = createRng(props.seed);
  let destroyed = false;
  let started = false;
  let aborted = false;
  let wallStart = 0;
  /** @type {any} */
  let stage = null;
  /** @type {ReturnType<typeof createRunScene> | null} */
  let scene = null;

  // ---------- Ortak HUD (spec 03 §10) ----------
  const scoreBox = hud && typeof hud.scoreBox === 'function' ? hud.scoreBox({ unit: 'puan' }) : null;
  scoreBox?.set(0);
  scoreBox?.sub(subLine(0, 0));
  const chips = hud && typeof hud.powerChips === 'function' ? hud.powerChips() : null;
  const shout = hud && typeof hud.shout === 'function' ? hud.shout() : null;
  let shownScore = 0;
  let shownStars = -1;
  let shownMeters = -1;
  let chipAt = 0;
  const chipOn = [false, false, false, false];

  // ---------- Tam ekran renk dalgası (güç alınca, spec 03 §5) ----------
  const wave = doc.createElement('div');
  wave.setAttribute('aria-hidden', 'true');
  wave.style.cssText = 'position:absolute;inset:0;z-index:2;pointer-events:none;opacity:0';
  container.appendChild(wave);
  let waveAnim = null;
  function colorWave(color) {
    wave.style.background = `radial-gradient(circle at 50% 62%, ${color}00 0%, ${color}66 38%, ${color}00 72%)`;
    if (waveAnim) waveAnim.cancel();
    waveAnim = null;
    if (typeof wave.animate !== 'function') return;
    waveAnim = wave.animate([
      { opacity: 0, transform: 'scale(.6)' },
      { opacity: 1, transform: 'scale(1)', offset: 0.35 },
      { opacity: 0, transform: 'scale(1.35)' },
    ], { duration: 600, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }

  // ---------- 180 sn kutlaması: iki satır (tek satırda 13 vmin yazı 1920 px'i taşar; PT-10), HUD duyurusuyla aynı dil ----------
  let celebrateEl = null;
  let celebration = '';
  function celebrate(sub) {
    if (celebrateEl) return;
    celebration = `${TEXT.complete} ${sub}`;
    celebrateEl = doc.createElement('div');
    celebrateEl.setAttribute('role', 'status');
    celebrateEl.style.cssText = 'position:absolute;left:50%;top:38%;transform:translate(-50%,-50%);z-index:3;display:grid;justify-items:center;gap:1.2vmin;text-align:center;pointer-events:none;white-space:nowrap';
    const words = TEXT.complete.split(' ');
    const lines = [words.slice(0, -1).join(' '), words[words.length - 1]];
    for (const line of lines) {
      const b = doc.createElement('b');
      b.textContent = line;
      b.style.cssText = 'font:800 calc(var(--u, 1vmin) * 12)/1 var(--font-display, system-ui, sans-serif);letter-spacing:-.02em;color:var(--arena-gold, #FDB022);-webkit-text-stroke:.45vmin rgba(10, 12, 30, .8);paint-order:stroke fill;text-shadow:0 .8vmin 3.4vmin rgba(0, 0, 0, .55)';
      celebrateEl.appendChild(b);
    }
    const small = doc.createElement('small');
    small.textContent = sub;
    small.style.cssText = 'margin-top:.8vmin;font:700 var(--fs-h3, 3vmin)/1.1 var(--font-display, system-ui, sans-serif);color:#fff;-webkit-text-stroke:.25vmin rgba(10, 12, 30, .8);paint-order:stroke fill';
    celebrateEl.appendChild(small);
    container.appendChild(celebrateEl);
    if (typeof celebrateEl.animate === 'function') {
      celebrateEl.animate([
        { opacity: 0, transform: 'translate(-50%, -50%) scale(.55)' },
        { opacity: 1, transform: 'translate(-50%, -50%) scale(1.08)', offset: 0.6 },
        { opacity: 1, transform: 'translate(-50%, -50%) scale(1)' },
      ], { duration: 600, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'forwards' });
    }
  }

  const audio = createAudio({ muted: !!props.muted });
  let audioUnlocked = false;
  let chain = 0;
  let lastStarT = -9;
  let gameOverAt = NaN;

  // ---------- Performans ölçümü ----------
  let stepAcc = 0;
  let frameMs = 0;
  let lastNow = NaN;
  let glowOn = false;
  const fps = createFpsMonitor({
    sampleSec: 3,
    onSample(avg) {
      // Bloom karşılığı "parıltı katmanı" (K-86): performans modu kapalıyken ve ilk 3 sn ≥ 55 FPS
      glowOn = !perfMode && avg >= 55;
      scene?.setGlow(glowOn);
    },
    onDegrade() {
      scene?.degrade();
      if (!perfMode) stage?.setPerfMode(true);
    },
  });

  const session = createSession({
    config: cfg,
    seed: rng.seed,
    world: deps.world,
    onFinish(result) {
      if (destroyed || aborted) return;
      props.onFinish?.(result);
    },
    onStep(dt, sim) {
      if (!scene) return;
      const a = clock.now();
      sim.drainEvents(react);
      if (sim.t >= gameOverAt) {
        gameOverAt = NaN;
        audio.play('gameOver');
      }
      stepAcc += clock.now() - a;
    },
    onFrame(alpha, nowMs, sim) {
      if (!scene) return;
      const a = clock.now();
      fps.frame(nowMs);
      const dt = Number.isFinite(lastNow) ? (nowMs - lastNow) / 1000 : 0;
      lastNow = nowMs;
      scene.render(alpha, sim, dt);
      updateHud(sim, nowMs);
      frameMs = frameMs * 0.9 + (stepAcc + clock.now() - a) * 0.1;
      stepAcc = 0;
    },
    onError(error) {
      console.error('[yildiz-kosusu]', error);
    },
  });
  const sim = session.sim;

  function abort(reason) {
    if (destroyed || aborted) return;
    aborted = true;
    session.end('exit');
    props.onAbort?.(reason);
  }

  /** Döngü dışında tek kare (geri sayımda bulanık sahne, yeniden boyutlanma). */
  function drawStill() {
    if (!scene || destroyed || aborted) return;
    try {
      scene.render(1, sim, 0);
    } catch (error) {
      console.warn('[yildiz-kosusu] kare çizilemedi', error);
    }
  }

  function blurFocus() {
    // "Çık" düğmesi odakta kalırsa Boşluk diyaloğu yeniden açardı (Boşluk = zıpla)
    const el = doc.activeElement;
    const root = container.parentNode;
    if (el && el !== doc.body && typeof el.blur === 'function' && root && typeof root.contains === 'function' && root.contains(el)) el.blur();
  }

  function begin() {
    session.start(wallStart);
    blurFocus();
  }

  // ---------- HUD ----------
  const pt = { x: 0, y: 0 };
  function floatAt(lane, y, trackZ, text, kind) {
    if (!hud || typeof hud.float !== 'function' || !scene) return;
    scene.project(lane, y, trackZ, sim.dist, pt);
    hud.float(pt.x, pt.y - 20, text, { kind });
  }

  function updateHud(s, nowMs) {
    if (s.score !== shownScore) {
      shownScore = s.score;
      scoreBox?.set(shownScore);
      props.onScore?.(shownScore);
    }
    if (s.stars !== shownStars || s.meters - shownMeters >= 5 || (s.phase !== RUNNING && s.meters !== shownMeters)) {
      const glowSub = s.stars !== shownStars && shownStars >= 0 && s.stars % 10 === 0;
      shownStars = s.stars;
      shownMeters = s.meters;
      scoreBox?.sub(subLine(shownStars, shownMeters), { glow: glowSub });
    }
    if (!chips || nowMs - chipAt < 90) return;
    chipAt = nowMs;
    for (let slot = 0; slot < 4; slot++) {
      const on = s.phase === RUNNING && s.active(slot);
      if (on) {
        const total = slot === MAGNET ? cfg.magnetSec : slot === SHIELD ? cfg.shieldSec : slot === TURBO ? cfg.turboSec : cfg.doubleSec;
        chips.set(POWER_IDS[slot], { icon: POWER_ICONS[slot], label: TEXT.chips[slot], k: s.remaining(slot) / total });
        chipOn[slot] = true;
      } else if (chipOn[slot]) {
        chips.remove(POWER_IDS[slot]);
        chipOn[slot] = false;
      }
    }
  }

  /** Oyuncu eylemi sayaçları (hata ayıklama kancası; seyrek karede de kısa zıplama / kayma görülsün). */
  const actions = { lanes: 0, jumps: 0, slides: 0 };

  /** Simülasyon olayları → sahne efekti, HUD, ses (hiçbir bilgi yalnız sesle verilmez). */
  function react(e) {
    scene.onEvent(e, sim);
    switch (e.type) {
      case EV_STAR: {
        chain = sim.t - lastStarT <= 1 ? chain + 1 : 0;
        lastStarT = sim.t;
        audio.play('ding', { step: chain });
        break;
      }
      case EV_POWER: {
        const p = e.o;
        audio.play('buff');
        shout?.show(TEXT.powers[e.a], { kind: KINDS[e.a], ms: 800 });
        colorWave(pal.power[e.a]);
        floatAt(p.lane, POWER_Y + 0.9, p.z, `+${e.b}`, 'perfect');
        break;
      }
      case EV_SMASH:
        audio.play('slice');
        if (e.a > 0) {
          const o = e.o;
          floatAt(o.type === MOVER ? moverX(o, sim.t) : o.lane, OBSTACLE[o.type].y1 + 0.4, o.z, `+${e.a}`, 'combo');
        }
        break;
      case EV_SHIELD:
        audio.play('slice');
        colorWave(pal.power[SHIELD]);
        break;
      case EV_CRASH:
        audio.play('miss');
        gameOverAt = sim.t + cfg.crashSlowSec;
        shout?.show(TEXT.crash, { kind: 'danger', hold: true });
        for (let slot = 0; slot < 4; slot++) if (chipOn[slot]) chips?.remove(POWER_IDS[slot]);
        chipOn.fill(false);
        break;
      case EV_COMPLETE:
        audio.play('fanfare');
        celebrate(subLine(sim.stars, sim.meters));
        for (let slot = 0; slot < 4; slot++) if (chipOn[slot]) chips?.remove(POWER_IDS[slot]);
        chipOn.fill(false);
        break;
      case EV_JUMP:
        actions.jumps++;
        audio.play('tap');
        break;
      case EV_LANE:
        actions.lanes++;
        break;
      case EV_SLIDE:
        actions.slides++;
        break;
      case EV_POWER_END:
        break;
      default:
        break;
    }
  }

  // ---------- Sahne (three tembel; mount eşzamanlı, sahne hazır olunca başlar) ----------
  const createStage = typeof deps.createStage === 'function' ? deps.createStage : createThreeStage;
  createStage(container, {
    perfMode,
    onContextLost() {
      abort('webgl');
    },
    onResize(st) {
      scene?.resize(st.height);
      if (scene && !session.running) drawStill();
    },
  }).then((st) => {
    if (destroyed) {
      st.destroy();
      return;
    }
    stage = st;
    scene = createRunScene(st.THREE, { renderer: st.renderer, aspect: st.aspect, cfg, tokens, doc, products: props.products, mascotColor: props.player?.mascot?.color, perfMode, rng: rng.fork('efekt'), stage: st });
    scene.resize(st.height);
    if (typeof deps.onScene === 'function') deps.onScene(scene);
    const mascot = props.player?.mascot;
    if (mascot && typeof props.loadMascotImage === 'function') {
      Promise.resolve()
        .then(() => props.loadMascotImage(mascot, { size: 256, orb: false }))
        .then((img) => {
          if (!destroyed && scene) {
            scene.setMascotImage(img);
            if (!session.running) drawStill();
          }
        })
        .catch(() => { /* maskot isteğe bağlı */ });
    }
    if (typeof props.loadProductImage === 'function' && Array.isArray(props.products)) {
      Promise.all(props.products.slice(0, 4).map((p) => Promise.resolve().then(() => props.loadProductImage(p)).catch(() => null)))
        .then((imgs) => {
          if (!destroyed && scene) {
            scene.setProductImages(imgs);
            if (!session.running) drawStill();
          }
        });
    }
    if (started && !aborted) begin();
    else drawStill();
  }).catch((error) => {
    if (destroyed) return;
    console.warn('[yildiz-kosusu] WebGL başlatılamadı', error);
    abort('webgl');
  });

  // ---------- Girdi: kaydırma (40 px, parmak kalkmadan) + klavye ----------
  function unlockAudio() {
    if (audioUnlocked) return;
    audioUnlocked = true;
    audio.resume().catch?.(() => {});
  }
  const input = createInput(container, {
    threshold: cfg.swipePx,
    enabled: () => session.running,
    onActivity(pointer) {
      props.reportInput?.(pointer);
      unlockAudio();
    },
    onCommand(cmd, tMs) {
      if (destroyed || aborted) return;
      session.input(cmd, tMs);
    },
  });
  const blockSelect = (e) => e.preventDefault();
  container.addEventListener('selectstart', blockSelect);

  // ---------- Salt okunur hata ayıklama kancası (K-69 / K-78 kalıbı) ----------
  const dbgRoot = win.ArenaBoot?.debug;
  const STATES = ['run', 'jump', 'fall', 'slide'];
  const PHASES = ['running', 'crashed', 'complete'];
  const dbg = {
    /** Oyunun anlık durumu (e2e engelden kaçma, performans kanıtı, sahada teşhis). Hiçbir şeyi değiştirmez. */
    state(range = 80) {
      const p = sim.player;
      const ahead = [];
      const stars = [];
      let power = null;
      const hints = [];
      sim.forEachChunk((ch) => {
        for (let i = 0; i < ch.nObs; i++) {
          const o = ch.obs[i];
          const z = o.z - sim.dist;
          if (z + o.len < -2 || z > range) continue;
          const d = OBSTACLE[o.type];
          ahead.push({ type: TYPE_NAMES[o.type], lane: o.lane, lanes: o.type === MOVER ? [o.lane, o.lane + 1] : [o.lane], x: o.type === MOVER ? moverX(o, sim.t) : o.lane, z, len: o.len, y0: d.y0, y1: d.y1, smashed: o.smashed, pattern: ch.patternId });
        }
        for (let i = 0; i < ch.nStars && stars.length < 40; i++) {
          const s = ch.stars[i];
          const z = s.z - sim.dist;
          if (!s.taken && z > -1 && z < range) stars.push({ lane: s.lane, z, y: s.y, kind: s.kind });
        }
        if (ch.hasPower && !ch.power.taken && !power) {
          const z = ch.power.z - sim.dist;
          if (z > -1 && z < 400) power = { slot: ch.power.slot, id: POWER_IDS[ch.power.slot], lane: ch.power.lane, z };
        }
        for (let i = 0; i < ch.nHints; i++) hints.push({ id: ch.hints[i].id, z: ch.hints[i].z - sim.dist });
      });
      ahead.sort((a, b) => a.z - b.z);
      return {
        phase: session.state,
        simPhase: PHASES[sim.phase],
        running: session.running,
        paused: session.paused,
        ready: !!scene,
        gameTime: sim.t,
        timeScale: sim.timeScale,
        speed: sim.speed,
        level: levelAt(sim.t, cfg),
        dist: sim.dist,
        meters: sim.meters,
        score: sim.score,
        stars: sim.stars,
        powerups: sim.powerups,
        stats: sim.stats(),
        player: { lane: p.lane, lx: p.lx, y: p.y, state: STATES[p.state], sliding: p.state === ST_SLIDE, airborne: p.state === ST_JUMP || p.state === ST_FALL, invulnerable: sim.invulnerable },
        powers: { magnet: sim.remaining(MAGNET), shield: sim.remaining(SHIELD), turbo: sim.remaining(TURBO), double: sim.remaining(DOUBLE) },
        shieldOn: sim.shieldOn,
        turboK: sim.turboK,
        ahead,
        starsAhead: stars,
        nextPower: power,
        hints,
        box: sim.box,
        laneChangeMs: cfg.laneChangeMs,
        jumpSec: cfg.jumpSec,
        slideSec: cfg.slideSec,
        applied: session.applied,
        swipes: input.swipes,
        keys: input.keys,
        actions: { ...actions },
        result: session.result,
        crashType: sim.phase === CRASHED ? TYPE_NAMES[sim.crashType] : null,
        complete: sim.phase === COMPLETE,
        celebration,
        celebrationLines: celebrateEl ? celebrateEl.children.length - 1 : 0,
        scene: scene ? scene.stats() : null,
        fps: Math.round(fps.fps),
        sampleFps: Math.round(fps.sampleFps),
        degraded: fps.degraded,
        glow: glowOn,
        frameMs: Math.round(frameMs * 100) / 100,
        dpr: stage ? stage.dpr : 0,
        perfMode,
        seed: sim.seed,
      };
    },
    /** Zaman damgası (ms, `performance.now()` tabanı) → oyun saati (sn). Saf sorgu. */
    timeAt(ms) {
      return session.timeAt(ms);
    },
  };
  if (dbgRoot) dbgRoot.kosu = dbg;

  function teardownScene() {
    if (!scene) return;
    const before = memorySnapshot(stage?.renderer);
    try {
      scene.dispose();
    } catch (error) {
      console.warn('[yildiz-kosusu] sahne bırakılamadı', error);
    }
    const after = memorySnapshot(stage?.renderer);
    if (dbgRoot) dbgRoot.kosuTeardown = { before, after, meters: sim.meters, result: session.result, at: Date.now() };
    scene = null;
  }

  return {
    start() {
      if (destroyed || started) return;
      started = true;
      wallStart = clock.now();
      if (scene && !aborted) begin();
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
      lastNow = NaN;
      blurFocus();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      session.destroy();
      input.destroy();
      container.removeEventListener('selectstart', blockSelect);
      audio.destroy();
      if (waveAnim) waveAnim.cancel();
      waveAnim = null;
      wave.remove();
      celebrateEl?.remove();
      celebrateEl = null;
      scoreBox?.destroy();
      chips?.destroy();
      shout?.destroy();
      teardownScene();
      if (stage) stage.destroy();
      stage = null;
      if (dbgRoot && dbgRoot.kosu === dbg) delete dbgRoot.kosu;
    },
  };
}

export default {
  mount(container, props) {
    return createGame(container, props);
  },
};
