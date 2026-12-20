import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILD_LOOKS, BuildRun, ConcertShow, THEMES, pickBuildLook } from '../index.js';
import { FPS, fakeMusic, flashTimes, quarterMean, rgbMean, worstWindow } from './helpers.js';

const BPM = 128;
const PERIOD = 60 / BPM;
const BAR = 4 * PERIOD;
const MAIN = [1, 0.45, 0.1];
const ACCENT = [0.2, 0.5, 1];

function strip(n) {
  const pos = new Float32Array(n);
  const dist = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos[i] = n > 1 ? i / (n - 1) : 0.5;
    dist[i] = Math.abs(pos[i] - 0.5) * 2;
  }
  return { pos, dist };
}

// Plays one look through a build of `seconds`: whole bars of mean light, and progress per frame.
function play(index, seconds, { n = 60, known = false, rise = (x) => x } = {}) {
  const run = new BuildRun();
  run.force = index;
  const { pos, dist } = strip(n);
  const out = new Float32Array(n * 3);
  run.start(0, 'song');
  const bars = [];
  const progress = [];
  let sum = 0;
  let frames = 0;
  let barNo = 0;
  for (let f = 0; f < seconds * FPS; f++) {
    const t = f / FPS;
    const c = { t, dt: 1 / FPS, n, pos, dist, beat: t / PERIOD, beatPhase: (t / PERIOD) % 1, build: rise(t / seconds) };
    run.render(out, c, { left: known ? seconds - t : null, main: MAIN, accent: ACCENT });
    progress.push(run.p);
    sum += rgbMean(out);
    frames++;
    if (Math.floor(t / BAR) !== barNo) {
      bars.push(sum / frames);
      sum = 0;
      frames = 0;
      barNo = Math.floor(t / BAR);
    }
  }
  return { bars, progress };
}

test('progress never goes back and keeps growing, whatever the build length or how the rise is measured', () => {
  for (const seconds of [8, 16, 30]) {
    for (const [name, rise] of [['linear', (x) => x], ['early', (x) => Math.min(1, x * 4)]]) {
      const { progress } = play(0, seconds, { rise });
      for (let i = 1; i < progress.length; i++) assert.ok(progress[i] >= progress[i - 1], `${seconds} s ${name}`);
      assert.ok(progress.at(-1) > progress[Math.floor(progress.length / 2)], `${seconds} s ${name} still growing at the end`);
    }
  }
});

test('a rise that saturates early does not max out a long build; a short build still gets strong', () => {
  const long = play(0, 30, { rise: (x) => Math.min(1, x * 6) }).progress;
  assert.ok(long[12 * FPS] < 0.85, `at 12 s of 30: ${long[12 * FPS]}`);
  assert.ok(long.at(-1) > long[12 * FPS] + 0.05);
  const short = play(0, 8).progress;
  assert.ok(short.at(-1) > 0.6, `short build ends at ${short.at(-1)}`);
});

test('a known drop time makes progress the share of the build gone', () => {
  const { progress } = play(0, 20, { known: true, rise: () => 0 });
  assert.ok(Math.abs(progress[10 * FPS] - 0.5) < 0.03, `${progress[10 * FPS]}`);
  assert.ok(progress.at(-1) > 0.95);
});

for (const [index, look] of BUILD_LOOKS.entries()) {
  test(`${look.id}: the light grows bar by bar for 8, 16 and 30 s builds, at 30 and 720 LEDs`, () => {
    for (const n of [30, 720]) {
      for (const seconds of [8, 16, 30]) {
        const { bars } = play(index, seconds, { n });
        for (let i = 1; i < bars.length; i++) assert.ok(bars[i] >= bars[i - 1] - 0.004, `${n} LEDs ${seconds} s bar ${i}: ${bars[i - 1].toFixed(3)} then ${bars[i].toFixed(3)}`);
        assert.ok(bars.at(-1) > bars[0] * 1.4, `${look.id} ${seconds} s: ${bars[0].toFixed(3)} to ${bars.at(-1).toFixed(3)}`);
        const half = bars[Math.floor(bars.length / 2)];
        assert.ok(bars.at(-1) > half * 1.03, `${look.id} ${seconds} s plateaus after the middle`);
      }
    }
  });
}

test('the looks are clearly different, and a look is never the same twice in a row', () => {
  const frames = BUILD_LOOKS.map((_, i) => {
    const run = new BuildRun();
    run.force = i;
    run.start(0, 's');
    const { pos, dist } = strip(60);
    const out = new Float32Array(180);
    for (let f = 0; f < 12 * FPS; f++) {
      const t = f / FPS;
      run.render(out, { t, dt: 1 / FPS, n: 60, pos, dist, beat: t / PERIOD, beatPhase: (t / PERIOD) % 1, build: t / 16 }, { left: null, main: MAIN, accent: ACCENT });
    }
    return Float32Array.from(out);
  });
  for (let a = 0; a < frames.length; a++) {
    for (let b = a + 1; b < frames.length; b++) {
      let diff = 0;
      for (let i = 0; i < 180; i++) diff += Math.abs(frames[a][i] - frames[b][i]);
      assert.ok(diff / 180 > 0.02, `${BUILD_LOOKS[a].id} and ${BUILD_LOOKS[b].id} look alike`);
    }
  }
  assert.ok(BUILD_LOOKS.length >= 5);
  const seen = new Set();
  for (const song of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
    let previous = -1;
    for (let number = 1; number <= 40; number++) {
      const index = pickBuildLook(song, number, previous);
      assert.notEqual(index, previous);
      assert.equal(index, pickBuildLook(song, number, previous), 'same song, same pick');
      seen.add(index);
      previous = index;
    }
  }
  assert.equal(seen.size, BUILD_LOOKS.length);
});

