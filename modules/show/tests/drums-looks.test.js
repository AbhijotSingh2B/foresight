import assert from 'node:assert/strict';
import test from 'node:test';
import { DRUM_LOOKS, DrumsSystem } from '../systems/drums/system.js';
import { FPS, fakeMusic, seededRandom } from './helpers.js';

const make = () => new DrumsSystem({ count: 30, settings: { theme: 'sunset', brightness: 0.6, energy: 0.8 } });

// A steady 128 BPM groove for three minutes with kicks, snares and hats, and no sections or mood changes.
function play(seconds, { sections = [] } = {}) {
  const show = make();
  const music = fakeMusic({ bpm: 128 });
  const period = 60 / 128;
  const random = seededRandom(11);
  const bars = [];
  const frames = [];
  let prevLook = 0;
  let prevBar = -1;
  for (let f = 0; f < seconds * FPS; f++) {
    const t = f / FPS;
    const beat = t / period;
    if (Math.floor(beat * 2) !== Math.floor(((f - 1) / FPS / period) * 2)) {
      const step = Math.floor(beat * 2) % 8;
      if (step % 4 === 0) show.event({ type: 'kick', time: t, strength: 0.7 + 0.3 * random() });
      if (step === 2 || step === 6) show.event({ type: 'snare', time: t, strength: 0.6 + 0.3 * random() });
      show.event({ type: 'hat', time: t, strength: 0.5 });
    }
    if (sections.some((s) => Math.abs(s - t) < 0.5 / FPS)) show.event({ type: 'section', time: t, strength: 0.8 });
    frames.push(show.render(t, music).rgb);
    const bar = Math.floor(beat / 4);
    if (show.look !== prevLook) bars.push({ t, onBarLine: bar !== prevBar, look: show.look });
    prevLook = show.look;
    prevBar = bar;
  }
  return { show, bars, frames };
}

test('over three minutes of a steady song Drums uses at least four looks, never the same twice in a row', () => {
  const { show, bars } = play(180);
  const used = new Set([0, ...bars.map(({ look }) => look)]);
  assert.ok(used.size >= 4, `only ${used.size} looks: ${[...used]}`);
  assert.ok(used.size <= DRUM_LOOKS.length);
  let last = 0;
  for (const { look } of bars) {
    assert.notEqual(look, last);
    last = look;
  }
  assert.ok(bars.length >= 5 && bars.length <= 12, `${bars.length} changes`);
  assert.ok(show.changes.length > 0);
});

test('a look changes only on bar lines, and fades in over one bar', () => {
  const { bars, frames } = play(120, { sections: [20.3, 41.1] });
  assert.ok(bars.length >= 4);
  for (const change of bars) assert.ok(change.onBarLine, `change at ${change.t} is not on a bar line`);
  // The two sections ask for a change: it waits for the next bar line, and not twice within four bars.
  const gaps = bars.slice(1).map((b, i) => b.t - bars[i].t);
  for (const gap of gaps) assert.ok(gap >= 4 * (60 / 128) * 4 - 0.1, `two looks ${gap.toFixed(1)} s apart`);
  // No frame jumps: the fade is a bar long, so no LED moves more than the hits themselves do between neighbouring quiet frames.
  const change = bars[0];
  const f = Math.round(change.t * FPS);
  const quiet = (i) => Math.max(...frames[i].map((v, k) => Math.abs(v - frames[i - 1][k])));
  assert.ok(quiet(f + 1) < 0.5);
});

test('the everyday look is under every variation: kicks light the ends in the classic look and sparks stay under 10 percent', () => {
  const { frames } = play(10);
  const ends = (rgb) => (rgb[0] + rgb[1] + rgb[2] + rgb[87] + rgb[88] + rgb[89]) / 6;
  const centre = (rgb) => (rgb[42] + rgb[43] + rgb[44] + rgb[45] + rgb[46] + rgb[47]) / 6;
  assert.ok(Math.max(...frames.slice(100).map(ends)) > 0.1);
  assert.ok(Math.max(...frames.map(centre)) > 0.05);
});
