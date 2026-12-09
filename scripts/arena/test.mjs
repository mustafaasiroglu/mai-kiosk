#!/usr/bin/env node
/** Yıldız Arena testleri: Node birim testleri + Python unittest (Windows'ta python / py de denenir). */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const run = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } }).status;

// Oyun testleri kendi klasörlerinde yaşar (yazma yetkisi, K-53): arena/games/<id>/tests/*.test.js
let status = run(process.execPath, ['--test', 'arena/tests/**/*.test.js', 'arena/games/*/tests/*.test.js']);
const python = ['python3', 'python', 'py'].find((c) => spawnSync(c, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)']).status === 0);
if (!python) { console.error('Python 3.10+ bulunamadı; sunucu testleri koşulamadı.'); status = status || 1; }
else status = run(python, ['-m', 'unittest', 'discover', '-s', 'arena/server/tests', '-t', '.']) || status;
process.exit(status ? 1 : 0);
