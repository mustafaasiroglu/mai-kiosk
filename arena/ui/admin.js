/**
 * Yönetici paneli (spec 01 §9, karar K-16): kioskun ⚙ panelindeki "Yıldız Arena" öğesinden açılır.
 * PIN (ekran rakam tuşları) sunucuda doğrulanır; yerel modda config'teki herkese açık kiosk PIN'i (K-35).
 */
import { T } from '../core/text.js';
import { watchIdle } from '../core/idle.js';
import { scrHead, gameInfo, sfx, setHeaderTitle, esc, formatNumber, kioskId } from './common.js';
import { digitPadHTML, keyboardHTML, mountKeyboard, applyKey } from './keyboard.js?v=3';

const PERF = [['auto', 'Otomatik'], ['on', 'Açık'], ['off', 'Kapalı']];
const STATUS = { pass: 'Geçti', block: 'Engelledi', reserved: 'Ayrılmış isim', format: 'Biçim hatası', error: 'Hata', timeout: 'Zaman aşımı', skipped: 'Atlandı (tanımlı değil)', not_run: 'Çalışmadı' };
const CODE = { ok: 'uygun', blocked: 'uygunsuz', reserved: 'ayrılmış', format: 'biçim hatası' };
const LEVEL = { full: 'tam doğrulama', partial: 'kısmi doğrulama', local: 'yalnız yerel liste' };
const STORE = { file: 'dosya (bu bilgisayar)', table: 'Azure Table', local: 'yerel' };
const time = (iso) => { try { return new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)); } catch { return iso; } };
const toggle = (on, label, data) => `<button type="button" class="toggle-chip${on ? ' is-on' : ''}" role="switch" aria-checked="${on}" ${data}><span class="tg"><i></i></span>${esc(label)}</button>`;

