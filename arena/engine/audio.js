/**
 * Yıldız Arena — Web Audio ses efektleri (spec 01 §11).
 *
 * - Tüm sesler bu dosyada SENTEZLENİR (dosya yok); başka oyunlardan alınmış ses yoktur.
 * - Tek AudioContext, tembel oluşturma: ilk `play()` / `resume()` çağrısında kurulur.
 * - Sessizken (`muted`) hiçbir ses düğümü oluşturulmaz; bilinmeyen ad sessizce yok sayılır.
 * - Sesler kısa ve yumuşaktır (kiosk ortamı); hiçbir bilgi yalnız sesle verilmemelidir (spec 01 §11).
 * - Aynı efekt 30 ms içinde tekrar istenirse yok sayılır (ör. mıknatısla aynı karede toplanan yıldızlar).
 *
 * Modül, tarayıcı API'lerine yalnız fonksiyonlar çağrıldığında dokunur; import anında yan etkisi yoktur.
 */

import { mulberry32 } from './rng.js';

/** Desteklenen efekt adları. */
export const SOUND_NAMES = Object.freeze([
  'tap',
  'slice',
  'ding',
  'buff',
  'perfect',
  'miss',
  'gameOver',
  'fanfare',
  'tick',
  'go',
]);

const MIN_GAP_SEC = 0.03;
const LOOKAHEAD_SEC = 0.01;
const SILENT = 0.0001;
const NOISE_SEC = 0.5;
/** 'perfect' için majör pentatonik basamaklar (yarım ses). */
const PENTATONIC = [0, 2, 4, 7, 9];
const MAX_PERFECT_STEP = 9;
const MAX_DING_STEP = 12;

function ratio(semitones) {
  return Math.pow(2, semitones / 12);
}

function clampStep(step, max) {
  const s = Math.floor(Number(step) || 0);
  return s < 0 ? 0 : s > max ? max : s;
}

/**
 * Zarflı tek osilatör sesi: kısa atak, üstel sönüm; isteğe bağlı perde kayması.
 * @param {any} ac
 * @param {any} out
 * @param {OscillatorType} type
 * @param {number} freq
 * @param {number} start
 * @param {number} dur
 * @param {number} peak
 * @param {number} [endFreq]
 */
