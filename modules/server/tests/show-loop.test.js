import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeAnalyser, FakeDevice, FakeShow, FakeMemory, FakeNowPlaying, makeLoop } from './fakes.js';
import { setTimeout as sleep } from 'node:timers/promises';

function countFrames(ctx) {
  let frames = 0;
  ctx.loop.on('frame', () => frames++);
  return () => frames;
}

test('renders at 40 fps from 10 ms audio chunks', () => {
  const ctx = makeLoop();
  const frames = countFrames(ctx);
  for (let i = 0; i < 200; i++) ctx.feed();
  ctx.loop.stop();
  assert.ok(frames() >= 78 && frames() <= 81, `got ${frames()} frames in 2 s`);
});

test('after a stall it sends one frame, never a burst', () => {
  const ctx = makeLoop();
  const frames = countFrames(ctx);
  for (let i = 0; i < 20; i++) ctx.feed();
  const before = frames();
  ctx.feed(500);
  assert.equal(frames() - before, 1);
  ctx.feed(5);
  ctx.feed(5);
  assert.equal(frames() - before, 1);
  ctx.loop.stop();
});

test('a new analyser is made at each format rate', () => {
  const ctx = makeLoop();
  ctx.audio.emit('format', { rate: 44100, device: 'Speakers' });
  assert.equal(ctx.analyser().rate, 44100);
  ctx.audio.emit('format', { rate: 48000, device: 'Headphones' });
  assert.equal(ctx.analyser().rate, 48000);
  assert.equal(ctx.loop.state().audio.device, 'Headphones');
  ctx.loop.stop();
});

test('without audio the show keeps running on silence', async () => {
  const ctx = makeLoop({ now: () => performance.now() });
  const frames = countFrames(ctx);
  for (let i = 0; i < 100 && !(frames() >= 5 && ctx.analyser().time > 0.2); i++) await new Promise((done) => setTimeout(done, 50)); // a busy PC is slow
  ctx.loop.stop();
  assert.ok(frames() >= 5, `got ${frames()} frames`);
  assert.ok(ctx.analyser().time > 0.2);
});

test('song memory sets the drop hint and expectDrop within 0.5 s', () => {
  const memory = new FakeMemory();
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = { key: 'a', duration: 200 };
  const ctx = makeLoop({ memory, nowPlaying });
  const hints = () => ctx.show().calls.filter((c) => c[0] === 'dropDueIn').at(-1)[1];
  memory.next = { in: 0.3 };
  ctx.feed(30);
  assert.equal(hints(), 0.3);
  assert.equal(ctx.analyser().expectDrop, true);
  memory.next = { in: 3 };
  ctx.feed(30);
  assert.equal(hints(), 3);
  assert.equal(ctx.analyser().expectDrop, false);
  memory.next = { in: -0.2 };
  ctx.feed(30);
  assert.equal(hints(), 0);
  assert.equal(ctx.analyser().expectDrop, true);
  memory.next = null;
  ctx.feed(30);
  assert.equal(hints(), null);
  ctx.loop.stop();
});

test('detected and pad drops are stored at the song position; notDrop removes recent ones only', () => {
  const memory = new FakeMemory();
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = { key: 'a', duration: 200 };
  nowPlaying.position = 42;
  const ctx = makeLoop({ memory, nowPlaying });
  FakeAnalyser.queuedEvents.push({ type: 'drop', time: 1, strength: 1 });
  ctx.feed();
  assert.deepEqual(memory.drops, [{ key: 'a', position: 42, manual: false }]);
  nowPlaying.position = 50;
  ctx.loop.pad({}, 'drop', true);
  assert.deepEqual(memory.drops[1], { key: 'a', position: 50, manual: true });
  ctx.loop.notDrop();
  assert.deepEqual(memory.removed, [{ key: 'a', position: 50 }]);
  ctx.loop.notDrop();
  assert.equal(memory.removed.length, 1);

  ctx.loop.pad({}, 'drop', true);
  ctx.time.wall += 10_001;
  ctx.loop.notDrop();
  assert.equal(memory.removed.length, 1);
  ctx.loop.stop();
});

test('drops without a known song are not stored', () => {
  const memory = new FakeMemory();
  const ctx = makeLoop({ memory, nowPlaying: new FakeNowPlaying() });
  FakeAnalyser.queuedEvents.push({ type: 'drop', time: 1, strength: 1 });
  ctx.feed();
  assert.equal(memory.drops.length, 0);
  ctx.loop.stop();
});

test('tempo is recorded only when confident', () => {
  const memory = new FakeMemory();
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = { key: 'a', duration: 200 };
  const ctx = makeLoop({ memory, nowPlaying });
  ctx.analyser().tempo.confidence = 0.3;
  ctx.feed(30);
  assert.equal(memory.tempos.length, 0);
  ctx.analyser().tempo.confidence = 0.9;
  ctx.feed(30);
  ctx.feed(30);
  assert.deepEqual(memory.tempos, [{ key: 'a', bpm: 120 }]);
  ctx.loop.stop();
});

