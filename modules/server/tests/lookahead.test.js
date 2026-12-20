import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LiveHub } from '../live.js';
import { History, LagEase } from '../lookahead.js';
import { parseMessage } from '../messages.js';
import { loadStore } from '../settings.js';
import { ShowLoop } from '../show-loop.js';
import { FakeAnalyser, FakeMemory, FakeNowPlaying, FakeShow, makeLoop } from './fakes.js';
import { digest, runSong } from './_scenario.js';

const READY = (seconds, extra = {}) => ({ on: true, seconds, ready: true, input: 'Speakers', output: 'Headphones', problem: '', ...extra });
const EVENTS = {
  100: [{ type: 'kick', time: 1, strength: 0.8 }],
  250: [{ type: 'hit', time: 2.5, strength: 0.5 }],
  400: [{ type: 'drop', time: 4, strength: 1 }],
  900: [{ type: 'drop', time: 9, strength: 0.9 }],
};
// Taken from the show loop as it was before Delayed mode, on this same scripted song.
// Concert's build looks and hold limit came later, so this test turns them back to how they were.
const OLD_CONCERT = { systemSliders: { concert: { buildVariety: 0, holdCap: 60 } } };
const TODAY = '8f4d195ef1ad282b59b63cbe0808458373bbb233';

/** A show that notes when, in drawn time, each event and warning arrives. */
function noteShow() {
  const notes = { events: [], hints: [], renders: [], pending: [] };
  const Noting = class extends FakeShow {
    event(e) { super.event(e); notes.pending.push(['event', e]); }
    dropDueIn(s, info) { super.dropDueIn(s); notes.pending.push(['hint', s, info]); }
    render(time, music) {
      for (const [kind, ...rest] of notes.pending.splice(0)) {
        if (kind === 'event') notes.events.push({ event: rest[0], drawn: time, now: FakeAnalyser.instances.at(-1).time });
        else notes.hints.push({ seconds: rest[0], info: rest[1], drawn: time, now: FakeAnalyser.instances.at(-1).time });
      }
      notes.renders.push({ drawn: time, now: FakeAnalyser.instances.at(-1).time, moment: music.moment, levels: { ...music.levels } });
      return super.render(time, music);
    }
  };
  return { notes, Noting };
}

const run = (options) => runSong({ LoopClass: ShowLoop, ...options });
const turnOn = (seconds, at = 0) => (ctx, i) => { if (i === at) ctx.audio.emit('delay', READY(seconds)); };

test('with no delay the frames are exactly what they were before Delayed mode', () => {
  assert.equal(digest(run({ store: OLD_CONCERT, events: EVENTS }).frames), TODAY);
  const off = run({ store: OLD_CONCERT, events: EVENTS, hook: (ctx, i) => { if (i === 0) ctx.audio.emit('delay', { on: false, seconds: 1.5, ready: true, problem: '' }); } });
  assert.equal(digest(off.frames), TODAY);
  const dead = run({ store: OLD_CONCERT, events: EVENTS, hook: (ctx, i) => { if (i === 0) ctx.audio.emit('delay', READY(1.5, { ready: false, problem: 'no helper' })); } });
  assert.equal(digest(dead.frames), TODAY, 'a dead helper never changes the show');
});

test('with 1.5 s a drop is drawn 1.5 s after it was heard, and its run-up starts before it', () => {
  const { notes, Noting } = noteShow();
  run({ events: EVENTS, total: 14, extra: { Show: Noting }, hook: turnOn(1.5) });
  const drop = notes.events.find(({ event }) => event.type === 'drop' && event.time === 9);
  assert.ok(drop, 'the drop reached the show');
  assert.ok(Math.abs(drop.drawn - 9) < 0.03, `drawn for the moment it was heard at 9 s, got ${drop.drawn}`);
  assert.ok(Math.abs(drop.now - 10.5) < 0.05, `shown 1.5 s after it was heard, got ${drop.now}`);
  const warned = notes.hints.filter(({ seconds, now }) => seconds !== null && now > 8 && now <= drop.now);
  assert.ok(warned.length > 10, 'a warning was given');
  assert.ok(warned[0].now <= 9.05 && warned[0].seconds <= 1.5 && warned[0].seconds > 1.3, `warned at once, ${JSON.stringify(warned[0])}`);
  assert.ok(drop.now - warned[0].now > 1.4, 'the run-up starts about 1.5 s ahead');
  for (let i = 1; i < warned.length; i++) assert.ok(warned[i].seconds <= warned[i - 1].seconds + 1e-9, 'the warning only counts down');
  const after = notes.hints.filter(({ now }) => now > drop.now + 0.1 && now < 12);
  assert.ok(after.every(({ seconds }) => seconds === null), 'no warning once the drop has played');
  // The picture follows what is heard: bass drawn at t is what the analyser said at t.
  const early = notes.events.find(({ event }) => event.type === 'drop' && event.time === 4);
  assert.ok(early.now > 5.4, 'the first drop is also late by the delay');
});

