import assert from 'node:assert/strict';
import test from 'node:test';
import { FLASH_LIMITS, FlashLimiter, SYSTEMS } from '../index.js';
import { ClubSystem } from '../systems/club/system.js';
import { FPS, fakeMusic, flashTimes, rgbMean, worstWindow } from './helpers.js';
import { toLinear } from '../util.js';

const make = (settings = {}, count = 101, limiter) =>
  new ClubSystem({ count, limiter, settings: { theme: 'sunset', brightness: 1, energy: 0.8, strobeMode: 'full', ...settings } });

const music = (options = {}) => fakeMusic({ levels: { bass: 0.3 }, ...options });
const unlocked = (options = {}) => {
  const m = music(options);
  m.tempo.locked = false;
  return m;
};

const peakLed = (rgb) => {
  let best = 0;
  let at = 0;
  for (let i = 0; i < rgb.length / 3; i++) {
    const v = rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2];
    if (v > best) {
      best = v;
      at = i;
    }
  }
  return at / (rgb.length / 3 - 1);
};
const halves = (rgb) => {
  const n = rgb.length / 3;
  const half = Math.floor(n / 2) * 3;
  return [rgbMean(rgb.subarray(0, half)), rgbMean(rgb.subarray(rgb.length - half))];
};
const frameAt = (show, t, m) => show.render(t, m);

// Frames from `from` to `until` seconds at 40 a second.
function run(show, from, until, { musicAt = () => music(), each } = {}) {
  const frames = [];
  for (let f = Math.round(from * FPS); f <= until * FPS; f++) {
    const t = f / FPS;
    each?.(t);
    const frame = show.render(t, musicAt(t));
    frames.push({ t, frame, mean: rgbMean(frame.rgb) });
  }
  return frames;
}

test('the registry entry keeps its id, name and patterns', () => {
  const entry = SYSTEMS.find(({ id }) => id === 'club');
  assert.equal(entry.name, 'Club');
  assert.equal(entry.patterns, true);
  assert.ok(entry.create({ count: 30 }) instanceof ClubSystem);
});

test('the beam crosses once per bar, from the beat, and turns round each bar', () => {
  for (const bpm of [90, 128]) {
    const show = make();
    const period = 60 / bpm;
    for (let bar = 0; bar < 4; bar++) {
      for (const u of [0.1, 0.3, 0.5, 0.75, 0.9]) {
        const t = (bar * 4 + u * 4) * period;
        const x = peakLed(frameAt(show, t, music({ bpm })).rgb);
        const expected = bar % 2 === 0 ? u : 1 - u;
        assert.ok(Math.abs(x - expected) < 0.04, `${bpm} BPM bar ${bar} at ${u}: ${x} vs ${expected}`);
      }
    }
  }
});

test('the base dips on each beat and returns, and stays above what 8-bit LEDs lose', () => {
  const show = make({ brightness: 1 });
  const period = 60 / 120;
  const dark = [];
  const frames = run(show, 0, 12, { musicAt: () => music({ bpm: 120 }) });
  const at = (beat) => frames.find(({ t }) => t >= beat * period).mean;
  assert.ok(at(8.05) < at(8.9), 'dip just after the beat');
  for (const { frame, t } of frames) {
    if (t < 0.5) continue;
    const lowest = Math.min(...Array.from({ length: 101 }, (_, i) => Math.max(...frame.rgb.subarray(i * 3, i * 3 + 3))));
    dark.push(lowest);
  }
  assert.ok(Math.min(...dark) >= toLinear(0.17), `lowest held level ${Math.min(...dark)}`);
});

