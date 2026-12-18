import assert from 'node:assert/strict';
import test from 'node:test';
import { BaseSystem, FLASH_LIMITS, FlashLimiter, PRESETS, SYSTEMS, SYSTEM_IDS, Show } from '../index.js';
import { FPS, fakeMusic, flashTimes, rgbMean, seededRandom, worstWindow } from './helpers.js';

// ---- Test systems, injected into Show through its `systems` option.

const entry = (id, Class, patterns = true) => ({ id, name: id, description: id, patterns, create: (options) => new Class(options) });

// Draws one steady level in every LED, so a blend between two of them is easy to read.
const steady = (level, id) => class extends BaseSystem {
  draw(t, dt, left, gain) {
    this.base.fill(level * gain);
    return 0;
  }

  effectName() {
    return id;
  }
};

// Opposite halves flash in turn, 20 times a second. Every quarter flashes 10 times a second, the whole strip never.
class Halves extends BaseSystem {
  draw(t, dt, left, gain) {
    const first = Math.floor(t * 20) % 2 === 0;
    for (let i = 0; i < this.count; i++) {
      const lit = (i < this.count / 2) === first ? 1 : 0;
      for (let ch = 0; ch < 3; ch++) this.base[i * 3 + ch] = lit * gain;
    }
    return 0;
  }
}

// Each quarter flashes at its own rate, so the whole strip and the quarters disagree all the time.
class Quarters extends BaseSystem {
  draw(t, dt, left, gain) {
    for (let i = 0; i < this.count; i++) {
      const z = Math.min(3, Math.floor((i * 4) / this.count));
      const lit = z === 0 ? 0.5 : Math.floor(t * (8 + z * 3) + z) % 2;
      for (let ch = 0; ch < 3; ch++) this.base[i * 3 + ch] = lit * gain;
    }
    return 0;
  }
}

class Unzoned extends Quarters {
  get zones() {
    return false;
  }
}

const TEST_SYSTEMS = [entry('lo', steady(0.2, 'lo')), entry('hi', steady(0.7, 'hi')), entry('mid', steady(0.45, 'mid')), entry('halves', Halves), entry('quarters', Quarters), entry('unzoned', Unzoned), entry('unzoned2', Unzoned)];

const showOf = (settings = {}, systems = TEST_SYSTEMS) => new Show({ count: 32, systems, settings: { brightness: 1, ...settings } });
const quarterMean = (rgb, z) => {
  const leds = rgb.length / 3;
  const from = Math.floor((z * leds) / 4) * 3;
  const to = Math.floor(((z + 1) * leds) / 4) * 3;
  return rgbMean(rgb.subarray(from, to));
};

// Counts flashes with the independent counter on the whole strip and on each quarter of the OUTPUT.
class Observer {
  constructor() {
    this.times = [];
    this.means = [[], [], [], [], []];
  }

  add(t, rgb) {
    this.times.push(t);
    this.means[0].push(rgbMean(rgb));
    for (let z = 0; z < 4; z++) this.means[z + 1].push(quarterMean(rgb, z));
  }

  flashes(region) {
    return flashTimes(this.times, this.means[region]);
  }

  worst(limit) {
    return [0, 1, 2, 3, 4].map((region) => worstWindow(this.flashes(region), () => limit));
  }
}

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

// ---- The limiter with zones

test('opposite halves flashing in turn at 20 a second are held to the limit in every quarter', () => {
  for (const mode of Object.keys(FLASH_LIMITS)) {
    const limit = FLASH_LIMITS[mode];
    for (const count of [8, 9, 30, 32, 501]) {
      for (const zones of [false, true]) {
        const limiter = new FlashLimiter();
        const seen = new Observer();
        for (let f = 0; f < 800; f++) {
          const t = 5 + f * 0.0125;
          const rgb = new Float32Array(count * 3);
          const first = Math.floor(f / 2) % 2 === 0;
          for (let i = 0; i < count; i++) if ((i < count / 2) === first) rgb.fill(1, i * 3, i * 3 + 3);
          limiter.limit(rgb, rgb.length, t, limit, { zones });
          seen.add(t, rgb);
        }
        const worst = seen.worst(limit);
        if (zones) assert.deepEqual(worst, [0, 0, 0, 0, 0], `${mode} ${count} LEDs`);
        else assert.ok(worst[1] > 0, `without zones the halves are not held (${mode}, ${count} LEDs)`);
        assert.ok(seen.flashes(1).length > 0 || !zones, 'something still flashes');
      }
    }
  }
});

