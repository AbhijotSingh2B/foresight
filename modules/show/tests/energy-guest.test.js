// Flow borrows a louder system for the energetic stretches and hands back when they pass.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FLASH_LIMITS, Show } from '../index.js';
import { FPS, fakeMusic } from './helpers.js';
import { Observer } from './fake-systems.js';

const QUIET = { bass: 0.2, low: 0.2, mid: 0.2, high: 0.1, air: 0.1 };
const LOUD = { bass: 0.9, low: 0.8, mid: 0.7, high: 0.6, air: 0.4 };
const calm = fakeMusic({ moment: 'calm', levels: QUIET });
const loud = fakeMusic({ moment: 'groove', levels: LOUD });

function session(system = 'flow') {
  const show = new Show({ count: 32, settings: { system, brightness: 1, strobeMode: 'full' } });
  let t = 0;
  const run = (seconds, music, each) => {
    for (let i = 0; i < seconds * FPS; i++) {
      t += 1 / FPS;
      each?.(t);
      const frame = show.render(t, music);
      run.seen?.(t, frame);
    }
  };
  run(2, calm);
  return { show, run };
}

test('a drop in Flow borrows Concert, and Flow stays the chosen system', () => {
  const { show, run } = session();
  show.event({ type: 'drop', strength: 1, size: 'big' });
  assert.equal(show.playing, 'concert');
  assert.equal(show.settings.system, 'flow');
  run(3, loud);
  assert.equal(show.playing, 'concert');
});

test('a drop on its way is borrowed for before it lands', () => {
  const { show, run } = session();
  show.dropDueIn(12);
  run(1, calm);
  assert.equal(show.playing, 'flow');
  show.dropDueIn(3);
  run(1, calm);
  assert.equal(show.playing, 'concert');
});

test('a new part that comes in loud borrows Club; a quiet one does not', () => {
  const quiet = session();
  quiet.show.event({ type: 'section', strength: 0.8 });
  quiet.run(1, calm);
  assert.equal(quiet.show.playing, 'flow');

  const { show, run } = session();
  run(2, loud);
  show.event({ type: 'section', strength: 0.8 });
  run(1, loud);
  assert.equal(show.playing, 'club');
});

test('a small drop stays in Flow', () => {
  const { show } = session();
  show.event({ type: 'drop', strength: 0.3, size: 'small' });
  assert.equal(show.playing, 'flow');
});

test('it hands back when the music calms, but not within the first 8 seconds', () => {
  const { show, run } = session();
  show.event({ type: 'drop', strength: 1, size: 'big' });
  run(6, calm);
  assert.equal(show.playing, 'concert');
  run(4, calm);
  assert.equal(show.playing, 'flow');
});

test('a song that stays loud still gets Flow back after half a minute', () => {
  const { show, run } = session();
  show.event({ type: 'drop', strength: 1, size: 'big' });
  run(25, loud);
  assert.equal(show.playing, 'concert');
  run(9, loud);
  assert.equal(show.playing, 'flow');
});

test('silence hands back at once, and choosing another system ends the borrowing', () => {
  const silent = session();
  silent.show.event({ type: 'drop', strength: 1, size: 'big' });
  silent.run(1, fakeMusic({ moment: 'silence', levels: QUIET }));
  assert.equal(silent.show.playing, 'flow');

  const { show, run } = session();
  show.event({ type: 'drop', strength: 1, size: 'big' });
  show.update({ system: 'drums' });
  run(1, loud);
  assert.equal(show.playing, 'drums');
});

test('only Flow borrows', () => {
  const { show, run } = session('drums');
  show.event({ type: 'drop', strength: 1, size: 'big' });
  run(1, loud);
  assert.equal(show.playing, 'drums');
});

test('borrowing over and over stays inside the flash limit', () => {
  const { show, run } = session();
  const seen = new Observer();
  run.seen = (t, frame) => seen.add(t, frame.rgb);
  for (let i = 0; i < 6; i++) {
    show.event({ type: 'drop', strength: 1, size: 'big' });
    run(3, loud);
    show.update({ system: 'drums' });
    show.update({ system: 'flow' });
    run(1, calm);
  }
  for (const worst of seen.worst(FLASH_LIMITS.full)) assert.ok(worst <= FLASH_LIMITS.full, `${worst} flashes`);
});
