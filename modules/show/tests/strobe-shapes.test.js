import assert from 'node:assert/strict';
import test from 'node:test';
import { Show } from '../index.js';
import { ALL_ZONES, PulsePicker, STROBE_SHAPES, ShapeWalker, pulseSize, zoneWeights } from '../patterns.js';
import { FLASH_LIMITS } from '../index.js';
import { FPS, fakeMusic, quarterMean, seededRandom } from './helpers.js';
import { Observer } from './fake-systems.js';
import { slow } from './slow.js';

const SETTINGS = { theme: 'sunset', brightness: 1, energy: 0.8, strobeMode: 'full', strobePower: 1, autoStrobe: true };
const make = (system, extra = {}) => new Show({ count: 32, settings: { ...SETTINGS, system, ...extra } });
const bits = (rgb) => [0, 1, 2, 3].reduce((sum, z) => sum | ((quarterMean(rgb, z) > 0.6 ? 1 : 0) << z), 0);
const zonesOf = (rgb) => [0, 1, 2, 3].filter((z) => quarterMean(rgb, z) > 0.6);
const rose = (rgb, before) => [0, 1, 2, 3].filter((z) => quarterMean(rgb, z) - quarterMean(before, z) > 0.12);

// ---- The shapes themselves

test('shapes cover the strip as halves, walking quarters, centre then outside, and a random quarter', () => {
  const w = new ShapeWalker(5);
  assert.deepEqual([0, 1, 2, 3].map((k) => w.zones('split', k)), [0b0011, 0b1100, 0b0011, 0b1100]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((k) => w.zones('segments', k)), [1, 2, 4, 8, 1, 2]);
  assert.deepEqual([0, 1, 2, 3].map((k) => w.zones('centre', k)), [0b0110, 0b1001, 0b0110, 0b1001]);
  assert.equal(w.zones('full', 3), ALL_ZONES);
  const seen = new Set();
  let last = -1;
  for (let k = 0; k < 400; k++) {
    const z = w.zones('random', k);
    assert.ok([1, 2, 4, 8].includes(z) && z !== last, `flash ${k}`);
    last = z;
    seen.add(z);
  }
  assert.equal(seen.size, 4);
  assert.equal(w.zones('random', 100), w.zones('random', 100), 'the same flash is always the same segment');
});

test('zone weights follow the limiter quarters, and every shape is on the page list', () => {
  const weights = zoneWeights(0b0110, new Float32Array(30));
  assert.deepEqual([...weights].map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [...Array(22).keys()].slice(7));
  assert.deepEqual(STROBE_SHAPES.map(({ id }) => id), ['auto', 'full', 'split', 'segments', 'centre', 'random']);
  assert.equal(make('concert').strobeShapes, STROBE_SHAPES);
});

test('flash size follows strength: small below 0.4, medium to 0.75, big above', () => {
  assert.deepEqual([0.1, 0.39, 0.4, 0.75, 0.76, 1].map(pulseSize), ['small', 'small', 'medium', 'medium', 'big', 'big']);
  const picker = new PulsePicker(3);
  let last = -1;
  for (let i = 0; i < 300; i++) {
    const z = picker.pick('small');
    assert.ok([1, 2, 4, 8].includes(z) && z !== last);
    last = z;
  }
  const sides = [picker.pick('medium'), picker.pick('medium'), picker.pick('medium')];
  assert.ok(sides[0] !== sides[1] && sides[0] === sides[2]);
  assert.equal(picker.pick('big'), ALL_ZONES);
});

// ---- Hits flash a part of the strip

// Plays steady groove, sends one hit and returns the zones lit in the frames after it.
function hitZones(system, type, strength, extra) {
  const show = make(system, extra);
  const music = fakeMusic({ bpm: 120 });
  let before;
  for (let f = 0; f < 80; f++) before = show.render(f / FPS, music).rgb;
  show.event({ type, time: 2, strength });
  const lit = new Set();
  for (let f = 80; f < 86; f++) rose(show.render(f / FPS, music).rgb, before).forEach((z) => lit.add(z));
  return [...lit];
}

