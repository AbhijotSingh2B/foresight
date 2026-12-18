import assert from 'node:assert/strict';
import test from 'node:test';
import { Director } from '../director.js';
import { createEffects, EFFECT_LIST } from '../effects.js';
import { ConcertShow, LegacyShow } from '../index.js';
import { FPS, flashTimes, worstWindow } from './helpers.js';
import { SONGS, makeCtx, playSong } from './songs.js';

const IDS = EFFECT_LIST.map(({ id }) => id);
assert.equal(IDS.length, 8);
const LOUD = { bass: 0.7, low: 0.5, mid: 0.5, high: 0.5, air: 0.2 };
const SILENT = { bass: 0, low: 0, mid: 0, high: 0, air: 0 };

// Plays one pinned effect for `frames` frames and returns the last frame.
function run(id, { levels = LOUD, beatStep = 1 / 19, kickAt = -1, frames = 30, build = 0, moment = 'groove', notes = [] } = {}) {
  const d = new Director(createEffects());
  const c = makeCtx(30);
  d.resize(30);
  const out = new Float32Array(90);
  c.period = 0.5;
  Object.assign(c.levels, levels);
  c.build = build;
  for (let f = 0; f < frames; f++) {
    c.t = 10 + f / FPS;
    c.beat = 20.3 + f * beatStep;
    c.beatPhase = c.beat - Math.floor(c.beat);
    if (f === kickAt) d.event({ type: 'kick', time: c.t, strength: 1 }, c);
    for (const e of notes) if (f === e.at) d.event({ ...e, time: c.t }, c);
    d.render(out, c, id, moment);
  }
  return out;
}
const distance = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0);

for (const id of IDS) {
  test(`${id} moves with the beat, kicks and levels, and stands still in silence`, () => {
    const extra = id === 'build' ? { build: 0.5 } : {};
    const base = run(id, extra);
    assert.ok(distance(base, run(id, extra)) < 1e-9, 'deterministic');
    assert.ok(distance(base, run(id, { ...extra, beatStep: 1 / 9 })) > 0.05, 'beat');
    assert.ok(distance(run(id, { ...extra, kickAt: 27, frames: 29 }), run(id, { ...extra, frames: 29 })) > 0.02, 'kick');
    assert.ok(distance(base, run(id, { ...extra, levels: { ...LOUD, bass: 0.2, mid: 0.2, high: 0.1 } })) > 0.05, 'level');
    // Silence: whatever the beat does, nothing changes.
    const quiet = run(id, { levels: SILENT });
    assert.ok(distance(quiet, run(id, { levels: SILENT, beatStep: 1 / 6 })) < 1e-6, 'silence stands still');
    assert.ok(distance(quiet, run(id, { levels: SILENT, frames: 12 })) < 1e-6, 'silence is steady over time');
  });
}

test('every effect breathes with the band levels alone, no events, no beat help', () => {
  for (const id of IDS) {
    const d = new Director(createEffects());
    const c = makeCtx(30);
    d.resize(30);
    const out = new Float32Array(90);
    c.period = 0.6;
    c.build = id === 'build' ? 0.4 : 0;
    const level = [];
    const mean = [];
    for (let f = 0; f < 400; f++) {
      c.t = f / FPS;
      c.beat = c.t / 0.6;
      c.beatPhase = c.beat - Math.floor(c.beat);
      const s = 0.12 + 0.55 * (0.5 + 0.5 * Math.sin((2 * Math.PI * c.t) / 3.2));
      Object.assign(c.levels, { bass: s, low: s, mid: s, high: s * 0.8, air: 0 });
      d.render(out, c, id, id === 'rush' ? 'drop' : 'groove');
      if (f >= 60) {
        level.push(s);
        mean.push(out.reduce((a, b) => a + b, 0) / 90);
      }
    }
    // Follow with a little lag: correlate the mean with the level.
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const ml = avg(level);
    const mm = avg(mean);
    let cov = 0;
    let vl = 0;
    let vm = 0;
    for (let i = 0; i < level.length; i++) {
      cov += (level[i] - ml) * (mean[i] - mm);
      vl += (level[i] - ml) ** 2;
      vm += (mean[i] - mm) ** 2;
    }
    const r = cov / Math.sqrt(vl * vm || 1);
    assert.ok(r > 0.5, `${id} follows the levels (r = ${r.toFixed(2)})`);
  }
});

