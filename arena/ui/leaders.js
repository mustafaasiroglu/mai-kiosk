/** Tüm liderlik tabloları (#/arena/liderler): oyun başına sekmeli tablo, 10 sn'de bir yenilenir. 45 sn → lobi. */
import { T } from '../core/text.js';
import { watchIdle } from '../core/idle.js';
import { clearPlayer, getPlayer } from '../core/player.js';
import { scrHead, gameInfo, go, sfx, setHeaderTitle, copilotChip } from './common.js?v=5';
import { boardHTML, mountBoard } from './leaderboard.js';

export function mount(el, ctx, params, app) {
  setHeaderTitle(`${T.expName} · Liderlik`);
  const infos = app.lobbyGames().map((id) => gameInfo(app, id)).filter((i) => i.def || i.id !== '_test');
  el.innerHTML = `${scrHead({ eyebrow: T.leaders.eyebrow, title: T.leaders.title, lead: T.leaders.lead })}
    <div class="arena-leaders" style="--n:${infos.length}">${infos.map((i, k) => `<div class="arena-leaders-col rise" style="--i:${3 + k}" data-col="${i.id}">${boardHTML({ title: i.title })}</div>`).join('')}</div>
    <div class="scr-foot between"><button type="button" class="btn btn-glass" data-act="back">${icon('arrowLeft')} ${T.name.back}</button>${copilotChip(8)}</div>`;
  const playerId = getPlayer()?.id;
  for (const i of infos) mountBoard(el.querySelector(`[data-col="${i.id}"] .arena-board`), ctx, app, { gameId: i.id, unit: i.scoreUnit === 'kat' ? 'kat' : '', playerId });
  el.querySelector('[data-act="back"]').addEventListener('click', () => { sfx(app, 'tap'); go('lobby'); });
  watchIdle(ctx, app.config.idle.arenaScreensSec, () => { clearPlayer(); go('lobby'); });
}