export function mount(el, ctx, params, app) {
  // Boşta kalan yönetim paneli kapanır (QA B-2): Arena ekranları gibi 45 sn; PIN yeniden istenir.
  watchIdle(ctx, app.config.idle.arenaScreensSec, () => App.home());
  setHeaderTitle(`${T.expName} · Yönetim`);
  let verifiedPin = '';
  const games = [...app.config.gameOrder, ...(app.dev ? ['_test'] : [])].map((id) => gameInfo(app, id));

  const pinView = () => {
    let draft = '';
    el.innerHTML = `${scrHead({ eyebrow: T.admin.eyebrow, title: T.admin.title, lead: T.admin.pinLead, center: true })}
      <div class="arena-pin rise" style="--i:3">
        <div class="arena-pin-dots" aria-live="polite"></div>
        <p class="arena-name-msg" role="alert"></p>
        ${digitPadHTML()}
        ${app.api.mode === 'local' ? `<p class="fine">${icon('info')} ${T.admin.localNote}</p>` : ''}
      </div>
      <div class="scr-foot"><button type="button" class="btn btn-glass" data-act="close">${icon('home')} Paneli kapat</button></div>`;
    const dots = el.querySelector('.arena-pin-dots');
    const msg = el.querySelector('.arena-name-msg');
    const draw = () => { dots.innerHTML = Array.from({ length: Math.max(4, draft.length) }, (_, i) => `<i class="${i < draft.length ? 'is-on' : ''}"></i>`).join(''); };
    let busy = false;
    const submit = async () => {
      if (busy || draft.length < 4) return;
      const submitted = draft;
      busy = true;
      try {
        await app.api.admin.verify(submitted);
      } catch (e) {
        if (!ctx.alive) return;
        sfx(app, 'error');
        msg.classList.add('is-error');
        msg.textContent = e.code === 'pin_locked' ? T.admin.pinLocked : e.code === 'pin_not_configured' ? T.admin.pinMissing : e.status === 0 ? T.errors.generic : T.admin.pinWrong;
        draft = ''; draw();
        dots.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-1.4vmin)' }, { transform: 'translateX(1.4vmin)' }, { transform: 'none' }], { duration: 360 });
        return;
      } finally { busy = false; }
      if (!ctx.alive) return;
      verifiedPin = submitted;
      draft = '';
      stopPinKeyboard();
      sfx(app, 'success');
      panelView();
    };
    const stopPinKeyboard = mountKeyboard(el.querySelector('.arena-pad'), ctx, {
      digitsOnly: true,
      onKey: (k) => {
        if (busy) return;
        if (k === 'back') draft = draft.slice(0, -1);
        else if (/^[0-9]$/.test(k) && draft.length < 8) draft += k;
        msg.textContent = '';
        draw();
      },
      onSubmit: submit,
      onBack: () => App.home(),
      sound: () => sfx(app, 'key'),
    });
    draw();
  };

  async function panelView() {
    const st = app.status();
    const srv = app.api.server || {};
    const kid = kioskId(app);
    el.innerHTML = `${scrHead({ eyebrow: T.admin.eyebrow, title: T.admin.title })}
      <div class="arena-admin">
        <section class="arena-admin-card rise" style="--i:2"><h3>${icon('cpu')} Durum</h3>
          <ul class="arena-admin-facts">
            <li><small>Mod</small><b>${app.api.mode === 'server' ? `Sunucu · ${esc(STORE[srv.store] || srv.store || STORE.file)}` : 'Yerel (backend yok)'}</b></li>
            <li><small>Content Safety</small><b>${app.api.mode === 'server' ? (srv.moderation?.contentSafety === 'configured' ? 'Tanımlı' : 'Eksik') : 'Kapalı'}</b></li>
            <li><small>Foundry</small><b>${app.api.mode === 'server' ? (srv.moderation?.foundry === 'configured' ? 'Tanımlı' : 'Eksik') : 'Kapalı'}</b></li>
            <li><small>Gönderilmeyi bekleyen</small><b data-outbox>${app.api.outbox.size}</b></li>
          </ul>
          ${app.api.mode === 'local' ? `<p class="fine">${icon('info')} ${T.admin.localNote}</p>` : ''}
        </section>
        <section class="arena-admin-card rise" style="--i:3"><h3>${icon('grid')} Arena ve oyunlar</h3>
          <div class="arena-admin-toggles">${toggle(st.enabled, 'Yıldız Arena', 'data-set="enabled"')}
            ${games.map((g) => toggle(st.games[g.id] !== false, g.title, `data-set-game="${g.id}"`)).join('')}</div>
        </section>
        <section class="arena-admin-card rise" style="--i:4"><h3>${icon('settings')} Kiosk</h3>
          <div class="arena-admin-toggles">${toggle(st.audio, 'Ses', 'data-set="audio"')}</div>
          <div class="arena-admin-seg"><small>Performans modu</small>${PERF.map(([v, l]) => `<button type="button" class="chip${st.perfMode === v ? ' is-active' : ''}" data-perf="${v}">${l}</button>`).join('')}</div>
          <div class="arena-admin-seg"><small>Kiosk kimliği</small>${[1, 2, 3, 4, 5, 6].map((n) => `<button type="button" class="chip${kid === `kiosk-${n}` ? ' is-active' : ''}" data-kiosk="kiosk-${n}">${n}</button>`).join('')}</div>
        </section>
        <section class="arena-admin-card rise" style="--i:5"><h3>${icon('restart')} Liderlik tablosunu sıfırla</h3>
          <div class="arena-admin-seg">${games.map((g) => `<button type="button" class="chip" data-reset="${g.id}">${esc(g.title)}</button>`).join('')}<button type="button" class="chip" data-reset="all">Tümü</button></div>
          <p class="fine">${icon('info')} İki adımlı onay ister. Geri alınamaz.</p>
        </section>
        <section class="arena-admin-card is-wide rise" style="--i:6"><h3>${icon('shield')} Son 50 kayıt</h3>
          <div class="btn-row"><button type="button" class="btn btn-glass" data-act="csv">${icon('download')} CSV dışa aktar</button><button type="button" class="btn btn-glass" data-act="reload">${icon('refresh')} Yenile</button></div>
          <ol class="arena-admin-recent"><li class="arena-empty">Yükleniyor…</li></ol>
        </section>
        <section class="arena-admin-card is-wide rise" style="--i:7"><h3>${icon('search')} Moderasyon testi</h3>
          <div class="name-field"><div class="name-input arena-name-input" data-empty="true">${icon('user')}<span class="ni-text"></span><span class="caret"></span><span class="ni-ph">Bir isim yaz</span></div></div>
          ${keyboardHTML({ okLabel: 'Dene' })}
          <div class="arena-admin-modres"></div>
        </section>
      </div>
      <div class="scr-foot"><button type="button" class="btn btn-glass" data-act="close">${icon('home')} Paneli kapat</button></div>`;
    loadRecent();

    let testName = '';
    const testInput = el.querySelector('.arena-admin .arena-name-input');
    const renderTest = () => { testInput.querySelector('.ni-text').textContent = testName; testInput.dataset.empty = String(!testName); };
    mountKeyboard(el.querySelector('.arena-admin .arena-kbd'), ctx, {
      onKey: (k) => { testName = applyKey(testName, k, { max: 24, maxSpaces: 4 }); renderTest(); },
      onSubmit: runTest,
      sound: () => sfx(app, 'key'),
      physical: true,
    });
    async function runTest() {
      if (!testName.trim()) return;
      const box = el.querySelector('.arena-admin-modres');
      box.innerHTML = `<p class="fine">Kontrol ediliyor…</p>`;
      try {
        const r = await app.api.admin.moderationTest(verifiedPin, testName.trim());
        const row = (label, x) => `<li class="is-${esc(x?.status || 'skipped')}"><small>${label}</small><b>${esc(STATUS[x?.status] || x?.status || '—')}</b>${x?.code && x.code !== 'ok' ? `<em>${esc(CODE[x.code] || x.code)}</em>` : ''}${x?.reason ? `<em>${esc(x.reason)}</em>` : ''}${x?.ms ? `<em>${x.ms} ms</em>` : ''}</li>`;
        box.innerHTML = `<ul class="arena-admin-layers">${row('Katman 1 · Yerel liste', r.local)}${row('Katman 2 · Content Safety', r.contentSafety)}${row('Katman 3 · Foundry', r.foundry)}</ul>
          <p class="arena-admin-decision"><b>${r.decision?.allowed ? 'Kabul' : 'Red'}</b>${r.decision?.moderation ? ` · ${esc(LEVEL[r.decision.moderation] || r.decision.moderation)}` : ''}${r.decision?.code && r.decision.code !== 'ok' ? ` · ${esc(CODE[r.decision.code] || r.decision.code)}` : ''}</p>`;
      } catch (e) { box.innerHTML = `<p class="arena-name-msg is-error">${esc(e.message || T.errors.generic)}</p>`; }
    }
  }

  async function loadRecent() {
    const ol = el.querySelector('.arena-admin-recent');
    if (!ol) return;
    try {
      const { entries } = await app.api.admin.recent(verifiedPin, 50);
      if (!ctx.alive) return;
      ol.innerHTML = entries.length ? entries.map((e) => `<li class="${e.hidden ? 'is-hidden' : ''}"><span class="t">${esc(time(e.finishedAt))}</span><span class="g">${esc(gameInfo(app, e.gameId).title)}</span><b class="n">${e.moderation === 'local' ? '<span class="arena-warn" title="Yalnız yerel liste ile doğrulandı">⚠</span> ' : ''}${esc(e.name)}</b><span class="s">${formatNumber(e.score)}</span><button type="button" class="chip" data-hide="${esc(e.id)}" data-hidden="${e.hidden}">${e.hidden ? 'Göster' : 'Gizle'}</button></li>`).join('')
        : '<li class="arena-empty">Henüz kayıt yok.</li>';
      const ob = el.querySelector('[data-outbox]');
      if (ob) ob.textContent = String(app.api.outbox.size);
    } catch (e) { ol.innerHTML = `<li class="arena-empty">${esc(e.message || T.errors.generic)}</li>`; }
  }

  async function saveSettings(patch, btn) {
    try {
      await app.api.admin.settings(verifiedPin, patch);
      await app.api.refreshServerConfig();
      app.syncHub();
      sfx(app, 'select');
      return true;
    } catch (e) {
      sfx(app, 'error');
      Toast.show(e.message || T.errors.generic);
      if (btn) btn.classList.toggle('is-on');
      return false;
    }
  }

  function confirmReset(gameId) {
    const label = gameId === 'all' ? 'Tüm oyunların' : `${gameInfo(app, gameId).title}`;
    Modal.open({
      title: 'Liderlik tablosu sıfırlansın mı?',
      html: `<p class="lead">${esc(label)} kayıtları silinecek.</p>`,
      cls: 'center',
      actions: [
        { label: 'Vazgeç' },
        { label: 'Devam et', kind: 'primary', keepOpen: true, onClick: () => {
          Modal.open({
            title: 'Son onay',
            html: `<p class="lead">${esc(label)} tablosu kalıcı olarak silinecek. Geri alınamaz.</p>`,
            cls: 'center',
            actions: [
              { label: 'Vazgeç' },
              { label: 'Evet, sıfırla', kind: 'primary', onClick: async () => {
                try { const r = await app.api.admin.reset(verifiedPin, gameId); Toast.show(`${r.removed} kayıt silindi.`); loadRecent(); }
                catch (e) { Toast.show(e.message || T.errors.generic); }
              } },
            ],
          });
        } },
      ],
    });
  }

  el.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-act="close"]')) { sfx(app, 'tap'); App.home(); return; }
    if (t.closest('[data-act="reload"]')) { sfx(app, 'tap'); loadRecent(); return; }
    if (t.closest('[data-act="csv"]')) {
      sfx(app, 'tap');
      try {
        const blob = await app.api.admin.exportCsv(verifiedPin);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `yildiz-arena-${app.config.eventId}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (err) { Toast.show(err.message || T.errors.generic); }
      return;
    }
    const set = t.closest('[data-set]');
    if (set) { set.classList.toggle('is-on'); set.setAttribute('aria-checked', String(set.classList.contains('is-on'))); await saveSettings({ [set.dataset.set]: set.classList.contains('is-on') }, set); return; }
    const sg = t.closest('[data-set-game]');
    if (sg) { sg.classList.toggle('is-on'); sg.setAttribute('aria-checked', String(sg.classList.contains('is-on'))); await saveSettings({ games: { [sg.dataset.setGame]: sg.classList.contains('is-on') } }, sg); return; }
    const pf = t.closest('[data-perf]');
    if (pf) { if (await saveSettings({ perfMode: pf.dataset.perf })) el.querySelectorAll('[data-perf]').forEach((b) => b.classList.toggle('is-active', b === pf)); return; }
    const kb = t.closest('[data-kiosk]');
    if (kb) { try { localStorage.setItem('arena.kioskId', kb.dataset.kiosk); } catch { /* yok say */ } el.querySelectorAll('[data-kiosk]').forEach((b) => b.classList.toggle('is-active', b === kb)); sfx(app, 'select'); return; }
    const rs = t.closest('[data-reset]');
    if (rs) { sfx(app, 'tap'); confirmReset(rs.dataset.reset); return; }
    const hd = t.closest('[data-hide]');
    if (hd) {
      sfx(app, 'tap');
      try { await app.api.admin.hide(verifiedPin, hd.dataset.hide, hd.dataset.hidden !== 'true'); loadRecent(); }
      catch (err) { Toast.show(err.message || T.errors.generic); }
    }
  });
  pinView();
}
