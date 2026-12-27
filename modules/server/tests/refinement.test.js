import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SongRefiner } from '../refinement.js';
import { FakeMemory, FakeNowPlaying, makeLoop } from './fakes.js';

function makeRefine({ steps = 5, stepMs = 0, clock = { t: 0 }, fail = false } = {}) {
  const made = [];
  class SongRecorder {
    constructor() {
      this.frames = [];
      made.push(this);
    }
    add(frame, position) {
      if (fail === 'add') throw new Error('add broke');
      this.frames.push([frame, position]);
    }
  }
  return {
    made,
    SongRecorder,
    *refineSongInSteps(recorder, duration) {
      for (let i = 0; i < steps; i++) {
        clock.t += stepMs;
        if (fail === 'steps' && i === 2) throw new Error('refine broke');
        yield;
      }
      return { version: 1, duration, frames: recorder.frames.length };
    },
  };
}

const song = (key, duration = 200) => ({ key, duration });
const finishJobs = (refiner) => {
  for (let i = 0; i < 100 && refiner.refining; i++) refiner.runSlice();
};

test('the map is saved under the song that was recorded, even after a quick change', () => {
  const memory = new FakeMemory();
  const refiner = new SongRefiner({ refine: makeRefine(), memory });
  refiner.track(song('a'));
  for (let i = 0; i < 3; i++) refiner.add({}, i);
  refiner.track(song('b'));
  refiner.add({}, 0);
  assert.equal(refiner.refining, true);
  finishJobs(refiner);
  assert.equal(refiner.refining, false);
  assert.deepEqual(memory.maps, [{ key: 'a', map: { version: 1, duration: 200, frames: 3 } }]);
});

test('replaying or seeking the same song keeps the recorder', () => {
  const refine = makeRefine();
  const refiner = new SongRefiner({ refine, memory: new FakeMemory() });
  refiner.track(song('a'));
  refiner.add({}, 5);
  refiner.track(null);
  refiner.track(song('a'));
  refiner.add({}, 1);
  assert.equal(refine.made.length, 1);
  assert.equal(refiner.refining, false);
});

test('stopping near the end refines; stopping mid-song does not', () => {
  const memory = new FakeMemory();
  const refiner = new SongRefiner({ refine: makeRefine(), memory });
  refiner.track(song('a'));
  refiner.add({}, 50);
  refiner.track(null);
  assert.equal(refiner.refining, false);
  refiner.add({}, 197);
  refiner.track(null);
  assert.equal(refiner.refining, true);
  finishJobs(refiner);
  assert.equal(memory.maps[0].key, 'a');
});

test('frames without a position or song are ignored', () => {
  const refine = makeRefine();
  const refiner = new SongRefiner({ refine, memory: new FakeMemory() });
  refiner.add({}, 3);
  refiner.track(song('a'));
  refiner.add({}, null);
  assert.equal(refine.made.length, 0);
});

test('each slice stays within its time budget', () => {
  const clock = { t: 0 };
  const refiner = new SongRefiner({ refine: makeRefine({ steps: 50, stepMs: 1, clock }), memory: new FakeMemory(), now: () => clock.t, sliceMs: 3 });
  refiner.track(song('a'));
  refiner.add({}, 1);
  refiner.track(song('b'));
  const slices = [];
  while (refiner.refining) {
    const start = clock.t;
    refiner.runSlice();
    slices.push(clock.t - start);
  }
  assert.ok(slices.length > 10);
  assert.ok(Math.max(...slices) <= 4);
});

test('refine failures are contained', () => {
  for (const fail of ['steps', 'add']) {
    const memory = new FakeMemory();
    const refiner = new SongRefiner({ refine: makeRefine({ fail }), memory, log: () => {} });
    refiner.track(song('a'));
    refiner.add({}, 1);
    refiner.track(song('b'));
    finishJobs(refiner);
    assert.equal(refiner.refining, false);
    assert.equal(memory.maps.length, 0);
  }
  const memory = new FakeMemory();
  memory.saveMap = () => { throw new Error('disk full'); };
  const refiner = new SongRefiner({ refine: makeRefine(), memory, log: () => {} });
  refiner.track(song('a'));
  refiner.add({}, 1);
  refiner.track(song('b'));
  finishJobs(refiner);
  assert.equal(refiner.refining, false);
});

test('refineSong runs in one go when there is no step version', () => {
  const memory = new FakeMemory();
  const refine = { SongRecorder: makeRefine().SongRecorder, refineSong: (rec, duration) => ({ duration }) };
  const refiner = new SongRefiner({ refine, memory });
  refiner.track(song('a'));
  refiner.add({}, 1);
  refiner.track(null);
  refiner.add({}, 1);
  refiner.track(song('b'));
  finishJobs(refiner);
  assert.deepEqual(memory.maps, [{ key: 'a', map: { duration: 200 } }]);
});

