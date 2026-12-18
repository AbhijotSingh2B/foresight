import assert from 'node:assert/strict';
import test from 'node:test';
import { FlashLimiter, THEMES } from '../index.js';
import flow from '../systems/flow/index.js';
import { FPS, fakeMusic, flashTimes, rgbMean, seededRandom } from './helpers.js';

const make = (settings = {}, count = 32, limiter) => flow.create({ count, limiter, settings: { theme: 'sunset', brightness: 1, energy: 0.6, ...settings } });

// A song with phrases: loudness swells over about 6 s, a bass pulse on every beat, and a drop every 20 s.
function songMusic(t, { bpm = 100, locked = true, vocals, drops = true } = {}) {
  const phrase = 0.5 + 0.35 * Math.sin((2 * Math.PI * t) / 6);
  const pulse = Math.exp(-(((t * bpm) / 60) % 1) * 6);
  const dropped = drops && t % 20 >= 0 && t % 20 < 6 && t > 15;
  const music = fakeMusic({
    bpm,
    moment: dropped ? 'drop' : phrase < 0.3 ? 'calm' : 'groove',
    levels: { bass: phrase * 0.6 + 0.3 * pulse, low: phrase * 0.7, mid: phrase * 0.6, high: 0.2, air: 0.1 },
  });
  if (!locked) music.tempo.locked = false;
  if (vocals !== undefined) music.vocals = vocals;
  return music;
}

function run(show, seconds, { music = songMusic, from = 0, dropEvery = 20, pads } = {}) {
  const frames = [];
  for (let f = Math.round(from * FPS); f <= seconds * FPS; f++) {
    const t = f / FPS;
    if (dropEvery && t > 15 && Math.abs((t % dropEvery) - 0) < 0.5 / FPS) show.event({ type: 'drop', time: t, strength: 0.9 });
    pads?.(show, t);
    const frame = show.render(t, music(t));
    frames.push({ t, frame, mean: rgbMean(frame.rgb) });
  }
  return frames;
}

const quarterMeans = (rgb, z) => {
  const leds = rgb.length / 3;
  const from = Math.floor((z * leds) / 4) * 3;
  const to = Math.floor(((z + 1) * leds) / 4) * 3;
  return rgbMean(rgb.subarray(from, to));
};

const countFlashes = (frames, pick) => flashTimes(frames.map((f) => f.t), frames.map(pick)).length;

test('Flow is a registered shape with no strobe of its own', () => {
  assert.equal(flow.id, 'flow');
  assert.equal(flow.name, 'Flow');
  assert.equal(flow.patterns, true);
  const show = make();
  assert.equal(show.mayStrobe, false);
  assert.equal(show.zones, true);
});

test('no flash is counted in 2 minutes of music with drops, on the whole strip and on each quarter', () => {
  for (const energy of [0.6, 1]) {
    for (const theme of THEMES) {
      const frames = run(make({ theme: theme.id, energy }), 120);
      assert.equal(countFlashes(frames, (f) => f.mean), 0, `${theme.id} whole strip, energy ${energy}`);
      for (let z = 0; z < 4; z++) {
        assert.equal(countFlashes(frames, (f) => quarterMeans(f.frame.rgb, z)), 0, `${theme.id} quarter ${z}, energy ${energy}`);
      }
      assert.ok(frames.every((f) => f.frame.strobe === 0 && !f.frame.strobing));
    }
  }
});

test('mean light never changes by more than 0.06 a frame without a pad', () => {
  for (const theme of THEMES) {
    const frames = run(make({ theme: theme.id, energy: 1 }), 60, { dropEvery: 12 });
    let worst = 0;
    for (let i = 1; i < frames.length; i++) worst = Math.max(worst, Math.abs(frames[i].mean - frames[i - 1].mean));
    assert.ok(worst < 0.06, `${theme.id} ${worst}`);
  }
});

test('the whole strip is never dark, and the limiter has nothing to do in normal playing', () => {
  let acted = 0;
  const limiter = new FlashLimiter();
  const inner = limiter.limit.bind(limiter);
  limiter.limit = (...args) => {
    const scale = inner(...args);
    if (scale < 1) acted++;
    return scale;
  };
  const frames = run(make({}, 60, limiter), 120);
  assert.equal(acted, 0);
  assert.ok(Math.min(...frames.map((f) => f.mean)) > 0.05);
});

