/**
 * Oyun kaydı. Faz 2'de her oyun ajanı YALNIZ kendi import + dizi satırını ekler (yorumu kaldırarak).
 * Lobi sırası `arena.config.json → gameOrder`; `_test` yalnız `?arena-dev=1` oturumunda listelenir.
 */
import { defineGame } from './contract.js';
import lezzetKesici from './lezzet-kesici/index.js';
import gofretKulesi from './gofret-kulesi/index.js';
import yildizKosusu from './yildiz-kosusu/index.js';

const DEFINITIONS = [
  lezzetKesici,
  gofretKulesi,
  yildizKosusu,
];

/** @type {Map<string, Readonly<import('./contract.js').ArenaGameDefinition>>} */
export const registry = new Map(DEFINITIONS.map((d) => [d.id, defineGame(d)]));