test('the whole-strip step after the quarter step cannot break a quarter limit', () => {
  for (const mode of Object.keys(FLASH_LIMITS)) {
    const limit = FLASH_LIMITS[mode];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const random = seededRandom(seed * 77);
      const count = [8, 17, 32, 120][seed % 4];
      const limiter = new FlashLimiter();
      const seen = new Observer();
      let t = 0;
      for (let f = 0; f < 4000; f++) {
        t += 0.01 + random() * 0.03;
        const rgb = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          const z = Math.min(3, Math.floor((i * 4) / count));
          const lit = z === 0 ? 0.5 : Math.floor(t * (5 + z * 3) + z) % 2 ? (random() < 0.9 ? 1 : 0.3) : 0;
          rgb.fill(lit, i * 3, i * 3 + 3);
        }
        limiter.limit(rgb, rgb.length, t, limit, { zones: true });
        for (const v of rgb) assert.ok(v >= 0 && v <= 1);
        seen.add(t, rgb);
      }
      assert.deepEqual(seen.worst(limit), [0, 0, 0, 0, 0], `${mode} seed ${seed}`);
    }
  }
});

test('hostile values and short strips are safe with zones, and strips under 8 LEDs use the whole strip only', () => {
  const random = seededRandom(3);
  const limiter = new FlashLimiter();
  for (let f = 0; f < 2000; f++) {
    const leds = [1, 2, 7, 8, 9][f % 5];
    const rgb = Float32Array.from({ length: leds * 3 }, () => [NaN, Infinity, -2, 3, random()][Math.floor(random() * 5)]);
    const scale = limiter.limit(rgb, rgb.length, f * 0.02, 4, { zones: true });
    assert.ok(Number.isFinite(scale) && scale > 0 && scale <= 1);
    for (const v of rgb) assert.ok(v >= 0 && v <= 1);
  }
  const small = new FlashLimiter();
  for (let f = 0; f < 200; f++) {
    const rgb = new Float32Array(21).fill(f % 2);
    small.limit(rgb, 21, f * 0.025, 3, { zones: true });
  }
  assert.equal(small.zoneLimiters.every((zone) => Number.isNaN(zone.reference)), true, 'short strips never touch quarters');
});

test('quarters are watched even while zones are off, so a switch cannot start them with a clean slate', () => {
  for (const mode of ['off', 'soft']) {
    const limit = FLASH_LIMITS[mode];
    const limiter = new FlashLimiter();
    const seen = new Observer();
    let t = 10;
    const frame = (lit, zones) => {
      const rgb = new Float32Array(96);
      if (lit) rgb.fill(1, 0, 24);
      limiter.limit(rgb, 96, (t += 0.05), limit, { zones });
      seen.add(t, rgb);
    };
    // The first quarter flashes limit - 1 times with zones off, then zones switch on and it keeps flashing.
    for (let k = 0; k < limit - 1; k++) {
      frame(false, false);
      frame(false, false);
      frame(true, false);
      frame(true, false);
    }
    for (let k = 0; k < 6; k++) {
      frame(false, true);
      frame(false, true);
      frame(true, true);
      frame(true, true);
    }
    assert.ok(seen.flashes(1).length >= limit - 1);
    assert.equal(seen.worst(limit)[1], 0, mode);
  }
});

