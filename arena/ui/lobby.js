/**
 * Arena Lobisi (spec 00 §4): 3 büyük oyun kartı + mini ilk 3 + "Tüm liderlik tabloları" + Copilot chip'i. Lobide 90 sn → Hub.
 * Kart üstünde oyunun kendi attract render'ı (sessiz, düşük FPS) canlı önizleme olarak döner; performans modunda statik
 * görsel kalır. Lobiden çıkınca, kart seçilince veya sekme gizlenince önizlemeler durur (K-52).
 */
import { T } from '../core/text.js';
import { watchIdle } from '../core/idle.js';
import { getPlayer, clearPlayer } from '../core/player.js';
import { scrHead, copilotChip, gameInfo, go, sfx, setHeaderTitle, esc, formatNumber, miniOrb } from './common.js?v=5';
import { gameArt } from './glyphs.js';
import { loadProductImage, loadMascotImage, perfModeOn, gameSettings } from './assets.js';

function cardHTML(info, i, dev) {
  const state = !info.def ? 'soon' : info.available ? 'ready' : 'off';
  return `<button type="button" class="choice arena-game-card rise" style="--i:${3 + i}" data-game="${info.id}" data-state="${state}"${state === 'ready' ? '' : ' aria-disabled="true"'}>
    <div class="arena-game-art">${gameArt(info.id)}</div>
    <div class="arena-game-body">
      <div class="exp-tags"><span class="tag">${info.id === '_test' ? T.lobby.devBadge : 'Oyun'}</span>${info.durationLabel ? `<span class="tag soft">${icon('clock')} ${esc(info.durationLabel)}</span>` : ''}</div>
      <h3>${esc(info.title)}</h3>
      <p>${esc(info.tagline)}</p>
      <ol class="arena-mini" data-mini="${info.id}"><li class="arena-mini-empty">${T.lobby.empty}</li></ol>
      <div class="arena-game-cta">${state === 'ready' ? `<span class="btn btn-primary">${T.lobby.play} ${icon('arrowRight')}</span>` : (state === 'off' ? `<span class="chip">${icon('lock')} ${T.lobby.off}</span>` : `<span class="chip">${icon('clock')} ${T.lobby.soon}</span>`)}</div>
    </div>
  </button>`;
}

function miniHTML(entries, app, unit) {
  if (!entries?.length) return `<li class="arena-mini-empty">${T.lobby.empty}</li>`;
  return entries.map((e) => `<li class="arena-mini-row rank-${e.rank}"><span class="ar-rank">${e.rank}</span>${miniOrb(app.mascot(e.mascotId))}<span class="ar-name">${esc(e.name)}</span><span class="ar-score">${formatNumber(e.score)}${unit === 'kat' ? ' <small>kat</small>' : ''}</span></li>`).join('');
}