function voice(ac, out, type, freq, start, dur, peak, endFreq) {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
  gain.gain.setValueAtTime(SILENT, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + Math.min(0.012, dur * 0.3));
  gain.gain.exponentialRampToValueAtTime(SILENT, start + dur);
  osc.connect(gain);
  gain.connect(out);
  osc.onended = () => {
    osc.disconnect();
    gain.disconnect();
  };
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

/**
 * Filtrelenmiş gürültü patlaması (kesme "şık"ı için).
 * @param {any} ac
 * @param {any} out
 * @param {any} buffer
 * @param {number} offset
 * @param {number} start
 * @param {number} dur
 * @param {number} peak
 * @param {number} f0
 * @param {number} f1
 */
function whoosh(ac, out, buffer, offset, start, dur, peak, f0, f1) {
  const src = ac.createBufferSource();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();
  src.buffer = buffer;
  filter.type = 'bandpass';
  filter.Q.setValueAtTime(1.1, start);
  filter.frequency.setValueAtTime(f0, start);
  filter.frequency.exponentialRampToValueAtTime(f1, start + dur);
  gain.gain.setValueAtTime(SILENT, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(SILENT, start + dur);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  src.onended = () => {
    src.disconnect();
    filter.disconnect();
    gain.disconnect();
  };
  src.start(start, offset, dur + 0.02);
}

/**
 * Efekt tarifleri. Hepsi özgün, kısa ve düşük seviyelidir (tepe ≤ 0,14 × ana ses).
 * @type {Record<string, (ac: any, out: any, t: number, step: number, env: { noise: any, rand: () => number }) => void>}
 */
const RECIPES = {
  tap(ac, out, t) {
    voice(ac, out, 'sine', 880, t, 0.06, 0.05, 620);
  },
  slice(ac, out, t, _step, env) {
    const offset = env.rand() * (NOISE_SEC - 0.2);
    whoosh(ac, out, env.noise, offset, t, 0.12, 0.14, 1400, 5200);
    voice(ac, out, 'sine', 2200, t, 0.05, 0.012, 1500);
  },
  ding(ac, out, t, step) {
    const f = 880 * ratio(clampStep(step, MAX_DING_STEP));
    voice(ac, out, 'sine', f, t, 0.24, 0.06);
    voice(ac, out, 'sine', f * 2.76, t, 0.12, 0.012);
  },
  buff(ac, out, t) {
    voice(ac, out, 'triangle', 392, t, 0.28, 0.06, 1175);
    voice(ac, out, 'sine', 784, t + 0.05, 0.25, 0.025, 2349);
  },
  perfect(ac, out, t, step) {
    const s = clampStep(step, MAX_PERFECT_STEP);
    const semis = PENTATONIC[s % 5] + 12 * Math.floor(s / 5);
    const f = 523.25 * ratio(semis);
    voice(ac, out, 'triangle', f, t, 0.3, 0.07);
    voice(ac, out, 'sine', f * 2, t, 0.18, 0.02);
  },
  miss(ac, out, t) {
    voice(ac, out, 'triangle', 330, t, 0.26, 0.06, 165);
  },
  gameOver(ac, out, t) {
    voice(ac, out, 'triangle', 523.25, t, 0.18, 0.06);
    voice(ac, out, 'triangle', 440, t + 0.16, 0.18, 0.06);
    voice(ac, out, 'triangle', 349.23, t + 0.32, 0.5, 0.06);
  },
  fanfare(ac, out, t) {
    voice(ac, out, 'triangle', 523.25, t, 0.16, 0.055);
    voice(ac, out, 'triangle', 659.25, t + 0.1, 0.16, 0.055);
    voice(ac, out, 'triangle', 783.99, t + 0.2, 0.16, 0.055);
    voice(ac, out, 'triangle', 523.25, t + 0.32, 0.6, 0.03);
    voice(ac, out, 'triangle', 659.25, t + 0.32, 0.6, 0.03);
    voice(ac, out, 'triangle', 783.99, t + 0.32, 0.6, 0.03);
    voice(ac, out, 'triangle', 1046.5, t + 0.32, 0.6, 0.035);
  },
  tick(ac, out, t) {
    voice(ac, out, 'triangle', 1320, t, 0.04, 0.05);
  },
  go(ac, out, t) {
    voice(ac, out, 'triangle', 783.99, t, 0.12, 0.06);
    voice(ac, out, 'triangle', 1046.5, t + 0.1, 0.32, 0.07);
    voice(ac, out, 'sine', 2093, t + 0.1, 0.2, 0.015);
  },
};

/**
 * @typedef {object} AudioOptions
 * @property {boolean} [muted=false] Başlangıçta sessiz mi (ArenaGameProps.muted).
 * @property {number} [volume=0.8] Ana ses seviyesi (0–1).
 * @property {new () => any} [AudioContextCtor] AudioContext kurucusu (test için). Varsayılan
 *   `AudioContext` / `webkitAudioContext`; hiçbiri yoksa ses kapalı kalır.
 */

/**
 * @typedef {object} ArenaAudio
 * @property {(name: string, options?: { step?: number }) => boolean} play Efekti çalar; çalındıysa `true`.
 *   `step`: 'perfect' ve 'ding' için perde basamağı (seri / art arda toplama sayısı).
 * @property {(muted: boolean) => void} setMuted Sessize al / aç (bağlam varsa ana ses anında kısılır).
 * @property {() => Promise<void>} resume Tarayıcı otomatik oynatma kilidini açar (dokunuş anında çağırın).
 * @property {() => void} destroy AudioContext'i kapatır; sonrasında `play` etkisizdir.
 * @property {boolean} muted
 */

/**
 * Arena ses yardımcısı oluşturur.
 * @param {AudioOptions} [options]
 * @returns {ArenaAudio}
 */
export function createAudio(options) {
  const opts = options || {};
  let muted = !!opts.muted;
  const volume = Number.isFinite(opts.volume) ? Math.min(1, Math.max(0, opts.volume)) : 0.8;
  const g = /** @type {any} */ (globalThis);
  const Ctor = opts.AudioContextCtor || g.AudioContext || g.webkitAudioContext || null;

  /** @type {any} */
  let ac = null;
  /** @type {any} */
  let master = null;
  let destroyed = false;
  let failed = false;
  const env = { noise: /** @type {any} */ (null), rand: mulberry32(0x41524e41) };
  /** @type {Record<string, number>} */
  const lastAt = Object.create(null);

  function ensureContext() {
    if (ac) return ac;
    if (destroyed || failed || muted || !Ctor) return null;
    try {
      ac = new Ctor();
      master = ac.createGain();
      master.gain.value = volume;
      master.connect(ac.destination);
      const length = Math.max(1, Math.floor(ac.sampleRate * NOISE_SEC));
      const buffer = ac.createBuffer(1, length, ac.sampleRate);
      const data = buffer.getChannelData(0);
      const r = mulberry32(0x59494c44);
      for (let i = 0; i < length; i++) data[i] = r() * 2 - 1;
      env.noise = buffer;
    } catch {
      failed = true;
      ac = null;
      master = null;
    }
    return ac;
  }

  return {
    play(name, playOptions) {
      if (destroyed || muted) return false;
      const recipe = Object.prototype.hasOwnProperty.call(RECIPES, name) ? RECIPES[name] : null;
      if (!recipe) return false;
      const ctx = ensureContext();
      if (!ctx || ctx.state === 'closed') return false;
      if (ctx.state === 'suspended') {
        try {
          const p = ctx.resume();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          // Kilit açılamadı; ses bu sefer çalınmaz.
        }
        return false;
      }
      const t = ctx.currentTime + LOOKAHEAD_SEC;
      const prev = lastAt[name];
      if (prev !== undefined && t - prev < MIN_GAP_SEC) return false;
      lastAt[name] = t;
      const step = playOptions && playOptions.step !== undefined ? playOptions.step : 0;
      try {
        recipe(ctx, master, t, step, env);
      } catch {
        return false;
      }
      return true;
    },
    setMuted(value) {
      muted = !!value;
      if (ac && master && ac.state !== 'closed') {
        try {
          master.gain.cancelScheduledValues(ac.currentTime);
          master.gain.setTargetAtTime(muted ? 0 : volume, ac.currentTime, 0.015);
        } catch {
          master.gain.value = muted ? 0 : volume;
        }
      }
    },
    resume() {
      if (destroyed || muted) return Promise.resolve();
      const ctx = ensureContext();
      if (!ctx || ctx.state !== 'suspended') return Promise.resolve();
      try {
        return Promise.resolve(ctx.resume()).then(
          () => undefined,
          () => undefined,
        );
      } catch {
        return Promise.resolve();
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (ac) {
        try {
          master.disconnect();
        } catch {
          // Yok sayılır.
        }
        try {
          const p = ac.close();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          // Yok sayılır.
        }
      }
      ac = null;
      master = null;
      env.noise = null;
    },
    get muted() {
      return muted;
    },
  };
}
