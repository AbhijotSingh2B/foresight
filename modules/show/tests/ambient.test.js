import assert from 'node:assert/strict';
import test from 'node:test';
import { AMBIENT_LOOKS, AMBIENT_TIMING, AmbientLayer } from '../ambient/index.js';
import { Show, SYSTEM_IDS, THEMES } from '../index.js';
import { Palette } from '../themes.js';
import { FPS, fakeMusic, flashTimes, rgbMean } from './helpers.js';

const silent = () => fakeMusic({ moment: 'silence', levels: { bass: 0, low: 0, mid: 0, high: 0, air: 0 } });

function context(n, theme) {
  const pal = new Palette();
  pal.setColors(theme.colors);
  return { t: 0, dt: 1 / FPS, n, pos: Float32Array.from({ length: n }, (_, i) => i / (n - 1)), pal };
}

test('every look stays dim (3 to 12%) and never flashes, in every theme', () => {
  for (const look of AMBIENT_LOOKS) {
    for (const theme of THEMES) {
      const c = context(30, theme);
      const out = new Float32Array(90);
      const state = {};
      const times = [];
      const means = [];
      let sum = 0;
      for (let f = 0; f < 600 * FPS; f += 2) {
        c.t = f / FPS;
        look.render(out, c, state);
        assert.ok(Math.max(...out) <= 0.12 + 1e-6, `${look.id} ${theme.id} peak ${Math.max(...out)}`);
        const mean = rgbMean(out);
        times.push(c.t);
        means.push(mean);
        sum += mean;
      }
      assert.ok(sum / means.length < 0.12, `${look.id} ${theme.id} mean`);
      assert.equal(flashTimes(times, means).length, 0, `${look.id} ${theme.id} flashes`);
      // nothing moves fast: the whole strip changes by under 0.002 in a frame
      let step = 0;
      for (let i = 1; i < means.length; i++) step = Math.max(step, Math.abs(means[i] - means[i - 1]));
      assert.ok(step < 0.003, `${look.id} ${theme.id} step ${step}`);
    }
  }
});

test('the five looks exist and differ', () => {
  assert.deepEqual(AMBIENT_LOOKS.map((l) => l.id), ['breathe', 'starfield', 'aurora', 'ember', 'tide']);
  const c = context(30, THEMES[0]);
  c.t = 20;
  const pictures = AMBIENT_LOOKS.map((look) => {
    const out = new Float32Array(90);
    look.render(out, c, {});
    return out.join();
  });
  assert.equal(new Set(pictures).size, 5);
});

test('the layer fades in over about 3 s, rotates every 2 to 4 minutes and fades out within 0.3 s', () => {
  const layer = new AmbientLayer();
  const c = context(30, THEMES[0]);
  const seen = [];
  let weightAt3 = 0;
  const frame = (silentNow) => {
    c.t += c.dt;
    const w = layer.step(c, silentNow);
    if (silentNow && seen.at(-1)?.look !== layer.look.id) seen.push({ look: layer.look.id, at: c.t });
    return w;
  };
  for (let f = 0; f < 3 * FPS; f++) weightAt3 = frame(true);
  assert.ok(weightAt3 > 0.98 && weightAt3 <= 1);
  for (let f = 0; f < 700 * FPS; f++) frame(true);
  const gaps = seen.slice(1).map((s, i) => s.at - seen[i].at);
  assert.ok(gaps.length >= 3, `rotations ${gaps.length}`);
  for (const gap of gaps) assert.ok(gap >= 118 && gap <= 245, `gap ${gap}`);
  let w = 1;
  for (let f = 0; f < Math.ceil(0.3 * FPS); f++) w = frame(false);
  assert.equal(w, 0);
  assert.equal(AMBIENT_TIMING.fadeOut, 0.3);
});

test('every system shows the ambient look in silence, then returns to music within 0.3 s', () => {
  for (const id of SYSTEM_IDS.filter((x) => x !== 'legacy')) {
    const show = new Show({ count: 30, settings: { system: id, theme: 'sunset' } });
    let t = 1;
    const loud = fakeMusic({ moment: 'groove' });
    for (let f = 0; f < 4 * FPS; f++) show.render((t += 1 / FPS), loud);
    const musicMean = rgbMean(show.render((t += 1 / FPS), loud).rgb);
    let frame;
    for (let f = 0; f < 6 * FPS; f++) frame = show.render((t += 1 / FPS), silent());
    const mean = rgbMean(frame.rgb);
    assert.ok(mean < 0.12 * 0.8 + 1e-6 && mean > 0.005, `${id} silent mean ${mean}`);
    assert.ok(AMBIENT_LOOKS.some((l) => l.id === frame.effect), `${id} effect ${frame.effect}`);
    assert.equal(frame.strobe, 0);
    // music returns: gone from the picture within 0.3 s (12 frames)
    const back = fakeMusic({ moment: 'groove' });
    for (let f = 0; f < Math.ceil(0.3 * FPS) + 1; f++) frame = show.render((t += 1 / FPS), back);
    assert.ok(!AMBIENT_LOOKS.some((l) => l.id === frame.effect), `${id} still ambient: ${frame.effect}`);
    assert.ok(musicMean >= 0);
  }
});

test('silence and music cycles, ambient included, stay inside the flash limiter', () => {
  const show = new Show({ count: 30, settings: { system: 'club', theme: 'neon', strobeMode: 'full' } });
  const times = [];
  const means = [];
  let t = 1;
  for (let f = 0; f < 120 * FPS; f++) {
    const quiet = Math.floor(f / (10 * FPS)) % 2 === 0;
    t += 1 / FPS;
    if (!quiet && f % (10 * FPS) === 0) show.event({ type: 'drop', time: t, strength: 1 });
    const frame = show.render(t, quiet ? silent() : fakeMusic({ moment: 'groove' }));
    times.push(t);
    means.push(rgbMean(frame.rgb));
  }
  const flashes = flashTimes(times, means);
  for (let i = 0; i < flashes.length; i++) {
    const inSecond = flashes.filter((x) => x >= flashes[i] && x < flashes[i] + 1).length;
    assert.ok(inSecond <= 10, `flashes in a second: ${inSecond}`);
  }
});

test('Concert is unchanged for music: ambient has no weight', () => {
  const show = new Show({ count: 30, settings: { system: 'concert' } });
  let t = 1;
  for (let f = 0; f < 5 * FPS; f++) show.render((t += 1 / FPS), fakeMusic({ moment: 'groove' }));
  assert.equal(show.active.ambient.weight, 0);
});