test('tap tempo averages the last taps and resets after 2 s', () => {
  const ctx = makeLoop();
  for (let i = 0; i < 4; i++) {
    ctx.loop.tap();
    ctx.time.t += 500;
  }
  assert.equal(ctx.analyser().manual.length, 1);
  assert.equal(Math.round(ctx.analyser().manual[0].bpm), 120);
  ctx.time.t += 2500;
  ctx.loop.tap();
  ctx.loop.tap();
  ctx.loop.tap();
  assert.equal(ctx.analyser().manual.length, 1);
  ctx.loop.stop();
});

test('a held pad is released only when its last holder goes', () => {
  const ctx = makeLoop();
  const [a, b] = [{}, {}];
  ctx.loop.pad(a, 'strobe', true);
  ctx.loop.pad(b, 'strobe', true);
  ctx.loop.releaseOwner(a);
  assert.deepEqual(ctx.show().padCalls(), [['strobe', true]]);
  ctx.loop.releaseOwner(b);
  assert.deepEqual(ctx.show().padCalls(), [['strobe', true], ['strobe', false]]);
  ctx.loop.stop();
});

const connected = { connected: true, count: 12, typeId: 'ws2812b', brightness: 200, maxMilliamps: 500, milliampsPerLed: 50 };

test('one show carries on across format changes with a continuous clock', () => {
  const ctx = makeLoop();
  const show = ctx.show();
  ctx.loop.pad({}, 'blackout', true);
  for (let i = 0; i < 20; i++) ctx.feed();
  ctx.audio.emit('format', { rate: 44100, device: 'x' });
  FakeAnalyser.queuedEvents.push({ type: 'kick', time: 0.01, strength: 1 });
  for (let i = 0; i < 20; i++) ctx.feed();
  assert.equal(ctx.show(), show);
  assert.equal(FakeShow.instances.length, 1);
  assert.deepEqual(show.padCalls(), [['blackout', true]]);
  const times = show.rendered.map((r) => r.time);
  assert.ok(times.length > 10);
  times.slice(1).forEach((t, i) => assert.ok(t > times[i], 'show time never goes back'));
  const last = show.rendered.at(-1);
  assert.ok(Math.abs(last.beat - ctx.analyser().time * 2) < 0.1, 'beatAt maps the show clock onto the new analyser');
  assert.ok(last.time > ctx.analyser().time + 0.15, 'the show clock kept the time before the change');
  assert.ok(Math.abs(show.calls.find((c) => c[0] === 'event')[1].time - (0.2 + 0.01)) < 0.05);
  ctx.loop.stop();
});

test('the simulated view adds the white LED to RGB without touching the result', () => {
  const device = new FakeDevice({ ...connected });
  const ctx = makeLoop({ device });
  let simulated;
  ctx.loop.on('frame', (f) => (simulated = f.simulated));
  ctx.loop.setSim('sk6812rgbw');
  ctx.feed(30);
  assert.ok(simulated.every((v) => v === 210));
  assert.ok(ctx.leds.simulators.at(-1).received.length > 0);
  ctx.loop.setSim(null);
  ctx.feed(30);
  assert.ok(simulated.every((v) => v === 10));
  ctx.loop.stop();
});


test('a simulated LED type never reaches the device', () => {
  const device = new FakeDevice({ ...connected });
  const ctx = makeLoop({ device });
  ctx.loop.setOutput(true);
  ctx.loop.setSim('sk6812rgbw');
  ctx.feed(30);
  assert.equal(device.sent.length, 1);
  assert.equal(device.sent[0][0].channels, 3);
  assert.equal(device.sent[0][0].bytes.length, 12 * 3);
  assert.equal(ctx.leds.simulators.at(-1).config.typeId, 'sk6812rgbw');
  assert.equal(ctx.leds.simulators.at(-1).received.at(-1)[0].channels, 4);
  assert.equal(ctx.loop.state().sim.following, false);
  ctx.loop.setSim(null);
  ctx.feed(30);
  assert.equal(ctx.leds.simulators.at(-1).config.typeId, 'ws2812b');
  assert.equal(ctx.loop.state().sim.following, true);
  ctx.loop.stop();
});

test('count and type follow the device, else the preview strip', () => {
  const device = new FakeDevice({ connected: false });
  const ctx = makeLoop({ device });
  ctx.feed(30);
  assert.equal(ctx.show().count, 30);
  device.status = { ...connected };
  ctx.feed(30);
  assert.equal(ctx.show().count, 12);
  assert.equal(ctx.loop.store.data.count, 12);
  device.status = { connected: false };
  ctx.feed(30);
  assert.equal(ctx.show().count, 30);
  ctx.loop.stop();
});

