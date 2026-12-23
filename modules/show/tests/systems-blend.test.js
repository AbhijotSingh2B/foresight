import assert from 'node:assert/strict';
import test from 'node:test';
import { SYSTEM_IDS, Show } from '../index.js';
import { FPS, fakeMusic, rgbMean } from './helpers.js';
import { showOf } from './fake-systems.js';

// ---- Blending

test('a blend has no jump in mean light between two steady systems, and a second switch carries on', () => {
  const run = (switches) => {
    const show = showOf({ strobeMode: 'full', system: 'lo' });
    const means = [];
    for (let f = 0; f < 6 * FPS; f++) {
      const t = 10 + f / FPS;
      for (const [at, id] of switches) if (f === Math.round(at * FPS)) show.update({ system: id });
      means.push(rgbMean(show.render(t, fakeMusic()).rgb));
    }
    return means;
  };
  const stepOf = (means) => Math.max(...means.slice(1).map((m, i) => Math.abs(m - means[i])));
  const single = run([[2, 'hi']]);
  assert.ok(Math.abs(single[40] - 0.2) < 0.01 && Math.abs(single.at(-1) - 0.7) < 0.01);
  assert.ok(stepOf(single) < 0.25);
  assert.ok(stepOf(single) < (0.5 / 0.5 / FPS) * 1.05, `steady ramp: ${stepOf(single)}`);
  // Three switches inside 0.35 s: lo to hi, hi to mid, mid to lo.
  const quick = run([[2, 'hi'], [2.2, 'mid'], [2.35, 'lo']]);
  assert.ok(stepOf(quick) < 0.25, `quick switches: ${stepOf(quick)}`);
  assert.ok(stepOf(quick) < (0.5 / 0.5 / FPS) * 1.05, `quick switches follow the same slope: ${stepOf(quick)}`);
  assert.ok(Math.abs(quick.at(-1) - 0.2) < 0.01, 'and settle on the last choice');
});

test('a blend ends 0.5 s after the last switch and then the new system alone is drawn', () => {
  const show = showOf({ system: 'lo' });
  show.render(10, fakeMusic());
  show.update({ system: 'hi' });
  assert.equal(show.blending, true);
  for (let f = 1; f <= 10; f++) show.render(10 + f / FPS, fakeMusic());
  assert.equal(show.blending, true);
  for (let f = 11; f <= 22; f++) show.render(10 + f / FPS, fakeMusic());
  assert.equal(show.blending, false);
  show.update({ system: 'hi' });
  assert.equal(show.blending, false, 'choosing what is already chosen does nothing');
});

test('during a blend both systems draw to an unlimited gate and the real limiter sees the mix once, with zones if either uses them', () => {
  for (const [from, to, zones] of [['lo', 'quarters', true], ['lo', 'unzoned', true], ['unzoned', 'quarters', true], ['unzoned', 'unzoned2', false]]) {
    const show = showOf({ system: from });
    const calls = [];
    const real = show.limiter.limit.bind(show.limiter);
    show.limiter.limit = (rgb, length, time, max, options) => {
      calls.push({ zones: options.zones, length });
      return real(rgb, length, time, max, options);
    };
    for (let f = 0; f < 5; f++) show.render(10 + f / FPS, fakeMusic());
    assert.equal(calls.length, 5, 'one call per frame when not blending');
    calls.length = 0;
    show.update({ system: to });
    for (let f = 5; f < 15; f++) show.render(10 + f / FPS, fakeMusic());
    assert.equal(calls.length, 10, 'still one call per frame while blending');
    assert.ok(calls.every((call) => call.length === 96));
    assert.ok(calls.every((call) => call.zones === zones), `${from} to ${to}: zones ${zones}`);
  }
  const real = new Show({ count: 30 });
  const zonesSeen = [];
  const limit = real.limiter.limit.bind(real.limiter);
  real.limiter.limit = (rgb, length, time, max, options) => (zonesSeen.push(options.zones), limit(rgb, length, time, max, options));
  real.render(1, fakeMusic());
  real.update({ system: 'legacy' });
  for (let f = 1; f < 20; f++) real.render(1 + f / FPS, fakeMusic());
  assert.equal(zonesSeen[0], false, 'Concert alone is limited as it always was');
  assert.ok(zonesSeen.slice(1).every((zones) => zones === true), 'Legacy brings its quarter limits into the blend and keeps them');
  real.update({ system: 'club' });
  real.render(2, fakeMusic());
  assert.equal(zonesSeen.at(-1), true);
});