test('the unlimited gate only clamps and returns 1', () => {
  const rgb = Float32Array.from([-1, 0.5, 2, NaN, Infinity]);
  assert.equal(FlashLimiter.length, 0);
  const probe = new Show({ count: 30 }).gates.concert;
  probe.free = true;
  assert.equal(probe.limit(rgb, 5, 1, 3, { zones: true }), 1);
  assert.deepEqual([...rgb], [0, 0.5, 1, 0, 1]);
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
  assert.ok(zonesSeen.every((zones) => zones === false), 'Concert and Legacy are limited as they always were');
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

// ---- Random switching

const OTHER_ROUNDS = [
  ['zoned systems', ['halves', 'quarters', 'lo', 'hi', 'mid']],
  ['zoned and unzoned mixed', ['halves', 'quarters', 'unzoned', 'lo', 'hi']],
];

test('random switching keeps the whole strip and every quarter inside the limit for zoned systems', () => {
  for (const mode of Object.keys(FLASH_LIMITS)) {
    for (const [name, ids] of OTHER_ROUNDS) {
      for (const seed of [21, 22, 23]) {
        const random = seededRandom(seed);
        const show = showOf({ strobeMode: mode, system: ids[0] });
        const seen = new Observer();
        let t = 100;
        let nextSwitch = 0;
        for (let f = 0; f < 3000; f++) {
          t += 0.02 + random() * 0.012;
          if (t > nextSwitch) {
            show.update({ system: ids[Math.floor(random() * ids.length)] });
            nextSwitch = t + (random() < 0.5 ? 0.04 : 0.1 + random() * 0.8);
          }
          const roll = random();
          if (roll < 0.02) show.pad('strobe', random() < 0.5);
          else if (roll < 0.03) show.pad('burst');
          else if (roll < 0.04) show.event({ type: 'drop', time: t, strength: 1 });
          seen.add(t, show.render(t, fakeMusic({ moment: ['calm', 'groove', 'build', 'drop'][Math.floor(random() * 4)] })).rgb);
        }
        const worst = seen.worst(FLASH_LIMITS[mode]);
        assert.ok(seen.flashes(0).length + seen.flashes(1).length > 10, 'the run must really flash');
        // Quarters are limited whenever a zoned system is on show. The unzoned one flashes its quarters
        // out of step only when it is alone, as Concert and Legacy always have, so only the whole strip is held then.
        const bound = name === 'zoned systems' ? [0, 0, 0, 0, 0] : [0];
        assert.deepEqual(worst.slice(0, bound.length), bound, `${mode} ${name} seed ${seed}`);
      }
    }
  }
});

test('random switching among the real systems keeps the whole strip inside the limit', () => {
  for (const seed of [31, 32, 33, 34]) {
    const random = seededRandom(seed);
    const show = new Show({ count: 30 });
    const modes = Object.keys(FLASH_LIMITS);
    const seen = new Observer();
    const modeAt = [];
    let t = 100;
    for (let f = 0; f < 5000; f++) {
      t += 0.02 + random() * 0.012;
      const roll = random();
      if (roll < 0.04) show.update({ system: SYSTEM_IDS[Math.floor(random() * SYSTEM_IDS.length)] });
      else if (roll < 0.05) show.update({ strobeMode: modes[Math.floor(random() * 3)] });
      else if (roll < 0.07) show.pad('strobe', random() < 0.5);
      else if (roll < 0.08) show.pad('blackout', random() < 0.5);
      else if (roll < 0.09) show.pad('burst');
      else if (roll < 0.11) show.event({ type: 'drop', time: t, strength: 1 });
      else if (roll < 0.14) show.event({ type: 'hit', time: t, strength: random() });
      seen.add(t, show.render(t, fakeMusic({ moment: ['calm', 'groove', 'build', 'drop'][Math.floor(random() * 4)], build: random() })).rgb);
      modeAt.push(show.settings.strobeMode);
    }
    const flashes = seen.flashes(0);
    assert.ok(flashes.length > 20);
    const modeOf = new Map(seen.times.map((time, i) => [time, modeAt[i]]));
    assert.equal(worstWindow(flashes, (time) => FLASH_LIMITS[modeOf.get(time)]), 0, `seed ${seed}`);
  }
});

test('blending 500 LEDs stays cheap', () => {
  const show = new Show({ count: 500 });
  const music = fakeMusic();
  const costs = [];
  for (let f = 0; f < 2000; f++) {
    if (f % 20 === 0) show.update({ system: SYSTEM_IDS[(f / 20) % SYSTEM_IDS.length] });
    const start = performance.now();
    show.render(10 + f / FPS, music);
    if (f >= 200) costs.push(performance.now() - start);
  }
  const average = costs.reduce((a, b) => a + b, 0) / costs.length;
  assert.ok(average < 1.5, `average ${average.toFixed(3)} ms`);
});
