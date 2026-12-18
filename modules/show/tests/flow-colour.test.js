import assert from 'node:assert/strict';
import { slow } from './slow.js';
import { FlashLimiter, THEMES } from '../index.js';
import { FPS, fakeMusic, flashTimes, quarterMean, rgbMean, seededRandom } from './helpers.js';
import { countFlashes, flow, make, run, songMusic } from './flow-helpers.js';

slow('a held low level keeps colours alive in 8 bits, from brightness 0.35 up', () => {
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

slow('part changes and drops never jump an LED by more than 15 degrees of hue in a frame, in any theme', () => {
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
