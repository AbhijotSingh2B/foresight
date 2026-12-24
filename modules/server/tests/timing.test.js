import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMessage } from '../messages.js';
import { loadStore } from '../settings.js';
import { FlashLimiter, FLASH_LIMITS } from '../../show/limiter.js';
import { SYNC_CHECK } from '../sync-check.js';
import { FakeNowPlaying, makeLoop } from './fakes.js';

const ready = (seconds = 1.5) => ({ on: true, seconds, ready: true, input: '', output: '', problem: '' });
const parse = (m) => parseMessage(JSON.stringify(m), {});

test('timing message: mode and whole milliseconds from -300 to 300', () => {
  assert.deepEqual(parse({ type: 'timing', mode: 'delayed', ms: -300 }), { type: 'timing', mode: 'delayed', ms: -300 });
  assert.deepEqual(parse({ type: 'timing', mode: 'live', ms: 300 }), { type: 'timing', mode: 'live', ms: 300 });
  for (const bad of [{ mode: 'live', ms: 301 }, { mode: 'delayed', ms: -301 }, { mode: 'live', ms: 1.5 }, { mode: 'x', ms: 0 }, { mode: 'live', ms: '5' }, { mode: 'live' }]) {
    assert.equal(parse({ type: 'timing', ...bad }), null);
  }
  assert.deepEqual(parse({ type: 'syncCheck', on: true }), { type: 'syncCheck', on: true });
  assert.equal(parse({ type: 'syncCheck' }), null);
});

test('timing: live is clamped to 0 or later, delayed may go earlier, changes are announced once', () => {
  const ctx = makeLoop();
  const seen = [];
  ctx.loop.on('timing', (e) => seen.push(e));
  ctx.loop.setTiming('live', -100);
  assert.equal(ctx.loop.timing.live, 0);
  ctx.loop.setTiming('live', 80);
  ctx.loop.setTiming('live', 80);
  ctx.loop.setTiming('delayed', -120);
  ctx.loop.setTiming('delayed', 1000);
  assert.deepEqual(seen, [{ mode: 'live', ms: 80 }, { mode: 'delayed', ms: -120 }]);
  assert.deepEqual(ctx.loop.defaults.timing, { live: 0, delayed: 0 });
  assert.deepEqual(ctx.loop.state().timing, { live: 80, delayed: -120, mode: 'live' });
  ctx.loop.stop();
});

test('saved timing is validated on load', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const file = join(mkdtempSync(join(tmpdir(), 'timing-')), 's.json');
  writeFileSync(file, JSON.stringify({ timing: { live: -50, delayed: 999 } }));
  assert.deepEqual(loadStore(file).data.timing, { live: 0, delayed: 0 });
  writeFileSync(file, JSON.stringify({ timing: { live: 40, delayed: -250 } }));
  assert.deepEqual(loadStore(file).data.timing, { live: 40, delayed: -250 });
});

// Runs 12 s on the fake clock and returns the audio time each frame was drawn for, against the time of the frame.
function drawn({ timing, delayed }) {
  const ctx = makeLoop();
  if (timing) ctx.loop.setTiming(timing.mode, timing.ms);
  if (delayed) ctx.audio.emit('delay', ready(delayed));
  for (let i = 0; i < 1200; i++) ctx.feed();
  const last = ctx.show().rendered.at(-1);
  const now = ctx.analyser().time;
  ctx.loop.stop();
  return { lag: now - last.time, rendered: ctx.show().rendered.length };
}

test('Delayed: a positive offset draws for an earlier sound, a negative one for a later sound', () => {
  const base = drawn({ delayed: 1.5 }).lag;
  const later = drawn({ delayed: 1.5, timing: { mode: 'delayed', ms: 100 } }).lag;
  const earlier = drawn({ delayed: 1.5, timing: { mode: 'delayed', ms: -100 } }).lag;
  assert.ok(Math.abs(base - 1.5) < 0.03, `base ${base}`);
  assert.ok(Math.abs(later - base - 0.1) < 0.01, `later ${later - base}`);
  assert.ok(Math.abs(base - earlier - 0.1) < 0.01, `earlier ${base - earlier}`);
});

