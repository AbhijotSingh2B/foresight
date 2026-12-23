import assert from 'node:assert/strict';
import test from 'node:test';
import { BaseSystem, PRESETS, SYSTEMS, SYSTEM_IDS, Show } from '../index.js';
import { FPS, fakeMusic, rgbMean } from './helpers.js';

import { TEST_SYSTEMS, showOf } from './fake-systems.js';

// ---- Registry

test('the registry lists the five systems, each with what the page needs', () => {
  assert.deepEqual(SYSTEM_IDS, ['concert', 'legacy', 'drums', 'club', 'flow']);
  for (const system of SYSTEMS) {
    assert.equal(typeof system.id, 'string');
    assert.ok(system.name && system.description);
    assert.equal(typeof system.patterns, 'boolean');
    assert.equal(typeof system.create, 'function');
  }
  assert.equal(SYSTEMS.find(({ id }) => id === 'legacy').patterns, false);
  const show = new Show({ count: 30 });
  assert.deepEqual(show.systems.map(({ id }) => id), SYSTEM_IDS);
  assert.ok(show.systems.every((system) => !('create' in system)), 'the page copy has no functions');
  assert.deepEqual(show.presets.map(({ id }) => id), ['warm', 'party', 'chill', 'festival', 'movie']);
  assert.ok(PRESETS.every(({ settings }) => !('system' in settings) && !('style' in settings)));
});

test('the default system is concert, unknown ids are ignored, settings carry the system', () => {
  const show = new Show({ count: 30 });
  assert.equal(show.settings.system, 'concert');
  assert.ok(!('style' in show.settings));
  for (const junk of ['nonsense', '', 'auto', null, 5, '__proto__', 'toString', undefined]) {
    show.update({ system: junk });
    assert.equal(show.settings.system, 'concert');
    assert.equal(show.blending, false);
  }
  show.update({ system: 'drums' });
  assert.equal(show.settings.system, 'drums');
  show.update({ system: 'nonsense' });
  assert.equal(show.settings.system, 'drums');
  assert.equal(new Show({ count: 30, settings: { system: 'flow' } }).settings.system, 'flow');
  assert.equal(new Show({ count: 30, settings: { system: 'zzz' } }).settings.system, 'concert');
});

test('every system draws something sensible on its own', () => {
  for (const id of SYSTEM_IDS) {
    const show = new Show({ count: 30, settings: { system: id } });
    let last;
    for (let f = 0; f < 200; f++) last = show.render(f / FPS, fakeMusic());
    assert.ok(rgbMean(last.rgb) > 0.001, id);
  }
});

// ---- The hooks a system can use

class Probe extends BaseSystem {
  setup() {
    this.calls = [];
    this.sawPalette = this.palette.size;
    this.runUps = 0;
    this.frames = 0;
  }

  onResize(n) {
    this.calls.push(['resize', n]);
  }

  onEvent(e, t) {
    this.calls.push(['event', e.type, t]);
  }

  onDrop(t, info) {
    this.calls.push(['drop', t, info.ledIn]);
  }

  onStrobe(t) {
    this.calls.push(['strobe', t]);
  }

  onSmallDrop(t) {
    this.calls.push(['small', t]);
  }

  onBurst(t) {
    this.calls.push(['burst', t]);
  }

  onHold(t) {
    this.calls.push(['hold', t]);
  }

  onRunUp(lead, t) {
    this.runUps++;
    this.calls.push(['runup', lead.run, lead.biggest, t]);
  }

  step(t, dt, left) {
    this.frames++;
    this.lastLeft = left;
  }
}

const kinds = (probe, kind) => probe.calls.filter((call) => call[0] === kind);
const probeAt = (settings) => new Probe({ count: 30, settings: { energy: 0.8, ...settings } });

test('hooks: setup runs first, resize reports the size, step runs every frame', () => {
  const probe = probeAt();
  assert.equal(probe.sawPalette, 0, 'setup comes before settings');
  assert.deepEqual(kinds(probe, 'resize'), [['resize', 30]]);
  for (let f = 0; f < 10; f++) probe.render(f / FPS, fakeMusic());
  assert.equal(probe.frames, 10);
  probe.resize(7);
  assert.deepEqual(kinds(probe, 'resize').at(-1), ['resize', 7]);
  assert.equal(probe.base.length, 21);
});

test('hooks: onEvent gets every event but drops, with unknown types, and kick sets this.kick', () => {
  const probe = probeAt();
  probe.render(1, fakeMusic());
  for (const type of ['kick', 'snare', 'hat', 'hit', 'zzz']) probe.event({ type, time: 1, strength: 1 });
  probe.event({ type: 'drop', time: 1, strength: 0.3 });
  probe.render(1.025, fakeMusic());
  assert.deepEqual(kinds(probe, 'event').map((call) => call[1]), ['kick', 'snare', 'hat', 'hit', 'zzz']);
  assert.ok(probe.kick > 0.9);
  for (let f = 0; f < 40; f++) probe.render(2 + f / FPS, fakeMusic());
  assert.ok(probe.kick < 0.01, 'kick decays');
});

