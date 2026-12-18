import assert from 'node:assert/strict';
import test from 'node:test';
import { FPS, fakeMusic, flashTimes, quarterMean, rgbMean, seededRandom } from './helpers.js';
import { make, run, still } from './flow-helpers.js';

const N = 30;
const quietSong = (high = 0) => () => fakeMusic({ levels: { bass: 0.1, low: 0.1, mid: 0.1, high } });
const peakOf = (rgb, i) => Math.max(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);

// The light one note adds: a frame with the note minus the same frame without it.
function added(pitch, seconds, sliders = { sparkle: 0 }, strength = 0.8) {
  const play = (note) => {
    const show = make({}, N, undefined, sliders);
    let rgb;
    for (let f = 0; f <= Math.round(seconds * FPS); f++) {
      const t = f / FPS;
      if (note && f === 2 * FPS) show.event({ type: 'note', time: t, pitch, strength });
      rgb = show.render(t, quietSong()()).rgb;
    }
    return rgb;
  };
  const withNote = play(true);
  const without = play(false);
  return Array.from({ length: N }, (_, i) => peakOf(withNote, i) - peakOf(without, i));
}

test('a note sparkles at its pitch: low on the left, high on the right', () => {
  for (const pitch of [0.1, 0.5, 0.9]) {
    const extra = added(pitch, 2.15);
    const top = extra.indexOf(Math.max(...extra));
    assert.ok(Math.abs(top - pitch * (N - 1)) <= 2, `pitch ${pitch}: brightest at LED ${top}`);
    assert.ok(extra[top] > 0.2, `sparkle is visible, ${extra[top]}`);
    const lit = extra.filter((v) => v > 0.05).length;
    assert.ok(lit >= 1 && lit <= 4, `a small sparkle, ${lit} LEDs`);
  }
});

test('a harder note is brighter and wider than a soft one', () => {
  const soft = added(0.5, 2.15, undefined, 0.2);
  const hard = added(0.5, 2.15, undefined, 1);
  assert.ok(Math.max(...hard) > Math.max(...soft));
  assert.ok(hard.filter((v) => v > 0.05).length >= soft.filter((v) => v > 0.05).length);
});

test('a sparkle attacks within about 30 ms and fades over the chosen length', () => {
  const total = (seconds, fade) => added(0.5, seconds, { sparkle: 0, fade }).reduce((a, b) => a + Math.max(0, b), 0);
  assert.ok(total(2.1, 1) > 0.3, 'bright by the second frame after the note');
  // In soft music the default length is about 1 s.
  assert.ok(total(2.35, 1) < total(2.1, 1) * 0.7, 'fading');
  assert.ok(total(2.35, 1) > 0.1, 'still bright a quarter second on');
  assert.ok(total(3.1, 1) < 0.01, 'gone after its length');
  assert.ok(total(3.1, 2) > 0.03, 'a longer fade is still there');
  assert.ok(total(2.6, 2) > total(2.6, 1), 'longer is brighter at the same moment');
  assert.ok(total(2.35, 0.4) < total(2.35, 1));
});

test('a chord gives up to three sparkles', () => {
  const show = still({}, N);
  for (let f = 0; f <= 2 * FPS; f++) show.render(f / FPS, quietSong()());
  for (const pitch of [0.2, 0.4, 0.6, 0.8, 0.9]) show.event({ type: 'note', time: 2, pitch, strength: 0.8 });
  show.render(2.025, quietSong()());
  assert.equal(show.sparkles.length, 3);
});

test('the number of live sparkles is capped', () => {
  const show = still({}, N);
  for (let f = 0; f <= 20 * FPS; f++) {
    const t = f / FPS;
    if (f % 2 === 0) show.event({ type: 'note', time: t, pitch: (f % 7) / 7, strength: 1 });
    show.render(t, quietSong()());
    assert.ok(show.sparkles.length <= 16);
  }
});

test('without notes, treble drives a low sparkle rate; silence and the sparkle slider stop it', () => {
  const count = (high, sliders, moment = 'groove', level = 0.1) => {
    const show = make({}, N, undefined, sliders);
    const starts = new Set();
    for (let f = 0; f <= 60 * FPS; f++) {
      show.render(f / FPS, fakeMusic({ moment, levels: { bass: level, low: level, mid: level, high } }));
      for (const s of show.sparkles) starts.add(s.start);
    }
    return starts.size / 60;
  };
  const calm = count(0.1, {});
  const bright = count(0.6, {});
  assert.ok(calm > 0.1 && calm < 1.5, `calm rate ${calm}`);
  assert.ok(bright > calm && bright < 6, `bright rate ${bright}`);
  assert.equal(count(0.6, { sparkle: 0 }), 0);
  assert.equal(count(0, {}, 'silence', 0), 0, 'dead silence does not sparkle');
});

test('the background stays dim without notes, and the glow slider moves it', () => {
  const loud = () => fakeMusic({ levels: { bass: 0.8, low: 0.8, mid: 0.8, high: 0.6 } });
  const mean = (sliders) => {
    const frames = run(make({ energy: 1 }, N, undefined, sliders), 30, { music: loud, dropEvery: 0 });
    return frames.filter((f) => f.t > 3).reduce((a, f) => a + f.mean, 0) / frames.filter((f) => f.t > 3).length;
  };
  const normal = mean({});
  assert.ok(normal < 0.2 && normal > 0.02, `mean ${normal}`);
  assert.ok(mean({ glow: 2 }) > normal * 1.3);
  assert.ok(mean({ glow: 0.3 }) < normal * 0.7);
});

test('notes and sparkles keep every flash limit, on the whole strip and each quarter', () => {
  const random = seededRandom(3);
  for (const strobeMode of ['off', 'soft', 'full']) {
    const show = make({ strobeMode, energy: 1 }, N);
    const frames = [];
    for (let f = 0; f <= 60 * FPS; f++) {
      const t = f / FPS;
      if (f % 6 === 0) {
        for (let k = 0; k < 1 + Math.floor(random() * 3); k++) show.event({ type: 'note', time: t, pitch: random(), strength: random() });
      }
      const frame = show.render(t, fakeMusic({ levels: { bass: 0.5, low: 0.5, mid: 0.5, high: 0.9 } }));
      frames.push({ t, mean: rgbMean(frame.rgb), frame });
      assert.equal(frame.strobe, 0);
    }
    const limit = { off: 3, soft: 4, full: 10 }[strobeMode];
    const within = (pick, what) => {
      const times = flashTimes(frames.map((f) => f.t), frames.map(pick));
      for (const at of times) assert.ok(times.filter((x) => x > at - 1 && x <= at).length <= limit, `${strobeMode} ${what}`);
    };
    within((f) => f.mean, 'whole strip');
    for (let z = 0; z < 4; z++) within((f) => quarterMean(f.frame.rgb, z), `quarter ${z}`);
  }
});

test('Flow output is deterministic: the same notes and music give the same frames', () => {
  const play = () => {
    const show = make({}, N);
    const out = [];
    for (let f = 0; f <= 20 * FPS; f++) {
      const t = f / FPS;
      if (f % 9 === 0) show.event({ type: 'note', time: t, pitch: ((f * 7) % 10) / 10, strength: 0.7 });
      out.push(Array.from(show.render(t, fakeMusic({ levels: { bass: 0.4, low: 0.4, mid: 0.4, high: 0.5 } })).rgb));
    }
    return out;
  };
  assert.deepEqual(play(), play());
});
