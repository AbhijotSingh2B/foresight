import assert from 'node:assert/strict';
import test from 'node:test';
import { SYSTEMS, SYSTEM_IDS, Show } from '../index.js';
import { ConfigSystem } from '../systems/config-system.js';
import { cleanSliders, sliderDefaults } from '../systems/sliders.js';
import { FPS, fakeMusic, flashTimes, rgbMean, worstWindow } from './helpers.js';

const KINDS = { concert: 'dependent', club: 'dependent', drums: 'dependent', flow: 'dependent', legacy: 'independent' };

test('every system has a config with a kind and 2 to 4 valid sliders', () => {
  assert.deepEqual(SYSTEM_IDS, ['concert', 'legacy', 'drums', 'club', 'flow']);
  for (const config of SYSTEMS) {
    assert.equal(config.kind, KINDS[config.id], config.id);
    assert.ok(config.sliders.length >= 2 && config.sliders.length <= 4, config.id);
    const ids = new Set();
    for (const s of config.sliders) {
      assert.ok(s.id && s.label && s.hint, `${config.id} ${s.id}`);
      assert.ok(!ids.has(s.id));
      ids.add(s.id);
      assert.ok(s.min < s.max && s.step > 0 && s.default >= s.min && s.default <= s.max);
    }
  }
});

test('cleanSliders keeps known ids, clamps to range, fills defaults and drops junk', () => {
  const config = { sliders: [{ id: 'a', min: 0, max: 2, step: 0.1, default: 1 }, { id: 'b', min: 5, max: 10, step: 1, default: 6 }] };
  assert.deepEqual(sliderDefaults(config), { a: 1, b: 6 });
  assert.deepEqual(cleanSliders(config, { a: 9, b: 'x', c: 3, __proto__: 1 }), { a: 2, b: 6 });
  assert.deepEqual(cleanSliders(config, { a: -4, b: 7 }), { a: 0, b: 7 });
  assert.deepEqual(cleanSliders(config, null), { a: 1, b: 6 });
});

function play(show, seconds = 60) {
  const frames = [];
  for (let f = 0; f < seconds * FPS; f++) {
    const t = f / FPS;
    if (f % 10 === 0) show.event({ type: ['kick', 'hat', 'snare', 'hit'][(f / 10) % 4], time: t, strength: 0.9 });
    if (f === 100) show.pad('burst');
    if (f % 2 === 0) show.event({ type: 'hat', time: t, strength: 0.8 });
    if (f === 20 * FPS) show.event({ type: 'drop', time: t, strength: 1 });
    frames.push(show.render(t, fakeMusic({ moment: ['groove', 'build', 'drop', 'calm'][Math.floor(f / 200) % 4] })).rgb.slice());
  }
  return frames;
}
const same = (a, b) => a.every((frame, i) => frame.every((v, k) => v === b[i][k]));

test('default sliders give the same output as no sliders, other values change it', () => {
  for (const config of SYSTEMS) {
    const settings = { theme: 'sunset', brightness: 0.8, energy: 0.8, strobeMode: 'full', autoStrobe: true };
    const plain = play(config.create({ count: 30, settings }));
    const withDefaults = play(config.create({ count: 30, settings, sliders: sliderDefaults(config) }));
    assert.ok(same(plain, withDefaults), `${config.id} defaults identical`);
    const moved = Object.fromEntries(config.sliders.map((s) => [s.id, s.default === s.max ? s.min : s.max]));
    const changed = play(config.create({ count: 30, settings, sliders: moved }));
    assert.ok(!same(plain, changed), `${config.id} sliders do something`);
  }
});

test('live slider updates reach the system through Show', () => {
  const show = new Show({ count: 30, settings: { system: 'flow' } });
  const flow = SYSTEMS.find(({ id }) => id === 'flow');
  show.setSliders('flow', { [flow.sliders[0].id]: flow.sliders[0].max, nope: 3 });
  assert.equal(show.engines.flow.sliderValues[flow.sliders[0].id], flow.sliders[0].max);
  assert.ok(!('nope' in show.engines.flow.sliderValues));
  assert.deepEqual(show.systems.find(({ id }) => id === 'flow').sliders, flow.sliders);
  assert.equal(show.systems.find(({ id }) => id === 'flow').kind, 'dependent');
  assert.ok(!('create' in show.systems[0]));
});

test('a config-only system runs and stays inside the flash limit', () => {
  const config = {
    id: 'plain', name: 'Plain', description: 'Config only', kind: 'dependent', patterns: true,
    sliders: [{ id: 'lift', label: 'Lift', min: 0, max: 1, step: 0.1, default: 0.5, hint: 'x' }],
    look: { effects: ['pulse', 'wave'], strobe: { hits: true } },
  };
  const show = new Show({ count: 30, systems: [{ ...config, create: (o) => new ConfigSystem(config, o) }], settings: { strobeMode: 'full', autoStrobe: true } });
  const times = [];
  const means = [];
  let lit = 0;
  for (let f = 0; f < 90 * FPS; f++) {
    const t = f / FPS;
    if (f % 10 === 0) show.event({ type: ['kick', 'snare', 'clap', 'hit'][(f / 10) % 4], time: t, strength: 0.95 });
    if (f % (20 * FPS) === 5 * FPS) show.event({ type: 'drop', time: t, strength: 1 });
    const frame = show.render(t, fakeMusic({ moment: ['groove', 'drop', 'build'][Math.floor(f / 160) % 3] }));
    times.push(t);
    means.push(rgbMean(frame.rgb));
    lit += rgbMean(frame.rgb);
  }
  assert.ok(lit / means.length > 0.01, 'draws light');
  assert.equal(worstWindow(flashTimes(times, means), () => 10), 0);
});

test('the config factory is also reachable from the config itself', () => {
  for (const config of SYSTEMS) assert.equal(typeof config.create, 'function');
});