test('hooks: a drop with no strobe calls onDrop, a strong first drop calls onStrobe, a close one onSmallDrop', () => {
  const probe = probeAt({ autoStrobe: false });
  probe.render(10, fakeMusic());
  probe.event({ type: 'drop', time: 10, strength: 1 });
  probe.render(10.025, fakeMusic());
  assert.equal(kinds(probe, 'drop').length, 1);
  assert.equal(kinds(probe, 'drop')[0][2], false);
  assert.equal(kinds(probe, 'strobe').length, 0);
  probe.event({ type: 'drop', time: 12, strength: 1 });
  probe.render(12, fakeMusic());
  assert.equal(kinds(probe, 'small').length, 1);
  assert.equal(kinds(probe, 'drop').length, 1);

  const strong = probeAt();
  strong.render(10, fakeMusic());
  strong.event({ type: 'drop', time: 10, strength: 1 });
  strong.render(10.025, fakeMusic());
  assert.equal(kinds(strong, 'strobe').length, 1);
  assert.equal(strong.strobe.active, true, 'the base plays the strobe itself');
  assert.equal(kinds(strong, 'drop').length, 0);
});

test('hooks: a known biggest drop strobes, a known smaller one calls onDrop; the run-up is announced once', () => {
  for (const biggest of [true, false]) {
    const probe = probeAt();
    for (let f = 0; f <= 16 * FPS; f++) {
      const t = f / FPS;
      probe.dropDueIn(t <= 12 ? 12 - t : null, { biggest });
      if (f === 12 * FPS) probe.event({ type: 'drop', time: t, strength: 0.5, biggest });
      probe.render(t, fakeMusic());
    }
    assert.equal(probe.runUps, 1);
    assert.equal(kinds(probe, 'runup')[0][2], biggest);
    assert.equal(kinds(probe, biggest ? 'strobe' : 'drop').length, 1);
    assert.equal(kinds(probe, biggest ? 'drop' : 'strobe').length, 0);
  }
});

test('hooks: a run-up that sets lead.flashes makes onDrop say ledIn', () => {
  class Leader extends Probe {
    onRunUp(lead, t) {
      super.onRunUp(lead, t);
      lead.flashes = [1];
    }
  }
  const probe = new Leader({ count: 30 });
  for (let f = 0; f <= 13 * FPS; f++) {
    const t = f / FPS;
    probe.dropDueIn(t <= 12 ? 12 - t : null, { biggest: false });
    if (f === 12 * FPS) probe.event({ type: 'drop', time: t, strength: 0.5, biggest: false });
    probe.render(t, fakeMusic());
  }
  assert.equal(kinds(probe, 'drop')[0][2], true);
});

test('hooks: burst once per press, hold every frame while held, and the pad drop lands', () => {
  const probe = probeAt();
  probe.render(5, fakeMusic());
  probe.pad('burst', true);
  probe.pad('burst', true);
  probe.render(5.025, fakeMusic());
  probe.render(5.05, fakeMusic());
  assert.equal(kinds(probe, 'burst').length, 1);
  probe.pad('strobe', true);
  for (let f = 0; f < 5; f++) probe.render(6 + f / FPS, fakeMusic());
  assert.equal(kinds(probe, 'hold').length, 5);
  assert.equal(probe.strobe.holding, true);
  probe.pad('strobe', false);
  probe.render(7, fakeMusic());
  assert.equal(kinds(probe, 'hold').length, 5);
  assert.equal(probe.strobe.holding, false);
  const padDrop = probeAt({ autoStrobe: false });
  padDrop.render(5, fakeMusic());
  padDrop.pad('drop', true);
  padDrop.render(5.025, fakeMusic());
  assert.equal(kinds(padDrop, 'drop').length, 1);
});

test('hooks: flashes() darkens the base, counts as strobing, and a system can refuse the strobe', () => {
  class Flasher extends BaseSystem {
    flashes(t) {
      return t >= 1 && t < 1.2 ? 0.5 : null;
    }

    draw(t, dt, left, gain) {
      this.gainSeen = gain;
      this.base.fill(0.3 * gain);
      return 0;
    }

    effectName(t, left, flash) {
      return flash === null ? 'quiet' : 'flashing';
    }
  }
  const flasher = new Flasher({ count: 30 });
  let seen = flasher.render(0.5, fakeMusic());
  assert.equal(seen.strobing, false);
  assert.equal(seen.effect, 'quiet');
  seen = flasher.render(1.1, fakeMusic());
  assert.equal(seen.strobing, true);
  assert.equal(seen.effect, 'flashing');
  assert.equal(flasher.gainSeen, 0);
  assert.ok(rgbMean(seen.rgb) > 0.4, 'the flash is white');

  class Calm extends Probe {
    get mayStrobe() {
      return false;
    }
  }
  const calm = new Calm({ count: 30 });
  calm.render(10, fakeMusic());
  calm.event({ type: 'drop', time: 10, strength: 1 });
  calm.render(10.025, fakeMusic());
  assert.equal(kinds(calm, 'strobe').length, 0);
  assert.equal(kinds(calm, 'drop').length, 1);
});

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