test('1 LED and 500 LEDs give valid frames, also in silence and with odd music', () => {
  for (const count of [1, 2, 7, 500]) {
    const show = make({}, count);
    const odd = [undefined, null, {}, { levels: { bass: NaN, mid: Infinity } }, { vocals: NaN, moment: 'silence' }, songMusic(3)];
    for (let f = 0; f < 200; f++) {
      const frame = show.render(f / FPS, odd[f % odd.length]);
      assert.equal(frame.rgb.length, count * 3);
      assert.ok(frame.rgb.every((v) => v >= 0 && v <= 1), `${count} LEDs`);
    }
    show.event({ type: 'drop', strength: 1 });
    show.pad('burst');
    assert.ok(show.render(6, songMusic(6)).rgb.every((v) => Number.isFinite(v)));
    show.resize(count === 1 ? 500 : 1);
    assert.equal(show.render(6.1, songMusic(6.1)).rgb.length, (count === 1 ? 500 : 1) * 3);
  }
});

test('silence stays dim but alive and colourful', () => {
  const silent = () => fakeMusic({ moment: 'silence', levels: { bass: 0, low: 0, mid: 0, high: 0, air: 0 } });
  const frames = run(make(), 30, { music: silent, dropEvery: 0 });
  const last = frames.at(-1).frame.rgb;
  assert.ok(rgbMean(last) > 0.05 && rgbMean(last) < 0.3);
  assert.ok(Math.max(...last) > 0.1);
});

test('an unlocked tempo, or no tempo at all, still moves the colours', () => {
  for (const music of [(t) => songMusic(t, { locked: false }), () => ({ levels: { bass: 0.5, mid: 0.5 } })]) {
    const show = make({ theme: 'neon' });
    const first = Array.from(show.render(0, music(0)).rgb);
    const later = run(show, 8, { music, dropEvery: 0 }).at(-1).frame.rgb;
    assert.ok(first.some((v, i) => Math.abs(v - later[i]) > 0.02));
  }
});

test('colours drift fully across over 8 bars and then come round again', () => {
  const steady = () => fakeMusic({ bpm: 120, moment: 'groove', levels: { bass: 0.4, low: 0.4, mid: 0.4, high: 0.2 } });
  const show = make({ theme: 'neon', brightness: 1 }, 30);
  const frames = run(show, 40, { music: steady, dropEvery: 0 });
  const at = (s) => frames[Math.round(s * FPS)].frame.rgb;
  const distance = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0);
  const loop = Array.from(at(20));
  const later = at(36);
  assert.ok(distance(loop, later) < 0.5, `8 bars later is nearly the same, ${distance(loop, later)}`);
  assert.ok(distance(at(20), at(28)) > 2, 'half a cycle later differs a lot');
  // Each end of the strip visits both colours: its hue changes over the cycle.
  const redShare = (rgb, led) => rgb[led * 3] / (rgb[led * 3] + rgb[led * 3 + 2] + 1e-9);
  const shares = frames.filter((f) => f.t >= 20 && f.t < 36).map((f) => redShare(f.frame.rgb, 0));
  assert.ok(Math.max(...shares) - Math.min(...shares) > 0.15, 'the first LED changes colour across the cycle');
});

test('colour drift moves along the strip, and colours stay clear rather than grey', () => {
  for (const theme of THEMES) {
    if (theme.id === 'mono') continue;
    const show = make({ theme: theme.id }, 60);
    const frames = run(show, 40, { music: () => fakeMusic(), dropEvery: 0 });
    let worst = 1;
    for (const { frame } of frames.filter((f, i) => i % 20 === 0 && f.t > 4)) {
      for (let i = 0; i < 60; i++) {
        const c = [frame.rgb[i * 3], frame.rgb[i * 3 + 1], frame.rgb[i * 3 + 2]];
        worst = Math.min(worst, 1 - Math.min(...c) / Math.max(...c));
      }
    }
    assert.ok(worst > 0.35, `${theme.id} least saturation ${worst}`);
  }
});

