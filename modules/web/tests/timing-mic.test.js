import test from 'node:test';
import assert from 'node:assert/strict';
import { createTiming } from '../setup/sound/timing.js';

// "Measure with microphone" against a made-up page and microphone; no real sound device is touched.
function page() {
  const elements = new Map();
  const element = () => {
    const listeners = {};
    return {
      textContent: '', hidden: false, attributes: {}, style: { setProperty() {} },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      setAttribute(name, v) { this.attributes[name] = v; },
      press() { listeners.click(); },
    };
  };
  const get = (id) => elements.get(id) ?? elements.set(id, element()).get(id);

  const streams = []; // one entry per getUserMedia call, answered by the test
  const node = () => ({ port: {}, gain: {}, frequency: {}, Q: {}, connect: (to) => to, disconnect() {} });
  class Context {
    audioWorklet = { addModule: async () => {} };
    resume = async () => {};
    createMediaStreamSource = node;
    createBiquadFilter = node;
    createGain = node;
  }
  class Worklet {
    constructor() { return node(); }
  }
  const getUserMedia = () => new Promise((resolve, reject) => {
    const track = { stopped: false, stop() { this.stopped = true; }, getSettings: () => ({}) };
    streams.push({ track, allow: () => resolve({ getTracks: () => [track], getAudioTracks: () => [track] }), deny: () => reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) });
  });
  return { get, streams, getUserMedia, Context, Worklet };
}

function setup(t) {
  const fake = page();
  const globals = {
    document: { getElementById: fake.get },
    window: { AudioContext: fake.Context, AudioWorkletNode: fake.Worklet },
    navigator: { mediaDevices: { getUserMedia: fake.getUserMedia } },
    AudioWorkletNode: fake.Worklet,
  };
  const before = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  t.after(() => {
    for (const [key, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const sent = [];
  createTiming({ send: (m) => sent.push(m), resets: { add() {}, addSection() {}, refresh() {} } });
  const button = fake.get('sync-mic');
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return { fake, sent, button, settle, checks: () => sent.filter((m) => m.type === 'syncCheck') };
}

test('a second press while the microphone is still starting stops it: one stream, and it is closed', async (t) => {
  const { fake, button, settle, checks } = setup(t);
  button.press();
  await settle();
  assert.equal(button.attributes['aria-pressed'], 'true', 'the button shows it can be stopped');
  button.press();
  for (const stream of fake.streams) stream.allow();
  await settle();
  assert.equal(fake.streams.length, 1);
  assert.equal(fake.streams[0].track.stopped, true);
  assert.equal(button.attributes['aria-pressed'], 'false');
  assert.deepEqual(checks(), [], 'no sync check is started after the stop');
});

test('start, stop, start while starting: only the last stream stays open', async (t) => {
  const { fake, button, settle, checks } = setup(t);
  button.press();
  await settle();
  button.press();
  button.press();
  await settle();
  for (const stream of fake.streams) stream.allow();
  await settle();
  assert.deepEqual(fake.streams.map((s) => s.track.stopped), [true, false]);
  assert.equal(checks().length, 1);
  button.press();
  assert.equal(fake.streams[1].track.stopped, true);
});

test('a refusal that arrives after Stop says nothing', async (t) => {
  const { fake, button, settle } = setup(t);
  button.press();
  await settle();
  button.press();
  fake.streams[0].deny();
  await settle();
  assert.equal(fake.get('sync-mic-result').textContent, '');
});
