/** Oyuncu oturumu: yalnız bellek + sessionStorage (spec 01 §1). Hub'a dönüşte, boşta sıfırlamada, "Başka oyun"da silinir. */
import { readJson, writeJson, uuid } from './util.js';

const KEY = 'arena.player';
let current = null;

const store = () => globalThis.sessionStorage;

export function getPlayer() {
  if (!current) current = readJson(store(), KEY, null);
  return current;
}

/** @param {{name: string, mascotId: string, nameToken?: string|null, moderation: string, expiresAt?: string|null}} p */
export function setPlayer(p) {
  current = { id: p.id || uuid(), name: p.name, mascotId: p.mascotId, nameToken: p.nameToken || null, moderation: p.moderation || 'local', expiresAt: p.expiresAt || null };
  writeJson(store(), KEY, current);
  return current;
}

export function updatePlayer(patch) {
  if (!getPlayer()) return null;
  current = { ...current, ...patch };
  writeJson(store(), KEY, current);
  return current;
}

export function clearPlayer() {
  current = null;
  try { store()?.removeItem(KEY); } catch { /* yok say */ }
}

/** Kurulum sırasında henüz kaydedilmemiş seçimler (maskot) */
export const draft = { mascotId: null, name: '' };
export function clearDraft() { draft.mascotId = null; draft.name = ''; }
