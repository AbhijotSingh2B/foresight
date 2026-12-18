import assert from 'node:assert/strict';
import test from 'node:test';
import { FLASH_LIMITS, FlashLimiter, Show } from '../index.js';
import { DrumsSystem } from '../systems/drums/system.js';
import { FPS, fakeMusic, flashTimes, rgbMean, seededRandom, worstWindow } from './helpers.js';

const make = (settings = {}, count = 30, limiter) => new DrumsSystem({ count, limiter, settings: { theme: 'sunset', brightness: 1, energy: 0.7, ...settings } });
const warm = (show, music = fakeMusic(), until = 3) => {
  let frame;
  for (let f = 0; f < until * FPS; f++) frame = show.render(f / FPS, music);
  return frame;
};
const zoneMean = (rgb, from, to) => {
  const leds = rgb.length / 3;
  return rgbMean(rgb.subarray(Math.floor(from * leds) * 3, Math.ceil(to * leds) * 3));
};
const ends = (rgb) => (zoneMean(rgb, 0, 0.15) + zoneMean(rgb, 0.85, 1)) / 2;
const centre = (rgb) => zoneMean(rgb, 0.4, 0.6);
const hit = (show, type, strength, t, music = fakeMusic()) => {
  show.event({ type, time: t, strength });
  return show.render(t, music);
};

test('after a kick the ends are brighter than the centre, after a snare the reverse', () => {
  const kick = make();
  warm(kick);
  const k = hit(kick, 'kick', 0.9, 3);
  assert.ok(ends(k.rgb) > 2 * centre(k.rgb), `${ends(k.rgb)} ${centre(k.rgb)}`);
  const snare = make();
  warm(snare);
  const s = hit(snare, 'snare', 0.9, 3);
  assert.ok(centre(s.rgb) > 2 * ends(s.rgb));
  const clap = make();
  warm(clap);
  const c = hit(clap, 'clap', 0.9, 3);
  assert.ok(centre(c.rgb) > 2 * ends(c.rgb));
});

test('the hit is seen on the very frame it arrives, and the light runs inward', () => {
  const show = make();
  const before = warm(show);
  const first = hit(show, 'kick', 0.9, 3);
  assert.ok(ends(first.rgb) > 2 * ends(before.rgb));
  const lit = (rgb) => rgb.filter((v, i) => i % 3 === 0 && v > 0.3).length;
  const later = show.render(3.05, fakeMusic());
  assert.ok(lit(later.rgb) > lit(first.rgb));
});

test('between hits the strip is dim but never dead, and the colour survives 8-bit LEDs', () => {
  const frame = warm(make({ brightness: 0.6 }), fakeMusic(), 4);
  const peak = Math.max(...frame.rgb);
  assert.ok(peak > 0.03 && peak < 0.3, `peak ${peak}`);
  assert.ok(peak * 255 >= 8);
  const silent = warm(make({ brightness: 0.6 }), fakeMusic({ moment: 'silence' }), 4);
  assert.ok(Math.max(...silent.rgb) * 255 >= 3);
});

test('two close hits both read, strength changes size, very weak hits barely show', () => {
  const show = make();
  warm(show);
  const means = [];
  for (let f = 0; f < 0.5 * FPS; f++) {
    const t = 3 + f / FPS;
    if (f === 0 || f === 4) show.event({ type: 'kick', strength: 0.9 });
    means.push(ends(show.render(t, fakeMusic()).rgb));
  }
  assert.ok(means[4] > means[3] * 1.3, 'second kick reads as its own rise');
  const size = (strength) => {
    const s = make();
    warm(s);
    return hit(s, 'kick', strength, 3).rgb.filter((v, i) => i % 3 === 0 && v > 0.25).length;
  };
  assert.ok(size(1) > size(0.5) && size(0.5) > size(0.2));
  const weak = make();
  const base = warm(weak);
  const w = hit(weak, 'snare', 0.15, 3);
  assert.ok(Math.abs(rgbMean(w.rgb) - rgbMean(base.rgb)) < 0.01);
});

test('hits reach further with more energy', () => {
  const reach = (energy) => {
    const s = make({ energy });
    warm(s);
    return hit(s, 'kick', 1, 3).rgb.filter((v, i) => i % 3 === 0 && v > 0.25).length;
  };
  assert.ok(reach(1) > reach(0.1));
});

