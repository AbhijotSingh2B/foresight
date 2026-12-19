import assert from 'node:assert/strict';
import test from 'node:test';
import { ConcertShow, FLASH_LIMITS, Show } from '../index.js';
import { nextHit } from '../systems/concert/hits.js';
import { STROBE_PATTERNS, playableSteps } from '../patterns.js';
import { ladderBeats } from '../ladder.js';
import { FPS, fakeMusic, flashTimes, rgbMean } from './helpers.js';

const DROP_AT = 12;
const make = (settings = {}, sliders) => new ConcertShow({ count: 30, settings: { theme: 'sunset', brightness: 0.8, energy: 0.8, ...settings }, sliders });

// Runs to `until`, with a drop at DROP_AT that is known in advance when `known` is set.
function run(show, until, { known, biggest, strength = 0.5, momentBefore = 'groove', momentAfter = 'drop', bpm = 120, from = 0, dropAt = DROP_AT } = {}) {
  const frames = [];
  let dropped = false;
  for (let f = Math.round(from * FPS); f <= until * FPS; f++) {
    const t = f / FPS;
    if (known) show.dropDueIn(t <= dropAt ? dropAt - t : null, { biggest });
    if (!dropped && t >= dropAt) {
      dropped = true;
      show.event(known ? { type: 'drop', time: t, strength, biggest } : { type: 'drop', time: t, strength });
    }
    const frame = show.render(t, fakeMusic({ bpm, moment: t < dropAt ? momentBefore : momentAfter, levels: { bass: 0.3 } }));
    frames.push({ t, frame, mean: rgbMean(frame.rgb) });
  }
  return frames;
}
const between = (frames, a, b) => frames.filter(({ t }) => t >= a && t < b);
const peak = (frames) => Math.max(...frames.map((f) => f.mean));
const flashesIn = (frames) => flashTimes(frames.map((f) => f.t), frames.map((f) => f.mean));

test('the hold is dim, so a drop hit is several times brighter', () => {
  const frames = run(make(), 13);
  const hold = peak(between(frames, 5, 11.9));
  assert.ok(hold > 0.01 && hold < 0.15, `hold ${hold}`);
  assert.ok(peak(between(frames, 12, 12.3)) > 2 * hold);
});

test('the ladder speeds up, stops dead, and the hit lands on the drop', () => {
  const frames = run(make(), 14, { known: true, biggest: true });
  const flashes = flashesIn(between(frames, 9.5, DROP_AT));
  assert.ok(flashes.length >= 6, `${flashes.length} flashes`);
  const gaps = flashes.slice(1).map((t, i) => t - flashes[i]);
  assert.ok(gaps[0] > 1.5 * gaps.at(-1), `gaps ${gaps}`);
  assert.ok(peak(between(frames, DROP_AT - 0.06, DROP_AT)) < 0.01, 'dark just before');
  assert.ok(between(frames, DROP_AT, DROP_AT + 0.11).some((f) => f.frame.strobe > 0.5), 'white on the drop');
});

test('the white strobe is kept for the biggest drop, at most 2 s', () => {
  const strobes = (options) => run(make(), 16, options).filter((f) => f.frame.effect === 'strobe' && f.frame.strobing);
  assert.equal(strobes({ known: true, biggest: false, strength: 1 }).length, 0);
  const biggest = strobes({ known: true, biggest: true });
  assert.ok(biggest.length > 0 && biggest.at(-1).t - biggest[0].t <= 2);
  assert.ok(strobes({ strength: 1 }).length > 0, 'first play: one strong drop may strobe');
  assert.equal(strobes({ strength: 0.6 }).length, 0);
});

test('never the same hit twice in a row', () => {
  let last = null;
  for (let i = 0; i < 30; i++) {
    const next = nextHit(last, i % 3 ? ['flame', 'bloom'] : ['flame', 'ladder', 'bloom']);
    assert.notEqual(next, last);
    last = next;
  }
  const show = make();
  const kinds = [];
  let before = null;
  for (let f = 0; f < 90 * FPS; f++) {
    const t = f / FPS;
    if (f % (12 * FPS) === 0) show.event({ type: 'drop', time: t, strength: 0.7 });
    show.render(t, fakeMusic({ moment: 'drop' }));
    if (show.hit && show.hit !== before) kinds.push(show.hit.kind);
    before = show.hit ?? before;
  }
  assert.ok(new Set(kinds).size === 3 && kinds.length > 40, kinds.join());
  kinds.forEach((kind, i) => assert.notEqual(kind, kinds[i - 1]));
});

