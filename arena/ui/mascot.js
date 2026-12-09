/** Maskot seçimi (spec 01 §2): 6 maskot, 3×2, seçilince vurgu + ✓ + zıplama; seçim → İsim. */
import { T } from '../core/text.js';
import { watchIdle } from '../core/idle.js';
import { draft, clearPlayer } from '../core/player.js';
import { scrHead, gameInfo, go, sfx, setHeaderTitle, esc, mascotOrb } from './common.js';

export function mount(el, ctx, { gameId }, app) {
  const info = gameInfo(app, gameId);
  if (!info.available) { go('lobby'); return; }
  setHeaderTitle(`${T.expName} · ${info.title}`);
  const mascots = app.config.mascots;
  el.innerHTML = `${scrHead({ eyebrow: T.mascot.eyebrow, title: T.mascot.title, lead: T.mascot.lead })}
    <div class="arena-mascots${draft.mascotId ? ' has-selection' : ''}">${mascots.map((m, i) => `
      <button type="button" class="choice persona arena-mascot rise${draft.mascotId === m.id ? ' is-selected' : ''}" style="--i:${3 + i}" data-mascot="${m.id}" aria-pressed="${draft.mascotId === m.id}">
        <span class="check">${icon('check')}</span>
        ${mascotOrb(m)}
        <h3>${esc(m.label)}</h3>
      </button>`).join('')}
    </div>
    <div class="scr-foot arena-mascot-foot"><button type="button" class="btn btn-glass" data-act="back">${icon('arrowLeft')} ${T.name.back}</button></div>`;

  const grid = el.querySelector('.arena-mascots');
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="back"]')) { sfx(app, 'tap'); go('intro', { gameId }); return; }
    const b = e.target.closest('[data-mascot]');
    if (!b || grid.classList.contains('locked')) return;
    grid.classList.add('locked', 'has-selection');
    grid.querySelectorAll('.is-selected').forEach((x) => { x.classList.remove('is-selected'); x.setAttribute('aria-pressed', 'false'); });
    b.classList.add('is-selected', 'is-bounce');
    b.setAttribute('aria-pressed', 'true');
    draft.mascotId = b.dataset.mascot;
    sfx(app, 'select');
    ctx.timeout(() => go('name', { gameId }), 650);
  });
  watchIdle(ctx, app.config.idle.arenaScreensSec, () => { clearPlayer(); go('lobby'); });
}