test('the mixed colours share one peak, so no part of the strip is dimmer in the peak channel', () => {
  const show = make({ theme: 'ocean' }, 40);
  const frames = run(show, 30, { music: () => fakeMusic(), dropEvery: 0 });
  const rgb = frames.at(-1).frame.rgb;
  const peaks = Array.from({ length: 40 }, (_, i) => Math.max(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]));
  assert.ok(Math.max(...peaks) / Math.min(...peaks) < 1.35, `${Math.max(...peaks)} / ${Math.min(...peaks)}`);
});

test('light follows loudness: about 0.4 s up and 1.2 s down', () => {
  const loud = (on) => fakeMusic({ levels: on ? { bass: 0.9, low: 0.9, mid: 0.9, high: 0.9 } : { bass: 0, low: 0, mid: 0, high: 0 } });
  const show = make({ energy: 1 }, 20);
  let t = 0;
  const hold = (seconds, on) => {
    const out = [];
    for (let end = t + seconds; t < end; t += 1 / FPS) out.push(rgbMean(show.render(t, loud(on)).rgb));
    return out;
  };
  hold(8, false);
  const up = hold(4, true);
  const down = hold(6, false);
  const timeTo = (series, from, to) => series.findIndex((v) => Math.abs(v - from) >= 0.632 * Math.abs(to - from)) / FPS;
  const rise = timeTo(up, up[0], up.at(-1));
  const fall = timeTo(down, down[0], down.at(-1));
  assert.ok(rise > 0.25 && rise < 0.7, `rise ${rise}`);
  assert.ok(fall > 0.8 && fall < 1.8, `fall ${fall}`);
});

test('energy changes how deep the swells are, not how fast', () => {
  const measure = (energy) => {
    const show = make({ energy }, 20);
    let t = 0;
    const phase = (seconds, on) => {
      const out = [];
      const levels = on ? { bass: 0.9, low: 0.9, mid: 0.9, high: 0.9 } : { bass: 0, low: 0, mid: 0, high: 0 };
      for (let end = t + seconds; t < end; t += 1 / FPS) out.push(rgbMean(show.render(t, fakeMusic({ levels })).rgb));
      return out;
    };
    phase(8, false);
    const up = phase(4, true);
    const depth = up.at(-1) - up[0];
    const half = up.findIndex((v) => v - up[0] >= depth / 2);
    return { depth, half };
  };
  const low = measure(0.1);
  const high = measure(1);
  assert.ok(high.depth > 2 * low.depth, `${low.depth} ${high.depth}`);
  assert.ok(Math.abs(high.half - low.half) <= 1, `${low.half} ${high.half}`);
});

test('vocals lift and warm the centre; without them mid level does it in a smaller amount', () => {
  const centreVsEdge = (vocals, mid = 0.4) => {
    const show = make({ theme: 'ocean' }, 41);
    const music = () => ({ ...fakeMusic({ levels: { bass: 0.4, low: 0.4, mid, high: 0.2 } }), ...(vocals === undefined ? {} : { vocals }) });
    const rgb = run(show, 12, { music, dropEvery: 0 }).at(-1).frame.rgb;
    const centre = rgb.subarray(20 * 3, 21 * 3);
    const edge = rgb.subarray(0, 3);
    return { lift: rgbMean(centre) / rgbMean(edge), red: centre[0] / Math.max(...centre) - edge[0] / Math.max(...edge) };
  };
  const none = centreVsEdge(0);
  const sung = centreVsEdge(1);
  const guessed = centreVsEdge(undefined, 0.8);
  assert.ok(sung.lift > none.lift * 1.05, `${none.lift} ${sung.lift}`);
  assert.ok(sung.red > none.red + 0.05, 'the centre is warmer');
  assert.ok(guessed.lift > none.lift && guessed.lift < sung.lift);
});