test('Live: a positive offset delays the lights, a negative one does nothing', () => {
  const base = drawn({}).lag;
  assert.ok(base < 0.03);
  const later = drawn({ timing: { mode: 'live', ms: 120 } }).lag;
  assert.ok(Math.abs(later - 0.12) < 0.01, `later ${later}`);
  assert.ok(drawn({ timing: { mode: 'live', ms: -120 } }).lag < 0.03);
  // the delayed setting does not touch Live mode
  assert.ok(drawn({ timing: { mode: 'delayed', ms: 120 } }).lag < 0.03);
});

// Independent flash counter: a rise of at least 0.1 in mean light from below 0.8, counted in a sliding second.
function countFlashes(means, fps = 40) {
  const rises = [];
  let prev = 0;
  let worst = 0;
  means.forEach((m, i) => {
    if (m - prev >= 0.1 && prev < 0.8) rises.push(i);
    prev = m;
    while (rises.length && rises[0] <= i - fps) rises.shift();
    worst = Math.max(worst, rises.length);
  });
  return worst;
}

/** Every frame sent to the strip from now on: its time and mean light. */
function recordFrames(ctx) {
  const frames = [];
  const encode = ctx.leds.encode;
  let seen = null;
  ctx.leds.encode = (frame, typeId, opts) => {
    seen = frame.rgb.reduce((s, v) => s + v, 0) / frame.rgb.length;
    return encode(frame, typeId, opts);
  };
  ctx.loop.on('frame', () => frames.push({ wall: ctx.time.wall, mean: seen }));
  return frames;
}

function runSync(ctx, seconds) {
  const frames = recordFrames(ctx);
  ctx.loop.setSyncCheck(true);
  const start = ctx.loop.sync.start;
  for (let i = 0; i < seconds * 100; i++) ctx.feed();
  return { frames, start };
}

test('sync check flashes white for 60 ms on the 120 BPM grid, inside the limiter, and stops after 20 s', () => {
  const ctx = makeLoop();
  const { frames, start } = runSync(ctx, 24);
  const lit = frames.filter((f) => f.mean > 0.5);
  assert.ok(lit.length > 0);
  // every lit frame sits inside a grid flash (one frame of slack) and none before the start
  for (const f of lit) {
    const t = f.wall - start;
    assert.ok(t >= -1 && t % SYNC_CHECK.periodMs < SYNC_CHECK.flashMs + 25, `frame at ${t}`);
  }
  // 40 grid beats in 20 s, each lit for at least one frame
  const beats = new Set(lit.map((f) => Math.round((f.wall - start) / SYNC_CHECK.periodMs)));
  assert.equal(beats.size, 40);
  assert.ok(Math.max(...lit.map((f) => f.wall - start)) < SYNC_CHECK.durationMs);
  assert.ok(countFlashes(frames.map((f) => f.mean)) <= FLASH_LIMITS.off);
  // an independent limiter run over the same pattern also passes it untouched
  const check = new FlashLimiter();
  let scaled = 0;
  for (let i = 0; i < 800; i++) {
    const rgb = new Float32Array(90).fill(i % 20 < 3 ? 1 : 0);
    scaled += check.limit(rgb, 90, i / 40, FLASH_LIMITS.off, { zones: true }) < 1 ? 1 : 0;
  }
  assert.equal(scaled, 0);
  assert.equal(ctx.loop.sync.on, false);
  assert.equal(ctx.loop.state().syncCheck.on, false);
  assert.equal(frames.at(-1).mean, 0);
  ctx.loop.stop();
});

test('sync check: the timing offset moves the flashes; song start and the button stop it', () => {
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = null;
  const ctx = { ...makeLoop({ nowPlaying }), nowPlaying };
  ctx.loop.setTiming('delayed', 0);
  ctx.loop.setTiming('live', 100);
  const { frames, start } = runSync(ctx, 2);
  const first = frames.find((f) => f.mean > 0.5);
  assert.ok(first.wall - start >= 100 - 1 && first.wall - start < 100 + 25 + 1, `first lit at ${first.wall - start}`);
  assert.equal(ctx.loop.state().syncCheck.on, true);
  ctx.loop.setSyncCheck(false);
  assert.equal(ctx.loop.sync.on, false);
  ctx.loop.setSyncCheck(true);
  ctx.nowPlaying.emit('change', { key: 'x' });
  assert.equal(ctx.loop.sync.on, false);
  ctx.loop.stop();
});