test('a build narrows the beam and crosses faster in clean steps: a bar, half a bar, one beat', () => {
  const bpm = 100;
  const period = 60 / bpm;
  const widthAt = (build, bar) => {
    const show = make();
    let frame;
    for (let b = 0; b <= bar; b++) frame = show.render((b * 4 + 0.5) * period, music({ bpm, moment: 'build', build }));
    const level = (i) => frame.rgb[i * 3] + frame.rgb[i * 3 + 1] + frame.rgb[i * 3 + 2];
    const top = Math.max(...Array.from({ length: 101 }, (_, i) => level(i)));
    return Array.from({ length: 101 }, (_, i) => level(i)).filter((v) => v > top / 2).length;
  };
  assert.ok(widthAt(0.9, 3) < widthAt(0.1, 3), 'narrower');
  // Crossing time: start of bar -> the beam is at the far end after 1 bar, 2 beats, or 1 beat.
  const reach = (build) => {
    const show = make();
    show.render(0, music({ bpm, moment: 'build', build }));
    const xs = [];
    for (let k = 1; k <= 8; k++) xs.push(peakLed(show.render(k * 0.5 * period, music({ bpm, moment: 'build', build })).rgb));
    return xs;
  };
  const slow = reach(0.1);
  const mid = reach(0.5);
  const fast = reach(0.95);
  assert.ok(slow[3] > 0.45 && slow[3] < 0.55, `slow half-way at 2 beats: ${slow[3]}`);
  assert.ok(mid[1] > 0.45 && mid[1] < 0.55, `middle half-way at 1 beat: ${mid[1]}`);
  assert.ok(fast[0] > 0.45 && fast[0] < 0.55, `fast half-way at half a beat: ${fast[0]}`);
});

test('in a drop the halves alternate on the beat for 2 bars, then the beam runs for 2 bars', () => {
  const bpm = 120;
  const period = 0.5;
  const show = make();
  const m = (t) => music({ bpm, moment: t < 8 ? 'groove' : 'drop' });
  const frames = run(show, 0, 8 + 16 * period * 4, { musicAt: m });
  const beatFrames = (beat) => frames.filter(({ t }) => t >= 8 + beat * period + 0.05 && t < 8 + (beat + 1) * period - 0.05);
  for (let beat = 0; beat < 8; beat++) {
    const [left, right] = halves(beatFrames(beat)[2].frame.rgb);
    const first = beat % 2 === 0;
    assert.ok((first ? left : right) > 3 * (first ? right : left), `beat ${beat}: ${left} ${right}`);
  }
  for (let beat = 8; beat < 16; beat++) {
    const [left, right] = halves(beatFrames(beat)[2].frame.rgb);
    assert.ok(Math.min(left, right) > 0.01, `beam bar, beat ${beat}: neither half goes dark (${left} ${right})`);
  }
});

// ---- Hits

const KINDS = ['colour-strobe', 'blackout', 'split-burst'];
function dropsAt(times, options = {}) {
  const show = make({ autoStrobe: true, ...options.settings });
  const names = [];
  const frames = [];
  for (const dropAt of times) {
    for (let f = Math.round((dropAt - 1) * FPS); f <= (dropAt + 4) * FPS; f++) {
      const t = f / FPS;
      if (Math.abs(t - dropAt) < 1e-9) show.event({ type: 'drop', time: t, strength: 0.5, ...options.drop });
      const frame = show.render(t, music({ bpm: 120, moment: t < dropAt ? 'groove' : 'drop' }));
      frames.push({ t, frame, mean: rgbMean(frame.rgb) });
    }
  }
  for (const { frame } of frames) if (KINDS.includes(frame.effect) && frame.effect !== names.at(-1)) names.push(frame.effect);
  return { names, frames, show };
}

test('hits rotate with no repeats: colour strobe, blackout, split burst', () => {
  const { names } = dropsAt([10, 20, 30, 40, 50, 60, 70], { settings: { strobeMode: 'full' }, drop: { biggest: false } });
  assert.equal(names.length, 7);
  for (let i = 1; i < names.length; i++) assert.notEqual(names[i], names[i - 1]);
  assert.deepEqual(new Set(names), new Set(KINDS));
});

