/**
 * Gofret Kulesi — oyun bileşeni (ArenaGameComponent, `arena/games/contract.js`). Three sahnesi, dokunma / klavye
 * bağdaştırıcısı, ortak HUD ve ses burada; kurallar DOM'suz `stack.js` + `session.js`'te.
 *
 * Platform: `mount` → (3-2-1, sahne bulanık) → `start()`; "Çık" diyaloğu → `pause()` / `resume()` / `end('exit')`;
 * 20 sn girişsiz → `end('inactive')`; WebGL bağlamı kaybı → `props.onAbort('webgl')` (K-58); ekrandan çıkınca `destroy()`.
 * Dokunuşun konumu olayın zaman damgasından hesaplanır (`event.timeStamp` → oyun saati), son kareden değil (spec 04 §1).
 */
import { createThreeStage, loadThree } from '../../engine/three-stage.js';
import { createPointerTracker } from '../../engine/pointer.js';
import { createAudio } from '../../engine/audio.js';
import { createFpsMonitor } from '../../engine/fps.js';
import { createRng } from '../../engine/rng.js';
import { DEFAULTS } from './defaults.js';
import { createSession } from './session.js';
import { createTowerScene } from './scene.js';
import { derivePalette, readTokens } from './palette.js';
import { createOverlay } from './overlay.js';
import { memorySnapshot } from '../../engine/three-kit.js';

// INTRO `def.load()` ile bu modülü önceden yükler: three (~2 MB) geri sayımdan önce ısınır (spec 01 §12).
loadThree().catch(() => {});

/** Kullanıcıya görünen metinler (tr-TR büyük harfleriyle yazıldı). */
export const TEXT = Object.freeze({
  perfect: 'MÜKEMMEL!',
  grew: 'BÜYÜDÜ!',
  faster: 'HIZLANIYOR',
  passLeader: 'LİDERİ GEÇTİN!',
  passMine: 'REKORUNU GEÇTİN!',
  passed: '✓ GEÇTİN!',
  first: 'İlk yıldız sen ol!',
  leaderLabel: 'Lider',
  mineLabel: 'Rekorun',
});
export const streakText = (n) => `✨ mükemmel serisi ×${n}`;
export const milestoneText = (n) => `${n} KAT!`;
export const finalText = (n) => `${n} KAT`;

const BANNER_SEC = 1.6;
const KEY_IGNORE = 'button, a[href], input, textarea, select, [contenteditable="true"], [role="dialog"]';

/**
 * Bileşeni kurar. `deps` yalnız testler içindir (sahte WebGL sahnesi): `{ createStage, onScene }`.
 * @param {HTMLElement} container
 * @param {import('../contract.js').ArenaGameProps} props
 * @param {{ createStage?: typeof createThreeStage, onScene?: (scene: any) => void }} [deps]
 */