test('a dragged timing slider logs one line, with its final value', async () => {
  const { settled } = await import('../settle.js');
  const timers = new Map();
  let id = 0;
  const lines = [];
  const log = settled((line) => lines.push(line), {
    setTimer: (fn) => (timers.set(++id, fn), id),
    clearTimer: (t) => timers.delete(t),
  });
  for (let ms = 1; ms <= 300; ms++) log('live', `live ${ms}`);
  log('delayed', 'delayed -40');
  assert.equal(timers.size, 2);
  for (const fn of [...timers.values()]) fn();
  assert.deepEqual(lines, ['live 300', 'delayed -40']);
});

test('sync check: in Delayed mode the flashes wait for the delay, and all 40 are played', () => {
  const ctx = makeLoop();
  ctx.audio.emit('delay', ready(1.2));
  ctx.loop.setTiming('delayed', -50);
  const { frames, start } = runSync(ctx, 24);
  const lit = frames.filter((f) => f.mean > 0.5).map((f) => f.wall - start - 1150);
  assert.ok(lit[0] >= -1 && lit[0] < 26, `first lit at ${lit[0]}`);
  assert.equal(new Set(lit.map((t) => Math.round(t / SYNC_CHECK.periodMs))).size, 40);
  assert.equal(ctx.loop.sync.on, false);
  ctx.loop.stop();
});

test('sync check: the show keeps up underneath, so there is no jump after it', () => {
  const ctx = makeLoop();
  ctx.audio.emit('delay', ready(1.5));
  for (let i = 0; i < 1200; i++) ctx.feed();
  ctx.loop.setSyncCheck(true);
  const before = ctx.show().rendered.length;
  for (let i = 0; i < 500; i++) ctx.feed();
  assert.ok(ctx.show().rendered.length - before > 190);
  const lag = ctx.analyser().time - ctx.show().rendered.at(-1).time;
  assert.ok(Math.abs(lag - 1.5) < 0.03, `lag ${lag}`);
  ctx.loop.stop();
});

test('sync check: pausing or losing the song leaves it running, and without a limiter it never starts', () => {
  const nowPlaying = new FakeNowPlaying();
  const ctx = makeLoop({ nowPlaying });
  ctx.loop.setSyncCheck(true);
  nowPlaying.emit('change', { key: 'x', playing: false });
  nowPlaying.emit('change', null);
  assert.equal(ctx.loop.sync.on, true);
  nowPlaying.emit('change', { key: 'x', playing: true });
  assert.equal(ctx.loop.sync.on, false);
  ctx.loop.stop();
  const bare = makeLoop({ FlashLimiter: null });
  bare.loop.setSyncCheck(true);
  assert.equal(bare.loop.state().syncCheck.on, false);
  bare.loop.stop();
});

test('sync check: its flashes and the show\'s share one count, so the two together stay inside the limit', () => {
  const ctx = makeLoop();
  // A show that is dark during the check and bursts the moment it ends (a drop), held by a limiter of its own.
  const own = new FlashLimiter();
  let n = 0;
  ctx.show().render = () => {
    const rgb = new Float32Array(30 * 3).fill(!ctx.loop.sync.on && n % 2 < 1 ? 1 : 0);
    own.limit(rgb, rgb.length, n++ / 40, FLASH_LIMITS.full, { zones: true });
    return { rgb, strobe: 0, effect: 'test', strobing: false };
  };
  const frames = recordFrames(ctx);
  ctx.loop.setSyncCheck(true);
  // The button is pressed again straight after one of the check's flashes.
  while (!(frames.at(-1)?.mean > 0.5 && frames.length > 100)) ctx.feed();
  ctx.loop.setSyncCheck(false);
  for (let i = 0; i < 200; i++) ctx.feed();
  ctx.loop.stop();
  const worst = countFlashes(frames.map((f) => f.mean));
  assert.ok(worst <= FLASH_LIMITS.full, `${worst} flashes in one second`);
});

test('volume: 0 to 100 whole, saved, handed to the audio capture and shown in the state', () => {
  assert.deepEqual(parse({ type: 'volume', level: 40 }), { type: 'volume', level: 40 });
  for (const level of [-1, 101, 40.5, '40', undefined]) assert.equal(parse({ type: 'volume', level }), null);
  const ctx = makeLoop();
  const sent = [];
  ctx.audio.setVolume = (level) => sent.push(level);
  ctx.loop.setVolume(40);
  assert.deepEqual(sent, [40]);
  assert.equal(ctx.loop.state().volume.level, 40);
  ctx.loop.stop();
});