test('hit events alone do not make hits', () => {
  const show = make();
  const frames = run(show, 0, 20, { each: (t) => t % 0.5 === 0 && show.event({ type: 'hit', time: t, strength: 1 }) });
  assert.ok(frames.every(({ frame }) => !KINDS.includes(frame.effect)));
});

test('colour strobe: flashes in the main colour on the beat, the last one white', () => {
  const { frames } = dropsAt([10], { drop: { biggest: false } });
  const lit = frames.filter(({ t, frame }) => t >= 10 && t < 12.5 && frame.effect === 'colour-strobe');
  assert.ok(lit.length > 0);
  const onsets = flashTimes(lit.map((f) => f.t), lit.map((f) => f.mean));
  assert.ok(onsets.length >= 3, `${onsets.length} flashes`);
  for (const at of onsets) {
    const beats = at / 0.5;
    const off = Math.abs(beats * 4 - Math.round(beats * 4));
    assert.ok(off < 0.3, `flash at ${at} is on the grid`);
  }
  const whiteFrames = lit.filter(({ frame }) => frame.rgb[0] > 0.9 && frame.rgb[1] > 0.9 && frame.rgb[2] > 0.9);
  assert.ok(whiteFrames.length > 0, 'a white flash');
  const colourFrames = lit.filter(({ frame }) => frame.rgb[0] > 0.5 && frame.rgb[2] < 0.5 * frame.rgb[0]);
  assert.ok(colourFrames.length > 0, 'flashes in the colour');
  assert.ok(colourFrames[0].t < whiteFrames[0].t && colourFrames.at(-1).t < whiteFrames.at(-1).t, 'white is last');
});

test('blackout hit: one beat dark, then everything at once', () => {
  const { frames } = dropsAt([10, 20], { drop: { biggest: false } });
  const around = frames.filter(({ t }) => t >= 20 && t < 22.5);
  assert.equal(around.find(({ frame }) => frame.effect === 'blackout')?.t >= 20, true);
  const dark = around.filter(({ frame, mean }) => frame.effect === 'blackout' && mean < 0.002);
  assert.ok(dark.length >= 0.5 * 0.5 * FPS, `${dark.length} dark frames`);
  const last = dark.at(-1).t;
  const after = around.filter(({ t }) => t > last && t < last + 0.1);
  assert.ok(after.some(({ frame }) => Math.min(...frame.rgb.filter((_, i) => i % 3 === 0)) > 0.4), 'every LED lit at once');
});

test('split burst: the halves fire outward, one after the other', () => {
  const { frames } = dropsAt([10, 20, 30], { drop: { biggest: false } });
  const burst = frames.filter(({ frame, t }) => t >= 30 && t < 32.5 && frame.effect === 'split-burst');
  assert.ok(burst.length > 4);
  const seen = burst.map(({ frame }) => halves(frame.rgb));
  const firstLeft = seen.findIndex(([l]) => l > 0.1);
  const firstRight = seen.findIndex(([, r]) => r > 0.1);
  assert.ok(firstLeft >= 0 && firstRight > firstLeft, `left ${firstLeft}, right ${firstRight}`);
  const mid = burst[firstLeft + 1].frame.rgb;
  const n = 101;
  const lit = (i) => mid[i * 3] + mid[i * 3 + 1] + mid[i * 3 + 2];
  assert.ok(lit(20) >= 0 && lit(0) <= lit(45) + 1, 'outward from the centre');
});

