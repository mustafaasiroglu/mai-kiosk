/**
 * TV modu (#/arena/tv, spec 01 §10): header yok; "YILDIZ ARENA · BUGÜNÜN ŞAMPİYONLARI"; oyunların ilk 10'u arasında
 * 12 sn'de bir geçiş; 10 sn'de bir veri; yeni lider gelince 5 sn tam ekran kutlama; altta "Biliyor muydun?".
 */
import { T } from '../core/text.js';
import { gameInfo, esc, formatNumber, miniOrb, mascotOrb, tipsBand, sfx } from './common.js';

export function mount(el, ctx, params, app) {
  const infos = app.lobbyGames().map((id) => gameInfo(app, id)).filter((i) => i.def && i.available);
  const lb = app.config.leaderboard;
  const tips = tipsBand(4);
  el.innerHTML = `<div class="arena-tv">
      <header class="arena-tv-head rise">${brandLockup('lg')}<h1>${T.tv.title}</h1><div class="arena-tv-dots">${infos.map((i, k) => `<i data-dot="${k}"></i>`).join('')}</div></header>
      <section class="arena-tv-board rise" style="--i:1"><h2 class="arena-tv-game"></h2><ol class="arena-tv-rows"></ol></section>
      ${tips.html}
    </div>`;
  tips.mount(el, ctx);
  const title = el.querySelector('.arena-tv-game');
  const rows = el.querySelector('.arena-tv-rows');
  const data = new Map();
  const leaders = new Map();
  let idx = 0, celebrating = false;

  function show(animate = true) {
    const info = infos[idx % Math.max(1, infos.length)];
    if (!info) { title.textContent = ''; rows.innerHTML = `<li class="arena-empty">${T.tv.empty}</li>`; return; }
    el.querySelectorAll('[data-dot]').forEach((d, k) => d.classList.toggle('is-on', k === idx % infos.length));
    title.textContent = info.title;
    const entries = data.get(info.id) || [];
    rows.innerHTML = entries.length ? entries.map((e) => `<li class="arena-row${e.rank <= 3 ? ` rank-${e.rank}` : ''}"><span class="ar-rank">${e.rank}</span>${miniOrb(app.mascot(e.mascotId))}<span class="ar-name">${esc(e.name)}</span><span class="ar-score">${formatNumber(e.score)}${info.scoreUnit === 'kat' ? ' <small>kat</small>' : ''}</span></li>`).join('')
      : `<li class="arena-empty">${T.tv.empty}</li>`;
    if (animate) rows.animate([{ opacity: 0, transform: 'translateY(2vmin)' }, { opacity: 1, transform: 'none' }], { duration: 600, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }

  function celebrate(info, e) {
    celebrating = true;
    const fx = document.createElement('div');
    fx.className = 'arena-champion is-tv';
    fx.innerHTML = `<div class="arena-champion-box">${mascotOrb(app.mascot(e.mascotId), 'arena-orb-xl')}<b>${T.tv.newLeader}</b><span>${esc(e.name)} · ${esc(info.title)}</span><em>${formatNumber(e.score)} ${esc(info.scoreUnit)}</em></div>`;
    el.appendChild(fx);
    try { Confetti.burst(['#22D3EE', '#8B5CF6', '#FACC15', '#ffffff'], { count: 260 }); } catch { /* isteğe bağlı */ }
    sfx(app, 'success');
    ctx.timeout(() => fx.classList.add('is-out'), (lb.tvCelebrateSec || 5) * 1000 - 500);
    ctx.timeout(() => { fx.remove(); celebrating = false; }, (lb.tvCelebrateSec || 5) * 1000);
  }

  const signature = (entries) => (entries || []).map((e) => `${e.id}:${e.score}`).join('|');
  const seen = new Map();
  let lastRefresh = Date.now();

  /** 10 sn'de bir veri: görünen tablo değiştiyse yeniden çizilir (gizleme / sıfırlama anında yansır).
   *  "Yeni lider" kutlaması yalnız yeni biten bir koşu 1. sıraya geçtiğinde (gizleme / sıfırlama sonrası öne çıkma kutlanmaz). */
  async function refresh(first = false) {
    let changedCurrent = false;
    const since = lastRefresh - (lb.refreshSec || 10) * 1000;
    lastRefresh = Date.now();
    for (const info of infos) {
      const r = await app.api.leaderboard(info.id, { scope: 'today', limit: lb.limit }).catch(() => null);
      if (!r || !ctx.alive) continue;
      const before = signature(data.get(info.id));
      data.set(info.id, r.entries);
      if (infos[idx % infos.length] === info && before !== signature(r.entries)) changedCurrent = true;
      const top = r.entries[0];
      const prev = leaders.get(info.id);
      const prevIds = seen.get(info.id) || new Set();
      leaders.set(info.id, top?.id || null);
      seen.set(info.id, new Set(r.entries.map((e) => e.id)));
      const fresh = top && !prevIds.has(top.id) && Date.parse(top.finishedAt) >= since;
      if (!first && fresh && prev !== undefined && prev !== top.id && !celebrating) { idx = infos.indexOf(info); show(); celebrate(info, top); changedCurrent = false; }
    }
    if (first) show();
    else if (changedCurrent && !celebrating) show(false);
  }
  refresh(true);
  ctx.interval(() => refresh(false), lb.refreshSec * 1000);
  ctx.interval(() => { if (!celebrating && infos.length > 1) { idx = (idx + 1) % infos.length; show(); } }, lb.tvRotateSec * 1000);
  const onKey = (e) => { if (e.key === 'Escape') App.home(); };
  window.addEventListener('keydown', onKey);
  ctx.cleanup(() => window.removeEventListener('keydown', onKey));
}
