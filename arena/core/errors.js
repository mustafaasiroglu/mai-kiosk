/** Arena hata nesnesi (API.md §6.8 kodları). `status` 0 = ağ hatası. */
export class ArenaError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || code);
    this.name = 'ArenaError';
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

export const isTransient = (e) => !(e instanceof ArenaError) || e.status === 0 || e.status >= 500 || e.status === 429;
