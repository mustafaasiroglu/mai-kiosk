/** VALIDATING (spec 01 §4.3): maskot nabızla, "İsmin kontrol ediliyor…", "Azure AI Content Safety · Microsoft Foundry", mini adım listesi. */
import { T } from '../core/text.js';
import { setPlayer, draft } from '../core/player.js';
import { gameInfo, go, sfx, setHeaderTitle, esc, mascotOrb } from './common.js';

const MIN_VISIBLE_MS = 1100;

export function mount(el, ctx, { gameId, name }, app) {
  const info = gameInfo(app, gameId);
  if (!info.available || !name || !draft.mascotId) { go('lobby'); return; }
  setHeaderTitle(`${T.expName} · ${info.title}`);
  const m = app.mascot(draft.mascotId);
  el.innerHTML = `<div class="gen-layout arena-validating">
      <div class="gen-left">
        <div class="eyebrow ai rise" style="--i:0">${icon('shield')} ${T.validating.eyebrow}</div>
        <h2 class="gen-title" aria-live="polite">${T.validating.title}</h2>
        <ol class="gen-stages">${T.validating.steps.map((s, i) => `<li class="gen-stage${i === 0 ? ' is-active' : ''}" data-stage="${i}"><span class="st">${icon('check')}</span><span>${esc(s)}</span><small class="arena-stage-note"></small></li>`).join('')}</ol>
      </div>
      <div class="arena-validating-center rise" style="--i:1">${mascotOrb(m, 'arena-orb-xl is-pulse')}<b class="arena-validating-name">${esc(name)}</b></div>
      <div class="gen-right rise" style="--i:2">
        <div class="gen-model">${icon('cpu')}<span><small>Model</small><b>${T.validating.line}</b></span></div>
        <p class="fine arena-validating-lead">${T.validating.lead}</p>
      </div>
    </div>`;

  const stage = (i) => el.querySelector(`[data-stage="${i}"]`);
  const setStage = (i, status) => {
    const li = stage(i);
    li.classList.remove('is-active');
    if (status === 'active') li.classList.add('is-active');
    else if (status === 'pass') li.classList.add('is-done');
    else { li.classList.add('is-skip'); li.querySelector('.arena-stage-note').textContent = T.validating.skipped; }
  };
  const t0 = performance.now();
  (async () => {
    let r;
    try { r = await app.api.moderateName(name); } catch { r = null; }
    if (!ctx.alive) return;
    const wait = Math.max(0, MIN_VISIBLE_MS - (performance.now() - t0));
    if (!r) { sfx(app, 'error'); go('name', { gameId, name, error: T.errors.generic }); return; }
    if (!r.allowed) {
      await ctx.sleep(Math.min(wait, 500));
      if (!ctx.alive) return;
      sfx(app, 'error');
      go('name', { gameId, name, error: r.message });
      return;
    }
    setStage(0, 'pass');
    setStage(1, 'active'); setStage(2, 'active');
    await ctx.sleep(Math.max(250, wait / 2));
    if (!ctx.alive) return;
    setStage(1, r.checks?.contentSafety === 'pass' ? 'pass' : 'skip');
    await ctx.sleep(Math.max(250, wait / 2));
    if (!ctx.alive) return;
    setStage(2, r.checks?.foundry === 'pass' ? 'pass' : 'skip');
    sfx(app, 'success');
    setPlayer({ name: r.name, mascotId: draft.mascotId, nameToken: r.nameToken, moderation: r.moderation, expiresAt: r.expiresAt });
    draft.name = '';
    await ctx.sleep(600);
    if (ctx.alive) go('play', { gameId });
  })();
}
