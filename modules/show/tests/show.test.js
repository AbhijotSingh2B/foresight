import assert from 'node:assert/strict';
import test from 'node:test';
import { EFFECTS, LegacyShow as Show, PRESETS, THEMES } from '../index.js';
import { FPS, fakeMusic, rgbMean } from './helpers.js';

function drive(show, from, seconds, music, hooks = {}) {
  const frames = [];
  const steps = Math.round(seconds * FPS);
  for (let f = 0; f <= steps; f++) {
    const t = from + f / FPS;
    if (hooks[f]) hooks[f](show, t);
    const frame = show.render(t, music);
    frames.push({ t, frame, mean: rgbMean(frame.rgb) });
  }
  return frames;
}

const drop = (show, t) => show.event({ type: 'drop', time: t, strength: 1 });
const settled = (settings = {}) => new Show({ count: 30, settings: { autoStrobe: true, strobeMode: 'full', energy: 0.6, effect: 'flow', ...settings } });

test('themes and presets', () => {
  assert.ok(THEMES.length >= 6);
  assert.equal(new Set(THEMES.map((theme) => theme.colors.join())).size, THEMES.length);
  assert.deepEqual(PRESETS.map((preset) => preset.id), ['warm', 'party', 'chill', 'festival', 'movie']);
  assert.ok(PRESETS.every((preset) => !('system' in preset.settings)), 'presets never change the system');
  const show = settled();
  
  show.update(PRESETS[2].settings);
  assert.equal(show.settings.theme, 'ocean');
  show.update({ theme: 'nonsense', strobeMode: 'bogus', brightness: 7 });
  assert.equal(show.settings.theme, 'ocean');
  assert.equal(show.settings.strobeMode, 'off');
  assert.equal(show.settings.brightness, 1);
});

test('strobe timing: dark fast, first flash fast, ends on time, at most 4 s', () => {
  for (const bpm of [90, 128, 174]) {
    for (const energy of [0, 1]) {
      const show = settled({ energy });
      const start = 20;
      const frames = drive(show, start, 7, fakeMusic({ bpm }), { 40: (s, t) => drop(s, t) });
      const dropAt = start + 1;
      const after = frames.filter((f) => f.t >= dropAt);
      const dark = after.find((f) => f.mean < 0.01);
      assert.ok(dark && dark.t - dropAt <= 0.06, `bpm ${bpm}: dark at +${dark && dark.t - dropAt}`);
      const flash = after.find((f) => f.frame.strobe > 0.5);
      assert.ok(flash && flash.t - dropAt <= 0.11, `bpm ${bpm}: flash at +${flash && flash.t - dropAt}`);
      const strobing = after.filter((f) => f.frame.strobing);
      const last = strobing[strobing.length - 1].t;
      assert.ok(last - dropAt < 4, `bpm ${bpm}: strobing ran ${last - dropAt}`);
      const bars = (1 + energy) * 4 * (60 / bpm);
      assert.ok(last - dropAt > Math.min(4, bars) - 0.1, `bpm ${bpm} energy ${energy}: ended early at ${last - dropAt}`);
      const restored = frames.slice(-20);
      assert.ok(restored.reduce((sum, f) => sum + f.mean, 0) / 20 > 0.02, 'effect is back');
      assert.ok(restored.every((f) => f.frame.strobe === 0 && !f.frame.strobing));
    }
  }
});

test('strobe flashes are short, white, and as fast as the mode allows', () => {
  const rates = {};
  for (const mode of ['soft', 'full']) {
    const show = settled({ strobeMode: mode });
    const frames = drive(show, 30, 2.5, fakeMusic({ bpm: 128 }), { 0: (s, t) => drop(s, t) });
    let flashes = 0;
    let onFrames = 0;
    for (let i = 1; i < frames.length; i++) {
      if (frames[i].frame.strobe > 0.5) {
        onFrames++;
        if (frames[i - 1].frame.strobe <= 0.5) flashes++;
        const [r, g, b] = frames[i].frame.rgb;
        assert.ok(r > 0.5 && g > 0.5 && b > 0.5, 'flash is white');
      }
    }
    rates[mode] = flashes / 2.5;
    assert.ok(onFrames / frames.length < 0.4, 'duty cycle stays short');
  }
  assert.ok(rates.soft <= 4 && rates.soft >= 1.5, `soft ${rates.soft}`);
  assert.ok(rates.full <= 10 && rates.full > rates.soft * 1.5, `full ${rates.full}`);
});

