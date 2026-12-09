/** Çevrimdışı outbox (spec 01 §5.6, API.md §9, karar K-33). Depolama ve gönderim enjekte edilir (test edilebilir). */
import { readJson, writeJson, parseNameToken } from './util.js';

/**
 * @param {{ storage: Storage, key?: string, send: (body: object) => Promise<object>, remoderate: (name: string) => Promise<string|null>, now?: () => number, onSent?: (item: object, res: object) => void, onDrop?: (item: object, code: string) => void }} opts
 */
export function createOutbox({ storage, key = 'arena.outbox.v1', send, remoderate, now = () => Date.now(), onSent, onDrop }) {
  let flushing = null;
  const list = () => readJson(storage, key, []);
  const save = (items) => writeJson(storage, key, items);

  function add(body) {
    const items = list();
    if (!items.some((i) => i.body.clientRunId === body.clientRunId)) items.push({ body, addedAt: now(), tries: 0 });
    save(items);
  }

  function remove(clientRunId) {
    save(list().filter((i) => i.body.clientRunId !== clientRunId));
  }

  async function flushOnce() {
    let sent = 0;
    for (const item of list()) {
      const body = { ...item.body };
      const tok = parseNameToken(body.nameToken);
      if (!tok || tok.expiresAt <= now() + 30_000) {
        let fresh;
        try { fresh = await remoderate(body.name); } catch (e) { if (e?.status === 0 || e?.status >= 500) return sent; fresh = null; }
        if (!fresh) { remove(body.clientRunId); onDrop?.(body, 'name_rejected'); continue; }
        body.nameToken = fresh;
        save(list().map((i) => (i.body.clientRunId === body.clientRunId ? { ...i, body } : i)));
      }
      try {
        const res = await send(body);
        remove(body.clientRunId);
        sent++;
        onSent?.(body, res);
      } catch (e) {
        const status = e?.status ?? 0;
        if (status === 0 || status >= 500 || status === 429) {
          save(list().map((i) => (i.body.clientRunId === body.clientRunId ? { ...i, tries: (i.tries || 0) + 1 } : i)));
          return sent;
        }
        remove(body.clientRunId);
        if (status !== 409) onDrop?.(body, e?.code || `http_${status}`);
      }
    }
    return sent;
  }

  return {
    list,
    add,
    get size() { return list().length; },
    /** Sırayla gönderir; ağ hatasında durur. Aynı anda tek gönderim. */
    flush() {
      if (!flushing) flushing = flushOnce().finally(() => { flushing = null; });
      return flushing;
    },
  };
}