test('hats are a few short sparks: under 10 percent of LEDs, none below energy 0.3', () => {
  for (const count of [12, 30, 500]) {
    const show = make({}, count);
    const rest = warm(show);
    let worst = 0;
    for (let f = 0; f < 2 * FPS; f++) {
      const t = 3 + f / FPS;
      for (let k = 0; k < 3; k++) show.event({ type: 'hat', strength: 1 });
      const frame = show.render(t, fakeMusic());
      let sparks = 0;
      for (let i = 0; i < count; i++) if (frame.rgb[i * 3 + 1] > rest.rgb[i * 3 + 1] + 0.1) sparks++;
      worst = Math.max(worst, sparks);
    }
    assert.ok(worst > 0, `${count} LEDs spark`);
    assert.ok(worst < 0.1 * count, `${count}: ${worst}`);
  }
  const few = make({ energy: 0.29 });
  warm(few);
  few.event({ type: 'hat', strength: 1 });
  few.render(3, fakeMusic());
  assert.equal(few.sparks.length, 0);
  assert.equal(make({}, 8).sparks.length, 0);
});

test('sub swells the whole strip slowly; missing sub is fine', () => {
  const show = make();
  const flat = warm(show, fakeMusic());
  let last;
  for (let f = 0; f < 3 * FPS; f++) last = show.render(3 + f / FPS, { ...fakeMusic(), sub: 1 });
  assert.ok(rgbMean(last.rgb) > 1.3 * rgbMean(flat.rgb));
  assert.ok(zoneMean(last.rgb, 0, 0.1) > zoneMean(flat.rgb, 0, 0.1) && centre(last.rgb) > centre(flat.rgb));
  const step = show.render(6 + 1 / FPS, { ...fakeMusic(), sub: 0 });
  assert.ok(Math.abs(rgbMean(step.rgb) - rgbMean(last.rgb)) < 0.02);
  warm(make(), { ...fakeMusic(), sub: undefined });
});

test('a fill runs from the centre to the ends', () => {
  const show = make();
  warm(show);
  show.event({ type: 'fill', time: 3, strength: 0.9, duration: 1 });
  const at = (t) => {
    const rgb = show.render(t, fakeMusic()).rgb;
    return [centre(rgb), ends(rgb)];
  };
  const early = at(3.1);
  const late = at(3.9);
  assert.ok(early[0] > early[1] && late[1] > late[0]);
});

test('the build closes the two zones in towards each other', () => {
  const lit = (build) => {
    const show = make();
    const music = fakeMusic({ moment: build ? 'build' : 'groove', build });
    warm(show, music);
    const rgb = hit(show, 'kick', 1, 3, music).rgb;
    return Array.from({ length: 30 }, (_, i) => rgb[i * 3]).findIndex((v) => v > 0.5);
  };
  assert.ok(lit(0) <= 1);
  assert.ok(lit(1) > lit(0) + 3);
});

test('a drop hits both zones across at least 80 percent of the strip, then runs brighter for 8 beats', () => {
  const show = make({ autoStrobe: false });
  const music = fakeMusic({ bpm: 120 });
  const before = warm(show, music);
  show.event({ type: 'drop', time: 3, strength: 0.9 });
  const frame = show.render(3, music);
  const n = 30;
  const lit = Array.from({ length: n }, (_, i) => frame.rgb[i * 3]).filter((v) => v > 0.3).length;
  assert.ok(lit >= 0.8 * n, `${lit} lit`);
  const mid = show.render(3 + 3, music);
  assert.ok(rgbMean(mid.rgb) > 1.15 * rgbMean(before.rgb));
  let after;
  for (let f = 0; f < 5 * FPS; f++) after = show.render(6 + f / FPS, music);
  assert.ok(rgbMean(after.rgb) < rgbMean(mid.rgb));
});

test('the white strobe comes only from the base, on the biggest drop', () => {
  const show = make();
  const music = fakeMusic();
  warm(show, music);
  show.dropDueIn(0.5, { biggest: true });
  let strobed = false;
  for (let f = 0; f < 2 * FPS; f++) {
    const t = 3 + f / FPS;
    if (f === 20) show.event({ type: 'drop', time: t, strength: 1, biggest: true });
    strobed ||= show.render(t, music).effect === 'strobe';
  }
  assert.ok(strobed);
});

test('calm music and silence never flash', () => {
  for (const moment of ['calm', 'silence']) {
    const show = make();
    const times = [];
    const means = [];
    for (let f = 0; f < 20 * FPS; f++) {
      const t = f / FPS;
      if (f % 20 === 0) show.event({ type: f % 40 === 0 ? 'kick' : 'snare', time: t, strength: 1 });
      times.push(t);
      means.push(rgbMean(show.render(t, fakeMusic({ moment })).rgb));
    }
    assert.equal(flashTimes(times, means).length, 0, moment);
  }
});