test('automatic strobes keep an 8 s gap and autoStrobe false stops them', () => {
  const show = settled();
  const strobeStarts = [];
  const hooks = {};
  for (let k = 0; k < 60; k++) hooks[k * 20] = (s, t) => drop(s, t);
  const frames = drive(show, 10, 30, fakeMusic({ bpm: 128 }), hooks);
  let prev = false;
  let endOfLast = -Infinity;
  for (const f of frames) {
    if (f.frame.strobing && !prev) strobeStarts.push(f.t);
    if (!f.frame.strobing && prev) endOfLast = f.t;
    prev = f.frame.strobing;
  }
  assert.ok(strobeStarts.length >= 2 && strobeStarts.length <= 4, `starts ${strobeStarts}`);
  for (let i = 1; i < strobeStarts.length; i++) assert.ok(strobeStarts[i] - strobeStarts[i - 1] >= 8.4 + 3, 'gap counts from the end of the previous strobe');
  assert.ok(endOfLast > 0);

  const quiet = settled({ autoStrobe: false });
  const none = drive(quiet, 10, 6, fakeMusic(), { 20: (s, t) => drop(s, t), 60: (s, t) => drop(s, t) });
  assert.ok(none.every((f) => !f.frame.strobing));
  quiet.pad('drop');
  const padded = drive(quiet, 30, 1, fakeMusic());
  assert.ok(padded.some((f) => f.frame.strobing), 'pads still strobe');
});

test('mode off turns the strobe into slow white swells', () => {
  const show = settled({ strobeMode: 'off' });
  const frames = drive(show, 5, 5, fakeMusic(), { 0: (s, t) => drop(s, t) });
  assert.ok(frames.some((f) => f.frame.strobing));
  assert.ok(frames.some((f) => f.frame.strobe > 0.3));
  assert.ok(frames.every((f) => f.mean > 0.0005), 'never goes fully dark');
  let steps = 0;
  for (let i = 1; i < frames.length; i++) steps = Math.max(steps, Math.abs(frames[i].mean - frames[i - 1].mean));
  assert.ok(steps < 0.12, `swell steps ${steps}`);
});

test('hit gives one white accent unless energy is low or a strobe runs', () => {
  const accents = (show, hook) => {
    const frames = drive(show, 10, 1, fakeMusic(), { 10: hook });
    return frames.filter((f, i) => f.frame.strobe > 0.3 && (i === 0 || frames[i - 1].frame.strobe <= 0.3)).length;
  };
  const hit = (s, t) => s.event({ type: 'hit', time: t, strength: 1 });
  assert.equal(accents(settled(), hit), 1);
  assert.equal(accents(settled({ energy: 0.05 }), hit), 0);
  const running = settled();
  running.pad('strobe', true);
  const frames = drive(running, 10, 1, fakeMusic(), { 10: hit });
  assert.ok(frames.every((f) => f.frame.strobing));
});

test('blackout is fully dark and wins over strobes, bursts and drops', () => {
  const show = settled();
  show.pad('strobe', true);
  show.pad('blackout', true);
  const frames = drive(show, 10, 2, fakeMusic(), { 10: (s, t) => { s.pad('burst'); drop(s, t); s.pad('drop'); } });
  for (const f of frames) {
    assert.ok(f.frame.rgb.every((v) => v === 0));
    assert.equal(f.frame.strobe, 0);
  }
  show.pad('strobe', false);
  show.pad('blackout', false);
  const later = drive(show, 13, 2, fakeMusic());
  assert.ok(later.slice(-20).reduce((sum, f) => sum + f.mean, 0) / 20 > 0.02);
});

test('hold-to-strobe runs as long as it is held and ignores the gap and the cap', () => {
  const show = settled();
  drive(show, 10, 1, fakeMusic(), { 5: (s, t) => drop(s, t) });
  show.pad('strobe', true);
  const frames = drive(show, 11.1, 9, fakeMusic());
  assert.ok(frames.every((f) => f.frame.strobing), 'strobing for 9 s while held');
  const late = frames.filter((f) => f.t > 17);
  assert.ok(late.some((f) => f.frame.strobe > 0.5) && late.some((f) => f.mean < 0.01));
  show.pad('strobe', false);
  const released = drive(show, 20.2, 1, fakeMusic());
  assert.ok(!released[0].frame.strobing || !released[2].frame.strobing);
  assert.ok(released[released.length - 1].mean > 0.02);
  assert.ok(released.slice(0, 3).every((f) => f.frame.strobe === 0 || f.frame.strobing));
});

