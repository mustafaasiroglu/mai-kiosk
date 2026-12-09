/*
 * Yıldız Arena — önyükleyici (klasik betik; kiosk-engine.js ve deneyim betiklerinden sonra, boot()'tan önce yüklenir).
 * kiosk-engine.js'e dokunmadan (karar K-04): EXPS / EXP_ORDER / SCREENS kaydı; expArt, boot ve App.go sarmalama;
 * #/arena… rotaları (K-03); ⚙ paneline "Yıldız Arena" öğesi (K-16); özellik bayrağı (K-06). Ekranların kodu ve
 * stilleri ilk Arena ekranında tembel yüklenir (K-05). Gizli değer içermez.
 */
(() => {
  'use strict';
  if (typeof EXPS === 'undefined' || typeof SCREENS === 'undefined' || typeof App === 'undefined' || typeof boot !== 'function') return;

  const VERSION = '5';
  const base = new URL('./', document.currentScript.src);
  let apiBase = new URL('../api/arena/', base);
  let publicApi = false;
  const query = new URLSearchParams(location.search);
  try {
    if (query.get('arena-dev') === '1') sessionStorage.setItem('arena.dev', '1');
    if (query.get('arena-dev') === '0') sessionStorage.removeItem('arena.dev');
  } catch { /* depolama kapalı olabilir */ }
  const dev = (() => { try { return sessionStorage.getItem('arena.dev') === '1'; } catch { return false; } })();
  // serverStatus: 'ok' (sunucu modu) | 'absent' (404: backend yok → yerel mod) | 'pending' (zaman aşımı / ağ hatası:
  // yanıt gelene dek Arena gizli kalır ve arka planda yeniden denenir; K-80, QA B-1).
  const state = { enabled: false, config: null, server: null, serverStatus: 'pending', staticPending: true, glyphs: null, app: null, booted: false, pendingHash: null };

  EXPS.arena = {
    id: 'arena', name: 'Yıldız Arena', tag: 'Oyun', duration: '≈ 1 dk', start: 'arena.lobby',
    steps: ['Maskot', 'İsim', 'Oyna', 'Skor'], c1: '#22D3EE', c2: '#8B5CF6',
    desc: 'Üç mini oyun, tek hedef: zirve. Maskotunu seç, adını yaz, liderlik tablosuna yerleş.',
  };

  const bootInfo = () => ({ config: state.config, server: state.server, base, apiBase, dev, version: VERSION, setEnabled });

  function loadCss() {
    if (document.querySelector('link[data-arena-css]')) return Promise.resolve();
    return new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL(`arena.css?v=${VERSION}`, base).href;
      link.dataset.arenaCss = '';
      link.onload = resolve;
      link.onerror = resolve;
      document.head.appendChild(link);
    });
  }

  function load() {
    if (!state.app) {
      state.app = Promise.all([import(`./core/app.js?v=${VERSION}`), loadCss()]).then(([m]) => m);
      state.app.catch(() => { state.app = null; });
    }
    return state.app;
  }

  const BUSY_VIEWS = ['validating', 'play', 'tv'];
  const VIEWS = [
    ['lobby', 'Yıldız Arena', 0], ['intro', 'Oyun tanıtımı', 0], ['mascot', 'Maskot seçimi', 1], ['name', 'İsim', 2],
    ['validating', 'İsim kontrolü', 2], ['play', 'Oyun', 3], ['result', 'Skor', 4], ['leaders', 'Liderlik tabloları', 0],
    ['tv', 'TV modu', 0], ['admin', 'Arena yönetimi', 0],
  ];
  for (const [view, title, step] of VIEWS) {
    SCREENS[`arena.${view}`] = {
      // Oyun, doğrulama ve TV'de işlem sürer (⚙ kapalı, global boşta sayacı yok); diğer Arena ekranlarında yalnız
      // Arena'nın kendi süreleri (45 / 90 / 30 sn) geçerlidir ve ⚙ açılabilir (K-15, K-16).
      exp: 'arena', step, title, noIdle: BUSY_VIEWS.includes(view), arenaIdle: true,
      guard: () => (view === 'admin' ? !publicApi : state.enabled) ? null : 'home',
      render: () => '<div class="arena-loading" aria-busy="true"><div class="spinner"></div><span>Yükleniyor…</span></div>',
      mount(el, ctx, params) {
        el.classList.add('arena-screen');
        load()
          .then((m) => m.mount(view, el, ctx, params, bootInfo()))
          .catch((err) => {
            console.error(err);
            if (ctx.alive) el.innerHTML = '<div class="scr-head center"><h2>Yıldız Arena açılamadı</h2><p class="lead">Sayfayı yenileyip tekrar dener misin?</p></div>';
          });
      },
    };
  }

  function computeEnabled() {
    if (!state.config || state.config.enabled === false || !state.glyphs) return false;
    if (state.serverStatus === 'pending') return false; // sunucu yanıtı gelmeden yerel moda düşülmez (B-1)
    if (state.server) return state.server.enabled !== false;
    try {
      const d = JSON.parse(localStorage.getItem('arena.store.v1') || 'null');
      if (d?.settings?.enabled === false) return false;
    } catch { /* yok say */ }
    return true;
  }

  function syncCard() {
    const i = EXP_ORDER.indexOf('arena');
    if (state.enabled && i < 0) EXP_ORDER.push('arena');
    if (!state.enabled && i >= 0) EXP_ORDER.splice(i, 1);
  }

  function setEnabled(on) {
    state.enabled = !!on && !!state.glyphs;
    syncCard();
  }

  /** 'ok' + veri | 'absent' (HTTP 404: backend yok, statik barındırma) | 'unreachable' (zaman aşımı, ağ hatası, 5xx). */
  async function probe(url, ms) {
    try {
      const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(ms) });
      if (res.status === 404) return { status: 'absent' };
      if (!res.ok) return { status: 'unreachable' };
      return { status: 'ok', data: await res.json() };
    } catch { return { status: 'unreachable' }; }
  }

  const RETRY_MS = [2000, 5000, 10000, 20000, 30000];
  function retryLater(tries, fn) { setTimeout(fn, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]); }

  function applyServer(r) {
    if (publicApi && !(r.status === 'ok' && r.data?.ok && ['file', 'table'].includes(r.data.store))) {
      state.serverStatus = 'pending'; // Açıkça ayarlanan ortak skor servisi yoksa sessizce cihaz moduna düşme.
    } else if (r.status === 'ok' && r.data?.ok) { state.server = r.data; state.serverStatus = 'ok'; }
    else if (r.status === 'ok' || r.status === 'absent') { state.server = null; state.serverStatus = 'absent'; }
    else state.serverStatus = 'pending';
  }

  /**
   * Durum değişince kartı eşitler. Açılıştan sonra yanıt geldiyse: bekleyen #/arena rotası (kullanıcı hâlâ hub'daysa)
   * uygulanır; yoksa hub yeniden çizilir (kart eklenir / kalkar). Arena kapalı çıkarsa bekleyen rota silinir.
   */
  function apply() {
    const was = state.enabled;
    state.enabled = computeEnabled();
    syncCard();
    if (!state.booted) return;
    const hash = resolving() ? null : state.pendingHash;
    if (hash) {
      state.pendingHash = null;
      if (state.enabled && App.cur?.id === 'home') {
        if (location.hash !== hash) history.replaceState(history.state, '', hash);
        route();
        return;
      }
      if (location.hash === hash) history.replaceState(history.state, '', location.pathname + location.search);
    }
    if (was !== state.enabled && App.cur?.id === 'home') App.go('home');
  }
  const resolving = () => state.staticPending || state.serverStatus === 'pending';

  function pollServer(tries) {
    retryLater(tries, async () => {
      applyServer(await probe(new URL('config', apiBase), 4000));
      apply();
      if (state.serverStatus === 'pending') pollServer(tries + 1);
    });
  }

  /**
   * Hub açıkken sunucu yapılandırması lobiyle aynı aralıkla (leaderboard.refreshSec, 10 sn) okunur: başka kiosktan Arena
   * kapatılınca kart kalkar, yeniden açılınca geri gelir (lobi bunu kendi yenilemesiyle yapar; K-80 (7), QA J2). Yalnız
   * sunucu modunda ve ortam Arena'ya izin veriyorsa; geçici ağ hatasında son bilinen durum korunur.
   */
  function watchHub() {
    const next = () => setTimeout(tick, Math.max(5, Number(state.config?.leaderboard?.refreshSec) || 10) * 1000);
    async function tick() {
      try {
        if (App.cur?.id !== 'home' || document.hidden || state.serverStatus !== 'ok' || state.server?.enabledEnv === false) return;
        const r = await probe(new URL('config', apiBase), 4000);
        if (r.status === 'ok' && r.data?.ok) { applyServer(r); apply(); }
      } finally { next(); }
    }
    next();
  }

  function pollStatic(tries) {
    retryLater(tries, async () => {
      const r = await probe(new URL(`arena.config.json?v=${VERSION}`, base), 4000);
      if (r.status !== 'unreachable') { await connect(r); return; }
      pollStatic(tries + 1);
    });
  }

  async function connect(cfg) {
    state.staticPending = false;
    state.config = cfg.data?.arena || null;
    if (!state.config) {
      state.serverStatus = 'absent';
      apply();
      return;
    }
    const remote = state.config.apiOrigin;
    if (remote != null && !['localhost', '127.0.0.1'].includes(location.hostname)) {
      try {
        const address = new URL(remote);
        if (address.protocol !== 'https:' || ![address.origin, address.origin + '/'].includes(remote)) throw new Error('origin');
        apiBase = new URL('/api/arena/', address);
        publicApi = true;
      } catch {
        console.error('[arena] apiOrigin yalnızca bir HTTPS kökeni olmalı.');
        state.config = null;
        state.serverStatus = 'absent';
        apply();
        return;
      }
    }
    applyServer(await probe(new URL('config', apiBase), 1200));
    if (state.serverStatus === 'pending') {
      if (publicApi) console.warn('[arena] Ortak skor sunucusuna ulaşılamadı, yeniden denenecek.');
      pollServer(0);
    }
    apply();
  }

  async function prepare() {
    const [cfg, glyphs] = await Promise.all([
      probe(new URL(`arena.config.json?v=${VERSION}`, base), 4000),
      import('./ui/glyphs.js'),
    ]);
    state.glyphs = glyphs;
    if (cfg.status === 'unreachable') pollStatic(0);
    else await connect(cfg);
  }

  const kioskExpArt = expArt;
  expArt = function arenaExpArt(id) {
    return id === 'arena' && state.glyphs ? state.glyphs.arenaCardArt() : kioskExpArt(id);
  };

  function leaveArena() {
    try { sessionStorage.removeItem('arena.player'); } catch { /* yok say */ }
    state.app?.then((m) => m.onLeaveArena()).catch(() => {});
  }

  function hashFor(id, params) {
    if (id === 'arena.lobby') return '#/arena';
    if (id === 'arena.leaders') return '#/arena/liderler';
    if (id === 'arena.tv') return '#/arena/tv';
    if (id?.startsWith('arena.') && id !== 'arena.admin' && params?.gameId) return `#/arena/${params.gameId}`;
    return null;
  }

  function syncHash() {
    const cur = App.cur;
    if (!cur || cur.id === 'arena.admin') return;
    const want = hashFor(cur.id, cur.params);
    if (want && location.hash !== want) history.replaceState(history.state, '', want);
    if (!want && location.hash.startsWith('#/arena')) history.replaceState(history.state, '', location.pathname + location.search);
  }

  function route() {
    const m = /^#\/arena(?:\/([A-Za-z0-9_-]+))?\/?$/.exec(location.hash);
    if (!m) return false;
    if (!state.enabled) {
      // Yapılandırma henüz gelmediyse rota beklenir (hub görünür); gelince uygulanır ya da Arena kapalıysa silinir (B-1).
      if (resolving() || !state.booted) { state.pendingHash = location.hash; return true; }
      history.replaceState(history.state, '', location.pathname + location.search);
      return true;
    }
    const seg = m[1];
    if (hashFor(App.cur?.id, App.cur?.params) === location.hash) return true;
    if (!seg) App.go('arena.lobby');
    else if (seg === 'liderler') App.go('arena.leaders');
    else if (seg === 'tv') App.go('arena.tv');
    else App.go('arena.intro', { gameId: seg });
    return true;
  }

  /**
   * ⚙ ayar paneline "Yıldız Arena" sekmesi (spec 01 §9: mevcut panel varsa yeni sekme; K-16). Panel aynı kökenli
   * iframe'dir (copilot/index.html); sekme ve bölüm, panel hazır olduğunda çalışma anında eklenir — copilot dosyaları değişmez.
   * Sekme geçişi panelin kendi genel `data-settings-tab` işleyicisiyle çalışır.
   */
  function injectSettingsTab() {
    const frame = typeof Settings !== 'undefined' ? Settings.shared?.querySelector('iframe') : null;
    let doc;
    try { doc = frame?.contentDocument; } catch { return; }
    const nav = doc?.querySelector('#settings .settings-nav');
    const content = doc?.querySelector('#settings .settings-content');
    if (!nav || !content || doc.getElementById('arenaTab')) return;
    // Ortam değişkeniyle kapalıysa (ARENA_ENABLED=false) yönetim paneli Arena'yı açamaz; sekme eklenmez (QA B-7).
    if (publicApi || (state.server && state.server.enabledEnv === false)) return;
    const tab = doc.createElement('button');
    Object.assign(tab, { type: 'button', id: 'arenaTab', textContent: 'Yıldız Arena', tabIndex: -1 });
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', 'false');
    tab.setAttribute('aria-controls', 'settingsArena');
    tab.dataset.settingsTab = 'arena';
    nav.appendChild(tab);
    const panel = doc.createElement('section');
    panel.id = 'settingsArena';
    panel.hidden = true;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', 'arenaTab');
    panel.innerHTML = `<h3>Yıldız Arena</h3>
      <p class="settings-help muted">Manage and control the overall gaming experience.</p>
      <p class="settings-help muted"> ${state.enabled ? '' : ''}  ${state.server ? '' : ''}</p>
      <button type="button" class="settings-save" id="arenaAdminOpen">Admin Panel</button>`;
    content.insertBefore(panel, doc.getElementById('settingsStatus'));
    panel.querySelector('#arenaAdminOpen').addEventListener('click', () => {
      Settings.closeShared();
      App.go('arena.admin');
    });
  }

  function afterBoot() {
    const kioskGo = App.go;
    App.go = function arenaGo(id, params) {
      const wasArena = this.cur?.def?.exp === 'arena';
      if (id === 'home') syncCard();
      const out = kioskGo.call(this, id, params);
      if (wasArena && !String(App.cur?.id || '').startsWith('arena.')) leaveArena();
      syncHash();
      return out;
    };
    window.addEventListener('message', (e) => {
      if (e.origin === location.origin && e.data?.type === 'kiosk-settings-ready') setTimeout(injectSettingsTab, 0);
    });
    if (typeof Idle !== 'undefined') {
      const kioskCheck = Idle.check;
      Idle.check = function arenaIdleCheck(...a) { return App.cur?.def?.arenaIdle ? undefined : kioskCheck.apply(this, a); };
    }
    document.addEventListener('pointerdown', (e) => {
      if (e.target.closest?.('.exp-card[data-go="arena.lobby"]')) load().catch(() => {});
    }, { capture: true, passive: true });
    window.addEventListener('hashchange', () => { route(); });
    state.booted = true;
    route();
    apply();
    watchHub();
  }

  const kioskBoot = boot;
  boot = function arenaBoot(...args) {
    if (/^#m\//.test(location.hash)) return kioskBoot.apply(this, args); // telefon sayfası: Arena yok
    const deadline = new Promise((resolve) => setTimeout(resolve, 1800));
    // Hazırlık 1,8 sn'yi aşarsa kiosk Arena'sız açılır; hazırlık sonra biterse `apply()` kartı ekler (B-1).
    Promise.race([prepare().catch((err) => console.warn('[arena] başlatılamadı', err)), deadline]).finally(() => {
      syncCard();
      kioskBoot.apply(this, args);
      afterBoot();
    });
    return undefined;
  };

  window.ArenaBoot = { get state() { return { enabled: state.enabled, mode: state.server ? 'server' : 'local', dev }; }, load, setEnabled };
})();