test('accents after a drop come about every 1.35 s at any tempo', () => {
  for (const bpm of [80, 90, 128, 174]) {
    const show = make({ autoStrobe: false });
    const starts = [];
    let before = null;
    for (let f = 0; f < 30 * FPS; f++) {
      show.render(f / FPS, fakeMusic({ bpm, moment: 'drop' }));
      if (show.hit && show.hit !== before) starts.push(f / FPS);
      before = show.hit ?? before;
    }
    const average = (starts.at(-1) - starts[0]) / (starts.length - 1);
    assert.ok(average > 0.9 && average < 2, `bpm ${bpm}: ${average}`);
  }
});

test('the old strip fills from the centre as a known drop approaches', () => {
  const frames = run(make({ autoStrobe: false }, { buildVariety: 0, holdCap: 60 }), 11.9, { known: true, biggest: false });
  const lit = (t) => {
    const { rgb } = between(frames, t, t + 0.03)[0].frame;
    const level = (i) => rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2];
    return { centre: level(15), end: level(0) };
  };
  assert.ok(lit(10).centre > 2 * lit(10).end);
  assert.ok(lit(11.8).end > 2 * lit(10).end);
});

test('one main colour per part: it changes at a drop, not on the beat', () => {
  const hue = ({ frame: { rgb } }) => {
    const k = 45;
    const top = Math.max(rgb[k], rgb[k + 1], rgb[k + 2]);
    return [rgb[k], rgb[k + 1], rgb[k + 2]].map((v) => Math.round((v / top) * 20)).join();
  };
  const frames = run(make({}, { buildVariety: 0, holdCap: 60 }), 20, { momentAfter: 'groove' });
  const before = new Set(between(frames, 2, 11.9).map(hue));
  const after = new Set(between(frames, 16, 20).map(hue));
  assert.equal(before.size, 1);
  assert.equal(after.size, 1);
  assert.notDeepEqual(before, after);
});

test('every drop hit gets through the flash limiter at full power', () => {
  for (const strobeMode of ['soft', 'full']) {
    for (const bpm of [80, 100, 128, 150]) {
      for (const biggest of [true, false]) {
        const show = make({ strobeMode, brightness: 1 });
        const frames = run(show, 15, { known: true, biggest, bpm });
        assert.ok(peak(between(frames, DROP_AT, DROP_AT + 0.25)) > 0.3, `${strobeMode} ${bpm} ${biggest}: ${peak(between(frames, DROP_AT, DROP_AT + 0.25))}`);
        const flashes = flashesIn(frames);
        for (const t of flashes) assert.ok(flashes.filter((u) => u <= t && t - u < 1).length <= FLASH_LIMITS[strobeMode]);
      }
    }
  }
});

test('strobe off means no ladder and no strobe', () => {
  for (const settings of [{ strobeMode: 'off' }, { autoStrobe: false }]) {
    const frames = run(make(settings), 16, { known: true, biggest: true });
    assert.ok(frames.every((f) => !f.frame.strobing && !['ladder', 'strobe'].includes(f.frame.effect)));
    assert.ok(peak(between(frames, 12, 12.4)) > 0.15, 'there is still a hit');
  }
});

test('a known drop that never comes leaves the strip lit again', () => {
  const show = make({}, { holdCap: 60 });
  let last;
  for (let f = 0; f <= 15 * FPS; f++) {
    const t = f / FPS;
    show.dropDueIn(t < 11.5 ? 12 - t : null);
    last = show.render(t, fakeMusic({ moment: 'groove' }));
  }
  assert.equal(last.effect, 'hold');
  assert.ok(rgbMean(last.rgb) > 0.005);
});

test('ladder gaps stay inside each mode', () => {
  for (const [mode, limit] of [['soft', 4], ['full', 10]]) {
    for (let bpm = 60; bpm <= 200; bpm++) {
      const times = ladderBeats(60 / bpm, mode, 4).map((beats) => (beats * 60) / bpm);
      for (const from of [0, ...times]) assert.ok(times.filter((t) => t >= from && t < from + 1).length < limit, `${mode} ${bpm}`);
    }
  }
});

