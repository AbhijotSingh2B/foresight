import assert from 'node:assert/strict';
import test from 'node:test';
import { THEMES } from '../index.js';
import { FPS, fakeMusic, flashTimes, quarterMean, rgbMean, seededRandom } from './helpers.js';
import { countFlashes, flow, make, run, songMusic, still } from './flow-helpers.js';

test('Flow is a registered shape with no strobe of its own', () => {
  assert.equal(flow.id, 'flow');
  assert.equal(flow.name, 'Flow');
  assert.equal(flow.patterns, true);
  const show = make();
  assert.equal(show.mayStrobe, false);
  assert.equal(show.zones, true);
});

test('silence stays dim but alive and colourful', () => {
  const silent = () => fakeMusic({ moment: 'silence', levels: { bass: 0, low: 0, mid: 0, high: 0, air: 0 } });
  const frames = run(still(), 30, { music: silent, dropEvery: 0 });
  const last = frames.at(-1).frame.rgb;
  assert.ok(rgbMean(last) > 0.015 && rgbMean(last) < 0.2);
  assert.ok(Math.max(...last) > 0.05);
});

test('an unlocked tempo, or no tempo at all, still moves the colours', () => {
  for (const music of [(t) => songMusic(t, { locked: false }), () => ({ levels: { bass: 0.5, mid: 0.5 } })]) {
    const show = still({ theme: 'neon' });
    const first = Array.from(show.render(0, music(0)).rgb);
    const later = run(show, 8, { music, dropEvery: 0 }).at(-1).frame.rgb;
    assert.ok(first.some((v, i) => Math.abs(v - later[i]) > 0.02));
  }
});

test('colours drift fully across over 8 bars and then come round again', () => {
  const steady = () => fakeMusic({ bpm: 120, moment: 'groove', levels: { bass: 0.4, low: 0.4, mid: 0.4, high: 0.2 } });
  const show = still({ theme: 'neon', brightness: 1 }, 30);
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
    const show = still({ theme: theme.id }, 60);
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
  const show = still({ theme: 'ocean' }, 40);
  const frames = run(show, 30, { music: () => fakeMusic(), dropEvery: 0 });
  const rgb = frames.at(-1).frame.rgb;
  const peaks = Array.from({ length: 40 }, (_, i) => Math.max(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]));
  assert.ok(Math.max(...peaks) / Math.min(...peaks) < 1.5, `${Math.max(...peaks)} / ${Math.min(...peaks)}`);
});

test('light follows loudness: about 0.4 s up and 1.2 s down', () => {
  const loud = (on) => fakeMusic({ levels: on ? { bass: 0.9, low: 0.9, mid: 0.9, high: 0.9 } : { bass: 0, low: 0, mid: 0, high: 0 } });
  const show = still({ energy: 1 }, 20);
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
  assert.ok(rise > 0.25 && rise < 0.9, `rise ${rise}`);
  assert.ok(fall > 0.5 && fall < 1.8, `fall ${fall}`);
});

test('energy changes how deep the swells are, not how fast', () => {
  const measure = (energy) => {
    const show = still({ energy }, 20);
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
  assert.ok(Math.abs(high.half - low.half) <= 6, `${low.half} ${high.half}`);
});

test('vocals lift and warm the centre; without them mid level does it in a smaller amount', () => {
  const centreVsEdge = (vocals, mid = 0.4) => {
    const show = still({ theme: 'ocean' }, 41);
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
    const show = still({ theme: 'sunset' }, 41);
    const music = () => fakeMusic({ moment: build ? 'build' : 'groove', build, levels: { bass: 0.4, low: 0.4, mid: 0.4, high: 0.2 } });
    const rgb = run(show, 12, { music, dropEvery: 0 }).at(-1).frame.rgb;
    return rgbMean(rgb.subarray(18 * 3, 23 * 3)) / rgbMean(rgb.subarray(0, 5 * 3));
  };
  assert.ok(ratio(1) > ratio(0) * 1.15, `${ratio(0)} ${ratio(1)}`);
});

test('a drop is a bloom in colour: up over 0.6 s, settled by 2.6 s, with no white', () => {
  const music = () => fakeMusic({ levels: { bass: 0.4, low: 0.4, mid: 0.4, high: 0.2 } });
  const play = (drop) => {
    const show = still({ theme: 'neon' }, 30);
    const out = [];
    for (let f = 0; f <= 12 * FPS; f++) {
      const t = f / FPS;
      if (drop && f === 6 * FPS) show.event({ type: 'drop', strength: 1 });
      const frame = show.render(t, music());
      out.push({ t, mean: rgbMean(frame.rgb), frame });
    }
    return out;
  };
  const plain = play(false);
  const out = play(true);
  // The wash breathes on its own, so the bloom is what the drop adds to the same moment without one.
  const added = out.map((o, i) => ({ ...o, extra: o.mean - plain[i].mean }));
  const rest = plain[5 * FPS].mean;
  const peak = added.reduce((a, b) => (b.extra > a.extra ? b : a));
  assert.ok(peak.t >= 6.45 && peak.t <= 6.9, `peak at ${peak.t}`);
  assert.ok(peak.mean > rest * 1.15, `${rest} -> ${peak.mean}`);
  assert.ok(Math.abs(added[11 * FPS].extra) < 0.005, 'settled');
  assert.ok(out.every((o) => o.frame.strobe === 0 && !o.frame.strobing));
  assert.equal(out[6.3 * FPS].frame.effect, 'bloom');
  const rgb = peak.frame.rgb;
  assert.ok(Math.min(rgb[45], rgb[46], rgb[47]) < 0.6 * Math.max(rgb[45], rgb[46], rgb[47]), 'the bloom stays coloured, not white');
});

test('Burst is the bloom at full size, bigger than a drop', () => {
  const bloomPeak = (act) => {
    const show = still({ theme: 'ocean' }, 30);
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
  const show = still({ strobeMode: 'full' }, 30);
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
