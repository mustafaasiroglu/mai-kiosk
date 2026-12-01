var OperatorVault = (() => {
  if (window.parent !== window) {
    try {
      if (window.parent.location.origin === location.origin && window.parent.OperatorVault) return window.parent.OperatorVault;
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
    }
  }

  const storageKey = 'mai-kiosk-foundry';
  const fields = ['endpoint', 'key', 'webIQKey', 'imageModel', 'labModel', 'voice'];
  const sessionFields = [...fields, 'blobSas'];
  const storedFields = fields.filter(field => !['key', 'webIQKey'].includes(field));
  const format = 'kiosk-connection-preferences-v1';
  const launchPin = '2760'; // Public kiosk confirmation code, not authentication.
  const clean = (data, allowed) => Object.fromEntries(allowed.filter(field => typeof data?.[field] === 'string').map(field => [field, data[field]]));
  let session = null;

  function readPreferences() {
    let data;
    try { data = JSON.parse(localStorage.getItem(storageKey) || 'null'); }
    catch { throw new Error('Kayıtlı ayarlar okunamadı. Bağlantı alanlarını tekrar gir.'); }
    return data?.format && data.format !== format ? {} : clean(data, storedFields);
  }

  function verifyLaunchPin(pin) {
    if (!window.isSecureContext) throw new Error('Canlı bağlantı ayarları için HTTPS veya localhost kullan.');
    if (typeof pin !== 'string' || pin.length !== 4 || !/^[0-9]{4}$/.test(pin)) throw new Error('Dört haneli bir PIN gir.');
    if (pin !== launchPin) throw new Error('PIN yanlış.');
  }

  window.addEventListener('pagehide', () => { session = null; });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

  return {
    storageKey, fields, readPreferences, verifyLaunchPin,
    get unlocked() { return session !== null; },
    read() { return session ? { ...session.data } : null; },
    save(values, pin) {
      if (pin !== undefined) verifyLaunchPin(pin);
      else if (!session) throw new Error('Ayarlar kilitli.');
      if (session && localStorage.getItem(storageKey) !== session.raw) throw new Error('Ayarlar başka bir sekmede değişti. Sayfayı yenile.');
      const data = clean(values, sessionFields);
      const raw = JSON.stringify({ format, ...clean(data, storedFields) });
      try { localStorage.setItem(storageKey, raw); }
      catch { throw new Error('Ayarlar kaydedilemedi. Tarayıcı depolama izinlerini kontrol et.'); }
      session = { data, raw };
    },
  };
})();
