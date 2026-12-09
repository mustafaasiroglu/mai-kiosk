/** İsim girişi (spec 01 §3): ekran klavyesi, 0/12 sayacı, anlık biçim hatası, Tamam yalnız biçim geçerliyse. */
import { T } from '../core/text.js';
import { watchIdle } from '../core/idle.js';
import { draft, clearPlayer } from '../core/player.js';
import { displayName, formatCheck, messageFor } from '../moderation/normalize.js';
import { scrHead, gameInfo, go, sfx, setHeaderTitle, esc, mascotOrb } from './common.js';
import { keyboardHTML, mountKeyboard, applyKey } from './keyboard.js';

const ARENA_KVKK = 'Yıldız Arena\'da yalnızca tabloda görünecek ismini (gerçek adın olmak zorunda değil) ve seçtiğin maskotu kaydederiz. İsim, uygunsuz içerik kontrolü için Azure AI Content Safety ve Microsoft Foundry\'ye yalnızca metin olarak gönderilir. Fotoğraf, telefon veya e-posta alınmaz; kayıtlar etkinlik sonunda silinir.';

export function mount(el, ctx, { gameId, name, error }, app) {
  const info = gameInfo(app, gameId);
  if (!info.available) { go('lobby'); return; }
  if (!draft.mascotId) { go('mascot', { gameId }); return; }
  setHeaderTitle(`${T.expName} · ${info.title}`);
  const limits = app.config.name;
  const nameLimits = { min: limits.minLength, max: limits.maxLength, maxSpaces: limits.maxSpaces };
  const m = app.mascot(draft.mascotId);
  let value = String(name ?? draft.name ?? '');

  el.innerHTML = `${scrHead({ eyebrow: T.name.eyebrow, title: T.name.title, lead: T.name.lead })}
    <div class="arena-name-grid">
      <div class="arena-name-side rise" style="--i:3">
        ${mascotOrb(m, 'arena-orb-xl')}
        <b class="arena-name-mascot">${esc(m.label)}</b>
        <button type="button" class="link-btn" data-act="mascot">${icon('restart')} Maskotu değiştir</button>
        <p class="fine arena-privacy">${icon('shield')}<span>${T.name.privacy} <button type="button" class="link-btn inline" data-act="kvkk">${T.name.consent}</button></span></p>
      </div>
      <div class="arena-name-main rise" style="--i:4">
        <div class="name-field">
          <div class="name-input arena-name-input" data-empty="true">${icon('user')}<span class="ni-text"></span><span class="caret"></span><span class="ni-ph">${T.name.placeholder}</span><span class="arena-counter" aria-live="polite">0/${limits.maxLength}</span></div>
          <form class="arena-mobile-name">
            <input class="arena-native-name" type="text" aria-label="${T.name.placeholder}" aria-describedby="arena-name-msg" placeholder="${T.name.placeholder}" maxlength="${limits.maxLength + limits.maxSpaces}" autocomplete="off" autocapitalize="characters" spellcheck="false">
            <button type="submit" class="btn btn-primary">${T.name.ok} ${icon('arrowRight')}</button>
          </form>
          <p id="arena-name-msg" class="arena-name-msg" role="alert"></p>
        </div>
        ${keyboardHTML()}
      </div>
    </div>
    <div class="scr-foot between arena-name-foot"><button type="button" class="btn btn-glass" data-act="back">${icon('arrowLeft')} ${T.name.back}</button><span></span></div>`;

  const input = el.querySelector('.arena-name-input');
  const text = input.querySelector('.ni-text');
  const counter = input.querySelector('.arena-counter');
  const msg = el.querySelector('.arena-name-msg');
  const ok = el.querySelector('.key.go');
  const form = el.querySelector('.arena-mobile-name');
  const native = form.querySelector('input');
  const mobileOk = form.querySelector('button');

  const render = (shake = false) => {
    text.textContent = value;
    input.dataset.empty = String(!value);
    const count = value.replace(/ /g, '').length;
    counter.textContent = `${count}/${limits.maxLength}`;
    if (native.value !== value) native.value = value;
    const reason = formatCheck(displayName(value), nameLimits);
    ok.disabled = mobileOk.disabled = !!reason;
    if (!error) msg.textContent = value && reason && reason !== 'max' ? messageFor('format', reason) : '';
    msg.classList.toggle('is-error', !!error);
    if (shake) { input.classList.remove('is-shake'); void input.offsetWidth; input.classList.add('is-shake'); }
  };
  const back = () => { sfx(app, 'tap'); draft.name = value; go('mascot', { gameId }); };
  const submit = () => {
    const display = displayName(value);
    if (formatCheck(display, nameLimits)) { sfx(app, 'error'); render(true); return; }
    draft.name = display;
    sfx(app, 'select');
    go('validating', { gameId, name: display });
  };
  native.addEventListener('input', () => { value = native.value; error = null; render(); });
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  mountKeyboard(el.querySelector('.arena-kbd'), ctx, {
    onKey: (k) => { const next = applyKey(value, k, nameLimits); if (next !== value) { value = next; error = null; render(); } },
    onSubmit: submit,
    onBack: back,
    sound: () => sfx(app, 'key'),
  });
  if (error) { msg.textContent = error; render(true); } else render();

  el.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'back' || act === 'mascot') back();
    if (act === 'kvkk') {
      sfx(app, 'tap');
      kvkkModal();
      const box = document.querySelector('#modal-root .kvkk-text');
      if (box) box.insertAdjacentHTML('afterbegin', `<p class="arena-kvkk"><b>${T.expName}:</b> ${esc(ARENA_KVKK)}</p>`);
    }
  });
  watchIdle(ctx, app.config.idle.arenaScreensSec, () => { clearPlayer(); draft.name = ''; draft.mascotId = null; go('lobby'); });
}