// Whole Concert show through a 16 s build, its drop and 6 s after, with each look forced.
for (const [index, look] of BUILD_LOOKS.entries()) {
  test(`${look.id}: no flash over the limit, on the whole strip and each quarter, strobe off, soft and full, at 30, 60 and 720 LEDs`, () => {
    const limits = { off: 3, soft: 4, full: 10 };
    for (const strobeMode of ['off', 'soft', 'full']) {
      for (const count of [30, 60, 720]) {
        const show = new ConcertShow({ count, settings: { theme: 'neon', brightness: 1, energy: 1, strobeMode, strobePower: 1, autoStrobe: true, effect: 'auto' } });
        show.builds.force = index;
        const times = [];
        const means = [];
        const quarters = [[], [], [], []];
        let sawLook = false;
        for (let f = 0; f < 24 * FPS; f++) {
          const t = 20 + f / FPS;
          const at = f / FPS;
          if (Math.abs(at - 16) < 0.5 / FPS) show.event({ type: 'drop', time: t, strength: 1 });
          if (f % 7 === 0) show.event({ type: ['kick', 'snare', 'hit'][f % 3], time: t, strength: 0.9 });
          const moment = at < 2 ? 'groove' : at < 16 ? 'build' : at < 20 ? 'drop' : 'groove';
          const out = show.render(t, fakeMusic({ bpm: BPM, moment, build: moment === 'build' ? (at - 2) / 14 : 0 }));
          if (out.effect === `build-${look.id}`) sawLook = true;
          times.push(t);
          means.push(rgbMean(out.rgb));
          for (let z = 0; z < 4; z++) quarters[z].push(quarterMean(out.rgb, z));
        }
        assert.ok(sawLook, `${look.id} never shown`);
        const limit = limits[strobeMode];
        assert.ok(worstWindow(flashTimes(times, means), () => limit) <= 0, `${look.id} ${strobeMode} ${count} whole strip`);
        for (let z = 0; z < 4; z++) assert.ok(worstWindow(flashTimes(times, quarters[z]), () => limit) <= 0, `${look.id} ${strobeMode} ${count} quarter ${z}`);
      }
    }
  });
}

// The body of a build stays in the theme's saturated colours; white is for small accents only.
const linear = (hex) => [1, 3, 5].map((k) => Math.pow(parseInt(hex.slice(k, k + 2), 16) / 255, 2.2));
const FLAME = linear('#ff5a00');
for (const theme of THEMES.filter((t) => !['ice', 'mono', 'auto'].includes(t.id))) {
  test(`${theme.id}: the body of every build look stays saturated until the last bar`, () => {
    const raw = linear(theme.colors[0]);
    const peak = Math.max(...raw);
    const main = raw.map((v) => v / peak);
    for (const [index, look] of BUILD_LOOKS.entries()) {
      for (const seconds of [16, 30]) {
        const run = new BuildRun();
        run.force = index;
        run.start(0, 'song');
        const { pos, dist } = strip(60);
        const out = new Float32Array(180);
        let worst = 1;
        let whitest = 0;
        for (let f = 0; f < seconds * FPS; f++) {
          const t = f / FPS;
          run.render(out, { t, dt: 1 / FPS, n: 60, pos, dist, beat: t / PERIOD, beatPhase: (t / PERIOD) % 1, build: t / seconds }, { left: seconds - t, main, accent: FLAME });
          if (t > seconds - BAR) break;
          let sat = 0;
          let lit = 0;
          let white = 0;
          for (let i = 0; i < 60; i++) {
            const r = out[i * 3];
            const g = out[i * 3 + 1];
            const b = out[i * 3 + 2];
            const top = Math.max(r, g, b);
            if (top < 0.005) continue;
            lit++;
            sat += (top - Math.min(r, g, b)) / top;
            if ((top - Math.min(r, g, b)) / top < 0.5) white++;
          }
          if (lit) worst = Math.min(worst, sat / lit);
          whitest = Math.max(whitest, white / 60);
        }
        assert.ok(worst >= 0.75, `${theme.id} ${look.id} ${seconds} s: mean saturation ${worst.toFixed(2)}`);
        assert.ok(whitest <= 0.15, `${theme.id} ${look.id} ${seconds} s: ${(whitest * 100).toFixed(0)}% of the strip pale`);
      }
    }
  });
}
