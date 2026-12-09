/**
 * Skor ekranı (spec 01 §7.4): solda maskot + isim + büyük skor (count-up) + 3 istatistik + rozetler; sağda liderlik
 * (oyuncu satırı vurgulu) + Tekrar oyna · Başka oyun · Ana sayfa; altta "Biliyor muydun?"; 30 sn → lobi (görünür halka).
 */
import { T } from '../core/text.js';
import { watchIdle } from '../core/idle.js';
import { getPlayer, clearPlayer } from '../core/player.js';
import { gameInfo, go, sfx, setHeaderTitle, esc, formatNumber, mascotOrb, copilotChip, tipsBand, countUp } from './common.js?v=5';
import { boardHTML, mountBoard, rememberLeader } from './leaderboard.js';

export function mount(el, ctx, { gameId }, app) {
  const last = app.lastResult;
  const info = gameInfo(app, gameId);
  if (!last || last.gameId !== gameId) { go('intro', { gameId }); return; }
  setHeaderTitle(`${T.expName} · ${info.title}`);
  const player = getPlayer() || last.player;
  const mascot = app.mascot(player.mascotId);
  const s = last.summary || {};
  const stats = (info.def?.resultStats?.({ ...last.result.stats, durationMs: last.result.durationMs }) || []).slice(0, 3);
  const unit = info.scoreUnit;
  const badges = [
    s.isNewRecord ? `<span class="arena-badge is-champ">${icon('award')} ${T.result.champion}</span>` : '',
    !s.isNewRecord && s.isTopTen ? `<span class="arena-badge">${icon('star')} ${T.result.topTen}</span>` : '',
    s.isPersonalBest ? `<span class="arena-badge is-pb">${icon('sparkle')} ${T.result.personalBest}</span>` : '',
  ].join('');
  const rankLine = last.failed ? `<p class="arena-result-note is-error">${icon('info')} ${T.result.failed}</p>`
    : `<div class="arena-ranks arena-reveal"><span><small>${T.result.rankToday}</small><b>#${s.rankToday ?? '–'}</b>${s.estimated ? `<em>${T.result.estimated}</em>` : ''}</span><span><small>${T.result.rankEvent}</small><b>#${s.rank ?? '–'}</b></span></div>
       ${s.pending ? `<p class="arena-result-note">${icon('info')} ${T.result.pending}</p>` : ''}`;
  const tips = tipsBand(7);
  el.innerHTML = `<div class="res-layout arena-result">
      <div class="arena-result-card rise${last.failed || s.pending || s.estimated ? ' is-tight' : ''}" style="--i:0">
        <div class="arena-result-who">${mascotOrb(mascot, 'arena-orb-lg')}<div><small>${esc(mascot.label)}</small><b>${esc(player.name)}</b></div></div>
        <div class="arena-score-big"><b data-score>0</b><span>${esc(unit)}</span></div>
        <div class="arena-badges arena-reveal">${badges}</div>
        <ul class="arena-stats">${stats.map((x) => `<li><b>${esc(typeof x.value === 'number' ? formatNumber(x.value) : x.value)}</b><small>${esc(x.label)}</small></li>`).join('')}</ul>
        ${rankLine}
      </div>
      <div class="res-side arena-result-side">
        <div class="eyebrow acc rise" style="--i:1">${T.result.eyebrow}</div>
        ${boardHTML({ title: info.title, cls: 'rise' })}
        <div class="btn-row rise" style="--i:4">
          <button type="button" class="btn btn-lg btn-primary" data-act="again">${icon('restart')} ${T.result.again}</button>
          <button type="button" class="btn btn-lg btn-glass" data-act="other">${icon('grid')} ${T.result.other}</button>
          <button type="button" class="btn btn-lg btn-glass" data-act="home">${icon('home')} ${T.result.home}</button>
        </div>
        <div class="arena-result-foot rise" style="--i:5">
          <button type="button" class="link-btn" data-act="same">${T.result.sameName}</button>
          <div class="arena-autoreturn" aria-live="off"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="ring-bg" cx="60" cy="60" r="54"/><circle class="ring-fg" cx="60" cy="60" r="54"/></svg><b>${app.config.idle.resultAutoReturnSec}</b><small>${T.result.autoReturn}</small></div>
          ${copilotChip(6)}
        </div>
      </div>
    </div>
    ${tips.html}`;
  tips.mount(el, ctx);
  countUp(ctx, el.querySelector('[data-score]'), last.result.score, { ms: 1200 });
  mountBoard(el.querySelector('.arena-board'), ctx, app, { gameId, unit: unit === 'kat' ? 'kat' : '', playerId: player.id, onData: (data, scope) => rememberLeader(app, gameId, data, scope) });

  if (!last.failed && s.isNewRecord) {
    ctx.timeout(() => {
      const fx = document.createElement('div');
      fx.className = 'arena-champion';
      fx.innerHTML = `<div class="arena-champion-box">${mascotOrb(mascot, 'arena-orb-xl')}<b>${T.result.champion}</b><span>${esc(player.name)} · ${esc(info.title)}</span></div>`;
      el.appendChild(fx);
      try { Confetti.burst(['#22D3EE', '#8B5CF6', '#FACC15', '#ffffff'], { count: 220 }); } catch { /* isteğe bağlı */ }
      sfx(app, 'success');
      ctx.timeout(() => fx.classList.add('is-out'), 2600);
      ctx.timeout(() => fx.remove(), 3200);
    }, 900);
  } else if (!last.failed && s.isTopTen) {
    ctx.timeout(() => { try { Confetti.burst(['#22D3EE', '#8B5CF6', '#ffffff'], { count: 140 }); } catch { /* isteğe bağlı */ } }, 700);
  }

  const total = app.config.idle.resultAutoReturnSec;
  const ring = el.querySelector('.arena-autoreturn .ring-fg');
  const secs = el.querySelector('.arena-autoreturn b');
  watchIdle(ctx, total, () => { clearPlayer(); go('lobby'); }, {
    onTick: (left) => { ring.style.strokeDashoffset = String(339.3 * (1 - left / total)); secs.textContent = String(Math.ceil(left)); },
  });

  el.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    sfx(app, 'tap');
    if (act === 'again') go('play', { gameId });
    if (act === 'other') { clearPlayer(); go('lobby'); }
    if (act === 'home') App.home();
    if (act === 'same') go('lobby', { keepPlayer: true });
  });
}
