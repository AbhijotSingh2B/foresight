import assert from 'node:assert/strict';
import test from 'node:test';
import { Picker } from '../picker.js';
import { Sim, tags } from './helpers.js';

// Real MusicBrainz tags; the counts are made up. Sound is a made-up drum pattern, mood and tempo for each song.
const SONGS = {
  'Panjabi MC': { artist: tags(['bhangra', 6], ['electronic', 3], ['hip-hop', 2], ['hip hop', 1], ['punjabi', 2], ['indian', 1]), song: tags(['electronic', 2], ['downtempo', 1], ['ambient', 1], ['dance', 1], ['deep house', 1], ['bhangra', 3]), kit: 'dhol', bpm: 105, expect: 'drums' },
  'Jazzy B': { artist: tags(['bhangra', 5], ['punjabi', 3]), song: [], kit: 'dhol', bpm: 100, expect: 'drums' },
  'AP Dhillon': { artist: tags(['hip hop', 4], ['punjabi', 3], ['indian pop', 2]), song: [], kit: 'dhol', bpm: 95, expect: 'drums' },
  'Arijit Singh (slow, calm)': { artist: tags(['bollywood', 4], ['filmi', 3], ['indian pop', 3], ['gaana', 1]), song: tags(['soundtrack', 2], ['soul', 1], ['movie soundtrack', 2]), kit: 'ballad', bpm: 72, mood: 'calm', expect: 'flow' },
  'Swedish House Mafia': { artist: tags(['house', 8], ['electro house', 5], ['electronic', 4], ['progressive house', 6], ['dance', 3], ['electro', 2]), song: tags(['house', 3], ['electro', 2], ['progressive house', 2], ['party', 1]), kit: 'house', bpm: 128, builds: 40, expect: 'club' },
  Pendulum: { artist: tags(['drum and bass', 8], ['electronic', 5], ['electronic rock', 2], ['rock', 1]), song: tags(['electronic', 3], ['drum and bass', 4], ['jungle', 2], ['breakbeat', 1], ['rock', 1]), kit: 'dnb', bpm: 174, builds: 40, expect: 'club' },
  Adele: { artist: [], song: tags(['pop', 5], ['soul', 3], ['soul-jazz', 1], ['vocal', 1], ['happy', 1], ['sad', 2]), kit: 'ballad', bpm: 70, mood: 'calm', vocals: 0.8, expect: 'flow' },
  Nucleya: { artist: tags(['edm', 4], ['electronic', 3], ['dubstep', 2]), song: [], kit: 'dubstep', bpm: 140, builds: 40, expect: 'club' },
};

export function playSong(s, { genres = true } = {}) {
  const sim = new Sim(new Picker(), { bpm: s.bpm, kit: s.kit });
  if (genres) sim.picker.setGenres({ artist: s.artist, song: s.song });
  const opts = { bpm: s.bpm, vocals: s.vocals };
  if (s.mood === 'calm') return { sim, last: sim.run(45, { ...opts, moment: 'calm' }) };
  return { sim, last: s.builds ? sim.show(120, { ...opts, every: s.builds }) : sim.run(60, opts) };
}

for (const [name, s] of Object.entries(SONGS)) {
  test(`${name} goes to ${s.expect}`, () => {
    const { last, sim } = playSong(s);
    assert.equal(last.system, s.expect, last.reason);
    assert.ok(sim.log.filter((x) => x.changed).length <= 2);
    const t = last.scores;
    const rival = Object.entries(t).filter(([k]) => k !== s.expect).reduce((m, [, v]) => Math.max(m, v), 0);
    assert.ok(t[s.expect] > rival, `${name}: ${JSON.stringify(t)}`);
  });
}

test('Arijit Singh with an upbeat sound does not go to Flow', () => {
  const s = { ...SONGS['Arijit Singh (slow, calm)'], kit: 'pop', bpm: 105, mood: undefined };
  assert.notEqual(playSong(s).last.system, 'flow');
});

test('reasons say what was used', () => {
  assert.equal(playSong(SONGS['Jazzy B']).last.reason, 'bhangra and strong drums');
  assert.equal(playSong(SONGS['Swedish House Mafia']).last.reason, 'house and a steady club beat');
  assert.match(playSong(SONGS.Adele).last.reason, /calm sound/);
});

const BARE = {
  'a four-to-the-floor kick': { kit: 'house', bpm: 128, expect: 'club', reason: 'steady club beat' },
  'syncopated dense drums': { kit: 'dhol', bpm: 100, expect: 'drums', reason: 'strong drums' },
  'a slow calm song': { kit: 'ballad', bpm: 70, mood: 'calm', expect: 'flow', reason: 'calm sound' },
  'nothing but silence': { kit: 'none', bpm: 120, mood: 'silence', expect: 'concert', reason: 'not sure yet' },
};
for (const [name, s] of Object.entries(BARE)) {
  test(`no genres at all, ${name}: ${s.expect}`, () => {
    const sim = new Sim(new Picker(), { bpm: s.bpm, kit: s.kit });
    const last = sim.run(60, { moment: s.mood ?? 'groove' });
    assert.equal(last.system, s.expect);
    assert.equal(last.reason, s.reason);
  });
}

test('no genres, a drop-heavy show on a quiet kit stays on Concert', () => {
  const sim = new Sim(new Picker(), { bpm: 120, kit: 'rock' });
  assert.equal(sim.show(120, { every: 16 }).system, 'concert');
});

test('a doubled tempo reading still finds the four-to-the-floor kick', () => {
  const sim = new Sim(new Picker(), { bpm: 100, kit: 'house' });
  for (let i = 0; i < 1200; i++) {
    sim.t += 0.05;
    sim.events(60 / 100);
    sim.last = sim.picker.update({ time: sim.t, beat: (sim.t - sim.start) / 0.3, period: 0.3, moment: 'groove', locked: true });
  }
  assert.equal(sim.last.system, 'club');
});
