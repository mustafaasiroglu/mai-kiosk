/**
 * `node --test arena/tests/engine/` girişi.
 *
 * Node 24'te `--test`e verilen dizin özyinelemeli taranmaz; dizin modül olarak çalıştırılır
 * (dizin → `index.js`). Bu dosya klasördeki tüm `*.test.js` dosyalarını aynı süreçte, ad sırasıyla yükler.
 *
 * Dosyaları ayrı süreçlerde koşmak için: `node --test "arena/tests/engine/*.test.js"`.
 */
import { readdirSync } from 'node:fs';

const files = readdirSync(new URL('.', import.meta.url))
  .filter((name) => name.endsWith('.test.js'))
  .sort();
for (const name of files) await import(`./${name}`);
