/**
 * arena/engine/three-stage.js — Node'da gerçek WebGL yok: modül import edilebilirliği, three'nin tembel
 * tek sefer yüklenmesi, disposeObject3D ve sahte THREE ile yaşam döngüsü (letterbox, DPR, bağlam kaybı, destroy).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createThreeStage, disposeObject3D, loadThree } from '../../engine/three-stage.js';

test('modül import edilebilir; fonksiyonlar dışa aktarılır', () => {
  assert.equal(typeof createThreeStage, 'function');
  assert.equal(typeof loadThree, 'function');
  assert.equal(typeof disposeObject3D, 'function');
});

test('loadThree vendor kopyasını bir kez yükler (r186)', async () => {
  const first = loadThree();
  const second = loadThree();
  assert.equal(first, second, 'aynı Promise');
  const THREE = await first;
  assert.equal(THREE.REVISION, '186');
  assert.equal(typeof THREE.WebGLRenderer, 'function');
  assert.equal(typeof THREE.Scene, 'function');
  assert.equal(await loadThree(), THREE);
});

test('disposeObject3D: geometry / material / texture (paylaşılanlar bir kez) dispose edilir', async () => {
  const THREE = await loadThree();
  const counts = new Map();
  const spy = (resource, label) => {
    const original = resource.dispose.bind(resource);
    resource.dispose = () => {
      counts.set(label, (counts.get(label) || 0) + 1);
      original();
    };
    return resource;
  };
  const scene = new THREE.Scene();
  const map = spy(new THREE.Texture(), 'map');
  const uniformTex = spy(new THREE.Texture(), 'uniformTex');
  const background = spy(new THREE.Texture(), 'background');
  scene.background = background;
  const sharedGeo = spy(new THREE.BoxGeometry(1, 1, 1), 'sharedGeo');
  const sharedMat = spy(new THREE.MeshStandardMaterial({ map }), 'sharedMat');
  const a = new THREE.Mesh(sharedGeo, sharedMat);
  const b = new THREE.Mesh(sharedGeo, sharedMat);
  const shader = spy(
    new THREE.ShaderMaterial({ uniforms: { tex: { value: uniformTex }, list: { value: [map] } } }),
    'shader',
  );
  const multi = new THREE.Mesh(spy(new THREE.PlaneGeometry(1, 1), 'plane'), [
    spy(new THREE.MeshBasicMaterial(), 'basic1'),
    shader,
  ]);
  const group = new THREE.Group();
  group.add(b, multi);
  const instanced = new THREE.InstancedMesh(sharedGeo, sharedMat, 4);
  instanced.dispose = ((original) => () => {
    counts.set('instanced', (counts.get('instanced') || 0) + 1);
    original();
  })(instanced.dispose.bind(instanced));
  scene.add(a, group, instanced, new THREE.HemisphereLight(0xffffff, 0x222244, 1));

  disposeObject3D(scene);
  assert.deepEqual(Object.fromEntries([...counts].sort()), {
    background: 1,
    basic1: 1,
    instanced: 1,
    map: 1,
    plane: 1,
    shader: 1,
    sharedGeo: 1,
    sharedMat: 1,
    uniformTex: 1,
  });
  assert.equal(scene.children.length, 4, 'sahne grafiği değişmez');
  disposeObject3D(null);
});

function createFakeEnvironment({ width = 2000, height = 1000, dpr = 3 } = {}) {
  const log = [];
  const canvasListeners = new Map();
  const canvas = {
    style: {},
    parentNode: null,
    addEventListener(type, fn) {
      if (!canvasListeners.has(type)) canvasListeners.set(type, new Set());
      canvasListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      canvasListeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      const event = {
        type,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      for (const fn of [...(canvasListeners.get(type) ?? [])]) fn(event);
      return event;
    },
  };
  class FakeRenderer {
    constructor(params) {
      this.params = params;
      this.domElement = canvas;
      this.pixelRatio = 1;
      this.size = null;
    }
    setPixelRatio(value) {
      this.pixelRatio = value;
    }
    setSize(w, h, updateStyle) {
      this.size = [w, h, updateStyle];
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    dispose() {
      log.push('dispose');
    }
    forceContextLoss() {
      log.push('forceContextLoss');
      canvas.dispatch('webglcontextlost');
    }
  }
  const observers = [];
  class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      observers.push(this);
    }
    observe() {}
    disconnect() {
      this.disconnected = true;
    }
  }
  const win = {
    devicePixelRatio: dpr,
    getComputedStyle: () => ({ position: 'relative' }),
    addEventListener() {},
    removeEventListener() {},
    ResizeObserver: FakeResizeObserver,
  };
  const children = [];
  const container = {
    ownerDocument: { defaultView: win, createElement: () => null },
    clientWidth: width,
    clientHeight: height,
    style: {},
    children,
    appendChild(child) {
      children.push(child);
      child.parentNode = container;
    },
    removeChild(child) {
      children.splice(children.indexOf(child), 1);
      child.parentNode = null;
    },
  };
  return { THREE: { WebGLRenderer: FakeRenderer }, canvas, container, log, observers };
}

test('createThreeStage (sahte THREE): letterbox, DPR sınırı, antialias varsayılanı', async () => {
  const env = createFakeEnvironment();
  const stage = await createThreeStage(env.container, { THREE: env.THREE });
  assert.equal(stage.canvas, env.canvas);
  assert.equal(env.container.children[0], env.canvas);
  assert.equal(stage.renderer.params.antialias, true);
  assert.equal(stage.renderer.params.alpha, true);
  assert.equal(stage.dpr, 2, 'DPR 3 → maxDpr 2');
  assert.equal(stage.renderer.pixelRatio, 2);
  assert.ok(Math.abs(stage.width - (1000 * 16) / 9) < 1e-9);
  assert.equal(stage.height, 1000);
  assert.ok(Math.abs(parseFloat(env.canvas.style.left) - (2000 - (1000 * 16) / 9) / 2) < 1e-9);
  assert.equal(env.canvas.style.top, '0px');
  assert.equal(stage.aspect, 16 / 9);
  stage.destroy();

  const perf = createFakeEnvironment();
  const perfStage = await createThreeStage(perf.container, { THREE: perf.THREE, perfMode: true });
  assert.equal(perfStage.renderer.params.antialias, false);
  assert.equal(perfStage.dpr, 1);
  perfStage.destroy();
});

test('webglcontextlost: preventDefault + onContextLost; geri gelince onContextRestored', async () => {
  const env = createFakeEnvironment();
  const events = [];
  const stage = await createThreeStage(env.container, {
    THREE: env.THREE,
    onContextLost: () => events.push('lost'),
    onContextRestored: () => events.push('restored'),
  });
  const lost = env.canvas.dispatch('webglcontextlost');
  assert.equal(lost.defaultPrevented, true);
  assert.equal(stage.contextLost, true);
  env.canvas.dispatch('webglcontextrestored');
  assert.equal(stage.contextLost, false);
  assert.deepEqual(events, ['lost', 'restored']);
  stage.destroy();
});

test('destroy: dispose → forceContextLoss, bilinçli kapatma bağlam kaybı sayılmaz, tuval ve gözlemci kalkar', async () => {
  const env = createFakeEnvironment();
  let lostCalls = 0;
  const stage = await createThreeStage(env.container, { THREE: env.THREE, onContextLost: () => lostCalls++ });
  stage.destroy();
  assert.deepEqual(env.log, ['dispose', 'forceContextLoss']);
  assert.equal(lostCalls, 0);
  assert.equal(env.container.children.length, 0);
  assert.equal(env.observers[0].disconnected, true);
  stage.destroy();
  assert.deepEqual(env.log, ['dispose', 'forceContextLoss'], 'ikinci destroy etkisiz');
});

test('WebGL kurulamazsa anlaşılır hata ile reddedilir', async () => {
  const env = createFakeEnvironment();
  const THREE = {
    WebGLRenderer: class {
      constructor() {
        throw new Error('bağlam yok');
      }
    },
  };
  await assert.rejects(createThreeStage(env.container, { THREE }), /WebGL başlatılamadı/);
  assert.equal(env.container.children.length, 0);
  await assert.rejects(createThreeStage(null), TypeError);
});
