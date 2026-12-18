import assert from 'node:assert/strict';
import test from 'node:test';
import { Picker } from '../picker.js';
import { Sim, tags } from './helpers.js';

const BHANGRA = { artist: tags(['bhangra', 8]), song: tags(['bhangra', 6]) };
const changes = (sim) => sim.log.filter((x) => x.changed);
const rel = (sim, t) => +(t - sim.start).toFixed(2);

test('starts on Concert with no claim', () => {
  const p = new Picker();
  const r = new Sim(p).run(0.1);
  assert.deepEqual([r.system, r.reason, r.changed], ['concert', 'not sure yet', false]);
});

test('no choice before 8 s of sound, and it lands on a bar', () => {
  const sim = new Sim(new Picker(), { bpm: 128, kit: 'house' });
  sim.run(30);
  const [first] = changes(sim);
  assert.equal(first.system, 'club');
  assert.ok(first.t - sim.start >= 8);
  assert.equal(first.kind, 'first');
  const before = sim.log[sim.log.indexOf(first) - 1];
  const bar = (x) => Math.floor((x.t - sim.start) / (60 / 128) / 4);
  assert.notEqual(bar(first), bar(before));
});

test('without a beat grid the choice waits for 16 s of sound', () => {
  const p = new Picker();
  let first = null;
  for (let t = 0; t < 40; t += 0.1) {
    if (t % 0.5 < 0.1) p.hear({ type: 'kick', time: t, strength: 0.8 });
    const r = p.update({ time: t, moment: 'groove', locked: false });
    if (r.kind === 'first' && !first) first = t;
  }
  assert.ok(first >= 16 && first < 17.1, String(first));
});

test('silence and a paused clock never change anything', () => {
  const sim = new Sim(new Picker(), { bpm: 128, kit: 'house' });
  sim.run(20);
  const before = sim.picker.update({ time: sim.t + 0.05, moment: 'groove', locked: true });
  const out = [];
  for (let i = 0; i < 20; i++) out.push(sim.picker.update({ time: sim.t + 0.05, moment: 'groove', locked: true }));
  assert.ok(out.every((r) => !r.changed && r.system === before.system));
  const quiet = sim.run(60, { moment: 'silence' });
  assert.equal(quiet.changed, false);
  assert.ok(sim.log.slice(-1200).every((x) => !x.changed));
});

test('silence does not count as heard sound', () => {
  const sim = new Sim(new Picker(), { bpm: 128, kit: 'house' });
  sim.run(60, { moment: 'silence' });
  assert.ok(sim.log.every((x) => !x.changed && x.system === 'concert'));
  sim.run(5);
  assert.ok(sim.log.every((x) => x.system === 'concert'));
});

test('newSong forgets everything', () => {
  const p = new Picker();
  const sim = new Sim(p, { bpm: 128, kit: 'house' });
  p.setGenres(BHANGRA);
  sim.run(40);
  assert.notEqual(sim.log.at(-1).system, 'concert');
  p.newSong();
  const r = sim.run(6, { moment: 'calm', kit: 'none' });
  assert.deepEqual([r.system, r.reason, r.changed], ['concert', 'not sure yet', false]);
  assert.ok(r.scores.drums < 0.2 && r.scores.club < 0.5);
  assert.equal(p.genres.best, null);
});

test('sections of a song map are part changes', () => {
  const sim = new Sim(new Picker(), { kit: 'none', bpm: 120 });
  sim.run(30);
  sim.picker.setGenres(BHANGRA);
  sim.run(10);
  assert.equal(sim.log.at(-1).system, 'concert');
  sim.picker.hear({ type: 'section', time: sim.t });
  sim.run(1);
  assert.equal(sim.log.at(-1).system, 'drums');
  assert.equal(changes(sim).at(-1).kind, 'part');
});

test('late genres wait for a part change, then count', () => {
  const sim = new Sim(new Picker(), { kit: 'none', bpm: 120 });
  sim.run(30);
  sim.picker.setGenres(BHANGRA);
  sim.run(30);
  assert.equal(sim.log.at(-1).system, 'concert');
  sim.run(4, { moment: 'build', build: 0.8 });
  sim.run(6);
  assert.equal(sim.log.at(-1).system, 'drums');
  assert.match(sim.log.at(-1).reason, /bhangra/);
});

