import test from 'node:test';
import assert from 'node:assert/strict';
import { displayName, normalizeName, compileList, checkLocal, formatCheck, messageFor, MESSAGES } from '../moderation/normalize.js';
import { readJson, loadList } from './helpers.js';

const vectors = readJson('../moderation/test-vectors.json');
const list = compileList(loadList());

test('Katman 1 listesi docs/arena/data ile birebir aynı', () => {
  assert.deepEqual(loadList(), readJson('../../docs/arena/data/name-blocklist.tr-en.json'));
});

test('displayName vektörleri (tr-TR büyük harf, boşluk teke)', () => {
  for (const v of vectors.display) assert.equal(displayName(v.input), v.expect, v.input);
});

test('normalizasyon vektörleri (plain / leet × whole / tokens / joined / collapsed)', () => {
  for (const v of vectors.normalize) {
    const n = normalizeName(v.input);
    assert.deepEqual(n.plain, v.plain, `${v.input} plain`);
    assert.deepEqual(n.leet, v.leet, `${v.input} leet`);
  }
});

test('karar vektörleri — 06 §D örneklerinin tamamı', () => {
  for (const v of vectors.check) {
    const r = checkLocal(v.input, list);
    assert.equal(r.code, v.expect, `${v.input} → ${r.code}`);
    if (v.reason) assert.equal(r.reason, v.reason, `${v.input} neden`);
  }
});

test('06 §D zorunlu redler ve kabuller', () => {
  for (const n of ['S.İ.K.T.İ.R', 'S1KT1R', 'SİİİKTİR', 'ADMIN', 'MICROSOFT', 'ÜLKER', 'FUCK', 'HİTLER', 'PKK']) assert.notEqual(checkLocal(n, list).code, 'ok', n);
  for (const n of ['IŞIK', 'NAZİF', 'KEMAL', 'AMİNE', 'MİRSAT', 'GOFRET USTASI', 'HALLEY FAN', 'TAKIM 7']) assert.equal(checkLocal(n, list).code, 'ok', n);
});

test('kısa kökler alt dize olarak aranmaz (sik → IŞIK, mal → KEMAL)', () => {
  assert.equal(checkLocal('IŞIK', list).code, 'ok');
  assert.equal(checkLocal('KEMAL', list).code, 'ok');
  assert.equal(checkLocal('MAL', list).code, 'blocked');
});

test('reserved farklı mesaj; mesajlar takılan kelimeyi söylemez', () => {
  assert.equal(checkLocal('ADMIN', list).code, 'reserved');
  assert.notEqual(messageFor('reserved'), messageFor('blocked'));
  const all = Object.values(MESSAGES).join(' ').toLocaleLowerCase('tr-TR');
  for (const w of loadList().substring.concat(loadList().tokenExact)) {
    if (w.length >= 3) assert.ok(!all.includes(` ${w} `), `mesajda liste öğesi: ${w}`);
  }
});

test('biçim: boşluklar hariç 2–12, en fazla 2 boşluk, emoji/sembol yok (06 §C, K-41)', () => {
  assert.equal(formatCheck('A'), 'min');
  assert.equal(formatCheck('ABCDEFGHIJKLM'), 'max');
  assert.equal(formatCheck('ABCDEFGHIJKL'), null);
  assert.equal(formatCheck('GOFRET USTASI'), null);
  assert.equal(formatCheck('A B C D'), 'spaces');
  assert.equal(formatCheck('ALİ😀'), 'chars');
  assert.equal(formatCheck('ALİ.VELİ'), 'chars');
  assert.equal(displayName('ali    veli'), 'ALİ VELİ');
});