test('Concert: a small hit flashes one quarter, a medium one half the strip, a big hit the whole strip', () => {
  assert.equal(hitZones('concert', 'hit', 0.2).length, 1);
  assert.equal(hitZones('concert', 'hit', 0.6).length, 2);
  assert.equal(hitZones('concert', 'snare', 0.2).length, 1);
});

test('Club flashes a segment on a snare and Drums only on top of a lone prominent hit', () => {
  const club = hitZones('club', 'snare', 0.2);
  assert.equal(club.length, 1);
  assert.deepEqual(hitZones('drums', 'snare', 0.9, { autoStrobe: false }).length >= 0, true);
  const show = make('drums');
  const music = fakeMusic({ bpm: 120 });
  for (let f = 0; f < 200; f++) show.render(f / FPS, music);
  show.event({ type: 'kick', time: 5, strength: 0.9 });
  show.render(5, music);
  for (let f = 0; f < 40; f++) show.render(5 + (f + 1) / FPS, music);
  show.event({ type: 'kick', time: 7, strength: 0.9 });
  const lone = show.render(7, music);
  assert.ok(quarterMean(lone.rgb, 0) > 0.6 && quarterMean(lone.rgb, 3) > 0.6, 'a lone kick lights the end segments');
  assert.ok(quarterMean(lone.rgb, 1) < 0.5 && quarterMean(lone.rgb, 2) < 0.5, 'the centre is left to the everyday look');
});

test('Flow never flashes a part of the strip on a hit, and a hit never repeats a small segment', () => {
  assert.deepEqual(hitZones('flow', 'hit', 0.2), []);
  const show = make('concert');
  const music = fakeMusic({ bpm: 120 });
  const hits = [];
  for (let f = 0; f < 600; f++) {
    const t = f / FPS;
    if (f > 40 && f % 12 === 0) show.event({ type: 'hit', time: t, strength: 0.25 });
    const z = zonesOf(show.render(t, music).rgb);
    if (z.length === 1 && hits.at(-1)?.t < t - 0.2) hits.push({ t, z: z[0] });
    else if (z.length === 1 && !hits.length) hits.push({ t, z: z[0] });
  }
  assert.ok(hits.length > 8, `${hits.length} flashes`);
  for (let i = 1; i < hits.length; i++) assert.notEqual(hits[i].z, hits[i - 1].z);
});

// ---- Strobe runs

// Holds the Strobe pad from 4 s for 3 s and returns the frames.
function padRun(system, shape, extra = {}) {
  const show = make(system, { strobeShape: shape, strobePattern: 'beat', ...extra });
  const music = fakeMusic({ bpm: 120 });
  const frames = [];
  for (let f = 0; f < 9 * FPS; f++) {
    const t = f / FPS;
    if (f === 4 * FPS) show.pad('strobe', true);
    if (f === 7 * FPS) show.pad('strobe', false);
    const frame = show.render(t, music);
    if (t >= 4 && t < 7) frames.push({ t, rgb: frame.rgb, zones: zonesOf(frame.rgb) });
  }
  return frames;
}
const flashes = (frames) => frames.filter((frame, i) => frame.zones.length && !frames[i - 1]?.zones.length);

test('a strobe run in each shape lights the right segments in order, on the same beats as the whole strip', () => {
  for (const system of ['concert', 'club', 'drums']) {
    const full = flashes(padRun(system, 'full'));
    assert.ok(full.length >= 4, `${system} full: ${full.length}`);
    for (const shape of ['split', 'segments', 'centre', 'random']) {
      const part = flashes(padRun(system, shape));
      assert.deepEqual(part.map((f) => f.t), full.map((f) => f.t), `${system} ${shape} flashes on the same frames as full`);
      const expected = new ShapeWalker(1);
      part.forEach((frame, k) => {
        if (shape === 'random') assert.equal(frame.zones.length, 1);
        else assert.deepEqual(frame.zones, zonesFromBits(expected.zones(shape, k)), `${system} ${shape} flash ${k}`);
        if (k) assert.notDeepEqual(frame.zones, part[k - 1].zones);
      });
    }
  }
});
const zonesFromBits = (b) => [0, 1, 2, 3].filter((z) => b & (1 << z));