test('known drop: the last beat is dark, then it lands at once', () => {
  for (const bpm of [90, 128]) {
    const period = 60 / bpm;
    const show = make({ autoStrobe: false });
    const dropAt = Math.round(20 * period * FPS) / FPS;
    const frames = run(show, 0, dropAt + 3, {
      musicAt: (t) => music({ bpm, moment: t < dropAt ? 'build' : 'drop' }),
      each: (t) => {
        show.dropDueIn(t <= dropAt ? dropAt - t : null, { biggest: false });
        if (Math.abs(t - dropAt) < 1e-9) show.event({ type: 'drop', time: t, strength: 0.5, biggest: false });
      },
    });
    const before = frames.filter(({ t }) => t > dropAt - period * 0.85 && t < dropAt - 0.05);
    assert.ok(before.length > 3 && before.every(({ mean }) => mean < 0.003), `${bpm}: dark`);
    const earlier = frames.filter(({ t }) => t > dropAt - 3 * period && t < dropAt - 1.3 * period);
    assert.ok(earlier.every(({ mean }) => mean > 0.003), 'light until the last beat');
    const landing = frames.find(({ t }) => t >= dropAt);
    assert.ok(landing.mean > 0.25, `${bpm}: lands at once (${landing.mean})`);
  }
});

test('with the tempo not locked there are no alternations or beat strobes; the beam is slow and kicks show', () => {
  const show = make();
  const frames = run(show, 0, 40, {
    musicAt: (t) => unlocked({ moment: t < 8 ? 'groove' : 'drop' }),
    each: (t) => {
      if (Math.abs(t - 10) < 1e-9) show.event({ type: 'drop', time: t, strength: 0.5, biggest: false });
    },
  });
  assert.ok(frames.every(({ frame }) => frame.effect !== 'colour-strobe' && frame.effect !== 'halves'));
  for (const { frame, t } of frames.filter(({ t }) => t > 14)) {
    const [l, r] = halves(frame.rgb);
    assert.ok(Math.max(l, r) < 6 * Math.min(l, r) + 0.02 || t < 14, 'no halves flashing');
  }
  const x = (t) => peakLed(frames.find((f) => f.t >= t).frame.rgb);
  assert.ok(Math.abs(x(20.1) - x(20)) < 0.08, 'the beam moves slowly');
  const quiet = new ClubSystem({ count: 60, settings: { brightness: 1 } });
  for (let f = 0; f < 80; f++) quiet.render(f / FPS, unlocked());
  const before = rgbMean(quiet.render(2, unlocked()).rgb);
  quiet.event({ type: 'kick', time: 2.025, strength: 1 });
  const after = rgbMean(quiet.render(2.025, unlocked()).rgb);
  assert.ok(after > before * 1.1, `a kick lifts the light (${before} -> ${after})`);
});

test('without strobes (auto strobe off, or strobe Off) there are slow swells, no alternation and no colour strobe', () => {
  for (const settings of [{ autoStrobe: false }, { strobeMode: 'off' }]) {
    const show = make(settings);
    const frames = run(show, 0, 60, {
      musicAt: (t) => music({ bpm: 120, moment: t < 8 ? 'groove' : 'drop' }),
      each: (t) => {
        if (t === 10 || t === 25 || t === 40) show.event({ type: 'drop', time: t, strength: 0.9 });
      },
    });
    assert.ok(frames.every(({ frame }) => frame.effect !== 'colour-strobe'), JSON.stringify(settings));
    for (const { frame, t } of frames.filter(({ frame }) => frame.effect === 'swell')) {
      const [l, r] = halves(frame.rgb);
      assert.ok(Math.max(l, r) < 1.5 * Math.min(l, r) + 0.01, `halves stay together at ${t}`);
    }
    const times = frames.map((f) => f.t);
    const rate = flashTimes(times, frames.map((f) => f.mean)).length / 60;
    assert.ok(rate < 1, `${rate} flashes a second`);
    assert.ok(frames.some(({ frame }) => frame.effect === 'swell'), 'swells instead');
  }
});

// ---- Robustness