test('blackout held stays black through a blend, and a blackout pressed mid-blend works at once', () => {
  const show = showOf({ system: 'lo' });
  show.render(10, fakeMusic());
  show.pad('blackout', true);
  show.update({ system: 'hi' });
  for (let f = 1; f < 40; f++) {
    const frame = show.render(10 + f / FPS, fakeMusic());
    assert.ok(frame.rgb.every((v) => v === 0), `frame ${f}`);
    assert.equal(frame.strobe, 0);
  }
  show.pad('blackout', false);
  assert.ok(rgbMean(show.render(11.1, fakeMusic()).rgb) > 0.1);
  show.update({ system: 'mid' });
  show.render(11.125, fakeMusic());
  show.pad('blackout', true);
  assert.equal(show.blending, true);
  assert.ok(show.render(11.15, fakeMusic()).rgb.every((v) => v === 0));
});

test('strobe, strobing and effect stay right during a blend', () => {
  const show = showOf({ system: 'lo', autoStrobe: true });
  show.render(10, fakeMusic());
  show.update({ system: 'hi' });
  let early = show.render(10.1, fakeMusic());
  assert.equal(early.effect, 'lo', 'the old system names the frame until the new one has more than half');
  assert.equal(early.strobing, false);
  let late;
  for (let f = 5; f < 14; f++) late = show.render(10 + f / FPS, fakeMusic());
  assert.equal(late.effect, 'hi');
  show.update({ system: 'lo' });
  show.pad('strobe', true);
  const frames = [];
  for (let f = 0; f < 20; f++) frames.push(show.render(11 + f / FPS, fakeMusic()));
  assert.ok(frames.every((frame) => frame.strobing && frame.effect === 'strobe'), 'a held strobe pad is seen from every system');
  assert.ok(frames.some((frame) => frame.strobe > 0.3), 'with its white level');
  assert.ok(frames.every((frame) => frame.strobe >= 0 && frame.strobe <= 1));
  show.pad('strobe', false);
});

test('events and burst go to the new system only, held pads to every system', () => {
  const show = showOf({ system: 'lo' });
  const seen = {};
  for (const id of ['lo', 'hi']) {
    const engine = show.engines[id];
    seen[id] = [];
    const event = engine.event.bind(engine);
    engine.event = (e) => (seen[id].push(e.type), event(e));
    const pad = engine.pad.bind(engine);
    engine.pad = (name, on) => (seen[id].push(`pad:${name}`), pad(name, on));
  }
  show.event({ type: 'kick' });
  show.update({ system: 'hi' });
  show.event({ type: 'hat' });
  show.pad('burst', true);
  show.pad('strobe', true);
  show.pad('blackout', true);
  assert.deepEqual(seen.lo, ['kick', 'pad:strobe', 'pad:blackout']);
  assert.deepEqual(seen.hi, ['hat', 'pad:burst', 'pad:strobe', 'pad:blackout']);
  assert.equal(show.engines.lo.holdPad, true);
});

test('settings reach every system, including ones that are not on show', () => {
  const show = new Show({ count: 30 });
  show.update({ theme: 'ocean', strobeMode: 'soft', brightness: 0.3 });
  for (const engine of Object.values(show.engines)) {
    assert.equal(engine.settings.theme, 'ocean');
    assert.equal(engine.settings.strobeMode, 'soft');
  }
  show.update({ system: 'club' });
  assert.equal(show.settings.theme, 'ocean');
  assert.equal(show.settings.system, 'club');
});

// Timing is noisy under load: CPU time of this process (not wall clock) over blocks of 200 frames after a warm-up block, and the
// verdict is the median block. The real cost is about 0.3 ms a frame.
test('blending 500 LEDs stays cheap', () => {
  const show = new Show({ count: 500 });
  const music = fakeMusic();
  const block = (from) => {
    const start = process.cpuUsage();
    for (let f = from; f < from + 200; f++) {
      if (f % 20 === 0) show.update({ system: SYSTEM_IDS[(f / 20) % SYSTEM_IDS.length] });
      show.render(10 + f / FPS, music);
    }
    const spent = process.cpuUsage(start);
    return (spent.user + spent.system) / 1000 / 200;
  };
  block(0);
  const averages = Array.from({ length: 9 }, (_, i) => block(200 + i * 200)).sort((a, b) => a - b);
  assert.ok(averages[4] < 2, `median block average ${averages[4].toFixed(3)} ms`);
});
