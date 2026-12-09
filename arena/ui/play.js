/**
 * COUNTDOWN + PLAYING + SUBMITTING (spec 01 §1, §7.2–7.3): oyun sahnesi bulanık ve hareketsiz beklerken 3-2-1,
 * "Başla!" ile oyun başlar ve `runs/start` yanıt beklenmeden çağrılır (K-32). Sol üstte "Çık" + maskot/isim chip'i.
 * Oyun içinde 20 sn hiç giriş yoksa oyun "Hareketsizlik" ile biter (skor kaydedilir).
 */
import { T } from '../core/text.js';
import { getPlayer } from '../core/player.js';
import { gameInfo, go, sfx, esc, miniOrb, kioskId } from './common.js';
import { createHud } from './hud/index.js';
import { loadProductImage, loadMascotImage, perfModeOn, gameSettings } from './assets.js';

export function mount(el, ctx, { gameId }, app) {
  const info = gameInfo(app, gameId);
  const player = getPlayer();
  if (!info.available) { go('lobby'); return; }
  if (!player) { go('mascot', { gameId }); return; }
  const mascot = app.mascot(player.mascotId);
  const status = app.status();
  const perfMode = perfModeOn(app);
  el.innerHTML = `<div class="arena-play" data-phase="loading">
      <div class="arena-stage"></div>
      <div class="arena-play-top">
        <button type="button" class="btn btn-glass arena-exit" data-act="exit">${icon('x')} ${T.play.exit}</button>
        <div class="chip arena-player-chip">${miniOrb(mascot)}<b>${esc(player.name)}</b></div>
      </div>
      <div class="arena-count"><div class="cam-count" aria-live="assertive"></div></div>
      <div class="arena-submit" hidden><div class="arena-submit-box">${icon('award')}<b>${T.play.submitting}</b></div></div>
      <div class="arena-inactive" hidden><span class="chip">${icon('clock')} ${T.play.inactive}</span></div>
    </div>`;
  const root = el.querySelector('.arena-play');
  const stage = el.querySelector('.arena-stage');
  const cnt = el.querySelector('.cam-count');
  const setPhase = (p) => { root.dataset.phase = p; };
  let game = null, hud = null, run = null, finished = false, paused = false, lastInput = Date.now();
  const inactiveSec = app.config.idle.inGameNoInputSec;

  const cleanup = () => { try { game?.destroy(); } catch (e) { console.warn(e); } game = null; hud?.destroy(); hud = null; };
  ctx.cleanup(cleanup);
  const markInput = () => { lastInput = Date.now(); };
  ['pointerdown', 'keydown'].forEach((ev) => root.addEventListener(ev, markInput, { capture: true, passive: true }));
  root.addEventListener('contextmenu', (e) => e.preventDefault());

  async function onFinish(result) {
    if (finished || !ctx.alive) return;
    finished = true;
    setPhase('submitting');
    el.querySelector('.arena-submit').hidden = false;
    sfx(app, 'success');
    const t0 = performance.now();
    let summary = null, failed = false;
    try {
      const r = await (run || Promise.resolve(null));
      summary = r ? await app.api.finishRun(r, result, player) : null;
    } catch (e) {
      failed = e?.code === 'implausible_score' || e?.status === 422 || e?.status === 400;
      if (!failed) console.warn('Skor gönderilemedi', e?.code);
    }
    await ctx.sleep(Math.max(0, 700 - (performance.now() - t0)));
    if (!ctx.alive) return;
    app.lastResult = { gameId, result, summary, failed: failed || !summary, player: { ...player } };
    go('result', { gameId });
  }

  async function boot() {
    let mod;
    try { mod = await info.def.load(); } catch (e) { console.error(e); go('intro', { gameId }); return; }
    if (!ctx.alive) return;
    hud = createHud(root);
    const props = {
      player: { id: player.id, name: player.name, mascot },
      products: app.config.products,
      config: gameSettings(app, info.def),
      perfMode,
      muted: !status.audio,
      seed: (crypto.getRandomValues(new Uint32Array(1))[0] >>> 0),
      hud,
      onScore: () => {},
      onFinish,
      onExit: () => confirmExit(),
      // Kurtarılamaz durum (ör. WebGL bağlamı kaybı, 06 §G): skor kaydedilmeden, çökmeden lobiye dönülür (K-58).
      onAbort: (reason) => {
        if (finished || !ctx.alive) return;
        finished = true;
        console.warn('[arena] oyun durduruldu:', reason || 'bilinmiyor');
        go('lobby');
      },
      loadProductImage,
      loadMascotImage,
      reportInput: markInput,
      leader: (() => { const h = app.leaderHint; const l = h?.gameId === gameId ? h.leader : null; return l ? { score: l.score, name: l.name, isMe: l.playerId === player.id, scope: h.scope } : null; })(),
    };
    game = mod.default.mount(stage, props);
    setPhase('countdown');
    for (let n = 3; n >= 1; n--) {
      cnt.textContent = String(n);
      cnt.classList.remove('pop'); void cnt.offsetWidth; cnt.classList.add('pop');
      sfx(app, 'tick');
      await ctx.sleep(1000);
      if (!ctx.alive) return;
    }
    cnt.textContent = T.play.start;
    cnt.classList.remove('pop'); void cnt.offsetWidth; cnt.classList.add('pop');
    sfx(app, 'select');
    setPhase('playing');
    lastInput = Date.now();
    game.start();
    run = app.api.startRun({ gameId, player, kioskId: kioskId(app) });
    ctx.timeout(() => { cnt.textContent = ''; }, 900);
    ctx.interval(() => {
      if (finished || paused || root.dataset.phase !== 'playing') return;
      if (Date.now() - lastInput > inactiveSec * 1000) {
        el.querySelector('.arena-inactive').hidden = false;
        try { game?.end('inactive'); } catch (e) { console.warn(e); }
      }
    }, 500);
  }

  function confirmExit() {
    if (finished) return;
    paused = true;
    try { game?.pause?.(); } catch { /* isteğe bağlı */ }
    // Diyalog açık bırakılırsa (QA B-3) Arena ekran süresi sonunda "Çık" ile aynı yol: skor kaydedilmez, INTRO.
    const leave = () => { finished = true; try { game?.end('exit'); } catch { /* yok say */ } go('intro', { gameId }); };
    const timer = ctx.timeout(() => { if (!finished && paused) { dlg.close(true); leave(); } }, app.config.idle.arenaScreensSec * 1000);
    const dlg = Modal.open({
      title: T.play.exitTitle,
      html: `<p class="lead">${T.play.exitText}</p>`,
      cls: 'center arena-exit-modal',
      actions: [
        { label: T.play.exitNo, onClick: () => { clearTimeout(timer); paused = false; lastInput = Date.now(); try { game?.resume?.(); } catch { /* yok say */ } } },
        { label: T.play.exitYes, kind: 'primary', onClick: () => { clearTimeout(timer); leave(); } },
      ],
      onClose: () => { clearTimeout(timer); if (!finished) { paused = false; lastInput = Date.now(); try { game?.resume?.(); } catch { /* yok say */ } } },
    });
    ctx.cleanup(() => { clearTimeout(timer); if (Modal.cur === dlg) dlg.close(true); });
  }
  el.querySelector('[data-act="exit"]').addEventListener('click', () => { sfx(app, 'tap'); confirmExit(); });
  boot();
}