export function mount(el, ctx, params, app) {
  setHeaderTitle(T.expName);
  const player = getPlayer();
  const ids = app.lobbyGames();
  const infos = ids.map((id) => gameInfo(app, id));
  el.innerHTML = `${scrHead({ eyebrow: T.lobby.eyebrow, title: T.lobby.title, lead: T.lobby.lead })}
    ${player ? `<div class="arena-keep rise" style="--i:2">${miniOrb(app.mascot(player.mascotId))}<span><b>${esc(player.name)}</b> olarak oynuyorsun</span><button type="button" class="link-btn" data-act="forget">Değiştir</button></div>` : ''}
    <div class="arena-lobby" style="--n:${infos.length}">${infos.map((info, i) => cardHTML(info, i)).join('')}</div>
    <div class="scr-foot between arena-lobby-foot">
      <button type="button" class="btn btn-glass rise" style="--i:8" data-act="leaders">${icon('award')} ${T.lobby.all}</button>
      ${copilotChip(8)}
    </div>`;

  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="leaders"]')) { sfx(app, 'tap'); go('leaders'); return; }
    if (e.target.closest('[data-act="forget"]')) { sfx(app, 'tap'); clearPlayer(); App.go('arena.lobby'); return; }
    const card = e.target.closest('[data-game]');
    if (!card) return;
    if (card.dataset.state !== 'ready') { sfx(app, 'error'); card.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-1vmin)' }, { transform: 'translateX(1vmin)' }, { transform: 'none' }], { duration: 320 }); return; }
    sfx(app, 'select');
    stopAttracts();
    card.classList.add('is-selected');
    el.querySelector('.arena-lobby').classList.add('has-selection');
    ctx.timeout(() => go('intro', { gameId: card.dataset.game }), 260);
  });

  const gamesKey = () => JSON.stringify(app.status().games);
  const shownGames = gamesKey();
  const refresh = async () => {
    // Başka kiosktan yapılan yönetim değişikliği (oyun / Arena aç-kapat) 10 sn içinde yansır (QA J2).
    if (app.api.mode === 'server') {
      await app.api.refreshServerConfig();
      if (!ctx.alive) return;
      if (!app.status().enabled) { app.syncHub(); App.home(); return; }
      if (gamesKey() !== shownGames) { App.go('arena.lobby'); return; }
    }
    const data = await app.api.summary({ scope: 'today', limit: 3, games: ids }).catch(() => null);
    if (!data || !ctx.alive) return;
    for (const info of infos) {
      const ol = el.querySelector(`[data-mini="${info.id}"]`);
      const entries = data.games?.[info.id]?.entries;
      if (ol && entries) ol.innerHTML = miniHTML(entries, app, info.scoreUnit);
    }
  };
  refresh();
  ctx.interval(refresh, app.config.leaderboard.refreshSec * 1000);

  // Canlı önizlemeler (K-52). Her önizleme ayrı yüklenir; biri hata verirse statik görsel kalır.
  const attracts = [];
  let attractsStopped = false;
  const debug = (window.ArenaBoot ||= {}).debug ||= { attractLive: 0, attractMounted: 0 };
  const sync = () => { debug.attractLive = attracts.length; };
  function stopAttracts() {
    attractsStopped = true;
    while (attracts.length) {
      const a = attracts.pop();
      try { a.inst?.destroy(); } catch (e) { console.warn('[arena] önizleme kapatılamadı', e); }
      a.host.remove();
    }
    sync();
  }
  async function startAttracts() {
    for (const info of infos) {
      if (!info.available || typeof info.def?.attract !== 'function') continue;
      const art = el.querySelector(`.arena-game-card[data-game="${info.id}"] .arena-game-art`);
      if (!art) continue;
      let mod;
      try { mod = await info.def.attract(); } catch (e) { console.warn('[arena] önizleme yüklenemedi', info.id, e); continue; }
      if (!ctx.alive || attractsStopped) return;
      if (attracts.length) { await ctx.sleep(320); if (!ctx.alive || attractsStopped) return; }
      const host = document.createElement('div');
      host.className = 'arena-attract';
      host.setAttribute('aria-hidden', 'true');
      art.appendChild(host);
      try {
        const inst = mod.default.mount(host, {
          attract: true, maxFps: 30, muted: true, perfMode: false,
          products: app.config.products, config: gameSettings(app, info.def),
          seed: (crypto.getRandomValues(new Uint32Array(1))[0] >>> 0), loadProductImage, loadMascotImage,
          mascot: app.config.mascots[(attracts.length + 1) % app.config.mascots.length],
        });
        attracts.push({ host, inst, id: info.id });
        debug.attractMounted++;
        sync();
        inst.start?.();
        requestAnimationFrame(() => host.classList.add('is-on'));
      } catch (e) { console.warn('[arena] önizleme başlatılamadı', info.id, e); host.remove(); }
    }
  }
  const onVisibility = () => attracts.forEach((a) => { try { document.hidden ? a.inst.pause?.() : a.inst.resume?.(); } catch { /* isteğe bağlı */ } });
  document.addEventListener('visibilitychange', onVisibility);
  ctx.cleanup(() => { document.removeEventListener('visibilitychange', onVisibility); stopAttracts(); });
  // Kartların giriş animasyonu (rise, ≈ 0,7 sn) bittikten sonra; önizlemeler 0,32 sn arayla açılır (Faz 4, K-100)
  if (!perfModeOn(app)) ctx.timeout(startAttracts, 700);
  watchIdle(ctx, app.config.idle.lobbySec, () => { clearPlayer(); App.home(); });
}
