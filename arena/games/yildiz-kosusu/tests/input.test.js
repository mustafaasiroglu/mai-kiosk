/**
 * spec 03 §3 kontroller: dokunmatik kaydırma parmak 40 px hareket edince — bırakmayı beklemeden — karar verir; baskın eksen
 * yönü belirler; bir dokunuşta tek komut. Klavye: ← → / A D şerit, ↑ / W / Boşluk zıpla, ↓ / S kay. Her girdi platformun
 * 20 sn hareketsizlik sayacını sıfırlar; destroy tüm dinleyicileri bırakır.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInput, decideSwipe, keyCommand, KEY_CODES } from '../input.js';
import { makeDocument, liveListeners } from './util.js';

function setup(opts = {}) {
  const { doc, win } = makeDocument();
  const el = doc.createElement('div');
  const cmds = [];
  const activity = [];
  const input = createInput(el, { onCommand: (cmd, t, src) => cmds.push({ cmd, t, src }), onActivity: (p) => activity.push(p), ...opts });
  const pointer = (type, id, x, y, t, extra = {}) => el.dispatch(type, { pointerId: id, pointerType: 'touch', button: 0, isPrimary: id === 1, clientX: x, clientY: y, timeStamp: t, target: el, ...extra });
  const key = (code, key2, extra = {}) => win.dispatch('keydown', { code, key: key2, repeat: false, timeStamp: 1000, target: doc.body, ...extra });
  return { doc, win, el, input, cmds, activity, pointer, key };
}

test('karar: 40 px eşiği (yer değiştirme), baskın eksen; eşitlikte yatay', () => {
  assert.equal(decideSwipe(39.9, 0), null);
  assert.equal(decideSwipe(40, 0), 'right');
  assert.equal(decideSwipe(-40, 0), 'left');
  assert.equal(decideSwipe(10, -45), 'up');
  assert.equal(decideSwipe(-5, 41), 'down');
  assert.equal(decideSwipe(-30, 30), 'left', 'eşit eksen: yatay');
  assert.equal(decideSwipe(28.4, 28.3), 'right');
  assert.equal(decideSwipe(22, 35), 'down', 'çapraz ama dikey baskın');
  assert.equal(decideSwipe(0, 0), null);
});

test('kaydırma parmak kalkmadan 40 px\'te karar verir; olayın zaman damgasıyla; bir dokunuşta tek komut', () => {
  const s = setup();
  s.pointer('pointerdown', 1, 500, 500, 100);
  s.pointer('pointermove', 1, 515, 501, 116);
  s.pointer('pointermove', 1, 530, 503, 132);
  assert.equal(s.cmds.length, 0, '30 px: henüz karar yok');
  s.pointer('pointermove', 1, 541, 504, 148);
  assert.deepEqual(s.cmds, [{ cmd: 'right', t: 148, src: 'touch' }], 'parmak hâlâ ekranda: karar verildi');
  s.pointer('pointermove', 1, 640, 400, 164);
  s.pointer('pointermove', 1, 640, 300, 180);
  assert.equal(s.cmds.length, 1, 'aynı dokunuşta ikinci komut yok');
  s.pointer('pointerup', 1, 640, 300, 196);
  assert.equal(s.cmds.length, 1, 'bırakınca komut yok');
  // Yeni dokunuş yeni komut; dikey baskın
  s.pointer('pointerdown', 2, 800, 600, 300);
  s.pointer('pointermove', 2, 812, 570, 316);
  s.pointer('pointermove', 2, 818, 552, 332);
  assert.deepEqual(s.cmds[1], { cmd: 'up', t: 332, src: 'touch' });
  s.pointer('pointerup', 2, 818, 552, 340);
  s.pointer('pointerdown', 3, 800, 400, 400);
  s.pointer('pointermove', 3, 790, 445, 420);
  assert.equal(s.cmds[2].cmd, 'down');
  assert.ok(s.activity.length >= 8 && s.activity.every((p) => p === true), 'her dokunma girdisi hareketsizlik sayacını sıfırlar');
  s.input.destroy();
});

test('çoklu dokunma: her parmak kendi komutunu verir; dokunup bırakmak (kaydırmasız) komut vermez', () => {
  const s = setup();
  s.pointer('pointerdown', 1, 300, 500, 10);
  s.pointer('pointerdown', 2, 1500, 500, 12);
  s.pointer('pointermove', 2, 1450, 505, 30);
  s.pointer('pointermove', 1, 300, 560, 32);
  assert.deepEqual(s.cmds.map((c) => c.cmd), ['left', 'down']);
  s.pointer('pointerup', 1, 300, 560, 40);
  s.pointer('pointerup', 2, 1450, 505, 41);
  s.pointer('pointerdown', 4, 900, 500, 60);
  s.pointer('pointermove', 4, 905, 503, 70);
  s.pointer('pointerup', 4, 905, 503, 80);
  assert.equal(s.cmds.length, 2, 'dokunma (tap) komut değil');
  s.input.destroy();
});

test('klavye: ← → / A D şerit, ↑ / W / Boşluk zıpla, ↓ / S kay; basılı tutma tekrarlamaz; düğmede ve oyun dışında yok sayılır', () => {
  assert.deepEqual(KEY_CODES, { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', Space: 'up', ArrowDown: 'down', KeyS: 'down' });
  let enabled = true;
  const s = setup({ enabled: () => enabled });
  const pairs = [['ArrowLeft', 'ArrowLeft'], ['KeyA', 'a'], ['ArrowRight', 'ArrowRight'], ['KeyD', 'd'], ['ArrowUp', 'ArrowUp'], ['KeyW', 'w'], ['Space', ' '], ['ArrowDown', 'ArrowDown'], ['KeyS', 's']];
  const prevented = [];
  for (const [code, key] of pairs) prevented.push(s.key(code, key).defaultPrevented);
  assert.deepEqual(s.cmds.map((c) => c.cmd), ['left', 'left', 'right', 'right', 'up', 'up', 'up', 'down', 'down']);
  assert.ok(s.cmds.every((c) => c.src === 'key' && c.t === 1000), 'olayın zaman damgası');
  assert.ok(prevented.every(Boolean), 'sayfa kaydırması engellendi');
  assert.ok(s.activity.length === 9 && s.activity.every((p) => p === false));
  s.key('ArrowLeft', 'ArrowLeft', { repeat: true });
  assert.equal(s.cmds.length, 9, 'basılı tutma tekrarlamaz');
  s.key('KeyX', 'x');
  assert.equal(s.cmds.length, 9, 'eşlenmemiş tuş');
  // "Çık" düğmesi odaktayken Boşluk düğmeye aittir
  const button = { closest: (sel) => (sel.includes('button') ? button : null) };
  s.key('Space', ' ', { target: button });
  assert.equal(s.cmds.length, 9, 'düğmedeki tuş oyuna gitmez');
  enabled = false;
  const ev = s.key('ArrowUp', 'ArrowUp');
  assert.equal(s.cmds.length, 9, 'oyun koşmuyorken yok sayılır');
  assert.equal(ev.defaultPrevented, false, 'oyun dışında sayfa tuşları engellenmez');
  // `code` olmayan (sanal klavye) olaylar `key` ile
  enabled = true;
  assert.equal(keyCommand({ key: 'ArrowDown' }), 'down');
  assert.equal(keyCommand({ key: 'W' }), 'up');
  s.input.destroy();
});

test('destroy tüm pointer / klavye dinleyicilerini ve satır içi stilleri bırakır; sonrasında komut yok', () => {
  const s = setup();
  assert.equal(s.el.style.getPropertyValue('touch-action'), 'none', 'oyun alanında touch-action:none');
  assert.ok(liveListeners().length > 0);
  s.input.destroy();
  s.input.destroy();
  assert.deepEqual(liveListeners(), []);
  assert.equal(s.el.style.getPropertyValue('touch-action'), '');
  s.pointer('pointerdown', 1, 0, 0, 1);
  s.pointer('pointermove', 1, 100, 0, 2);
  s.key('ArrowLeft', 'ArrowLeft');
  assert.equal(s.cmds.length, 0);
});
