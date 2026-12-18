// Every tunable number for Auto's chooser lives here.
export const WEIGHTS = {
  genre: 3.5,          // points for a genre score of 1
  sound: 2,            // points for a sound score of 1
  artist: 0.4,         // an artist tag counts this much of a song tag
  artistAlone: 0.8,    // the same, when the song has no tags at all
  prominence: 0.2,     // a tag holding this share of its list's votes counts in full; smaller shares count less
  concertPrior: 0.5,   // Concert wins ties and unclear songs
  margin: 0.7,         // a newcomer must beat the current system by this much
  minGenre: 0.5,       // genre points needed before a reason may name the genre
  minSound: 0.35,      // sound score needed before a reason may name the sound
  tagCount: 3,         // a tag with n votes counts n / (n + tagCount)
  tagDefault: 3,       // votes assumed when a tag has no count

  firstAfter: 8,       // seconds of sound before the first choice
  firstUnlockedAfter: 16, // same, when the tempo never locked
  firstLatest: 24,     // apply even off the bar after this long
  partGap: 20,         // seconds between changes
  partHold: 2.5,       // a mood must last this long to count as a part
  partWindow: 8,       // a part change allows a switch for this long
  calmFor: 8,          // calm seconds before Flow
  dropBlock: 8,        // no change this close to a known drop
  buildBlock: 0.3,     // no change while the build-up is above this
  maxGap: 2,           // a longer silence between updates is a pause

  beats: 32,           // evidence memory in beats
  tauMin: 8,
  tauMax: 24,
  moodTau: 20,         // seconds, calm and groove shares
  buildTau: 60,        // seconds, build-ups and drops
  buildPoints: 0.2,   // concert sound per recent build-up
  dropPoints: 0.1,    // concert sound per recent drop
  regularNeeded: 6,    // kick gaps needed to judge regularity
  strongFrom: 0.35,    // average hit strength where drums start to count as strong
  strongSpan: 0.4,     // ...and reach full strength this far above
  clubTempo: [95, 120], // BPM where a club beat starts to fit, and fits fully (slow songs rarely are club)
  houseBpm: [112, 132], // a locked beat in this range, in a groove, may count as house
  looseFrom: 0.2,      // kick share on the beat where the loose house rule starts
  looseSpan: 0.4,      // ...and reaches full
  looseTrust: 0.9,     // how much a loose house beat counts against a strict steady kick
  busyGap: [0.33, 0.56], // kick gaps (s) that may count as house even when the tempo is wrong
  busyFrom: 0.6,       // kick rate per beat where many soft kicks start to count
  busyTrust: 1,        // how much busy soft kicks count as a steady club beat
  softClub: 1,       // a steady club-pace kick counts as this strong for Club even when soft
  unlockedTrust: 0.6,  // rhythm evidence counts this much until the tempo locks
};
