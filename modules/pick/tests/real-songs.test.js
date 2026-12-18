import assert from 'node:assert/strict';
import test from 'node:test';
import { Picker } from '../picker.js';
import { Sim, tags } from './helpers.js';

// Real MusicBrainz tags where noted (The Weeknd, After Hours); the other tags and all counts are plausible stand-ins.
// Sound is a constructed profile: kit, BPM, moment, soft or hard hits, vocals and energy.
export const SONGS = {
  'Weeknd: The Party & The After Party, first half': {
    song: tags(['electronic', 5], ['jazz', 2], ['r&b', 2], ['soul', 2], ['alternative r&b', 1], ['ambient', 1], ['indie', 1], ['nusoul', 1], ['pop', 1], ['rhythm and blues', 1]),
    artist: tags(['r&b', 15], ['alternative r&b', 8], ['contemporary r&b', 8], ['dance-pop', 7], ['synth-pop', 6], ['pop', 4], ['2010s', 3], ['2020s', 3], ['hip hop', 2], ['dance', 1]),
    kit: 'softgroove', bpm: 102, soft: true, vocals: 0.6, energy: 0.3,
    expect: ['flow'], why: 'slow moody R&B with soft drums',
  },
  'Weeknd: The Party & The After Party, calm intro': {
    song: tags(['electronic', 5], ['jazz', 2], ['r&b', 2], ['soul', 2], ['alternative r&b', 1], ['ambient', 1], ['indie', 1], ['nusoul', 1], ['pop', 1], ['rhythm and blues', 1]),
    artist: tags(['r&b', 15], ['alternative r&b', 8], ['contemporary r&b', 8], ['dance-pop', 7], ['synth-pop', 6], ['pop', 4], ['2010s', 3], ['2020s', 3], ['hip hop', 2], ['dance', 1]),
    kit: 'ballad', bpm: 102, soft: true, mood: 'calm', vocals: 0.7, energy: 0.2,
    expect: ['flow'], why: 'calm R&B',
  },
  'Weeknd: The Party & The After Party, louder second half': {
    song: tags(['electronic', 5], ['jazz', 2], ['r&b', 2], ['soul', 2], ['alternative r&b', 1], ['ambient', 1], ['indie', 1], ['nusoul', 1], ['pop', 1], ['rhythm and blues', 1]),
    artist: tags(['r&b', 15], ['alternative r&b', 8], ['contemporary r&b', 8], ['dance-pop', 7], ['synth-pop', 6], ['pop', 4], ['2010s', 3], ['2020s', 3], ['hip hop', 2], ['dance', 1]),
    kit: 'softgroove', bpm: 102, builds: 40, vocals: 0.6, energy: 0.6,
    expect: ['flow', 'concert'], why: 'R&B, never Drums or Club, even when louder',
  },
  'Weeknd: After Hours': {
    song: tags(['contemporary r&b', 2], ['jazz', 1], ['aggressive', 1], ['alternative r&b', 1], ['ambient', 1], ['electronic', 1], ['rhythm and blues', 1], ['soul', 1], ['synth-pop', 1]),
    artist: tags(['r&b', 15], ['alternative r&b', 8], ['contemporary r&b', 8], ['dance-pop', 7], ['synth-pop', 6], ['pop', 4], ['hip hop', 2], ['dance', 1]),
    kit: 'softgroove', bpm: 108, soft: true, vocals: 0.6, energy: 0.35,
    expect: ['flow'], why: 'R&B song tags with a soft groove',
  },
  'Himmat Sandhu: Pakhiaan, slow Punjabi romantic song at 89 BPM': {
    song: [], artist: tags(['punjabi', 5], ['indian pop', 2], ['pop', 2]),
    kit: 'softgroove', bpm: 89, soft: true, vocals: 0.7, energy: 0.3,
    expect: ['flow'], why: 'language tags count for nothing, a soft slow groove is Flow',
  },
  'Arjan Dhillon: High, punchy Punjabi with a dhol beat': {
    song: [], artist: tags(['punjabi', 4], ['hip hop', 3], ['indian pop', 2]),
    kit: 'dhol', bpm: 95, vocals: 0.5, expect: ['drums'], why: 'strong syncopated drums and a hip hop artist',
  },
  'Garry Sandhu: Punjabi pop at a medium groove': {
    song: [], artist: tags(['punjabi', 4], ['pop', 3], ['hip hop', 1]),
    kit: 'pop', bpm: 105, vocals: 0.5, expect: ['legacy'], why: 'pop groove; a single minor hip hop tag must not decide',
  },
  'Diljit Dosanjh: Vibe, bhangra with dhol': {
    song: tags(['bhangra', 2], ['pop', 1]), artist: tags(['bhangra', 6], ['punjabi', 5], ['pop', 3]),
    kit: 'dhol', bpm: 100, expect: ['drums'], why: 'bhangra tags and dhol',
  },
  'Bhangra with dhol': {
    song: tags(['bhangra', 4]), artist: tags(['bhangra', 8], ['punjabi', 3]),
    kit: 'dhol', bpm: 98, expect: ['drums'], why: 'bhangra with strong drums',
  },
  'EDM festival track': {
    song: tags(['edm', 3], ['house', 2], ['electronic', 2]), artist: tags(['house', 8], ['edm', 5], ['dance', 3]),
    kit: 'house', bpm: 128, builds: 40, expect: ['club'], why: 'house with a four-to-the-floor kick',
  },
  'Trap': {
    song: tags(['trap', 3], ['hip hop', 2]), artist: tags(['hip hop', 8], ['trap', 6], ['rap', 4]),
    kit: 'dhol', bpm: 140, expect: ['drums'], why: 'trap with hard drums',
  },
  'Rock ballad': {
    song: tags(['rock', 3], ['ballad', 2]), artist: tags(['rock', 8], ['hard rock', 4]),
    kit: 'ballad', bpm: 70, mood: 'calm', vocals: 0.8, expect: ['flow'], why: 'ballad tag and calm sound beat the rock artist',
  },
  'Drake: Trust Issues, slow hip hop must stay on Drums (owner liked it)': {
    song: tags(['hip hop', 3], ['rap', 2], ['r&b', 1]), artist: tags(['hip hop', 12], ['rap', 10], ['r&b', 6], ['pop rap', 3]),
    kit: 'slowtrap', bpm: 72, vocals: 0.5, energy: 0.5, expect: ['drums'], why: 'hip hop and strong drums outweigh a small R&B tag',
  },
  'Adam Port: Be The One, soft steady house at 123 BPM, no tags (genre lookup failed)': {
    song: [], artist: [],
    kit: 'house', bpm: 123, soft: true, expect: ['club'], why: 'a steady kick at a club pace is house even when the kicks are soft',
  },
  '&ME: Thandaza, percussive afro house at 123 BPM, no tags (genre lookup failed)': {
    song: [], artist: [],
    kit: 'afro', bpm: 123, soft: true, miss: 0.3, jitter: 0.04, lockAfter: 20, vocals: 0.2, energy: 0.4, expect: ['club'], why: 'soft kick, busy shakers and loose percussion, still a steady club beat',
  },
  'Rampa: Crazy For It, deep afro house at 121 BPM, tempo locked in 2 s, no tags': {
    song: [], artist: [],
    kit: 'afro', bpm: 121, soft: true, miss: 0.3, jitter: 0.04, lockAfter: 2, vocals: 0.2, energy: 0.4, expect: ['club'], why: 'soft busy house, picked early, is Club and not Flow',
  },
  'ANOTR: Talk To You (Sistek Remix), house with the tempo read wrong (kick gap 0.34 s), no tags': {
    song: [], artist: [],
    kit: 'afro', bpm: 176, soft: true, lockAfter: 2, miss: 0.1, expect: ['club'], why: 'many soft kicks in a groove are Club, not Flow, even when the tempo is wrong',
  },
  'Bollywood dance number': {
    song: tags(['bollywood', 3], ['filmi', 2]), artist: tags(['bollywood', 6], ['filmi', 4], ['indian pop', 3]),
    kit: 'pop', bpm: 118, vocals: 0.5, expect: ['legacy', 'drums', 'concert'], why: 'film music goes by sound: an upbeat groove, not Flow or Club',
  },
};