test('burst is a colour explosion from the centre', () => {
  const show = settled({ autoStrobe: false, effect: 'glow' });
  const frames = drive(show, 10, 1.5, fakeMusic(), { 20: (s) => s.pad('burst') });
  const before = frames[19].mean;
  const luminance = (f, led) => f.frame.rgb[led * 3] + f.frame.rgb[led * 3 + 1] + f.frame.rgb[led * 3 + 2];
  const peakFrame = (led) => frames.reduce((best, f, i) => (i >= 28 && luminance(f, led) > luminance(frames[best], led) ? i : best), 28);
  assert.ok(frames[22].mean > before * 5);
  assert.ok(luminance(frames[20], 14) > luminance(frames[20], 0), 'starts at the centre');
  assert.ok(peakFrame(22) < peakFrame(29), 'the front moves out to the ends');
  assert.ok(frames[frames.length - 1].mean < before * 1.5, 'burst dies away');
});

test('dropDueIn darkens the base so the first flash lands hard, and recovers if no drop comes', () => {
  const show = settled();
  const hooks = { 40: (s) => s.dropDueIn(0.2), 41: (s) => s.dropDueIn(0.175) };
  for (let f = 42; f < 120; f++) hooks[f] = (s) => s.dropDueIn(0.2 - (f - 40) / FPS);
  const frames = drive(show, 20, 4, fakeMusic(), hooks);
  const expected = 20 + 1 + 0.2;
  const normal = frames.slice(20, 40).reduce((sum, f) => sum + f.mean, 0) / 20;
  const at = (time) => frames.find((f) => f.t >= time - 1e-9);
  assert.ok(normal > 0.02);
  assert.ok(at(expected - 0.1).mean < normal * 0.5, 'fading before the drop');
  assert.ok(at(expected).mean < 0.01, 'dark at the drop');
  assert.ok(at(expected + 0.3).mean < 0.01, 'held dark while waiting');
  assert.ok(frames.every((f) => !f.frame.strobing), 'no strobe without a drop event');
  assert.ok(at(expected + 0.5).mean > 0, 'recovering');
  assert.ok(at(expected + 1.2).mean > normal * 0.5, 'recovered');
  for (let i = 1; i < frames.length; i++) assert.ok(Math.abs(frames[i].mean - frames[i - 1].mean) < 0.15, `smooth at ${frames[i].t}`);
});

test('a drop that arrives on time takes over from the pre-dark', () => {
  const show = settled();
  const frames = drive(show, 20, 6, fakeMusic(), {
    40: (s) => s.dropDueIn(0.2),
    48: (s, t) => drop(s, t),
  });
  const strobeStart = frames.find((f) => f.frame.strobing);
  assert.ok(strobeStart && strobeStart.t < 21.35);
  assert.ok(frames.some((f) => f.t > 21.3 && f.frame.strobe > 0.5));
  assert.equal(frames[frames.length - 1].frame.strobing, false);
});

test('the director pins an effect, rotates every 16 beats and crossfades without jumps', () => {
  const show = settled({ autoStrobe: false });
  const ids = new Set(EFFECTS.map((e) => e.id));
  assert.equal(ids.size, 8);
  let now = 1;
  for (const id of ids) {
    show.update({ effect: id });
    for (let f = 0; f < 20; f++) show.render((now += 1 / FPS), fakeMusic());
    assert.equal(show.render(now, fakeMusic()).effect, id);
  }

  const auto = settled({ autoStrobe: false, effect: 'auto' });
  const seen = [];
  const period = 60 / 128;
  for (let f = 0; f < 40 * 40; f++) {
    const t = 100 + f / FPS;
    const { effect } = auto.render(t, fakeMusic({ bpm: 128, moment: 'groove' }));
    if (seen[seen.length - 1]?.effect !== effect) seen.push({ effect, t });
  }
  assert.ok(seen.length >= 3, `rotated ${seen.map((s) => s.effect)}`);
  for (let i = 1; i < seen.length; i++) {
    const beats = (seen[i].t - seen[i - 1].t) / period;
    assert.ok(Math.abs(beats - 16) < 1.5, `rotation after ${beats} beats`);
  }

  const fade = settled({ autoStrobe: false, effect: 'glow' });
  const frames = drive(fade, 10, 3, fakeMusic(), { 40: (s) => s.update({ effect: 'flow' }) });
  let biggest = 0;
  let sawFlow = false;
  for (let i = 41; i < frames.length; i++) {
    for (let k = 0; k < 90; k++) biggest = Math.max(biggest, Math.abs(frames[i].frame.rgb[k] - frames[i - 1].frame.rgb[k]));
    sawFlow ||= frames[i].frame.effect === 'flow';
  }
  assert.ok(sawFlow);
  assert.ok(biggest < 0.2, `largest per-LED step ${biggest}`);
  assert.ok(frames[1].frame.effect === 'glow');
});