test('in the loop: frames go to the recorder with song positions, the show has no gaps, state reports it', () => {
  const clock = { t: 0 };
  const refine = makeRefine({ steps: 400, stepMs: 1, clock });
  const memory = new FakeMemory();
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = song('a');
  const refiner = new SongRefiner({ refine, memory, now: () => clock.t });
  const ctx = makeLoop({ memory, nowPlaying, refiner, now: () => clock.t });
  clock.t = ctx.time.t;
  ctx.loop.now = () => clock.t;
  const frameTimes = [];
  ctx.loop.on('frame', () => frameTimes.push(clock.t));
  const feed = () => {
    clock.t += 10;
    ctx.audio.emit('samples', new Float32Array(480));
  };
  ctx.analyser().onFrame({ time: 0 });
  assert.equal(refine.made[0].frames[0][1], 10);
  nowPlaying.emit('change', song('b'));
  assert.equal(ctx.loop.state().refining, true);
  nowPlaying.current = song('b');
  for (let i = 0; i < 300; i++) feed();
  ctx.loop.stop();
  assert.equal(ctx.loop.state().refining, false);
  assert.equal(memory.maps[0].key, 'a');
  const gaps = frameTimes.slice(1).map((t, i) => t - frameTimes[i]);
  assert.ok(Math.max(...gaps) <= 35, `largest gap ${Math.max(...gaps)} ms`);
  assert.ok(frameTimes.length >= 110);
});

test('state reports mapped for a song with a map', () => {
  const memory = new FakeMemory();
  memory.entries.a = { drops: [], map: { version: 1 } };
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = song('a');
  const ctx = makeLoop({ memory, nowPlaying });
  const { song: s } = ctx.loop.state();
  assert.equal(s.mapped, true);
  assert.equal(s.known, true);
  ctx.loop.stop();
});

test('a failing recorder in the loop does not touch the show', () => {
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = song('a');
  const refiner = new SongRefiner({ refine: makeRefine({ fail: 'add' }), memory: new FakeMemory(), log: () => {} });
  const ctx = makeLoop({ memory: new FakeMemory(), nowPlaying, refiner });
  let frames = 0;
  ctx.loop.on('frame', () => frames++);
  for (let i = 0; i < 20; i++) {
    ctx.analyser().onFrame({});
    ctx.feed();
  }
  assert.ok(frames >= 7);
  ctx.loop.stop();
});

test('an advert in the middle of a song does not split its recording', () => {
  const memory = new FakeMemory();
  const refiner = new SongRefiner({ refine: makeRefine(), memory });
  refiner.track(song('a'));
  refiner.add({}, 1);
  refiner.track({ ...song('ad', 15), clip: true });
  refiner.track(song('a'));
  refiner.add({}, 2);
  refiner.track(song('b'));
  finishJobs(refiner);
  assert.deepEqual(memory.maps, [{ key: 'a', map: { version: 1, duration: 200, frames: 2 } }]);
});

test('a seek throws away the partial recording so positions stay consistent', () => {
  const memory = new FakeMemory();
  const refiner = new SongRefiner({ refine: makeRefine(), memory });
  refiner.track(song('a'));
  refiner.add({}, 1);
  refiner.add({}, 2);
  refiner.seeked();
  refiner.add({}, 50);
  refiner.track(song('b'));
  finishJobs(refiner);
  assert.deepEqual(memory.maps, [{ key: 'a', map: { version: 1, duration: 200, frames: 1 } }]);
});

test('a seek in the loop lets a remembered drop play again, logs it, and media commands reach the player', () => {
  const nowPlaying = new FakeNowPlaying();
  nowPlaying.current = song('a');
  const refiner = new SongRefiner({ refine: makeRefine(), memory: new FakeMemory() });
  let seeks = 0;
  let seeked = 0;
  refiner.seeked = () => seeked++;
  const ctx = makeLoop({ memory: new FakeMemory(), nowPlaying, refiner });
  ctx.loop.on('seek', () => seeks++);
  ctx.loop.hints.dropPlayed = true;
  nowPlaying.emit('seek', { position: 5, manual: true });
  assert.equal(ctx.loop.hints.dropPlayed, false);
  assert.deepEqual([seeks, seeked], [1, 1]);
  ctx.loop.media('back');
  ctx.loop.media('seek', 42);
  assert.deepEqual(nowPlaying.commands, [{ action: 'back', seconds: undefined }, { action: 'seek', seconds: 42 }]);
  ctx.loop.stop();
});

test('frames while the player is paused are not written into the map', () => {
  const refine = makeRefine();
  const refiner = new SongRefiner({ refine, memory: new FakeMemory() });
  refiner.track({ ...song('a'), playing: true });
  refiner.add({}, 10);
  refiner.track({ ...song('a'), playing: false });
  refiner.add({}, 11);
  refiner.add({}, 11);
  refiner.track({ ...song('a'), playing: true });
  refiner.add({}, 12);
  assert.deepEqual(refine.made[0].frames.map(([, at]) => at), [10, 12]);
});