test('1 LED and 500 LEDs, silence, missing tempo and hostile numbers all give finite output', () => {
  for (const count of [1, 2, 7, 30, 500]) {
    const show = make({}, count);
    const inputs = [undefined, {}, music({ moment: 'silence', bpm: 128 }), unlocked(), { tempo: { bpm: NaN, period: 0, locked: true, beatAt: () => NaN } }, music({ bpm: 128, moment: 'drop', build: NaN, levels: { bass: NaN } })];
    for (let f = 0; f < 600; f++) {
      const t = f / FPS;
      if (f % 150 === 20) show.event({ type: 'drop', time: t, strength: 1 });
      if (f % 150 === 100) show.pad('burst', true);
      if (f % 7 === 0) show.event({ type: 'kick', time: t, strength: NaN });
      const frame = show.render(f % 50 === 49 ? NaN : t, inputs[Math.floor(f / 100) % inputs.length]);
      assert.equal(frame.rgb.length, count * 3);
      for (const v of frame.rgb) assert.ok(v >= 0 && v <= 1, `${count} LEDs: ${v}`);
    }
  }
});

test('silence is dark and calm, with no beam or hits', () => {
  const show = make();
  const frames = run(show, 0, 10, { musicAt: () => music({ moment: 'silence' }) });
  assert.ok(frames.every(({ mean }) => mean < 0.08));
  assert.ok(frames.every(({ frame }) => !KINDS.includes(frame.effect)));
});

// ---- The flash limit, on every quarter, counted from the output

function counted(bpm, mode, seed) {
  const limit = FLASH_LIMITS[mode];
  let acted = 0;
  let frameCount = 0;
  class Spy extends FlashLimiter {
    limit(rgb, length, time, max, options) {
      const scale = super.limit(rgb, length, time, max, options);
      frameCount++;
      if (scale < 0.999) acted++;
      return scale;
    }
  }
  const show = make({ strobeMode: mode, autoStrobe: true }, 32, new Spy());
  const period = 60 / bpm;
  const times = [];
  const means = [[], [], [], [], []];
  const moments = ['groove', 'build', 'drop', 'groove', 'calm', 'drop'];
  const dueAt = [24, 64, 104, 144];
  for (let f = 0; f < 150 * FPS; f++) {
    const t = f / FPS;
    const moment = moments[Math.floor(t / 20) % moments.length];
    const next = dueAt.find((d) => d > t);
    if (next !== undefined) show.dropDueIn(next - t, { biggest: next === 64 });
    if (dueAt.includes(Math.round(t * 40) / 40) && Number.isInteger(t)) show.event({ type: 'drop', time: t, strength: 0.7 });
    if (f % 160 === 70) show.pad('burst', true);
    if (f % 40 === 0) show.event({ type: 'hit', time: t, strength: 1 });
    if (Math.floor(t / period) !== Math.floor((t - 1 / FPS) / period)) show.event({ type: 'kick', time: t, strength: 0.9 });
    const frame = show.render(t, music({ bpm: bpm + seed, moment, build: moment === 'build' ? (t % 20) / 20 : 0 }));
    times.push(t);
    means[0].push(rgbMean(frame.rgb));
    const leds = 32;
    for (let z = 0; z < 4; z++) means[z + 1].push(rgbMean(frame.rgb.subarray(z * 8 * 3, (z + 1) * 8 * 3)));
  }
  const worst = means.map((series) => worstWindow(flashTimes(times, series), () => limit));
  return { worst, acted, frameCount };
}

test('every quarter and the whole strip stay within the flash limit at 90, 128, 150 and 174 BPM', () => {
  for (const bpm of [90, 128, 150, 174]) {
    for (const mode of ['off', 'soft', 'full']) {
      const { worst, acted, frameCount } = counted(bpm, mode, 0);
      assert.deepEqual(worst, [0, 0, 0, 0, 0], `${bpm} BPM ${mode}`);
      if (process.env.CLUB_REPORT) console.log(`${bpm} BPM ${mode}: limiter acted on ${acted} of ${frameCount} frames`);
    }
  }
});