test('ladders and strobes flash on the beat grid', () => {
  for (const bpm of [80, 90, 120, 128, 174]) {
    const period = 60 / bpm;
    const dropAt = 16 * period;
    const offGrid = (t) => {
      const eighths = (t / period) * 8;
      return (Math.abs(eighths - Math.round(eighths)) / 8) * period;
    };
    for (const biggest of [true, false]) {
      const frames = run(make(), dropAt + 3, { known: true, biggest, bpm, dropAt });
      const starts = frames.filter((f, i) => i && f.frame.strobing && f.frame.strobe > 0.3 && frames[i - 1].frame.strobe < 0.1).map((f) => f.t);
      assert.ok(starts.length >= 4, `${bpm}: ${starts.length}`);
      for (const t of starts) assert.ok(offGrid(t) <= 0.026, `${bpm} bpm: flash at ${t} is ${offGrid(t)} s off`);
    }
  }
});

test('a drop heard a little late still strobes on the beat', () => {
  const frames = run(make(), 16, { strength: 1, bpm: 120, dropAt: 12.05 });
  const starts = frames.filter((f, i) => i && f.frame.strobe > 0.3 && frames[i - 1].frame.strobe < 0.1).map((f) => f.t);
  assert.ok(starts[0] - 12.05 < 0.03, 'at once');
  for (const t of starts.slice(1)) assert.ok(Math.abs(t * 8 - Math.round(t * 8)) / 8 <= 0.026, `${t}`);
});

test('strobe patterns flash on their own steps of the bar', () => {
  const cases = STROBE_PATTERNS.filter((p) => p.steps).concat({ id: 'custom', steps: 'x..x..x...x.x...' });
  for (const bpm of [80, 95, 128]) {
    const period = 60 / bpm;
    for (const { id, steps } of cases) {
      const show = make({ strobePattern: id, strobeSteps: 'x..x..x...x.x...' });
      const starts = [];
      let before = 0;
      const from = 8 * period;
      for (let f = 0; f < (24 * period) * FPS; f++) {
        const t = f / FPS;
        if (t >= from && t < from + 1 / FPS) show.pad('strobe', true);
        const { strobe } = show.render(t, fakeMusic({ bpm }));
        if (strobe > 0.3 && before < 0.1) starts.push((t - from) / period * 4);
        before = strobe;
      }
      const wanted = playableSteps(steps, period, 'full');
      for (const start of starts.slice(1)) {
        const near = Math.min(...wanted.map((at) => { const d = ((start - at) % 16 + 16) % 16; return Math.min(d, 16 - d); }));
        assert.ok((near / 4) * period < 0.03, `${id} at ${bpm}: step ${start}`);
      }
      assert.ok(Math.abs(starts.length - 4 * wanted.length) <= 1, `${id} at ${bpm}: ${starts.length} for ${wanted.length}`);
    }
  }
});

test('patterns are thinned to fit the flash limit', () => {
  for (const [mode, limit] of [['soft', 4], ['full', 10]]) {
    for (let bpm = 60; bpm <= 200; bpm += 5) {
      const period = 60 / bpm;
      const times = [0, 16, 32].flatMap((bar) => playableSteps('x'.repeat(16), period, mode).map((at) => ((bar + at) / 4) * period));
      for (const from of times) assert.ok(times.filter((t) => t >= from && t < from + 1).length <= limit, `${mode} ${bpm}`);
    }
  }
});

test('a strobe started while the tempo is unsure snaps to the beat once it locks', () => {
  const show = make({ strobePattern: 'beat' });
  const music = fakeMusic({ bpm: 120 });
  music.tempo.locked = false;
  const starts = [];
  let before = 0;
  for (let f = 0; f < 12 * FPS; f++) {
    const t = f / FPS;
    if (f === Math.round(4.2 * FPS)) show.pad('strobe', true);
    if (t >= 6) music.tempo.locked = true;
    const { strobe } = show.render(t, music);
    if (strobe > 0.3 && before < 0.1) starts.push(t);
    before = strobe;
  }
  assert.ok(Math.abs(starts[0] - 4.2) < 0.03);
  for (const t of starts.filter((at) => at > 6.6)) assert.ok(Math.abs(t * 2 - Math.round(t * 2)) / 2 < 0.03, `${t}`);
});
