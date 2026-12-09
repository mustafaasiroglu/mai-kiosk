/** Test yardımcıları: bellek içi Storage ve config yükleyici. */
import fs from 'node:fs';

export class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

export const readJson = (rel) => JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
export const loadConfig = () => readJson('../arena.config.json').arena;
export const loadList = () => readJson('../moderation/name-blocklist.tr-en.json');

let seq = 0;
export function entry(over = {}) {
  seq++;
  return { id: `e${String(seq).padStart(4, '0')}`, eventId: 'ev', gameId: 'g', playerId: `p${seq}`, name: `OYUNCU ${seq}`, mascotId: 'gunes', score: 0, tieBreaker: 0, durationMs: 10000, stats: {}, moderation: 'full', hidden: false, startedAt: '2026-12-05T10:00:00.000Z', finishedAt: '2026-12-05T10:00:10.000Z', ...over };
}
