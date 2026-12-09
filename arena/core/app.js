/**
 * Yıldız Arena uygulama girişi (tembel yüklenir; `arena-boot.js` ilk Arena ekranında `import()` eder).
 * Ekranlar `SCREENS['arena.*']` üzerinden mevcut `App.go` geçişleriyle açılır (K-29).
 */
import { compileList } from '../moderation/normalize.js';
import { createApi } from './api.js';
import { clearPlayer, clearDraft } from './player.js';
import { registry } from '../games/registry.js';
import * as lobby from '../ui/lobby.js?v=5';
import * as intro from '../ui/intro.js?v=5';
import * as mascot from '../ui/mascot.js';
import * as name from '../ui/name.js';
import * as validating from '../ui/validating.js';
import * as play from '../ui/play.js';
import * as result from '../ui/result.js?v=5';
import * as leaders from '../ui/leaders.js?v=5';
import * as tv from '../ui/tv.js';
import * as admin from '../ui/admin.js?v=3';

const VIEWS = { lobby, intro, mascot, name, validating, play, result, leaders, tv, admin };

export const app = {
  config: null,
  api: null,
  compiled: null,
  registry,
  dev: false,
  boot: null,
  lastResult: null,
  status() { return this.api.status(); },
  mascot(id) { const list = this.config.mascots; return list.find((m) => m.id === id) || list[0]; },
  lobbyGames() { return [...this.config.gameOrder, ...(this.dev ? ['_test'] : [])]; },
  /** Hub kartını Arena'nın güncel açık/kapalı durumuna göre eşitler (yönetici değişikliğinden sonra). */
  syncHub() { this.boot?.setEnabled(this.status().enabled); },
};

let ready = null;

/**
 * Kioskun ortak bileşenleri (Modal düğmeleri, ekran klavyesi) dokunuş sesini doğrudan `Sound`'dan çalar. Arena
 * ekranlarındayken Arena ses ayarı kapalıysa bu efektler susturulur (QA B-5); kioskun diğer ekranları etkilenmez.
 */
function muteKioskSoundsWhenArenaQuiet() {
  if (typeof Sound === 'undefined' || Sound.__arenaQuiet) return;
  for (const name of ['tap', 'key', 'select', 'tick', 'success', 'error', 'shutter']) {
    const play = Sound[name];
    if (typeof play !== 'function') continue;
    Sound[name] = function arenaAwareSound(...args) {
      if (String(App.cur?.id || '').startsWith('arena.') && app.api && !app.status().audio) return undefined;
      return play.apply(this, args);
    };
  }
  Sound.__arenaQuiet = true;
}

export function init(boot) {
  if (ready) return ready;
  ready = (async () => {
    app.boot = boot;
    app.config = boot.config;
    app.dev = !!boot.dev;
    const res = await fetch(new URL('moderation/name-blocklist.tr-en.json', boot.base), { cache: 'no-cache' });
    if (!res.ok) throw new Error('İsim listesi yüklenemedi.');
    app.compiled = compileList(await res.json());
    app.api = createApi({ config: app.config, compiled: app.compiled, apiBase: boot.apiBase, server: boot.server, log: (...a) => console.info('[arena]', ...a) });
    muteKioskSoundsWhenArenaQuiet();
    if (app.api.mode === 'server') {
      app.api.outbox.flush().catch(() => {});
      setInterval(() => app.api.outbox.flush().catch(() => {}), (app.config.runs?.outboxRetrySec || 15) * 1000);
    }
    return app;
  })();
  ready.catch(() => { ready = null; });
  return ready;
}

export async function mount(view, el, ctx, params, boot) {
  await init(boot);
  if (!ctx.alive) return;
  const v = VIEWS[view];
  if (!v) throw new Error(`Bilinmeyen Arena ekranı: ${view}`);
  v.mount(el, ctx, params || {}, app);
}

/** Arena'dan çıkıldığında (hub, boşta sıfırlama) sıradaki kişi öncekinin adıyla oynamasın (spec 01 §1). */
export function onLeaveArena() {
  clearPlayer();
  clearDraft();
  app.lastResult = null;
}
