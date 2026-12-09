/** Test oyunu (yalnız geliştirme, karar K-34): 10 sn, dokununca +1. KAPI 1 uçtan uca akışı için. */
export default {
  id: '_test',
  title: 'Test Oyunu',
  tagline: '10 saniye. Dokun, puanı topla.',
  scoreUnit: 'puan',
  durationLabel: '10 sn',
  howTo: [
    { icon: 'tap', text: 'Ekrana dokun; her dokunuş +1 puan.' },
    { icon: 'combo', text: 'Hızlı dokunuşlar seriyi uzatır.' },
    { icon: 'timer', text: '10 saniye sonunda skorun tabloya düşer.' },
  ],
  tieBreakerLabel: 'En uzun seri',
  maxPlausibleScore: (durationMs) => Math.ceil(durationMs / 1000) * 30,
  defaults: { durationMs: 10000, streakWindowMs: 450 },
  resultStats: (s) => [
    { label: 'Dokunuş', value: s.taps ?? 0 },
    { label: 'En uzun seri', value: s.bestStreak ?? 0 },
    { label: 'Süre', value: `${Math.round((s.durationMs ?? 10000) / 1000)} sn` },
  ],
  load: () => import('./game.js'),
  attract: () => import('./attract.js'),
};