test('chooser and show see the song as it is heard', () => {
  const { notes, Noting } = noteShow();
  const seen = [];
  class Picker {
    newSong() {}
    setGenres() {}
    hear(event) { seen.push({ type: event.type, now: FakeAnalyser.instances.at(-1).time }); }
    update(u) { seen.push({ update: u.time, now: FakeAnalyser.instances.at(-1).time, dropIn: u.dropIn, moment: u.moment }); return { system: 'concert', reason: '' }; }
  }
  const events = { ...EVENTS, 500: [{ type: 'section', time: 0.5, strength: 1 }] };
  run({ events, total: 14, extra: { Show: Noting, Picker }, hook: turnOn(1.5) });
  const kick = seen.find((s) => s.type === 'kick');
  assert.ok(Math.abs(kick.now - 2.5) < 0.05, `kick reaches the chooser at its heard time, got ${kick.now}`);
  const section = seen.find((s) => s.type === 'section');
  assert.ok(Math.abs(section.now - 5) < 0.02, 'a part change reaches the chooser at once');
  const updates = seen.filter((s) => s.update !== undefined);
  assert.ok(updates.every((u) => Math.abs(u.now - u.update - 1.5) < 0.05 || u.now < 3), 'the chooser runs on heard time');
  const warned = updates.find((u) => u.dropIn !== null && u.now > 8);
  assert.ok(warned.dropIn <= 1.5 && warned.dropIn > 1.2, 'the chooser gets the head start');
  assert.ok(notes.events.some(({ event }) => event.type === 'section'), 'the show still hears it, when it is due');
});

test('changing the delay mid-song never runs time backwards or skips more than a frame', () => {
  const steps = [[3, 1.5], [6, 3], [8, 0.5], [9, 2.2], [9.4, 1]];
  const ctx = run({ events: EVENTS, total: 14, hook: (c, i) => {
    if (i === 0) c.audio.emit('delay', READY(1.5));
    for (const [at, seconds] of steps) if (i === Math.round(at * 100)) c.audio.emit('delay', READY(seconds));
  } });
  const { times, nows } = ctx;
  assert.equal(times.length, ctx.frames.length);
  let worst = 0;
  for (let i = 1; i < times.length; i++) {
    const step = times[i] - times[i - 1];
    assert.ok(step >= 0, `time went back at frame ${i}`);
    worst = Math.max(worst, step - (nows[i] - nows[i - 1]));
  }
  assert.ok(worst <= 0.025, `at most one frame of skipped time per frame, got ${worst}`);
  const state = ctx.loop.state().delay;
  assert.equal(state.active, 1);
});

// Flashes counted from the picture itself, not from the show's own limiter.
function flashesPerSecond(frames, fps = 40) {
  const mean = frames.map((f) => f.reduce((a, b) => a + b, 0) / f.length);
  const rises = [];
  let armed = true;
  mean.forEach((m, i) => {
    if (m < 0.25) armed = true;
    else if (armed && m > 0.5) {
      rises.push(i / fps);
      armed = false;
    }
  });
  let worst = 0;
  for (const r of rises) worst = Math.max(worst, rises.filter((x) => x >= r && x < r + 1).length);
  return { total: rises.length, worst };
}