test('at 70, 102, 128 and 174 BPM the chase head is on the same LED at every bar line, and crossings stay comfortable', () => {
  for (const bpm of [70, 102, 128, 174]) {
    const period = 60 / bpm;
    const d = new Director(createEffects());
    const c = makeCtx(30);
    d.resize(30);
    const out = new Float32Array(90);
    c.pal.setColors(['#ffffff']); // one colour, so only the position can differ
    c.period = period;
    c.dt = period / 10;
    Object.assign(c.levels, { bass: 0.7, low: 0.5, mid: 0.5, high: 0.5, air: 0.2 });
    const profiles = [];
    for (let f = 0; f <= 400; f++) {
      c.beat = 8 + f / 10;
      c.t = c.beat * period;
      c.beatPhase = c.beat - Math.floor(c.beat);
      d.render(out, c, 'chase', 'groove');
      if (f % 40 === 0) profiles.push(Array.from({ length: 30 }, (_, i) => out[i * 3] + out[i * 3 + 1] + out[i * 3 + 2]));
    }
    const head = (p) => p.indexOf(Math.max(...p));
    for (let i = 2; i < profiles.length; i++) {
      assert.equal(head(profiles[i]), head(profiles[1]), `${bpm} BPM bar ${i}`);
      const lit = (q) => q.map((v) => (v > 0.15 * Math.max(...q) ? 1 : 0)).join('');
      assert.equal(lit(profiles[i]), lit(profiles[1]), `${bpm} BPM lit LEDs at bar ${i}`);
    }
    const crossing = d.feel.unit(1.6) * period;
    assert.ok(crossing > 1 && crossing < 2.6, `${bpm} BPM crosses in ${crossing.toFixed(2)} s`);
  }
});

test('soft R&B with few events still moves with the sound, and is not chase', () => {
  const frames = playSong(new Director(createEffects()), SONGS.softRnB, 40, { from: 100 });
  assert.equal(share(frames, 'chase'), 0);
  // The strip's brightness rises and falls with the swell of the mids.
  const means = frames.map((f) => f.mean);
  assert.ok(Math.max(...means.slice(80)) > 1.5 * Math.min(...means.slice(80)), 'brightness breathes');
});

test('quiet music moves slower than loud music', () => {
  const travel = (levels) => {
    const d = new Director(createEffects());
    const c = makeCtx(30);
    d.resize(30);
    const out = new Float32Array(90);
    c.period = 0.5;
    Object.assign(c.levels, levels);
    let moved = 0;
    for (let f = 0; f < 200; f++) {
      c.t = f / FPS;
      c.beat = c.t / 0.5;
      c.beatPhase = c.beat - Math.floor(c.beat);
      d.render(out, c, 'chase', 'groove');
      if (f === 100) moved = d.feel.clock;
    }
    return { clock: d.feel.clock - moved, act: d.feel.act, tier: d.feel.tier };
  };
  const loud = travel({ bass: 0.9, low: 0.7, mid: 0.7, high: 0.7, air: 0.3 });
  const soft = travel({ bass: 0.12, low: 0.1, mid: 0.1, high: 0.05, air: 0.02 });
  assert.ok(loud.tier > soft.tier, `tiers ${loud.tier} ${soft.tier}`);
});

test('sparkle places a note by pitch, with brightness by strength', () => {
  const peak = (note) => {
    const out = run('sparkle', { frames: 8, notes: [{ type: 'note', at: 5, ...note }] });
    let best = 0;
    for (let i = 0; i < 30; i++) if (out[i * 3] + out[i * 3 + 1] + out[i * 3 + 2] > out[best * 3] + out[best * 3 + 1] + out[best * 3 + 2]) best = i;
    return { best, level: out[best * 3] + out[best * 3 + 1] + out[best * 3 + 2] };
  };
  const low = peak({ pitch: 0.05, strength: 0.9 });
  const high = peak({ pitch: 0.95, strength: 0.9 });
  assert.ok(low.best <= 4, `low note at ${low.best}`);
  assert.ok(high.best >= 25, `high note at ${high.best}`);
  assert.ok(peak({ pitch: 0.5, strength: 0.3 }).level < peak({ pitch: 0.5, strength: 1 }).level, 'strength sets brightness');
});

test('sparkle falls back to onsets in the mid and high levels, placed by their balance', () => {
  const where = (levels) => {
    const d = new Director(createEffects());
    const c = makeCtx(30);
    d.resize(30);
    const out = new Float32Array(90);
    const heard = [];
    for (let f = 0; f < 40; f++) {
      c.t = f / FPS;
      c.beat = c.t / 0.5;
      c.beatPhase = c.beat - Math.floor(c.beat);
      Object.assign(c.levels, f < 20 ? { bass: 0.1, mid: 0.1, high: 0.1 } : levels);
      const before = d.feel.lastNote;
      d.render(out, c, 'sparkle', 'calm');
      if (d.feel.lastNote !== before) heard.push(f);
    }
    return { heard, out };
  };
  const mids = where({ bass: 0.1, mid: 0.8, high: 0.1 });
  const highs = where({ bass: 0.1, mid: 0.1, high: 0.8 });
  assert.ok(mids.heard.length >= 1 && highs.heard.length >= 1, 'onset heard');
  const centre = (out) => {
    let sum = 0;
    let weight = 0;
    for (let i = 0; i < 30; i++) {
      const v = out[i * 3] + out[i * 3 + 1] + out[i * 3 + 2];
      sum += i * v;
      weight += v;
    }
    return sum / weight;
  };
  assert.ok(centre(highs.out) > centre(mids.out) + 3, `${centre(mids.out)} vs ${centre(highs.out)}`);
});

