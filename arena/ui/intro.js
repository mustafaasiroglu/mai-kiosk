/** Oyun tanıtımı (INTRO, spec 01 §7.1): ad, tagline, 3 "Nasıl oynanır" kartı, süre chip'i, Oyna →, ilk 10 tablosu. 45 sn → lobi. */
import { T } from '../core/text.js';
import { watchIdle } from '../core/idle.js';
import { getPlayer, clearPlayer } from '../core/player.js';
import { copilotChip, gameInfo, go, sfx, setHeaderTitle, esc, howtoIcon } from './common.js?v=5';
import { gameArt } from './glyphs.js';
import { boardHTML, mountBoard, rememberLeader } from './leaderboard.js';

export function mount(el, ctx, { gameId }, app) {
  const info = gameInfo(app, gameId);
  if (!info.available) { go('lobby'); return; }
  const def = info.def;
  setHeaderTitle(`${T.expName} · ${info.title}`);
  el.innerHTML = `<div class="arena-intro">
      <div class="arena-intro-main">
        <div class="eyebrow acc rise">${T.expName} · ${esc(info.durationLabel)}</div>
        <h2 class="arena-intro-title rise" style="--i:1">${esc(info.title)}</h2>
        <p class="lead rise" style="--i:2">${esc(info.tagline)}</p>
        <div class="arena-intro-art rise" style="--i:3">${gameArt(gameId)}</div>
        <h3 class="arena-howto-title rise" style="--i:4">${T.intro.how}</h3>
        <ol class="arena-howto">${def.howTo.map((h, i) => `<li class="arena-howto-card rise" style="--i:${5 + i}" data-anim="${esc(h.icon)}"><span class="arena-howto-ic">${howtoIcon(h.icon)}</span><span class="arena-howto-n">${i + 1}</span><p>${esc(h.text)}</p></li>`).join('')}</ol>
        <div class="btn-row rise" style="--i:8">
          <button type="button" class="btn btn-lg btn-glass" data-act="back">${icon('arrowLeft')} ${T.name.back}</button>
          <button type="button" class="btn btn-lg btn-primary" data-act="play">${T.intro.play} ${icon('arrowRight')}</button>
          <span class="chip">${icon('clock')} ${esc(info.durationLabel)}</span>
        </div>
      </div>
      <aside class="arena-intro-side rise" style="--i:4">${boardHTML({ title: `${T.intro.board} · ${info.title}` })}</aside>
    </div>
    <div class="scr-foot arena-foot-chip">${copilotChip(9)}</div>`;

  def.load().catch(() => {}); // görseller ve kod INTRO'da arka planda hazırlanır (spec 01 §12)
  mountBoard(el.querySelector('.arena-board'), ctx, app, { gameId, unit: info.scoreUnit === 'kat' ? 'kat' : '', playerId: getPlayer()?.id, onData: (data, scope) => rememberLeader(app, gameId, data, scope) });

  el.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'back') { sfx(app, 'tap'); go('lobby'); }
    if (act === 'play') {
      sfx(app, 'select');
      go(getPlayer() ? 'play' : 'mascot', { gameId });
    }
  });
  watchIdle(ctx, app.config.idle.arenaScreensSec, () => { clearPlayer(); go('lobby'); });
}