test('changing the delay causes no flash and does not reset the flash limit', () => {
  const store = { show: { theme: 'neon', brightness: 1, strobeMode: 'off', strobePower: 1, autoStrobe: true } };
  // Someone keeps hitting Burst and Strobe as hard as they can, so the limiter is working all the time.
  const mash = (c, i) => {
    if (i % 20 === 5) c.loop.pad({}, 'burst', true);
    if (i % 100 === 50) c.loop.pad({}, 'strobe', true);
    if (i % 100 === 70) c.loop.pad({}, 'strobe', false);
  };
  const seed = { n: 7 };
  const random = () => (seed.n = (seed.n * 48271) % 2147483647) / 2147483647;
  const steady = run({ events: EVENTS, total: 14, store, hook: (c, i) => { turnOn(1.5)(c, i); mash(c, i); } });
  const calm = flashesPerSecond(steady.frames);
  const rough = run({ events: EVENTS, total: 14, store, hook: (c, i) => {
    mash(c, i);
    if (i === 0) c.audio.emit('delay', READY(1.5));
    if (i % 30 === 15) c.audio.emit('delay', READY(0.5 + 2.5 * random(), { on: random() > 0.1 }));
  } });
  const stormy = flashesPerSecond(rough.frames);
  assert.ok(calm.total >= 10, `the test does flash, got ${calm.total}`);
  assert.ok(stormy.total >= 10, `the test does flash, got ${stormy.total}`);
  assert.ok(calm.worst <= 3, `steady delay stays within 3 a second, got ${calm.worst}`);
  assert.ok(stormy.worst <= 3, `changing the delay every 0.3 s stays within 3 a second, got ${stormy.worst}`);
  // With nothing to flash, moving the delay adds no jump of its own.
  const mean = (f) => f.reduce((a, b) => a + b, 0) / f.length;
  const jump = (frames) => Math.max(...frames.slice(1).map((f, i) => Math.abs(mean(f) - mean(frames[i]))));
  const quiet = { show: { ...store.show, autoStrobe: false } };
  const a = run({ events: {}, total: 12, store: quiet, hook: turnOn(1.5) });
  const b = run({ events: {}, total: 12, store: quiet, hook: (c, i) => { if (i === 0) c.audio.emit('delay', READY(1.5)); if (i === 600) c.audio.emit('delay', READY(2.8)); } });
  assert.ok(a.frames.length > 400 && b.frames.length > 400);
  assert.ok(jump(b.frames) <= jump(a.frames) + 0.05, `moving the delay adds no jump: ${jump(b.frames)} against ${jump(a.frames)}`);
});

test('a dead helper falls back to no delay smoothly and loses no events', () => {
  const { notes, Noting } = noteShow();
  const ctx = run({ events: EVENTS, total: 14, extra: { Show: Noting }, hook: (c, i) => {
    if (i === 0) c.audio.emit('delay', READY(2));
    if (i === 950) c.audio.emit('delay', READY(2, { ready: false, problem: 'helper stopped' }));
  } });
  const lags = notes.renders.map((r) => r.now - r.drawn);
  const at = (s) => lags[notes.renders.findIndex((r) => r.now >= s)];
  assert.ok(Math.abs(at(8) - 2) < 0.01, 'two seconds behind before the failure');
  assert.equal(lags.at(-1), 0, 'back on the live sound');
  for (let i = 1; i < notes.renders.length; i++) {
    const step = notes.renders[i].drawn - notes.renders[i - 1].drawn;
    assert.ok(step >= 0, 'never backwards');
  }
  const settled = notes.renders.findIndex((r, i) => i > 380 && r.now - r.drawn === 0);
  assert.ok(notes.renders[settled].now - 9.5 < 3.5, 'settles within a few seconds');
  assert.deepEqual(notes.events.filter(({ event }) => event.type === 'drop').map(({ event }) => event.time), [4, 9]);
  assert.equal(ctx.loop.state().delay.active, 0);
  assert.equal(ctx.loop.state().delay.problem, 'helper stopped');
});

test('turning Delayed mode off with events waiting still plays them', () => {
  const { notes, Noting } = noteShow();
  run({ events: { 300: [{ type: 'drop', time: 3, strength: 1 }] }, total: 6, extra: { Show: Noting }, hook: (c, i) => {
    if (i === 0) c.audio.emit('delay', READY(3));
    if (i === 320) c.audio.emit('delay', { on: false, seconds: 3, ready: true, problem: '' });
  } });
  assert.equal(notes.events.filter(({ event }) => event.type === 'drop').length, 1);
});