test('the preview strip sets the LED count with no ESP32, and the real strip wins with one', () => {
  const device = new FakeDevice({ connected: false });
  const ctx = makeLoop({ device });
  ctx.loop.setPreviewStrip(144, 5);
  ctx.feed(30);
  assert.equal(ctx.show().count, 720);
  assert.deepEqual(ctx.loop.state().previewStrip, { perMetre: 144, metres: 5, count: 720, real: false });
  assert.equal(ctx.loop.state().sim.count, 720);
  ctx.loop.setOutput(true);
  device.status = { ...connected };
  ctx.feed(30);
  assert.equal(ctx.show().count, 12, 'the real strip count, never the preview strip');
  assert.equal(ctx.loop.state().previewStrip.real, true);
  assert.ok(device.sent.length > 0, 'the connected strip is sent frames');
  for (const { bytes, channels } of device.sent.slice(-3).flat()) assert.equal(bytes.length / channels, 12, 'never more LEDs than the strip has');
  ctx.loop.setPreviewStrip(60, 2);
  ctx.feed(30);
  assert.equal(ctx.show().count, 12);
  ctx.loop.setPreviewStrip(7, 9);
  assert.deepEqual(ctx.loop.store.data.previewStrip, { perMetre: 60, metres: 2 }, 'invalid values are ignored');
  device.status = { connected: false };
  ctx.feed(30);
  assert.equal(ctx.show().count, 120);
  ctx.loop.stop();
});

test('nothing is sent while output is off or the device is away', () => {
  const device = new FakeDevice({ ...connected });
  const ctx = makeLoop({ device });
  ctx.feed(30);
  assert.equal(device.sent.length, 0);
  ctx.loop.setOutput(true);
  device.status = { connected: false };
  ctx.feed(30);
  assert.equal(device.sent.length, 0);
  ctx.loop.stop();
});

test('a failing device or show does not stop the loop', () => {
  const device = new FakeDevice({ ...connected });
  device.send = () => { throw new Error('boom'); };
  const ctx = makeLoop({ device });
  ctx.loop.setOutput(true);
  const frames = countFrames(ctx);
  ctx.show().render = () => { throw new Error('show broke'); };
  ctx.feed(30);
  assert.equal(frames(), 0);
  delete ctx.show().render;
  ctx.feed(30);
  ctx.feed(30);
  assert.ok(frames() >= 1);
  ctx.loop.stop();
});

test('settings are applied to show and analyser, and sensitivity stays out of the show', () => {
  const ctx = makeLoop();
  ctx.loop.updateSettings({ brightness: 0.4, sensitivity: 0.9, bogus: 1 });
  assert.deepEqual(ctx.show().calls.find((c) => c[0] === 'update')[1], { brightness: 0.4 });
  assert.equal(ctx.analyser().sensitivity, 0.9);
  assert.equal(ctx.loop.publicSettings().sensitivity, 0.9);
  ctx.loop.stop();
});

test('a remembered drop plays once on time when the listener misses it, and not while paused', () => {
  const memory = new FakeMemory();
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = { key: 'a', duration: 200, playing: true };
  const ctx = makeLoop({ memory, nowPlaying });
  const shown = () => ctx.show().calls.filter((c) => c[0] === 'event' && c[1].type === 'drop').length;
  memory.next = { in: 0.2 };
  ctx.feed(30);
  assert.equal(shown(), 0);
  memory.next = { in: -0.01 };
  ctx.feed(30);
  ctx.feed(30);
  assert.equal(shown(), 1);
  memory.next = { in: 30 };
  ctx.feed(30);
  nowPlaying.current.playing = false;
  memory.next = { in: 0 };
  ctx.feed(30);
  assert.equal(shown(), 1);
  nowPlaying.current.playing = true;
  memory.next = { in: 30 };
  ctx.feed(30);
  memory.next = { in: 0.3 };
  FakeAnalyser.queuedEvents.push({ type: 'drop', time: 0, strength: 1 });
  ctx.feed(30);
  memory.next = { in: 0 };
  ctx.feed(30);
  assert.equal(shown(), 2, 'a drop already heard live is not played twice');
  ctx.loop.stop();
});

test('in a fully studied song a live drop the study did not find is only a hit', () => {
  const memory = new FakeMemory();
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = { key: 'a', duration: 200, playing: true };
  const map = { coverage: 1, bpm: 90, drops: [{ at: 37 }] };
  memory.entries.a = { map, drops: [{ at: 80, manual: true }, { at: 61, manual: false }] };
  const ctx = makeLoop({ memory, nowPlaying });
  const heardAt = (position) => {
    nowPlaying.position = position;
    FakeAnalyser.queuedEvents.push({ type: 'drop', time: 0, strength: 1 });
    ctx.feed(30);
    return ctx.show().calls.filter((c) => c[0] === 'event').at(-1)[1].type;
  };
  assert.equal(heardAt(37.2), 'drop');
  assert.equal(heardAt(61), 'hit');
  assert.equal(heardAt(80), 'drop');
  map.coverage = 0.7;
  assert.equal(heardAt(61), 'drop');
  ctx.loop.stop();
});
