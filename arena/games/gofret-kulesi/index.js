/**
 * Gofret Kulesi — oyun tanımı (spec 04; sözleşme: `arena/games/contract.js`). Küçük ve yan etkisiz: oyun kodu (`game.js`),
 * lobi önizlemesi (`attract.js`) ve three.js yalnız gerektiğinde tembel yüklenir.
 */
import { DEFAULTS, maxPlausibleScore } from './defaults.js';

export default {
  id: 'gofret-kulesi',
  title: 'Gofret Kulesi',
  tagline: 'Katman katman yüksel. Tek dokunuş, tek şans.',
  scoreUnit: 'kat',
  durationLabel: '≈ 1 dk',
  howTo: [
    { icon: 'tap', text: 'Kayan katmanı durdurmak için ekrana dokun.' },
    { icon: 'stack', text: 'Taşan kısım kesilir; katman küçülür. Tamamen kaçırırsan kule biter.' },
    { icon: 'star', text: 'Tam üstüne denk getir: MÜKEMMEL! Üst üste 3 mükemmel = katman büyür.' },
  ],
  tieBreakerLabel: 'Mükemmel yerleştirme',
  maxPlausibleScore,
  defaults: DEFAULTS,
  resultStats: (s) => [
    { label: 'Kat', value: s.floors ?? 0 },
    { label: 'Mükemmel', value: s.perfects ?? 0 },
    { label: 'En uzun mükemmel serisi', value: s.longestPerfectStreak ?? 0 },
  ],
  load: () => import('./game.js'),
  attract: () => import('./attract.js'),
};