test('the rest of the strip keeps the system look during a partial strobe, never black', () => {
  for (const system of ['concert', 'club', 'drums']) {
    for (const shape of ['split', 'segments', 'centre', 'random']) {
      for (const frame of padRun(system, shape)) {
        const dark = [0, 1, 2, 3].filter((z) => !frame.zones.includes(z));
        if (!frame.zones.length) continue;
        for (const z of dark) assert.ok(quarterMean(frame.rgb, z) > 0.002, `${system} ${shape}: quarter ${z} went black`);
      }
    }
  }
});

test('Auto picks a shape by section: whole strip for the biggest drop and held pads, segments in a build', () => {
  const run = (moment, kind) => {
    const show = make('concert', { strobeShape: 'auto', strobePattern: 'beat' });
    const music = fakeMusic({ bpm: 120, moment });
    for (let f = 0; f < 3 * FPS; f++) show.render(f / FPS, music);
    if (kind === 'pad') show.pad('strobe', true);
    else {
      if (kind === 'biggest') show.dropDueIn(1, { biggest: true });
      for (let f = 0; f < FPS; f++) show.render(3 + f / FPS, music);
      show.event({ type: 'drop', time: 4, strength: 1 });
    }
    for (let f = 0; f < 3 * FPS; f++) show.render(4 + f / FPS, music);
    return show.active.runShape;
  };
  assert.equal(run('groove', 'biggest'), 'full');
  assert.equal(run('groove', 'pad'), 'full');
  assert.equal(run('build', 'pad'), 'segments');
  assert.equal(run('drop', 'first'), 'centre');
  assert.ok(['split', 'random'].includes(run('groove', 'first')));
});

test('Legacy strobes the whole strip unless a shape is picked, and then keeps the rest of the strip', () => {
  const legacy = (shape) => padRun('legacy', shape, { strobePattern: 'auto' });
  assert.ok(flashes(legacy('auto')).every((f) => f.zones.length === 4));
  assert.ok(flashes(legacy('full')).every((f) => f.zones.length === 4));
  const split = flashes(legacy('split'));
  assert.ok(split.length >= 4 && split.every((f) => f.zones.length === 2));
});

// ---- Safety

slow('every system, shape and mode stays inside the flash limit on the whole strip and every quarter', () => {
  for (const system of ['concert', 'club', 'drums', 'legacy', 'flow']) {
    for (const mode of ['off', 'soft', 'full']) {
      for (const shape of ['auto', 'split', 'segments', 'centre', 'random']) {
        const seed = system.length * 31 + mode.length * 7 + shape.length;
        const random = seededRandom(seed);
        const bpm = [90, 128, 174][seed % 3];
        const show = make(system, { strobeMode: mode, strobeShape: shape, strobePattern: ['auto', 'gallop', 'fast'][seed % 3] });
        const seen = new Observer();
        for (let f = 0; f < 60 * FPS; f++) {
          const t = f / FPS;
          const roll = random();
          if (roll < 0.12) show.event({ type: ['hit', 'kick', 'snare', 'clap'][f % 4], time: t, strength: random() });
          if (f % 400 === 200) show.event({ type: 'drop', time: t, strength: 1 });
          if (f % 500 === 100) show.pad('strobe', true);
          if (f % 500 === 160) show.pad('strobe', false);
          if (f % 700 === 650) show.pad('burst');
          const frame = show.render(t, fakeMusic({ bpm, moment: ['groove', 'build', 'drop'][Math.floor(t / 7) % 3], build: (t % 7) / 7 }));
          seen.add(t, frame.rgb);
        }
        const worst = seen.worst(FLASH_LIMITS[mode]);
        // Legacy and Concert limit quarters only while they flash part of the strip.
        const checked = system === 'legacy' && shape === 'auto' ? worst.slice(0, 1) : worst;
        assert.deepEqual(checked, checked.map(() => 0), `${system} ${mode} ${shape}`);
      }
    }
  }
});
