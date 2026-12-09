/**
 * Lezzet Kesici — oyun tanımı (spec 02; sözleşme: `arena/games/contract.js`). Küçük ve yan etkisiz: oyun kodu
 * (`game.js`) ve lobi önizlemesi (`attract.js`) yalnız gerektiğinde tembel yüklenir.
 */
import { DEFAULTS, maxPlausibleScore } from './defaults.js';

export default {
  id: 'lezzet-kesici',
  title: 'Lezzet Kesici',
  tagline: '60 saniye. Kes, kombola, zirveye çık.',
  scoreUnit: 'puan',
  durationLabel: '60 sn',
  howTo: [
    { icon: 'swipe', text: 'Parmağını hızlıca kaydır, uçan lezzetleri kes.' },
    { icon: 'combo', text: 'Tek hamlede 3+ ürün = KOMBO. Ürün kaçırmadan kes = SERİ çarpanı.' },
    { icon: 'star', text: 'Fırtına bulutuna dokunma: −5 saniye! Kuyruklu yıldızı yakala: Yıldız Yağmuru!' },
  ],
  tieBreakerLabel: 'En uzun seri',
  maxPlausibleScore,
  defaults: DEFAULTS,
  resultStats: (s) => [
    { label: 'Kesilen lezzet', value: s.sliced ?? 0 },
    { label: 'En büyük kombo', value: s.maxCombo ?? 0 },
    { label: 'En uzun seri', value: s.longestStreak ?? 0 },
  ],
  load: () => import('./game.js'),
  attract: () => import('./attract.js'),
};
