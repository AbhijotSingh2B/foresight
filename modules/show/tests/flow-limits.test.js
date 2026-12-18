import assert from 'node:assert/strict';
import { slow } from './slow.js';
import { FlashLimiter, THEMES } from '../index.js';
import { FPS, fakeMusic, flashTimes, quarterMean, rgbMean, seededRandom } from './helpers.js';
import { countFlashes, flow, make, run, songMusic } from './flow-helpers.js';

slow('no flash is counted in 2 minutes of music with drops, on the whole strip and on each quarter', () => {
  for (const energy of [0.6, 1]) {
    for (const theme of THEMES) {
      const frames = run(make({ theme: theme.id, energy }), 120);
      assert.equal(countFlashes(frames, (f) => f.mean), 0, `${theme.id} whole strip, energy ${energy}`);
      for (let z = 0; z < 4; z++) {
        assert.equal(countFlashes(frames, (f) => quarterMean(f.frame.rgb, z)), 0, `${theme.id} quarter ${z}, energy ${energy}`);
      }
      assert.ok(frames.every((f) => f.frame.strobe === 0 && !f.frame.strobing));
    }
  }
});

slow('mean light never changes by more than 0.06 a frame without a pad', () => {
  for (const theme of THEMES) {
    const frames = run(make({ theme: theme.id, energy: 1 }), 60, { dropEvery: 12 });
    let worst = 0;
    for (let i = 1; i < frames.length; i++) worst = Math.max(worst, Math.abs(frames[i].mean - frames[i - 1].mean));
    assert.ok(worst < 0.06, `${theme.id} ${worst}`);
  }
});

slow('the whole strip is never dark, and the limiter has nothing to do in normal playing', () => {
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
  assert.ok(Math.min(...frames.map((f) => f.mean)) > 0.02);
});

slow('random pad pressing and drops at any rate keep every limit', () => {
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
