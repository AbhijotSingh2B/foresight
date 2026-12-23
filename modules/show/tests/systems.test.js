import assert from 'node:assert/strict';
import test from 'node:test';
import { BaseSystem, PRESETS, SYSTEMS, SYSTEM_IDS, Show } from '../index.js';
import { FPS, fakeMusic, rgbMean } from './helpers.js';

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