test('genres that arrive before the first choice count in it', () => {
  const sim = new Sim(new Picker(), { kit: 'none', bpm: 120 });
  sim.run(4);
  sim.picker.setGenres(BHANGRA);
  sim.run(10);
  assert.equal(changes(sim)[0].system, 'drums');
  assert.equal(changes(sim)[0].reason, 'bhangra');
});

// Concert chosen by default, bhangra genres known, then one part change with a condition held for a while.
function blockedScenario(hold) {
  const sim = new Sim(new Picker(), { kit: 'none', bpm: 120 });
  sim.run(30);
  sim.picker.setGenres(BHANGRA);
  sim.run(10);
  sim.run(4, { moment: 'build', build: 0.8 });
  sim.run(5, hold);
  const during = sim.log.at(-1).system;
  sim.run(3);
  return { during, after: sim.log.at(-1).system, sim };
}

test('no change while strobing, then it goes ahead', () => {
  const { during, after } = blockedScenario({ strobing: true });
  assert.equal(during, 'concert');
  assert.equal(after, 'drums');
});

test('no change while a build-up is rising', () => {
  const { during, after } = blockedScenario({ build: 0.5 });
  assert.equal(during, 'concert');
  assert.equal(after, 'drums');
});

test('no change within 8 s of a known drop', () => {
  const { during, after } = blockedScenario({ dropIn: 6 });
  assert.equal(during, 'concert');
  assert.equal(after, 'drums');
});

test('changes keep 20 s apart', () => {
  const sim = new Sim(new Picker(), { kit: 'none', bpm: 120 });
  sim.run(2);
  sim.picker.setGenres({ artist: tags(['bhangra', 8]) });
  sim.run(10);
  assert.equal(changes(sim)[0].system, 'drums');
  const first = changes(sim)[0].t;
  sim.picker.setGenres({ song: tags(['ambient', 20], ['ballad', 20]), artist: tags(['classical', 20]) });
  for (let i = 0; i < 4; i++) { sim.run(3, { moment: 'build', build: 0.8 }); sim.run(4); }
  const second = changes(sim)[1];
  assert.equal(second.system, 'flow');
  assert.ok(second.t - first >= 20);
});

test('close scores stay put', () => {
  const sim = new Sim(new Picker(), { bpm: 128, kit: 'house' });
  sim.run(20);
  assert.equal(sim.log.at(-1).system, 'club');
  sim.picker.setGenres({ artist: tags(['hip hop', 1]) });
  for (let i = 0; i < 6; i++) { sim.run(3, { moment: 'build', build: 0.8 }); sim.run(6); }
  assert.equal(changes(sim).length, 1);
});

test('calm for 8 s goes to Flow, and groove brings the main system back at once', () => {
  const sim = new Sim(new Picker(), { bpm: 128, kit: 'house' });
  sim.run(40);
  assert.equal(sim.log.at(-1).system, 'club');
  sim.run(7.5, { moment: 'calm' });
  assert.equal(sim.log.at(-1).system, 'club');
  sim.run(2, { moment: 'calm' });
  assert.equal(sim.log.at(-1).system, 'flow');
  assert.equal(sim.log.at(-1).reason, 'calm part');
  const back = sim.run(0.05, { moment: 'groove' });
  assert.deepEqual([back.system, back.changed, back.kind], ['club', true, 'return']);
});

test('the return from calm is allowed inside the 20 s gap, and so is a drop or build', () => {
  for (const moment of ['groove', 'build', 'drop']) {
    const sim = new Sim(new Picker(), { bpm: 128, kit: 'house' });
    sim.run(40);
    sim.run(10, { moment: 'calm' });
    const flowAt = changes(sim).at(-1).t;
    const r = sim.run(0.05, { moment });
    assert.equal(r.system, 'club');
    assert.ok(r.t === undefined && sim.t - flowAt < 20);
  }
});

test('calm in a song already on Flow changes nothing', () => {
  const sim = new Sim(new Picker(), { bpm: 70, kit: 'ballad' });
  sim.run(60, { moment: 'calm' });
  assert.deepEqual(changes(sim).map((x) => x.system), ['flow']);
});

