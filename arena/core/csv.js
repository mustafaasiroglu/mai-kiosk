/** Yönetici CSV dışa aktarımı: UTF-8 BOM + ';' ayırıcı (karar K-36). */
const COLUMNS = ['id', 'eventId', 'gameId', 'playerId', 'name', 'mascotId', 'score', 'tieBreaker', 'durationMs', 'moderation', 'hidden', 'offline', 'startedAt', 'finishedAt', 'kioskId', 'stats'];

const cell = (v) => {
  const s = v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(entries) {
  const rows = [COLUMNS.join(';'), ...entries.map((e) => COLUMNS.map((c) => cell(e[c])).join(';'))];
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}
