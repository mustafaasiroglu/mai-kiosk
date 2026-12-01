var KioskSession = (() => {
  const root = new URL('./', document.currentScript.src);
  let activeFrame, onLeave;
  let host;
  try {
    if (window.parent !== window && window.parent.location.origin === location.origin && window.parent.KioskSession?.owns(window)) {
      host = window.parent.KioskSession;
    }
  } catch (error) {
    if (error.name !== 'SecurityError') throw error;
  }

  function show(view, openSettings) {
    if (!['kiosk', 'chat', 'cowork'].includes(view)) throw new Error('Bilinmeyen kiosk arayüzü.');
    const kiosk = view === 'kiosk';
    const address = kiosk ? new URL(root) : new URL(`copilot/?ui=${view}`, root);
    if (address.origin !== location.origin) throw new Error('Arayüz yalnızca aynı sitede açılabilir.');
    if (location.protocol === 'file:') { location.assign(address.href); return; }
    const source = new URL(address);
    if (openSettings) source.searchParams.set('settings', 'open');

    const frame = document.createElement('iframe');
    frame.className = 'kiosk-session-view';
    frame.dataset.sessionView = view;
    if (openSettings) frame.dataset.continueSettings = 'true';
    frame.title = kiosk ? 'Kiosk' : 'Copilot';
    frame.src = source.href;
    frame.referrerPolicy = 'same-origin';

    if (!activeFrame) {
      const base = document.querySelector('base') || document.createElement('base');
      base.href = document.baseURI;
      if (!base.isConnected) document.head.append(base);
      const styles = document.createElement('style');
      styles.textContent = `
        body.kiosk-session-host > :not(.kiosk-session-view) { display: none !important; }
        .kiosk-session-view { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; }
      `;
      document.head.append(styles);
    }
    history.replaceState(history.state, '', address);
    const previous = activeFrame;
    if (!previous) onLeave?.();
    activeFrame = frame;
    document.title = kiosk ? 'Yıldız Holding ve Microsoft · Yapay Zekâ Deneyim Alanı' : 'Copilot · Yıldız Holding ve Microsoft';
    if (previous) previous.replaceWith(frame);
    else {
      document.body.append(frame);
      document.body.classList.add('kiosk-session-host');
    }
    frame.focus();
  }

  return {
    get fullscreenDocument() { return host ? host.fullscreenDocument : document; },
    setCleanup(callback) { onLeave = callback; },
    takeSettingsContinuation() {
      const frame = window.frameElement;
      if (frame?.dataset.continueSettings !== 'true') return false;
      delete frame.dataset.continueSettings;
      return true;
    },
    owns(source) { return Boolean(activeFrame && activeFrame.contentWindow === source); },
    switchFrom(source, view, openSettings) {
      if (!this.owns(source)) throw new Error('Bu arayüz ortak kiosk oturumuna bağlı değil.');
      show(view, openSettings);
    },
    show(view, { openSettings = false } = {}) {
      if (host) {
        onLeave?.();
        host.switchFrom(window, view, openSettings);
      } else show(view, openSettings);
    },
  };
})();