test('song memory uses the heard position', () => {
  const memory = new FakeMemory();
  const dropAt = 60;
  const asked = [];
  memory.nextDrop = (key, position) => { asked.push(position); return { in: dropAt - position }; };
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = { key: 'a', duration: 200, playing: true };
  nowPlaying.position = 42;
  const { notes, Noting } = noteShow();
  const ctx = makeLoop({ memory, nowPlaying, Show: Noting });
  ctx.audio.setDelay = () => {};
  ctx.audio.emit('delay', READY(1.5));
  for (let i = 0; i < 400; i++) ctx.feed();
  assert.ok(Math.abs(asked.at(-1) - 40.5) < 0.01, `the song is asked about heard position, got ${asked.at(-1)}`);
  const hint = notes.hints.at(-1).seconds;
  assert.ok(Math.abs(hint - 19.5) < 0.01, `warning counts from the heard position, got ${hint}`);
  assert.equal(ctx.analyser().expectDrop, false);
  FakeAnalyser.queuedEvents.push({ type: 'drop', time: ctx.analyser().time, strength: 1 });
  ctx.feed();
  for (let i = 0; i < 200; i++) ctx.feed();
  assert.equal(memory.drops.length, 1);
  assert.ok(Math.abs(memory.drops[0].position - 40.5) < 0.01, `drop stored at the heard position, got ${memory.drops[0].position}`);
  nowPlaying.position = 50;
  ctx.loop.pad({}, 'drop', true);
  assert.ok(Math.abs(memory.drops[1].position - 48.5) < 0.01);
  assert.equal(memory.drops[1].manual, true);
  ctx.loop.notDrop();
  assert.ok(Math.abs(memory.removed[0].position - 48.5) < 0.01);
  ctx.loop.stop();
});

test('without a delay the song positions are the plain ones', () => {
  const memory = new FakeMemory();
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = { key: 'a', duration: 200 };
  nowPlaying.position = 42;
  const ctx = makeLoop({ memory, nowPlaying });
  FakeAnalyser.queuedEvents.push({ type: 'drop', time: 1, strength: 1 });
  ctx.feed();
  assert.deepEqual(memory.drops, [{ key: 'a', position: 42, manual: false }]);
  ctx.loop.stop();
});

test('a remembered drop is played at the heard time, once', () => {
  const memory = new FakeMemory();
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = { key: 'a', duration: 200, playing: true };
  const { notes, Noting } = noteShow();
  memory.nextDrop = (key, position) => ({ in: 20 - position });
  const ctx = makeLoop({ memory, nowPlaying, Show: Noting });
  ctx.audio.setDelay = () => {};
  ctx.audio.emit('delay', READY(1.5));
  nowPlaying.position = 10;
  for (let i = 0; i < 400; i++) ctx.feed();
  nowPlaying.position = 21.4; // the analyser is 1.4 s past the drop; the listener has not reached it
  for (let i = 0; i < 5; i++) ctx.feed();
  assert.equal(notes.events.filter(({ event }) => event.remembered).length, 0, 'not yet for the listener');
  nowPlaying.position = 21.6;
  for (let i = 0; i < 5; i++) ctx.feed();
  assert.equal(notes.events.filter(({ event }) => event.remembered).length, 1);
  ctx.loop.stop();
});

test('page message: only a switch and 0.5 to 3 seconds are accepted', () => {
  const parse = (v) => parseMessage(Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)), {});
  assert.deepEqual(parse({ type: 'delay', on: true, seconds: 1.5 }), { type: 'delay', on: true, seconds: 1.5 });
  assert.deepEqual(parse({ type: 'delay', on: false, seconds: 0.5, extra: 1 }), { type: 'delay', on: false, seconds: 0.5 });
  assert.deepEqual(parse({ type: 'delay', on: true, seconds: 3 }), { type: 'delay', on: true, seconds: 3 });
  const bad = [
    { type: 'delay' }, { type: 'delay', on: true }, { type: 'delay', seconds: 1 }, { type: 'delay', on: 1, seconds: 1 },
    { type: 'delay', on: 'true', seconds: 1 }, { type: 'delay', on: true, seconds: '1' }, { type: 'delay', on: true, seconds: 0.49 },
    { type: 'delay', on: true, seconds: 3.01 }, { type: 'delay', on: true, seconds: -1 }, { type: 'delay', on: true, seconds: null },
    { type: 'delay', on: true, seconds: [1] }, { type: 'delay', on: null, seconds: 1 }, '{"type":"delay","on":true,"seconds":1e999}',
    '{"type":"delay","on":true,"seconds":NaN}',
  ];
  for (const message of bad) assert.equal(parse(message), null, JSON.stringify(message));
});

