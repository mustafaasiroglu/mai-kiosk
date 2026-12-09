/**
 * arena/engine/audio.js — sahte AudioContext ile: sessizken düğüm yok, tembel tek bağlam,
 * tüm efektler geçerli zarf kurar, bilinmeyen ad yok sayılır, perde basamağı, kısma, kapatma.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SOUND_NAMES, createAudio } from '../../engine/audio.js';

class FakeParam {
  constructor(value = 0) {
    this.value = value;
    this.events = [];
  }
  setValueAtTime(v, t) {
    this.events.push(['set', v, t]);
    return this;
  }
  linearRampToValueAtTime(v, t) {
    this.events.push(['linear', v, t]);
    return this;
  }
  exponentialRampToValueAtTime(v, t) {
    if (!(v > 0)) throw new RangeError('üstel rampa pozitif değer ister');
    this.events.push(['exp', v, t]);
    return this;
  }
  setTargetAtTime(v, t, c) {
    this.events.push(['target', v, t, c]);
    return this;
  }
  cancelScheduledValues(t) {
    this.events.push(['cancel', t]);
    return this;
  }
}

function makeFakeContextClass({ state = 'running', throwOnCreate = false } = {}) {
  const instances = [];
  class FakeAudioContext {
    constructor() {
      if (throwOnCreate) throw new Error('ses donanımı yok');
      instances.push(this);
      this.nodes = [];
      this.currentTime = 0;
      this.sampleRate = 8000;
      this.state = state;
      this.closed = 0;
      this.resumed = 0;
      this.destination = this._node('destination');
    }
    _node(kind, extra = {}) {
      const node = {
        kind,
        connections: [],
        connect(target) {
          this.connections.push(target);
          return target;
        },
        disconnect() {
          this.connections = [];
        },
        ...extra,
      };
      if (kind !== 'destination') this.nodes.push(node);
      return node;
    }
    createOscillator() {
      return this._node('oscillator', {
        type: 'sine',
        frequency: new FakeParam(440),
        start(t) {
          this.startAt = t;
        },
        stop(t) {
          this.stopAt = t;
        },
      });
    }
    createGain() {
      return this._node('gain', { gain: new FakeParam(1) });
    }
    createBiquadFilter() {
      return this._node('biquad', { type: 'lowpass', frequency: new FakeParam(350), Q: new FakeParam(1) });
    }
    createBufferSource() {
      return this._node('bufferSource', {
        buffer: null,
        start(t, offset, dur) {
          this.startAt = t;
          this.offset = offset;
          this.duration = dur;
        },
        stop() {},
      });
    }
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      return { numberOfChannels: channels, length, sampleRate, getChannelData: () => data };
    }
    resume() {
      this.resumed++;
      this.state = 'running';
      return Promise.resolve();
    }
    close() {
      this.closed++;
      this.state = 'closed';
      return Promise.resolve();
    }
    count(kind) {
      return this.nodes.filter((n) => n.kind === kind).length;
    }
  }
  return { FakeAudioContext, instances };
}

test('sessizken hiçbir AudioContext ve ses düğümü oluşturulmaz', async () => {
  const { FakeAudioContext, instances } = makeFakeContextClass();
  const audio = createAudio({ muted: true, AudioContextCtor: FakeAudioContext });
  assert.equal(audio.muted, true);
  for (const name of SOUND_NAMES) assert.equal(audio.play(name, { step: 3 }), false);
  await audio.resume();
  assert.equal(instances.length, 0);
  audio.destroy();
});

test('tembel oluşturma: ilk play ile tek AudioContext; ana ses hedefe bağlı', () => {
  const { FakeAudioContext, instances } = makeFakeContextClass();
  const audio = createAudio({ AudioContextCtor: FakeAudioContext });
  assert.equal(instances.length, 0, 'oluşturma anında bağlam yok');
  assert.equal(audio.play('tap'), true);
  assert.equal(instances.length, 1);
  const ctx = instances[0];
  ctx.currentTime = 1;
  assert.equal(audio.play('slice'), true);
  assert.equal(instances.length, 1, 'ikinci efekt aynı bağlamı kullanır');
  const master = ctx.nodes[0];
  assert.equal(master.kind, 'gain');
  assert.deepEqual(master.connections, [ctx.destination]);
  assert.ok(ctx.count('oscillator') >= 2);
  assert.equal(ctx.count('bufferSource'), 1);
  assert.equal(ctx.count('biquad'), 1);
  for (const node of ctx.nodes) {
    if (node.kind === 'oscillator') assert.ok(node.stopAt > node.startAt, 'her osilatör durdurulur');
  }
  audio.destroy();
});

test('tüm efektler çalınır ve geçerli (pozitif) üstel zarflar kurar', () => {
  const { FakeAudioContext, instances } = makeFakeContextClass();
  const audio = createAudio({ AudioContextCtor: FakeAudioContext });
  assert.deepEqual(
    [...SOUND_NAMES].sort(),
    ['buff', 'ding', 'fanfare', 'gameOver', 'go', 'miss', 'perfect', 'slice', 'tap', 'tick'],
  );
  let before = 0;
  for (const [i, name] of SOUND_NAMES.entries()) {
    if (instances[0]) instances[0].currentTime = i;
    assert.equal(audio.play(name, { step: 2 }), true, name);
    const ctx = instances[0];
    const sources = ctx.count('oscillator') + ctx.count('bufferSource');
    assert.ok(sources > before, `${name} en az bir kaynak düğüm oluşturur`);
    before = sources;
  }
  for (const node of instances[0].nodes) {
    if (node.kind !== 'gain' || node === instances[0].nodes[0]) continue;
    const peaks = node.gain.events.filter((e) => e[0] === 'exp').map((e) => e[1]);
    assert.ok(Math.max(...peaks) <= 0.14, 'kiosk için düşük seviye');
  }
  audio.destroy();
});

test('bilinmeyen ad sessizce yok sayılır ve bağlam oluşturmaz', () => {
  const { FakeAudioContext, instances } = makeFakeContextClass();
  const audio = createAudio({ AudioContextCtor: FakeAudioContext });
  assert.equal(audio.play('yok-boyle-ses'), false);
  assert.equal(audio.play('toString'), false);
  assert.equal(audio.play(''), false);
  assert.equal(instances.length, 0);
  audio.destroy();
});

function firstFrequency(ctx, fromIndex) {
  const osc = ctx.nodes.slice(fromIndex).find((n) => n.kind === 'oscillator');
  return osc.frequency.events[0][1];
}

test('perfect ve ding perdesi step ile yükselir, üst sınırda sabitlenir', () => {
  const { FakeAudioContext, instances } = makeFakeContextClass();
  const audio = createAudio({ AudioContextCtor: FakeAudioContext });
  const freqs = {};
  let t = 0;
  for (const name of ['perfect', 'ding']) {
    freqs[name] = [];
    for (const step of [0, 1, 3, 50, 999]) {
      if (instances[0]) instances[0].currentTime = t += 1;
      const mark = instances[0] ? instances[0].nodes.length : 1;
      audio.play(name, { step });
      freqs[name].push(firstFrequency(instances[0], mark));
    }
  }
  for (const name of ['perfect', 'ding']) {
    const [s0, s1, s3, s50, s999] = freqs[name];
    assert.ok(s0 < s1 && s1 < s3 && s3 < s50, `${name} perdesi yükselir`);
    assert.equal(s50, s999, `${name} üst sınırda sabit`);
    assert.ok(s999 <= 1760.01, `${name} tiz değil`);
  }
  audio.destroy();
});

test('aynı efekt 30 ms içinde tekrar çalınmaz', () => {
  const { FakeAudioContext, instances } = makeFakeContextClass();
  const audio = createAudio({ AudioContextCtor: FakeAudioContext });
  assert.equal(audio.play('ding'), true);
  assert.equal(audio.play('ding'), false);
  assert.equal(audio.play('tick'), true, 'farklı efekt etkilenmez');
  instances[0].currentTime += 0.05;
  assert.equal(audio.play('ding'), true);
  audio.destroy();
});

test('setMuted: ana ses kısılır, sessizken yeni düğüm oluşmaz, açınca çalar', () => {
  const { FakeAudioContext, instances } = makeFakeContextClass();
  const audio = createAudio({ AudioContextCtor: FakeAudioContext });
  audio.play('tap');
  const ctx = instances[0];
  const master = ctx.nodes[0];
  audio.setMuted(true);
  assert.equal(audio.muted, true);
  assert.deepEqual(master.gain.events.at(-1).slice(0, 2), ['target', 0]);
  const nodeCount = ctx.nodes.length;
  ctx.currentTime = 2;
  for (const name of SOUND_NAMES) assert.equal(audio.play(name), false);
  assert.equal(ctx.nodes.length, nodeCount);
  audio.setMuted(false);
  assert.ok(master.gain.events.at(-1)[1] > 0);
  assert.equal(audio.play('go'), true);
  audio.destroy();
});

test('askıdaki bağlam: play kilidi açmayı dener ama eski sesi sıraya koymaz; resume açar', async () => {
  const { FakeAudioContext, instances } = makeFakeContextClass({ state: 'suspended' });
  const audio = createAudio({ AudioContextCtor: FakeAudioContext });
  assert.equal(audio.play('tap'), false);
  assert.equal(instances[0].resumed, 1);
  assert.equal(instances[0].count('oscillator'), 0);
  instances[0].state = 'suspended';
  await audio.resume();
  assert.equal(instances[0].state, 'running');
  assert.equal(audio.play('tap'), true);
  audio.destroy();
});

test('destroy bağlamı kapatır; sonrasında play etkisiz ve yeni bağlam açılmaz', () => {
  const { FakeAudioContext, instances } = makeFakeContextClass();
  const audio = createAudio({ AudioContextCtor: FakeAudioContext });
  audio.play('fanfare');
  audio.destroy();
  assert.equal(instances[0].closed, 1);
  assert.equal(audio.play('tap'), false);
  assert.equal(instances.length, 1);
  audio.destroy();
  assert.equal(instances[0].closed, 1);
});

test('AudioContext yoksa ya da kurulamazsa ses sessizce kapalı kalır', async () => {
  const none = createAudio({});
  assert.equal(none.play('tap'), false);
  await none.resume();
  none.destroy();

  const { FakeAudioContext } = makeFakeContextClass({ throwOnCreate: true });
  const broken = createAudio({ AudioContextCtor: FakeAudioContext });
  assert.equal(broken.play('tap'), false);
  assert.equal(broken.play('ding'), false);
  broken.destroy();
});