export function play(s) {
  const sim = new Sim(new Picker(), { bpm: s.bpm, kit: s.kit, soft: s.soft, lockAfter: s.lockAfter });
  if (s.miss || s.jitter) {
    // The kick detector misses some kicks and places others a little early or late.
    const hear = sim.picker.hear.bind(sim.picker);
    sim.picker.hear = (e) => {
      if (e.type !== 'kick') return hear(e);
      if (sim.random() < (s.miss ?? 0)) return undefined;
      return hear({ ...e, time: e.time + (sim.random() - 0.5) * 2 * (s.jitter ?? 0) });
    };
  }
  sim.picker.setGenres({ artist: s.artist, song: s.song });
  const opts = { bpm: s.bpm, vocals: s.vocals, energy: s.energy };
  let last;
  if (s.mood === 'calm') last = sim.run(45, { ...opts, moment: 'calm' });
  else last = s.builds ? sim.show(120, { ...opts, every: s.builds }) : sim.run(60, opts);
  return { sim, last };
}

for (const [name, s] of Object.entries(SONGS)) {
  test(`${name}: ${s.expect.join(' or ')} (${s.why})`, () => {
    const { sim, last } = play(s);
    assert.ok(s.expect.includes(last.system), `${last.system}: ${last.reason}`);
    const firstHalf = sim.log.filter((x) => x.changed && x.t - sim.start < 60).map((x) => x.system);
    assert.ok(firstHalf.length <= 2, firstHalf.join(','));
  });
}

test('the Weeknd never visits Legacy or Drums before settling', () => {
  const { sim } = play(SONGS['Weeknd: The Party & The After Party, first half']);
  const seen = new Set(sim.log.map((x) => x.system));
  assert.ok(!seen.has('legacy') && !seen.has('drums') && !seen.has('club'), [...seen].join(','));
});

test('reason lines are short and name the deciding evidence', () => {
  const r = play(SONGS['Weeknd: The Party & The After Party, first half']).last.reason;
  assert.match(r, /^R&B and a soft groove$/);
  for (const s of Object.values(SONGS)) assert.ok(play(s).last.reason.length <= 40, play(s).last.reason);
});

test('one minor artist tag does not decide', () => {
  const s = { ...SONGS['Garry Sandhu: Punjabi pop at a medium groove'], artist: tags(['pop', 50], ['hip hop', 2]), kit: 'pop' };
  assert.notEqual(play(s).last.system, 'drums');
});

test('house with soft kicks is already Club at the first pick, about 10 s in', () => {
  for (const name of Object.keys(SONGS).filter((n) => /Thandaza|Crazy For It|Be The One|Talk To You/.test(n))) {
    const { sim } = play(SONGS[name]);
    const first = sim.log.find((x) => x.kind === 'first');
    assert.ok(first && first.t - sim.start < 25, name);
    assert.equal(first.system, 'club', `${name}: ${first.system} ${first.reason}`);
  }
});