test('a build gathers light towards the centre', () => {
  const ratio = (build) => {
    const show = make({ theme: 'sunset' }, 41);
    const music = () => fakeMusic({ moment: build ? 'build' : 'groove', build, levels: { bass: 0.4, low: 0.4, mid: 0.4, high: 0.2 } });
    const rgb = run(show, 12, { music, dropEvery: 0 }).at(-1).frame.rgb;
    return rgbMean(rgb.subarray(18 * 3, 23 * 3)) / rgbMean(rgb.subarray(0, 5 * 3));
  };
  assert.ok(ratio(1) > ratio(0) * 1.15, `${ratio(0)} ${ratio(1)}`);
});

test('a drop is a bloom in colour: up over 0.6 s, settled by 2.6 s, with no white', () => {
  const show = make({ theme: 'neon' }, 30);
  const music = () => fakeMusic({ levels: { bass: 0.4, low: 0.4, mid: 0.4, high: 0.2 } });
  const frames = run(show, 4, { music, dropEvery: 0, pads: (s, t) => t === 6 && s.event({ type: 'drop' }) });
  const before = frames.at(-1).mean;
  const dropShow = make({ theme: 'neon' }, 30);
  const out = [];
  for (let f = 0; f <= 12 * FPS; f++) {
    const t = f / FPS;
    if (f === 6 * FPS) dropShow.event({ type: 'drop', strength: 1 });
    const frame = dropShow.render(t, music());
    out.push({ t, mean: rgbMean(frame.rgb), frame });
  }
  const rest = out[5 * FPS].mean;
  const peak = out.reduce((a, b) => (b.mean > a.mean ? b : a));
  assert.ok(before > 0);
  assert.ok(peak.t >= 6.45 && peak.t <= 6.9, `peak at ${peak.t}`);
  assert.ok(peak.mean > rest * 1.15, `${rest} -> ${peak.mean}`);
  assert.ok(Math.abs(out[11 * FPS].mean - rest) < 0.01, 'settled');
  assert.ok(out.every((o) => o.frame.strobe === 0 && !o.frame.strobing));
  assert.equal(out[6.3 * FPS].frame.effect, 'bloom');
  const rgb = peak.frame.rgb;
  assert.ok(Math.min(rgb[45], rgb[46], rgb[47]) < 0.6 * Math.max(rgb[45], rgb[46], rgb[47]), 'the bloom stays coloured, not white');
});

test('Burst is the bloom at full size, bigger than a drop', () => {
  const bloomPeak = (act) => {
    const show = make({ theme: 'ocean' }, 30);
    let top = 0;
    for (let f = 0; f <= 10 * FPS; f++) {
      const t = f / FPS;
      if (f === 6 * FPS) act(show);
      top = Math.max(top, rgbMean(show.render(t, fakeMusic()).rgb));
    }
    return top;
  };
  const drop = bloomPeak((s) => s.event({ type: 'drop', strength: 1 }));
  const burst = bloomPeak((s) => s.pad('burst'));
  const nothing = bloomPeak(() => {});
  assert.ok(burst > drop && drop > nothing, `${nothing} ${drop} ${burst}`);
});

test('the Strobe, Blackout and Drop now pads still work', () => {
  const show = make({ strobeMode: 'full' }, 30);
  const frames = [];
  for (let f = 0; f <= 4 * FPS; f++) {
    const t = f / FPS;
    show.pad('strobe', t >= 1 && t < 3);
    frames.push({ t, frame: show.render(t, fakeMusic()), mean: 0 });
    frames.at(-1).mean = rgbMean(frames.at(-1).frame.rgb);
  }
  const during = frames.filter((f) => f.t >= 1 && f.t < 3);
  assert.ok(during.some((f) => f.frame.effect === 'strobe' && f.frame.strobe > 0.5), 'white flashes');
  assert.ok(during.some((f) => f.mean < 0.1), 'and dark between');
  assert.ok(countFlashes(during, (f) => f.mean) >= 4, 'flashing');
  const times = flashTimes(during.map((f) => f.t), during.map((f) => f.mean));
  for (const at of times) assert.ok(times.filter((x) => x > at - 1 && x <= at).length <= 10, 'still limited to 10 a second');
  assert.ok(frames.at(-1).mean > 0.05, 'back to the glow');

  show.pad('blackout', true);
  assert.ok(show.render(5, fakeMusic()).rgb.every((v) => v === 0));
  show.pad('blackout', false);
  show.pad('drop', true);
  assert.equal(show.render(5.1, fakeMusic()).effect, 'bloom');
});