test('the delay switch works only from the PC page and reaches the audio', () => {
  const ctx = makeLoop();
  const sent = [];
  ctx.audio.setDelay = (d) => sent.push(d);
  const hub = new LiveHub({ loop: ctx.loop, phone: { info: () => ({}) }, ledTypes: {}, stateEveryMs: 1e6, heartbeatMs: 1e6 });
  const fake = (kind) => {
    const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, send() {}, terminate() {}, close() {} });
    hub.attach(ws, { kind, address: '1.2.3.4' });
    return ws;
  };
  const say = (ws, message) => ws.emit('message', Buffer.from(JSON.stringify(message)), false);
  say(fake('lan'), { type: 'delay', on: true, seconds: 2 });
  assert.deepEqual(sent, []);
  const pc = fake('loopback');
  say(pc, { type: 'delay', on: true, seconds: 5 });
  say(pc, { type: 'delay', on: 'yes', seconds: 2 });
  assert.deepEqual(sent, []);
  say(pc, { type: 'delay', on: true, seconds: 2 });
  assert.deepEqual(sent, [{ on: true, seconds: 2 }]);
  assert.deepEqual(ctx.loop.store.data.delay, { on: true, seconds: 2 });
  hub.close();
  ctx.loop.stop();
});

test('state reports the delay, and setDelay refuses bad values', () => {
  const ctx = makeLoop();
  const sent = [];
  ctx.audio.setDelay = (d) => sent.push(d);
  assert.deepEqual(ctx.loop.state().delay, { on: false, seconds: 1.5, ready: false, active: 0, input: '', output: '', problem: '' });
  ctx.loop.setDelay(true, 9);
  ctx.loop.setDelay('yes', 1);
  ctx.loop.setDelay(true, NaN);
  assert.deepEqual(sent, []);
  ctx.loop.setDelay(true, 2);
  assert.equal(ctx.loop.state().delay.active, 0, 'not active until the helper is ready');
  ctx.audio.emit('delay', READY(2));
  assert.deepEqual(ctx.loop.state().delay, { on: true, seconds: 2, ready: true, active: 2, input: 'Speakers', output: 'Headphones', problem: '' });
  ctx.audio.emit('delay', READY(2, { ready: false, problem: 'x' }));
  assert.equal(ctx.loop.state().delay.active, 0);
  ctx.audio.emit('delay', 'junk');
  ctx.audio.emit('delay', null);
  ctx.loop.stop();
});

test('the saved setting is applied to the audio at start; the log gets one line per change', () => {
  const lines = [];
  const sent = [];
  const ctx = makeLoop({ store: { data: { port: 4100, device: { host: '', mac: '' }, show: { theme: 'neon' }, sensitivity: 0.5, count: 30, typeId: 'ws2812b', output: false, delay: { on: true, seconds: 2.5 }, powerLimit: 0 }, save() {}, flush() {} } });
  ctx.loop.stop();
  const audio = new EventEmitter();
  audio.start = () => sent.push('start');
  audio.stop = () => {};
  audio.setDelay = (d) => sent.push(d);
  const loop = new ShowLoop({ Analyser: FakeAnalyser, Show: FakeShow, leds: ctx.leds, store: { data: { ...ctx.loop.store.data }, save() {}, flush() {} }, audio, log: () => {} });
  loop.on('delay', (d) => lines.push(d));
  loop.start();
  assert.deepEqual(sent, [{ on: true, seconds: 2.5 }, 'start'], 'applied before the capture starts');
  audio.emit('delay', READY(2.5));
  audio.emit('delay', READY(2.5));
  audio.emit('delay', READY(2.5, { ready: false, problem: 'helper stopped' }));
  audio.emit('delay', READY(2.5, { ready: false, problem: 'helper stopped' }));
  audio.emit('delay', READY(2.5, { ready: true, problem: '' }));
  loop.setDelay(false, 2.5);
  loop.setDelay(false, 2.5);
  loop.stop();
  assert.deepEqual(lines.map(({ on, problem }) => `${on}|${problem}`), ['true|', 'true|helper stopped', 'true|', 'false|']);
});