export function createGame(container, props, deps = {}) {
  const cfg = { ...DEFAULTS, ...(props.config || {}) };
  const doc = container.ownerDocument;
  const win = doc.defaultView || globalThis;
  const clock = win.performance || globalThis.performance;
  const tokens = readTokens(container);
  const palette = derivePalette(props.products, tokens);
  const hud = props.hud || null;
  const perfMode = !!props.perfMode;
  const rng = createRng(props.seed);
  let destroyed = false;
  let started = false;
  let aborted = false;
  let wallStart = 0;
  /** @type {any} */
  let stage = null;
  /** @type {ReturnType<typeof createTowerScene> | null} */
  let scene = null;

  const overlay = createOverlay(container);
  const audio = createAudio({ muted: !!props.muted });
  let audioUnlocked = false;

  // ---------- Ortak HUD (spec 04 §5) ----------
  const counter = hud && typeof hud.counter === 'function' ? hud.counter({ unit: 'kat' }) : null;
  counter?.set(0);
  // 0 katlık lider (ör. hareketsizlikten biten oyun) hedef değildir: ilk oyuncu gibi davranılır (K-73)
  const leader = props.leader && Number.isFinite(props.leader.score) && props.leader.score > 0 ? props.leader : null;
  const leaderLabel = leader ? (leader.isMe ? TEXT.mineLabel : TEXT.leaderLabel) : '';
  const leaderBox = leader && hud && typeof hud.scoreBox === 'function' ? hud.scoreBox({ unit: 'kat', label: leaderLabel }) : null;
  if (leaderBox) {
    leaderBox.set(leader.score);
    leaderBox.sub(leader.name || '');
  }
  if (!leader) overlay.chip(TEXT.first);
  const speedBanner = hud && typeof hud.banner === 'function' ? hud.banner({ kind: 'accent' }) : null;
  let bannerUntil = NaN;
  let streakShown = 0;
  let leaderPassed = false;
  let gameOverSoundAt = NaN;
  /** @type {null | Record<string, unknown>} */
  let lastTap = null;
  let taps = 0;

  // ---------- Performans ölçümü (kare başına ayırma yok) ----------
  let stepAcc = 0;
  let frameMs = 0;
  const fps = createFpsMonitor({
    onDegrade() {
      scene?.degrade();
      if (!perfMode) stage?.setPerfMode(true);
    },
  });

  const session = createSession({
    config: cfg,
    seed: rng.seed,
    onFinish(result) {
      if (destroyed || aborted) return;
      props.onFinish?.(result);
    },
    onStep(dt, t) {
      if (!scene) return;
      const a = clock.now();
      scene.update(dt, t);
      if (t >= gameOverSoundAt) {
        gameOverSoundAt = NaN;
        audio.play('gameOver');
      }
      stepAcc += clock.now() - a;
    },
    onFrame(t, alpha, nowMs) {
      if (!scene) return;
      const a = clock.now();
      fps.frame(nowMs);
      scene.render(t, session.stack);
      if (speedBanner && Number.isFinite(bannerUntil)) {
        if (t >= bannerUntil) {
          speedBanner.hide();
          bannerUntil = NaN;
          showStreak(streakShown, false);
        } else speedBanner.progress((bannerUntil - t) / BANNER_SEC);
      }
      frameMs = frameMs * 0.9 + (stepAcc + clock.now() - a) * 0.1;
      stepAcc = 0;
    },
    onError(error) {
      console.error('[gofret-kulesi]', error);
    },
  });

  function abort(reason) {
    if (destroyed || aborted) return;
    aborted = true;
    session.end('exit');
    props.onAbort?.(reason);
  }

  /** Döngü dışında tek kare (geri sayımda bulanık sahne, duraklamada yeniden boyutlanma). */
  function drawStill() {
    if (!scene || destroyed || aborted) return;
    try {
      scene.render(session.state === 'ready' ? 0 : session.now(), session.stack);
    } catch (error) {
      console.warn('[gofret-kulesi] kare çizilemedi', error);
    }
  }

  function begin() {
    session.start(wallStart);
    scene.syncMoving(session.stack);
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
    scene = createTowerScene(st.THREE, { renderer: st.renderer, aspect: st.aspect, cfg, palette, tokens, doc, perfMode, rng: rng.fork('efekt'), stage: st });
    scene.resize(st.height);
    scene.addBase();
    if (typeof deps.onScene === 'function') deps.onScene(scene);
    if (started && !aborted) begin();
    else drawStill();
  }).catch((error) => {
    if (destroyed) return;
    console.warn('[gofret-kulesi] WebGL başlatılamadı', error);
    abort('webgl');
  });

  // ---------- Girdi: ekranın her yeri (Pointer Events) + Boşluk / Enter ----------
  function unlockAudio() {
    if (audioUnlocked) return;
    audioUnlocked = true;
    audio.resume().catch?.(() => {});
  }

  function handleInput(tMs) {
    props.reportInput?.(true);
    unlockAudio();
    const r = session.input(tMs);
    if (!r) return;
    taps++;
    lastTap = { kind: r.kind, reason: r.reason, t: r.t, offset: r.offset, overlap: r.overlap, floors: r.floors, streak: r.streak, regrew: r.regrew, seq: taps };
    if (r.kind === 'ignored') return;
    react(r);
  }

  const pointer = createPointerTracker(container, {
    onDown(i) {
      handleInput(i.t);
    },
  });
  const onKey = (e) => {
    if (destroyed || e.repeat) return;
    if (e.key !== ' ' && e.key !== 'Enter' && e.code !== 'Space') return;
    const target = e.target;
    if (target && target !== doc.body && typeof target.closest === 'function' && target.closest(KEY_IGNORE)) return;
    if (!session.running) return;
    e.preventDefault();
    handleInput(e.timeStamp > 0 ? e.timeStamp : clock.now());
  };
  win.addEventListener('keydown', onKey);
  const blockSelect = (e) => e.preventDefault();
  container.addEventListener('selectstart', blockSelect);

  /** Sayacın altındaki seri satırı; HIZLANIYOR bandı açıkken (aynı yerde) gizli kalır, bant kapanınca geri gelir. */
  function showStreak(streak, glow) {
    streakShown = streak;
    if (Number.isFinite(bannerUntil)) return;
    counter?.sub(streak >= 2 ? streakText(streak) : '', { glow });
  }

  const pt = { x: 0, y: 0 };
  function float(text, kind, dy = 0) {
    if (!hud || typeof hud.float !== 'function' || !scene) return;
    scene.topScreen(pt);
    hud.float(pt.x, pt.y - 34 + dy, text, { kind });
  }

  /** @param {import('./stack.js').TapResult} r */
  function react(r) {
    if (!scene) return;
    if (r.kind === 'miss') {
      scene.miss(r);
      scene.startGameOver(r.t);
      audio.play('miss');
      gameOverSoundAt = r.t + 0.45;
      bannerUntil = NaN;
      speedBanner?.hide();
      counter?.sub('');
      overlay.showBig(finalText(r.floors), { hold: true, delay: 450, top: '24%' });
      return;
    }
    scene.place(r);
    counter?.set(r.floors);
    props.onScore?.(r.floors);
    if (r.milestone && r.speedUp && speedBanner) {
      speedBanner.show(TEXT.faster);
      bannerUntil = r.t + BANNER_SEC;
      counter?.sub('');
    }
    showStreak(r.streak, r.streak >= 2);
    if (r.kind === 'perfect') {
      audio.play('perfect', { step: r.streak - 1 });
      float(TEXT.perfect, 'perfect');
    } else {
      audio.play('slice');
    }
    if (r.regrew) {
      audio.play('buff');
      float(TEXT.grew, 'combo', 62);
    }
    if (r.milestone) {
      // Kayan katmanın geçtiği bölgeyi kapatmasın: ekranın alt üçte birinde (kulenin gövdesi üstünde)
      overlay.showBig(milestoneText(r.floors), { top: '66%' });
      scene.confetti();
      audio.play('fanfare');
    }
    if (leader && !leaderPassed && r.floors > leader.score) {
      leaderPassed = true;
      if (!r.milestone) audio.play('fanfare');
      leaderBox?.sub(TEXT.passed, { glow: true });
      celebrateLeader();
    }
  }

  function celebrateLeader() {
    if (!hud || typeof hud.float !== 'function') return;
    const text = leader.isMe ? TEXT.passMine : TEXT.passLeader;
    let x = 0;
    let y = 0;
    const box = leaderBox?.el;
    const layer = hud.layer;
    if (box && layer && typeof box.getBoundingClientRect === 'function' && typeof layer.getBoundingClientRect === 'function') {
      const b = box.getBoundingClientRect();
      const l = layer.getBoundingClientRect();
      x = b.left - l.left + b.width / 2;
      y = b.bottom - l.top + 46;
    } else if (scene) {
      scene.topScreen(pt);
      x = pt.x;
      y = pt.y - 110;
    }
    hud.float(x, y, text, { kind: 'perfect' });
  }

  // ---------- Salt okunur hata ayıklama kancası (K-69 kalıbı; K-78) ----------
  const dbgRoot = win.ArenaBoot?.debug;
  const dbg = {
    /** Oyunun anlık durumu (e2e zamanlaması, performans kanıtı, sahada teşhis). Hiçbir şeyi değiştirmez. */
    state() {
      const st = session.stack;
      const now = session.state === 'ready' ? 0 : session.now();
      return {
        phase: session.state,
        running: session.running,
        paused: session.paused,
        ready: !!scene,
        floors: st.floors,
        perfects: st.perfects,
        streak: st.streak,
        longestStreak: st.longestStreak,
        regrows: st.regrows,
        over: st.over,
        gameTime: now,
        layer: st.active ? { index: st.index, axis: st.axis === 0 ? 'x' : 'z', side: st.side, speed: st.speed, bornAt: st.bornAt, range: st.range, size: st.axis === 0 ? st.topSx : st.topSz, offsetNow: st.offsetAt(now) } : null,
        top: { cx: st.topCx, cz: st.topCz, sx: st.topSx, sz: st.topSz },
        nextPerfectAt: st.nextPerfectAt(now),
        tolerance: cfg.perfectTolerance,
        debounceMs: cfg.debounceMs,
        lastTap,
        leader: leader ? { label: leaderLabel, score: leader.score, name: leader.name, isMe: !!leader.isMe, passed: leaderPassed } : null,
        result: session.result,
        scene: scene ? scene.stats() : null,
        fps: Math.round(fps.fps),
        sampleFps: Math.round(fps.sampleFps),
        degraded: fps.degraded,
        frameMs: Math.round(frameMs * 100) / 100,
        dpr: stage ? stage.dpr : 0,
        perfMode,
      };
    },
    /** Zaman damgası (ms, `performance.now()` tabanı) → oyun saati (sn). Saf sorgu. */
    timeAt(ms) {
      return session.timeAt(ms);
    },
  };
  if (dbgRoot) dbgRoot.kule = dbg;

  function teardownScene() {
    if (!scene) return;
    const before = memorySnapshot(stage?.renderer);
    try {
      scene.dispose();
    } catch (error) {
      console.warn('[gofret-kulesi] sahne bırakılamadı', error);
    }
    const after = memorySnapshot(stage?.renderer);
    if (dbgRoot) dbgRoot.kuleTeardown = { before, after, floors: session.stack.floors, at: Date.now() };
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
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      session.destroy();
      pointer.destroy();
      win.removeEventListener('keydown', onKey);
      container.removeEventListener('selectstart', blockSelect);
      audio.destroy();
      counter?.destroy();
      leaderBox?.destroy();
      speedBanner?.destroy();
      overlay.destroy();
      teardownScene();
      if (stage) stage.destroy();
      stage = null;
      if (dbgRoot && dbgRoot.kule === dbg) delete dbgRoot.kule;
    },
  };
}

export default {
  mount(container, props) {
    return createGame(container, props);
  },
};