test('a held low level keeps colours alive in 8 bits, from brightness 0.35 up', () => {
  const quiet = () => fakeMusic({ levels: { bass: 0, low: 0, mid: 0, high: 0 } });
  for (const theme of THEMES) {
    for (const brightness of [0.35, 0.5, 0.75, 1]) {
      const show = make({ theme: theme.id, brightness, energy: 0.1 }, 30);
      const frames = run(show, 40, { music: quiet, dropEvery: 0 });
      let smallest = 255;
      let worstStep = 0;
      let last = null;
      for (const { frame } of frames.filter((f) => f.t > 2)) {
        const bytes = Array.from(frame.rgb, (v) => Math.round(v * 255));
        for (let i = 0; i < 30; i++) smallest = Math.min(smallest, Math.max(bytes[i * 3], bytes[i * 3 + 1], bytes[i * 3 + 2]));
        if (last) for (let i = 0; i < bytes.length; i++) worstStep = Math.max(worstStep, Math.abs(bytes[i] - last[i]));
        last = bytes;
      }
      assert.ok(smallest >= 12, `${theme.id} at ${brightness}: brightest channel of the dimmest LED is ${smallest}/255`);
      assert.ok(worstStep <= 2, `${theme.id} at ${brightness}: a channel jumped ${worstStep} steps in one frame`);
    }
  }
});

test('random pad pressing and drops at any rate keep every limit', () => {
  const random = seededRandom(7);
  const show = make({ strobeMode: 'soft' }, 40);
  const frames = [];
  for (let f = 0; f <= 60 * FPS; f++) {
    const t = f / FPS;
    if (random() < 0.05) show.pad(['strobe', 'blackout', 'burst', 'drop'][Math.floor(random() * 4)], random() < 0.6);
    if (random() < 0.03) show.event({ type: 'drop', strength: random() });
    const frame = show.render(t, songMusic(t));
    frames.push({ t, mean: rgbMean(frame.rgb), frame });
  }
  const flashes = flashTimes(frames.map((f) => f.t), frames.map((f) => f.mean));
  for (let i = 0; i < flashes.length; i++) assert.ok(flashes.filter((x) => x > flashes[i] - 1 && x <= flashes[i]).length <= 4);
});

test('part changes and drops never jump an LED by more than 15 degrees of hue in a frame, in any theme', () => {
  // Hue is read in linear light, which is how the LEDs mix. Greys have no hue, so only LEDs with some colour count.
  const hueOf = (r, g, b) => {
    const max = Math.max(r, g, b);
    const range = max - Math.min(r, g, b);
    const sextant = max === r ? (g - b) / range + 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
    return (sextant % 6) * 60;
  };
  const music = (t) => fakeMusic({ moment: t % 12 < 6 ? 'calm' : 'groove', levels: { bass: 0.4, low: 0.4, mid: 0.4, high: 0.2 } });
  for (const theme of THEMES) {
    const show = make({ theme: theme.id }, 30);
    let before = null;
    let worst = 0;
    for (let f = 0; f <= 70 * FPS; f++) {
      const t = f / FPS;
      if (t > 15 && Math.abs(t % 20) < 0.5 / FPS) show.event({ type: 'drop', strength: 0.9 });
      const { rgb } = show.render(t, music(t));
      const hues = Array.from({ length: 30 }, (_, i) => {
        const [r, g, b] = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]];
        const max = Math.max(r, g, b);
        return max ** (1 / 2.2) > 0.1 && (max - Math.min(r, g, b)) / max > 0.15 ? hueOf(r, g, b) : null;
      });
      hues.forEach((h, i) => {
        if (h === null || !before || before[i] === null) return;
        const d = Math.abs(h - before[i]);
        worst = Math.max(worst, Math.min(d, 360 - d));
      });
      before = hues;
    }
    assert.ok(worst < 15, `${theme.id}: hue jumped ${worst} degrees in one frame`);
  }
});
