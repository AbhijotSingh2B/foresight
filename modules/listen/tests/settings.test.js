import { slow } from './slow.js';
import assert from 'node:assert/strict';
import { music, run, drops } from './helpers.js';

slow('results do not depend on chunk size', () => {
  const track = music({ bpm: 128, rate: 44100, sections: [['groove', 4], ['breakdown', 1], ['build', 1], ['drop', 1]] });
  const reference = run(track.samples, 44100, { chunk: 480 });
  assert.ok(drops(reference.events).length >= 1, 'the comparison needs real events in it');
  const odd = run(track.samples, 44100, { chunk: [1, 7, 333, 1021, 4999, 2, 480] });
  assert.deepEqual(odd.events, reference.events);
  assert.equal(odd.analyser.tempo.bpm, reference.analyser.tempo.bpm);
  assert.equal(odd.analyser.tempo.beatAt(40), reference.analyser.tempo.beatAt(40));
  assert.deepEqual(odd.analyser.levels, reference.analyser.levels);
  assert.equal(odd.analyser.time, reference.analyser.time);
});

slow('sensitivity and expectDrop change how easily drops are found', () => {
  const track = music({ bpm: 128, rate: 48000, sections: [['groove', 5], ['breakdown', 1], ['drop', 2]] });
  const count = (setup) => drops(run(track.samples, 48000, { setup }).events).length;
  assert.equal(count((a) => { a.sensitivity = 0; }), 0);
  assert.equal(count((a) => { a.sensitivity = 1; }), 1);
  assert.equal(count((a) => { a.expectDrop = true; }), 1);
});
