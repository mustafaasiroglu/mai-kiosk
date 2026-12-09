/**
 * Liderlik tablosu bileşeni (spec 01 §5.1, §5.5): Bugün / Tüm etkinlik sekmeleri, ilk 10, ilk 3 madalya glow'u,
 * oyuncunun satırı vurgulu, ilk 10 dışındaysa ayırıcı + kendi satırı, FLIP animasyonu, count-up.
 */
import { T } from '../core/text.js';
import { esc, formatNumber, miniOrb, sfx } from './common.js';

export function boardHTML({ scope = 'today', tabs = true, title = '', cls = '' } = {}) {
  return `<section class="arena-board ${cls}" data-scope="${scope}">
    ${title || tabs ? `<header class="arena-board-head">${title ? `<h3>${esc(title)}</h3>` : ''}${tabs ? `<div class="arena-tabs" role="tablist">
      <button type="button" class="arena-tab${scope === 'today' ? ' is-active' : ''}" role="tab" aria-selected="${scope === 'today'}" data-scope="today">${T.board.today}</button>
      <button type="button" class="arena-tab${scope === 'event' ? ' is-active' : ''}" role="tab" aria-selected="${scope === 'event'}" data-scope="event">${T.board.event}</button>
    </div>` : ''}</header>` : ''}
    <ol class="arena-rows" aria-live="polite"></ol>
    <p class="fine arena-board-note" hidden></p>
  </section>`;
}

function rowHTML(e, app, { me, unit }) {
  const m = app.mascot(e.mascotId);
  const medal = e.rank <= 3 ? ` rank-${e.rank}` : '';
  return `<li class="arena-row${medal}${me ? ' is-me' : ''}" data-id="${esc(e.id)}">
    <span class="ar-rank">${e.rank}</span>${miniOrb(m)}<span class="ar-name">${esc(e.name)}</span>
    <span class="ar-score" data-score="${e.score}">${formatNumber(e.score)}${unit ? ` <small>${esc(unit)}</small>` : ''}</span></li>`;
}

/**
 * @param {HTMLElement} root `.arena-board`
 * @param {object} ctx ekran bağlamı
 * @param {object} app
 * @param {{ gameId: string, limit?: number, playerId?: string, unit?: string, refreshSec?: number, onData?: Function }} opts
 */
export function mountBoard(root, ctx, app, { gameId, limit = app.config.leaderboard.limit, playerId, unit = '', refreshSec = app.config.leaderboard.refreshSec, onData } = {}) {
  const list = root.querySelector('.arena-rows');
  const note = root.querySelector('.arena-board-note');
  let scope = root.dataset.scope || 'today';
  let seq = 0;
  const prevScores = new Map();

  function render(data) {
    const first = new Map([...list.children].map((li) => [li.dataset.id, li.getBoundingClientRect().top]));
    const rows = data.entries.map((e) => rowHTML(e, app, { me: playerId && e.playerId === playerId, unit }));
    const mineOutside = data.player && data.player.rank > data.entries.length;
    if (mineOutside) rows.push(`<li class="arena-sep" aria-hidden="true"></li>${rowHTML({ ...data.player.entry, rank: data.player.rank }, app, { me: true, unit })}`);
    list.innerHTML = rows.length ? rows.join('') : `<li class="arena-empty">${T.board.empty}</li>`;
    [...list.querySelectorAll('.arena-row')].forEach((li) => {
      const id = li.dataset.id;
      const was = first.get(id);
      const now = li.getBoundingClientRect().top;
      if (was !== undefined && was !== now) {
        li.animate([{ transform: `translateY(${was - now}px)` }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' });
      } else if (was === undefined && first.size) {
        li.animate([{ opacity: 0, transform: 'translateX(3vmin)' }, { opacity: 1, transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
      const score = li.querySelector('.ar-score');
      const to = Number(score.dataset.score);
      const from = prevScores.get(id);
      if (from !== undefined && from !== to) countScore(score, from, to, unit);
      prevScores.set(id, to);
    });
    const me = list.querySelector('.arena-row.is-me');
    if (me) {
      const top = me.offsetTop, bottom = top + me.offsetHeight;
      if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) list.scrollTop = Math.max(0, bottom - list.clientHeight + 4);
    }
    note.textContent = data.stale ? T.board.stale : app.api.mode === 'local' ? T.board.deviceOnly : '';
    note.hidden = !note.textContent;
    onData?.(data, scope);
  }

  function countScore(node, from, to, u) {
    const t0 = performance.now();
    ctx.raf((t) => {
      const k = Math.min(1, (t - t0) / 700);
      node.innerHTML = `${formatNumber(from + (to - from) * (1 - Math.pow(1 - k, 3)))}${u ? ` <small>${esc(u)}</small>` : ''}`;
      return k < 1;
    });
  }

  async function refresh() {
    const mine = ++seq;
    try {
      const data = await app.api.leaderboard(gameId, { scope, limit, playerId });
      if (mine === seq && ctx.alive) render(data);
    } catch {
      if (mine === seq && ctx.alive) { note.hidden = false; note.textContent = T.board.stale; }
    }
  }

  root.addEventListener('click', (e) => {
    const tab = e.target.closest('.arena-tab');
    if (!tab || tab.dataset.scope === scope) return;
    scope = tab.dataset.scope;
    root.dataset.scope = scope;
    root.querySelectorAll('.arena-tab').forEach((t) => { const on = t === tab; t.classList.toggle('is-active', on); t.setAttribute('aria-selected', String(on)); });
    sfx(app, 'tap');
    list.innerHTML = '';
    prevScores.clear();
    refresh();
  });

  refresh();
  if (refreshSec > 0) ctx.interval(refresh, refreshSec * 1000);
  return { refresh, get scope() { return scope; } };
}

/**
 * Oyuna verilecek "tablo lideri" ipucu (spec 04 §5: lider verisi INTRO'da çekilir, oyun sırasında istek atılmaz; K-55).
 * INTRO ve skor ekranındaki tablonun son gösterdiği #1 saklanır; `play` bunu `props.leader` olarak verir.
 */
export function rememberLeader(app, gameId, data, scope) {
  const top = data?.entries?.[0];
  app.leaderHint = { gameId, scope, leader: top ? { score: top.score, name: top.name, playerId: top.playerId } : null };
}