test('moments pick their effects', () => {
  const pick = (moment) => settled({ autoStrobe: false, effect: 'auto' }).render(1, fakeMusic({ moment, build: 0.5 })).effect;
  assert.equal(pick('silence'), 'glow');
  assert.equal(pick('calm'), 'flow');
  assert.equal(pick('groove'), 'pulse');
  assert.equal(pick('build'), 'build');
  assert.equal(pick('drop'), 'rush');
});

test('every effect keeps contrast, real darkness, saturated colour and never goes flat', () => {
  for (const { id } of EFFECTS) {
    const show = settled({ autoStrobe: false, effect: id, brightness: 1 });
    const frames = [];
    for (let f = 0; f < 400; f++) {
      const t = 50 + f / FPS;
      if (f % 19 === 0) show.event({ type: 'kick', time: t, strength: 0.9 });
      if (f % 7 === 3) show.event({ type: 'hat', time: t, strength: 0.7 });
      const frame = show.render(t, fakeMusic({ moment: id === 'glow' ? 'silence' : 'groove', build: 0.6 }));
      frames.push(frame);
    }
    let flat = 0;
    let dark = 0;
    let saturated = 0;
    let lit = 0;
    const means = [];
    for (const { rgb } of frames.slice(40)) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < 30; i++) {
        const lum = (rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2]) / 3;
        lo = Math.min(lo, lum);
        hi = Math.max(hi, lum);
        const top = Math.max(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
        const bottom = Math.min(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
        if (top > 0.02) {
          lit++;
          if (bottom < top * 0.7) saturated++;
        }
      }
      if (hi - lo < 0.02) flat++;
      if (lo < 0.01) dark++;
      means.push(rgbMean(rgb));
    }
    const total = frames.length - 40;
    assert.ok(flat / total < 0.05, `${id}: flat in ${flat} of ${total} frames`);
    assert.ok(dark / total > 0.9, `${id}: some LED is truly dark in only ${dark} of ${total} frames`);
    assert.ok(lit > total && saturated / lit > 0.6, `${id}: colour is washed out (${saturated}/${lit} saturated)`);
    assert.ok(Math.max(...means) - Math.min(...means) > 0.005, `${id}: never changes over time`);
  }
});

test('rush is the strongest effect: most motion, and brighter than every groove effect', () => {
  const measure = (id) => {
    const show = settled({ autoStrobe: false, effect: id, brightness: 1 });
    let mean = 0;
    let motion = 0;
    let previous = null;
    for (let f = 0; f < 400; f++) {
      const t = 50 + f / FPS;
      if (f % 19 === 0) show.event({ type: 'kick', time: t, strength: 0.9 });
      const { rgb } = show.render(t, fakeMusic({ build: 0.6 }));
      if (f >= 40) {
        mean += rgbMean(rgb);
        for (let i = 0; i < rgb.length; i++) motion += Math.abs(rgb[i] - previous[i]);
      }
      previous = rgb;
    }
    return { mean, motion };
  };
  const rush = measure('rush');
  for (const { id } of EFFECTS) {
    if (id === 'rush') continue;
    const other = measure(id);
    assert.ok(rush.motion > other.motion, `motion vs ${id}`);
    if (['pulse', 'chase', 'sparkle', 'wave'].includes(id)) assert.ok(rush.mean > other.mean, `brightness vs ${id}`);
  }
});