const share = (frames, id) => frames.filter((f) => f.effect === id).length / frames.length;
const playFor = (name, seconds = 60) => playSong(new Director(createEffects()), SONGS[name], seconds, { from: 100 });

test('chase wins songs that drive and loses the rest', () => {
  const chase = {};
  for (const name of Object.keys(SONGS)) chase[name] = share(playFor(name), 'chase');
  assert.ok(chase.driving > 0.25, `driving ${chase.driving}`);
  assert.ok(chase.fastDriving > 0.25, `fastDriving ${chase.fastDriving}`);
  for (const name of ['slowGroove', 'brightHats', 'piano', 'bassHeavy', 'silence']) assert.equal(chase[name], 0, `${name} ${chase[name]}`);
});

test('the other effects win the songs that suit them', () => {
  assert.ok(share(playFor('piano'), 'sparkle') > 0.5, 'piano is sparkle');
  assert.ok(share(playFor('brightHats'), 'sparkle') > 0.5, 'bright hats are sparkle');
  assert.ok(share(playFor('slowGroove'), 'wave') > 0.4, 'slow mid groove is wave');
  assert.ok(share(playFor('bassHeavy'), 'pulse') > 0.7, 'regular bass kicks are pulse');
  assert.equal(share(playFor('silence'), 'glow'), 1);
});

test('after the first seconds, effects change only on bar lines and at least 16 beats apart', () => {
  for (const name of ['driving', 'fastDriving', 'slowGroove']) {
    const frames = playFor(name, 120);
    let lastBeat = null;
    let changes = 0;
    for (let i = 1; i < frames.length; i++) {
      if (frames[i].effect === frames[i - 1].effect || frames[i].t < 110) continue;
      // The change is decided on the frame the bar line is crossed; the picture changes with it.
      assert.ok(frames[i].beat % 4 < 0.5, `${name}: changed at beat ${frames[i].beat}`);
      if (lastBeat !== null) assert.ok(frames[i].beat - lastBeat >= 15.9, `${name}: ${frames[i].beat - lastBeat} beats`);
      lastBeat = frames[i].beat;
      changes++;
    }
    assert.ok(changes >= 2, `${name} changed ${changes} times`);
  }
});

test('effects choose by fit and not by rotation: the same song gives the same plan', () => {
  const plan = (name) => playFor(name, 60).filter((f, i, all) => i === 0 || f.effect !== all[i - 1].effect).map((f) => f.effect).join('>');
  assert.equal(plan('driving'), plan('driving'));
  assert.notEqual(plan('driving'), plan('slowGroove'));
});

// ---- Flash safety

function meansOf(frames) {
  return { times: frames.map((f) => f.t), means: frames.map((f) => f.mean) };
}

test('no effect flashes the whole strip more than 10 times a second on its own', () => {
  for (const id of IDS) {
    for (const name of ['fastDriving', 'driving', 'bassHeavy']) {
      const frames = playSong(new Director(createEffects()), SONGS[name], 30, { from: 100, setting: id, moment: id === 'rush' ? 'drop' : 'groove' });
      const { times, means } = meansOf(frames);
      assert.ok(worstWindow(flashTimes(times, means), () => 10) <= 0, `${id} on ${name}`);
    }
  }
});

test('with the limiter, every strobe mode stays inside 3, 4 and 10 flashes a second on music with kicks', () => {
  const limits = { off: 3, soft: 4, full: 10 };
  for (const System of [ConcertShow, LegacyShow]) {
    for (const [mode, limit] of Object.entries(limits)) {
      for (const effect of ['auto', 'pulse', 'rush', 'chase']) {
        const song = SONGS.fastDriving;
        const period = 60 / song.bpm;
        const show = new System({ count: 30, settings: { effect, strobeMode: mode, brightness: 1, energy: 1 } });
        const times = [];
        const means = [];
        let last = -1;
        for (let f = 0; f < 30 * FPS; f++) {
          const t = f / FPS;
          const beat = t / period;
          if (Math.floor(beat) !== last) {
            last = Math.floor(beat);
            show.event({ type: 'kick', time: t, strength: 1 });
            if (last % 16 === 0) show.event({ type: 'drop', time: t, strength: 1 });
          }
          const pump = Math.exp(-4 * (beat - Math.floor(beat)));
          const { rgb } = show.render(t, {
            levels: { bass: 0.7 + 0.3 * pump, low: 0.6, mid: 0.5, high: 0.6, air: 0.3 },
            moment: last % 16 < 8 ? 'drop' : 'groove',
            build: 0,
            tempo: { bpm: song.bpm, period, confidence: 1, locked: true, beatAt: (x) => x / period },
          });
          times.push(t);
          means.push(rgb.reduce((a, b) => a + b, 0) / rgb.length);
        }
        assert.ok(worstWindow(flashTimes(times, means), () => limit) <= 0, `${System.name} ${mode} ${effect}`);
      }
    }
  }
});