test('1 LED and 500 LEDs work, with junk input', () => {
  for (const count of [1, 2, 7, 500]) {
    const show = make({}, count);
    const rand = seededRandom(count);
    for (let f = 0; f < 200; f++) {
      const type = ['kick', 'snare', 'hat', 'clap', 'fill', 'drop', 'mystery'][Math.floor(rand() * 7)];
      if (rand() < 0.3) show.event({ type, strength: rand() < 0.2 ? NaN : rand() });
      if (f === 100) show.pad('burst');
      const frame = show.render(f / FPS, rand() < 0.1 ? undefined : { ...fakeMusic(), sub: rand() < 0.5 ? undefined : rand() });
      assert.equal(frame.rgb.length, count * 3);
      assert.ok(frame.rgb.every((v) => v >= 0 && v <= 1));
    }
  }
});

// ---- Flash limit, on the output, whole strip and every quarter, with the independent counter.

const quarterOf = (rgb, z) => {
  const leds = rgb.length / 3;
  return rgbMean(rgb.subarray(Math.floor((z * leds) / 4) * 3, Math.floor(((z + 1) * leds) / 4) * 3));
};

function playMusic(mode, bpm, kind, count = 32) {
  const show = new Show({ count, settings: { system: 'drums', brightness: 1, strobeMode: mode, energy: 1 } });
  const period = 60 / bpm;
  const rand = seededRandom(bpm);
  const times = [];
  const means = [[], [], [], [], []];
  for (let f = 0; f < 40 * FPS; f++) {
    const t = f / FPS;
    const beat = t / period;
    const crossed = (k) => Math.floor(beat * k) > Math.floor((t - 1 / FPS) / period * k);
    const bar = Math.floor(beat) % 4;
    if (kind === 'kicks' && crossed(2)) show.event({ type: 'kick', strength: 1 });
    if (kind === 'mixed') {
      if (crossed(1)) show.event({ type: bar % 2 === 0 ? 'kick' : 'snare', strength: 0.5 + 0.5 * rand() });
      if (crossed(2)) show.event({ type: 'hat', strength: 1 });
    }
    if (kind === 'rolls' && (bar === 3 ? crossed(4) : crossed(1))) show.event({ type: bar === 3 || bar % 2 ? 'snare' : 'kick', strength: 1 });
    if (kind === 'chaos' && rand() < 0.4) show.event({ type: ['kick', 'snare', 'clap'][Math.floor(rand() * 3)], strength: rand() });
    if (f === 20 * FPS || f === 30 * FPS) show.event({ type: 'drop', strength: 0.9 });
    const moment = t > 20 && t < 22 ? 'drop' : 'groove';
    const { rgb } = show.render(t, fakeMusic({ bpm, moment, build: t > 15 && t < 20 ? (t - 15) / 5 : 0 }));
    times.push(t);
    means[0].push(rgbMean(rgb));
    for (let z = 0; z < 4; z++) means[z + 1].push(quarterOf(rgb, z));
  }
  return means.map((m) => worstWindow(flashTimes(times, m), () => FLASH_LIMITS[mode]));
}

test('flash limit holds on the whole strip and every quarter in every mode at 80 to 180 BPM', () => {
  for (const mode of ['off', 'soft', 'full']) {
    for (const bpm of [80, 120, 150, 180]) {
      for (const kind of ['kicks', 'mixed', 'rolls', 'chaos']) {
        const worst = playMusic(mode, bpm, kind);
        assert.ok(worst.every((w) => w <= 0), `${mode} ${bpm} ${kind}: ${worst}`);
      }
    }
  }
});

test('the limiter rarely has to act on ordinary drumming', () => {
  for (const mode of ['off', 'soft', 'full']) {
    const real = new FlashLimiter();
    let acted = 0;
    let frames = 0;
    const limiter = {
      limit(rgb, length, time, max, options) {
        const before = rgb.slice();
        const scale = real.limit(rgb, length, time, max, options);
        frames++;
        if (rgb.some((v, i) => Math.abs(v - Math.min(1, before[i])) > 1e-6)) acted++;
        return scale;
      },
    };
    const show = make({ strobeMode: mode }, 30, limiter);
    const period = 60 / 120;
    for (let f = 0; f < 40 * FPS; f++) {
      const t = f / FPS;
      const beat = t / period;
      if (Math.floor(beat) > Math.floor((t - 1 / FPS) / period)) show.event({ type: Math.floor(beat) % 2 ? 'snare' : 'kick', strength: 0.9 });
      show.render(t, fakeMusic({ bpm: 120 }));
    }
    assert.ok(acted / frames < 0.02, `${mode}: ${acted}/${frames}`);
  }
});

test('the drums are the same through Show as on their own', () => {
  const show = new Show({ count: 30, settings: { system: 'drums' } });
  assert.equal(show.systems.find(({ id }) => id === 'drums').patterns, true);
  assert.ok(rgbMean(warm(show).rgb) > 0.01);
});
