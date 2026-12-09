/**
 * Motor modülleri import anında DOM'a ve tarayıcı API'lerine dokunmamalı (Faz 1 kuralı).
 * Her dosya benzersiz bir sorgu dizesiyle içe aktarılır: modül önbellekte olsa bile üst düzey kodu
 * tuzaklar kuruluyken YENİDEN değerlendirilir (testler tek süreçte toplansa da anlamlı kalır).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const TRAPPED = [
  'window',
  'document',
  'navigator',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'AudioContext',
  'webkitAudioContext',
  'ResizeObserver',
  'devicePixelRatio',
  'matchMedia',
  'getComputedStyle',
];

const FILES = ['index', 'loop', 'rng', 'pool', 'pointer', 'fps', 'audio', 'canvas2d', 'three-stage'];

test('engine modülleri import anında tarayıcı globallerine erişmez ve three yüklemez', async () => {
  const touched = [];
  const saved = new Map();
  for (const name of TRAPPED) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        touched.push(name);
        return undefined;
      },
    });
  }
  const fresh = `import-safety-${process.pid}-${Date.now()}`;
  try {
    for (const file of FILES) {
      const mod = await import(`../../engine/${file}.js?${fresh}`);
      assert.ok(Object.keys(mod).length > 0, `${file}.js dışa aktarım içermeli`);
    }
    // three.core.js üst düzeyde `typeof window` okur; three yüklenseydi 'window' tuzağı tetiklenirdi.
    assert.deepEqual(touched, []);
  } finally {
    for (const name of TRAPPED) {
      const descriptor = saved.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});