test('a slow acoustic song by a house artist goes to Flow', () => {
  const sim = new Sim(new Picker(), { bpm: 68, kit: 'ballad' });
  sim.picker.setGenres({ artist: tags(['house', 6], ['progressive house', 4], ['electronic', 5]), song: tags(['acoustic', 1]) });
  const r = sim.run(40, { moment: 'calm', vocals: 0.8 });
  assert.equal(r.system, 'flow');
});

test('a house artist keeps a house song on Club', () => {
  const sim = new Sim(new Picker(), { bpm: 126, kit: 'house' });
  sim.picker.setGenres({ artist: tags(['house', 6], ['electronic', 5]) });
  assert.equal(sim.run(30).system, 'club');
});

test('missing signals and no drum events are fine', () => {
  const p = new Picker();
  for (let t = 0; t < 40; t += 0.1) {
    const r = p.update({ time: t });
    assert.equal(r.system, 'concert');
  }
  const r = new Sim(new Picker()).run(40, { hits: false });
  assert.ok(['concert', 'legacy', 'flow', 'club', 'drums'].includes(r.system));
  assert.doesNotThrow(() => {
    const q = new Picker();
    q.hear(null); q.hear({}); q.hear({ type: 'kick' }); q.hear({ type: 'mystery', time: 'x' });
    q.update(); q.update({ time: NaN }); q.update({ time: 1, moment: 'weird', levels: null });
  });
});

test('a reason never names a genre that was not given', () => {
  const sim = new Sim(new Picker(), { bpm: 128, kit: 'house' });
  const r = sim.run(40);
  assert.equal(r.reason, 'steady club beat');
});

test('a reason uses only evidence that counted', () => {
  const sim = new Sim(new Picker(), { kit: 'none' });
  sim.picker.setGenres({ song: tags(['ambient', 10]) });
  const r = sim.run(20, { moment: 'groove' });
  assert.equal(r.system, 'flow');
  assert.equal(r.reason, 'ambient');
});

test('ten minutes of random moods never swap faster than the rules allow', () => {
  const sim = new Sim(new Picker(), { bpm: 124, kit: 'house' });
  sim.picker.setGenres({ artist: tags(['house', 4], ['hip hop', 4], ['ambient', 3]) });
  const moods = ['calm', 'groove', 'build', 'drop', 'silence'];
  const kits = ['house', 'dhol', 'rock', 'ballad', 'dnb'];
  while (sim.t - sim.start < 600) {
    const r = sim.random;
    const moment = moods[Math.floor(sim.random() * moods.length)];
    sim.run(2 + sim.random() * 20, {
      moment, kit: kits[Math.floor(sim.random() * kits.length)], strobing: sim.random() < 0.15,
      dropIn: sim.random() < 0.2 ? sim.random() * 12 : null, build: moment === 'build' ? sim.random() : sim.random() * 0.4,
    });
    void r;
  }
  const list = changes(sim);
  assert.ok(list.length >= 1 && list.length < 30, String(list.length));
  assert.ok(list[0].t - sim.start >= 8);
  list.forEach((c, i) => {
    assert.ok(['concert', 'legacy', 'drums', 'club', 'flow'].includes(c.system));
    if (i > 0) {
      const gap = c.t - list[i - 1].t;
      if (c.kind === 'return') assert.equal(list[i - 1].system, 'flow');
      else assert.ok(gap >= 20 - 1e-6, `${c.kind} after ${gap}`);
    }
    if (c.kind !== 'return') {
      assert.equal(c.strobing, false);
      if (c.kind !== 'first') {
        assert.notEqual(c.moment, 'build');
        assert.ok(c.build <= 0.3);
        assert.ok(c.dropIn === null || c.dropIn > 8 || c.dropIn < -1);
      }
    }
  });
  assert.ok(sim.log.every((x) => x.changed === false || x.kind));
});

test('explain() gives one line of feature numbers and every system score', () => {
  const sim = new Sim(new Picker(), { bpm: 123, kit: 'house', soft: true });
  sim.run(20);
  const line = sim.picker.explain();
  for (const word of ['steady', 'gap', 'fit', 'kr', 'strong', 'groove', 'calm', 'softGroove', 'lock', 'concert', 'legacy', 'drums', 'club', 'flow']) assert.ok(line.includes(`${word} `), word);
  assert.doesNotMatch(line, /\d\.\d{3}/);
});
