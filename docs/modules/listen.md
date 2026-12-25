# listen

```js
const a = new Analyser(sampleRate);
a.sensitivity = 0.5;       // 0..1, higher finds more drops
a.expectDrop = false;      // true when song memory says a drop is due now
const events = a.push(Float32Array mono);   // any length
a.time                     // audio time
a.levels                   // { bass, low, mid, high, air } each 0..1, auto-levelled
a.moment                   // 'silence' | 'calm' | 'groove' | 'build' | 'drop'
a.build                    // 0..1 build-up progress
a.tempo.bpm, a.tempo.period, a.tempo.confidence, a.tempo.locked
a.tempo.beatAt(time)       // fractional beat number; whole numbers are on the beat, multiples of 4 start a bar
a.tempo.setManual(bpm, time)  // from tap tempo; holds for 60 s
// events: { type: 'kick'|'snare'|'hat'|'hit'|'drop'|'section', time, strength: 0..1 }
// events: { type: 'note', time, pitch: 0..1, strength: 0..1 }   plucked or struck melodic notes
a.noteDetection = true;    // false switches the note detector off
```

`section` marks the start of a new song part (verse, chorus, build, drop, breakdown): the last 4 s differ clearly in band levels from the 4 s before. `time` is when the part began; it is reported 4 to 5 s later, at most once every 8 s, and never on a steady groove. `strength` is how clear the change was. Unknown event types are ignored by both shows.

A bass return after a gap only counts as a drop once mid and high sounds follow within 0.3 s (about 0.2 s delay), so a lone deep hit before the drop is skipped. A part that gets far louder with no bass gap is a drop after 0.4 s. Slow songs near 88 BPM are no longer taken at 176 unless the bass pulses on every fast beat.

**Repetition, slow music and big moments.**
- A hit is a broadband onset well above the usual, or any drum hit that rises well above what the pattern did at the same place in the last 2 to 4 bars (a lone tom, crash or a fill's last hit, even when it is not loud overall). Strength is how far it stands out: under 0.4 small, 0.4 to 0.75 medium, over 0.75 big. At most one hit every 4 s (1.5 s for a hit 5 times above the pattern).
- An accent that comes back every 1, 2 or 4 bars at a similar size and loudness is part of the groove: after 3 occurrences it is no longer a hit until the pattern breaks (`repeat.js`). Such an accent is also never a drop.
- A drop needs contrast with the last 8 s: a build, a bass gap clearly longer than the usual ones (not gaps coming at a steady spacing), or much more energy. A louder part with no gap is only trusted after 10 s of the song. Spacing and size of drops: see "Drop size" below.
- Big moments in songs without EDM drops are drops too: a cut to silence (0.3 to 2.4 s after 6 s of sound) and back in on a bass hit; the first big bass note after 4 s or more of quiet (not after a build, not when it repeats); a sudden steady change of brightness and busyness at a similar level (a beat switch). Strength is by contrast.
- A mood holds for at least 2 bars (4 s with no tempo, at most 9 s) before it changes. Silence and drop come at once.
- The drop rules count bass only when it is at least a fifth of the loudest sound (`SOLID_BASS_SHARE`), so a quiet intro's rumble or a snare roll is not taken for the drop. Kicks, levels, moods and builds read the bass as before.
- A build-up (rising energy, brightness or density over 2 to 8 bars, with or without the bass leaving) is sensed after about 1 s of rising, then held and only ever rises until the drop, a cut, or until the energy has stayed under 60% of the build's peak for a whole bar. A short dip (a snare-roll gap, a filter sweep) does not end it. Rises that come back every bar in a repeating pattern are not builds.
- Tempo: range 60 to 190. A grooving song at 120 to 160 with busy hats whose bass pulse does not follow the fast beat is taken at half (68 rather than 136). A locked tempo ignores wobble under 1.5% and moves slowly; a jump to 3:2, 2:3, 4:3, 3:4 or an octave needs a fit 1.4 times better than the held tempo for 8 s (octaves 45 s) unless song memory knows the tempo. Real changes of tempo (not these ratios) are followed after about 2 s of clear evidence.
- **Drop size.** A `drop` event carries `size: 'big' | 'small'`; no `size` means big. A big drop follows a real build (4 bars or more), a bass gap, or a clear lift, is clearly louder or fuller than the last 8 s, is 8 bars after the last big drop (or sooner after a build of its own and at least as strong), and does not come in the first 10 s without a build. A small drop is a beat cut and return (1 beat or more of silence), an 808 or low-bass moment after a quiet part of 4 bars or more, or a beat switch without a big lift; its strength is at most 0.6, and a small drop is never within 4 s of another drop. `Mood drop` (and the build reset) follow big drops only.
- **Builds.** A build is not sensed in the first 10 s of sound. It is held while the rise goes on, and released after 16 bars or 30 s, when the rise (level, brightness or busyness) has stopped for 2 bars, or when the energy has stayed under 60% of the peak for a bar; the mood then goes back to groove, and no new build starts until the rise has gone away. After a long build a drop only needs to be a little above the build's level (surge ratio x0.55, 1.1 x the last 8 s), and a riser that stops while the kick carries on at the same level is itself the drop (about 0.3 s later).
- Loudness is judged against a slowly falling peak (half-life 25 s): under 1% of it, or under an absolute floor, counts as silence. The peak also falls through quiet input above that floor, so a very quiet part after a very loud one is heard again in time. True silence leaves it where it was.
- `a.feedFrame(loudness, amplitudes[5])` runs the decision half of one analysis step from stored band amplitudes (no audio), for replaying a recorded song.

`a.onFrame = (frame) => {}` is an optional hook called once per analysis step (about 94 a second) with raw, un-levelled measurements:
`{ time, loud, bass, low, mid, high, air, onset, kick }`. `loud` and the bands are linear RMS, `onset` is the combined onset value fed to the tempo tracker, `kick` is the bass flux. The object may be reused, so receivers copy what they keep.

`note` marks the onset of a plucked or struck melodic note (guitar, piano, sitar, harmonium, synth lead). `pitch` maps MIDI 40 (E2) to 0 and 96 (C7) to 1, linear in semitones; `time` is the onset within 30 ms (reported about 50 ms later). Only onsets are sent, never held notes: up to 3 per onset (chords: the clearest) and at most 12 a second, and the same semitone is not repeated within 0.12 s. Method (`notes.js`): a cheap gate on the existing 2048-point spectrum adds up how much spectral peaks rose above the previous frame's neighbouring bins (so vibrato and held notes do not count); on an onset, two 4096-point spectra just after and just before it are subtracted, and the peaks of the difference are matched to harmonic series, which drums do not have. Drums and a steady sung vowel rarely fire. A tuned drum with clean harmonics (tabla) fires, and a bend, a fast run or a strummed chord is only partly right (chords: roughly half the pitches). Cost: about 0.1 ms per frame on average, 1 to 1.5 ms on the frame that analyses an onset.

Also exports `makeTrack({ bpm, rate, sections })`, the generated test music: returns `{ samples, rate, dropTimes, duration }`.
`sections` is an array of `['groove'|'breakdown'|'build'|'drop'|'silence'|'drums', bars]`; `drums` is the groove without bass notes. Tests synthesise plucked, struck and sung tones in `modules/listen/tests/notes-synth.js`.
