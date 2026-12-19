import assert from 'node:assert/strict';
import test from 'node:test';
import { FLASH_LIMITS, Show } from '../index.js';
import { FPS, fakeMusic, flashTimes, quarterMean, rgbMean, worstWindow } from './helpers.js';

const BPM = 120; // a bar is 2 s
const SETTINGS = { theme: 'sunset', brightness: 1, energy: 0.8, strobeMode: 'full', strobePower: 1, autoStrobe: true };

// Plays 6 s of groove, a drop at t=6, and 8 more seconds. Returns the frames after the drop.
function run(system, drop, extra = {}) {
  const show = new Show({ count: 32, settings: { ...SETTINGS, system, ...extra } });
  const music = fakeMusic({ bpm: BPM });
  const frames = [];
  for (let f = 0; f < 14 * FPS; f++) {
    const t = f / FPS;
    if (f === 6 * FPS && drop) show.event({ type: 'drop', time: t, strength: 0.5, ...drop });
    const frame = show.render(t, music);
    if (t >= 6) frames.push({ t, frame });
  }
  return frames;
}
const sideMeans = ({ frame }) => [quarterMean(frame.rgb, 0) + quarterMean(frame.rgb, 1), quarterMean(frame.rgb, 2) + quarterMean(frame.rgb, 3)].map((v) => v / 2);
const halfFlashes = (frames, half) => flashTimes(frames.map((f) => f.t), frames.map((f) => sideMeans(f)[half]));

for (const system of ['concert', 'club', 'drums', 'flow']) {
  test(`${system}: a small drop keeps the background lit while halves flash in turn, for about a bar`, () => {
    const frames = run(system, { size: 'small' });
    const left = halfFlashes(frames, 0);
    const right = halfFlashes(frames, 1);
    if (system !== 'flow') {
      assert.ok(left.length >= 1 && right.length >= 1, `${system}: left ${left.length}, right ${right.length}`);
      const all = [...left.map((t) => ['L', t]), ...right.map((t) => ['R', t])].sort((a, b) => a[1] - b[1]);
      for (let i = 1; i < all.length; i++) assert.notEqual(all[i][0], all[i - 1][0], 'sides alternate');
      assert.ok(all.at(-1)[1] - 6 < 2.6, 'the flashes stop within about a bar');
    }
    const during = frames.filter(({ t }) => t > 6.1 && t < 7.9);
    assert.ok(during.every(({ frame }) => rgbMean(frame.rgb) > 0), 'the strip never goes dark');
    assert.ok(during.every(({ frame }) => frame.effect !== 'strobe'));
    const lastFlash = Math.max(0, ...left, ...right);
    const late = frames.filter(({ t }) => t > lastFlash + 3 && t < 13);
    assert.ok(late.every(({ frame }) => rgbMean(frame.rgb) > 0), 'the show comes back');
  });
}

test('a small drop is never a whole-strip flash and does not change colour part', () => {
  const show = new Show({ count: 32, settings: { ...SETTINGS, system: 'club' } });
  const music = fakeMusic({ bpm: BPM });
  let part = 0;
  for (let f = 0; f < 10 * FPS; f++) {
    const t = f / FPS;
    if (f === 6 * FPS) {
      part = show.active.part;
      show.event({ type: 'drop', time: t, strength: 0.9, size: 'small' });
    }
    const { rgb } = show.render(t, music);
    if (t > 6) {
      assert.ok(![0, 1, 2, 3].every((z) => quarterMean(rgb, z) > 0.6), `all quarters lit at ${t}`);
    }
  }
  assert.equal(show.active.part, part);
});

test('a strong small drop lasts two bars, a plain one a bar', () => {
  const span = (strength) => {
    const show = new Show({ count: 32, settings: { ...SETTINGS, system: 'club' } });
    const music = fakeMusic({ bpm: BPM });
    for (let f = 0; f < 6 * FPS; f++) show.render(f / FPS, music);
    show.event({ type: 'drop', time: 6, strength, size: 'small' });
    show.render(6, music);
    return show.active.small.end - show.active.small.start;
  };
  assert.ok(Math.abs(span(0.4) - 2) < 1e-9);
  assert.ok(Math.abs(span(0.9) - 4) < 1e-9);
});

for (const mode of ['off', 'soft', 'full']) {
  test(`a small drop stays inside the flash limit in strobe mode ${mode}`, () => {
    for (const bpm of [90, 120, 170]) {
      const show = new Show({ count: 32, settings: { ...SETTINGS, system: 'club', strobeMode: mode } });
      const music = fakeMusic({ bpm });
      const times = [];
      const means = [];
      const quarters = [[], [], [], []];
      for (let f = 0; f < 14 * FPS; f++) {
        const t = f / FPS;
        if (f % (3 * FPS) === 6 * FPS % (3 * FPS) && t >= 6) show.event({ type: 'drop', time: t, strength: 0.9, size: 'small' });
        const { rgb } = show.render(t, music);
        times.push(t);
        means.push(rgbMean(rgb));
        for (let z = 0; z < 4; z++) quarters[z].push(quarterMean(rgb, z));
      }
      const limit = FLASH_LIMITS[mode];
      assert.equal(worstWindow(flashTimes(times, means), () => limit), 0, `whole strip, ${bpm} bpm`);
      for (let z = 0; z < 4; z++) assert.equal(worstWindow(flashTimes(times, quarters[z]), () => limit), 0, `quarter ${z}, ${bpm} bpm`);
    }
  });
}

test('a big drop and a drop without a size play exactly as before', () => {
  const play = (drop) => {
    const show = new Show({ count: 32, settings: { ...SETTINGS, system: 'club' } });
    const music = fakeMusic({ bpm: BPM });
    const out = [];
    for (let f = 0; f < 10 * FPS; f++) {
      if (f === 6 * FPS) show.event({ type: 'drop', time: f / FPS, strength: 0.95, ...drop });
      out.push([...show.render(f / FPS, music).rgb].join());
    }
    return out;
  };
  assert.deepEqual(play({ size: 'big' }), play({}));
});
