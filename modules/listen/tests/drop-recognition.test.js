import { slow } from './slow.js';
import assert from 'node:assert/strict';
import { Analyser } from '../index.js';
import { music } from './helpers.js';

// Drops with the analyser's time when each one was reported.
function dropsWithDelay(track, rate = 48000, setup) {
  const a = new Analyser(rate);
  setup?.(a);
  const found = [];
  for (let i = 0; i < track.samples.length; i += 480) {
    for (const e of a.push(track.samples.subarray(i, i + 480))) if (e.type === 'drop') found.push({ ...e, reported: a.time });
  }
  return found;
}

slow('a lone deep hit one or two beats before the drop is not the drop', () => {
  for (const [bpm, beats] of [[90, 1], [128, 2], [174, 1], [174, 2]]) {
    {
      const track = music({
        bpm,
        sections: [['groove', 3], ['breakdown', 2], ['impact', beats / 4], ['drop', 2]],
      });
      const found = dropsWithDelay(track);
      assert.equal(found.length, 1, `${bpm} bpm, impact ${beats} beats early: ${JSON.stringify(found.map((d) => d.time))}`);
      assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12, `${bpm}: drop at ${found[0].time} not ${track.dropTimes[0]}`);
    }
  }
});

slow('a deep hit right after a build is not the drop either', () => {
  const track = music({ bpm: 128, sections: [['groove', 3], ['breakdown', 2], ['build', 3], ['impact', 0.5], ['drop', 2]] });
  const found = dropsWithDelay(track);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.12);
});

slow('a real drop is reported within a third of a second', () => {
  for (const bpm of [90, 128, 174]) {
    const track = music({ bpm, sections: [['groove', 3], ['breakdown', 2], ['build', 3], ['drop', 2]] });
    const found = dropsWithDelay(track);
    assert.equal(found.length, 1);
    assert.ok(found[0].reported - track.dropTimes[0] < 0.33, `${bpm}: reported ${found[0].reported - track.dropTimes[0]} s late`);
  }
});

slow('a louder part that comes in with no bass gap before it is a drop', () => {
  for (const bpm of [128, 140, 174]) {
    const track = music({ bpm, sections: [['verse', 8], ['drop', 2]] });
    const found = dropsWithDelay(track);
    assert.equal(found.length, 1, `${bpm}`);
    assert.ok(Math.abs(found[0].time - track.dropTimes[0]) <= 0.3, `${bpm}: at ${found[0].time}`);
    assert.ok(found[0].reported - track.dropTimes[0] < 0.7, `${bpm}: ${found[0].reported - track.dropTimes[0]} s late`);
  }
});

slow('a fuller chorus that is only a little louder than the groove is not a drop', () => {
  for (const bpm of [128]) {
    const track = music({ bpm, sections: [['groove', 4], ['chorus', 4], ['groove', 4], ['chorus', 4]] });
    assert.equal(dropsWithDelay(track).length, 0, `${bpm}`);
  }
});