test('settings: delay is off at 1.5 s by default, saved, and bad saved values are ignored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'delay-'));
  const file = join(dir, 'settings.json');
  assert.deepEqual(loadStore(file).data.delay, { on: false, seconds: 1.5 });
  writeFileSync(file, JSON.stringify({ delay: { on: true, seconds: 2 } }));
  assert.deepEqual(loadStore(file).data.delay, { on: true, seconds: 2 });
  for (const delay of [{ on: 'yes', seconds: 99 }, { seconds: -1 }, null, 5, { on: true, seconds: null }]) {
    writeFileSync(file, JSON.stringify({ delay }));
    const got = loadStore(file).data.delay;
    assert.equal(got.seconds, 1.5, JSON.stringify(delay));
    assert.equal(got.on, delay?.on === true);
  }
});

test('History: blends levels, steps moments, forgets the oldest, and knows nothing before its start', () => {
  const h = new History(8);
  const music = (bass, moment) => ({ levels: { bass, low: 0, mid: 0, high: 0, air: 0 }, moment, build: bass, tempo: { bpm: 120, period: 0.5, confidence: 1, locked: true } });
  assert.equal(h.at(1), null);
  h.record(1, music(0, 'calm'), 4);
  h.record(2, music(1, 'drop'), 6);
  h.record(1.5, music(0.5, 'calm'), 5); // out of order is ignored
  assert.equal(h.size, 2);
  assert.equal(h.at(0.9), null);
  const mid = h.at(1.5);
  assert.equal(mid.levels.bass, 0.5);
  assert.equal(mid.moment, 'calm');
  assert.equal(mid.build, 0.5);
  assert.equal(mid.tempo.beatAt(1.5), 5, 'beat carries on at the tempo');
  assert.equal(h.at(2).moment, 'drop');
  assert.equal(h.at(9).levels.bass, 1);
  assert.equal(h.at(1).vocals, undefined);
  for (let t = 3; t < 20; t++) h.record(t, music(0.1, 'groove'), t);
  assert.equal(h.size, 8);
  assert.equal(h.oldest, 12);
  assert.equal(h.at(5), null);
  h.clear();
  assert.equal(h.size, 0);
  h.record(1, { ...music(0, 'calm'), vocals: 0.4, sub: 0.2 }, NaN);
  assert.equal(h.at(1).vocals, 0.4);
  assert.equal(h.at(1).sub, 0.2);
  assert.ok(Number.isNaN(h.at(1).tempo.beatAt(1)));
});

test('LagEase: never backwards, never more than a fraction of a frame skipped, never overshoots', () => {
  for (const [from, to] of [[0, 1.5], [0, 0.5], [0, 3], [3, 0], [1.5, 2.5], [2.5, 0.5], [1.5, 0]]) {
    const ease = new LagEase();
    ease.lag = from;
    ease.target = from;
    ease.target = to;
    let n = 0;
    let last = from;
    while (!ease.settled && n < 1000) {
      const lag = ease.step(0.025);
      const move = lag - last;
      assert.ok(move <= 0.025 * 0.9 + 1e-12, 'time keeps moving forward');
      assert.ok(move >= -0.025 * 0.9 - 1e-12, 'at most a frame skipped');
      assert.ok(from <= to ? lag <= to : lag >= to, 'no overshoot');
      last = lag;
      n++;
    }
    assert.equal(ease.lag, to);
    assert.ok(n * 0.025 < 0.5 + Math.abs(to - from) / 0.9 + 0.7, `settles in ${n * 0.025} s for ${from} to ${to}`);
  }
  const ease = new LagEase();
  ease.target = 1.5;
  ease.step(5);
  assert.ok(ease.lag <= 0.025 * 0.9, 'a long stall counts as one frame');
});
