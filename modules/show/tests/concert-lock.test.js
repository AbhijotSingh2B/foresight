import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { ConcertShow } from '../index.js';
import { FPS, seededRandom } from './helpers.js';

const SETTINGS = { theme: 'sunset', brightness: 0.6, energy: 0.8, strobeMode: 'full', strobePower: 1, autoStrobe: true, effect: 'auto' };
const SEGMENT = 60;
const BPMS = [90, 120, 128, 174];
const MOODS = ['silence', 'calm', 'groove', 'build', 'drop'];
const THEME_IDS = ['neon', 'ocean', 'fire', 'candy', 'sunset'];
const PATTERNS = ['auto', 'beat', 'gallop', 'fast', 'custom', 'offbeat', 'rise', 'double'];

// Listening data for time t. `locked` false makes the tempo unsure; `offset` moves the beat grid.
function music(t, { bpm, mood, build, locked, offset, bass }) {
  const period = 60 / bpm;
  return {
    levels: { bass, low: 0.5, mid: 0.4, high: 0.3, air: 0.2 },
    moment: mood,
    build,
    tempo: { bpm, period, confidence: 1, locked, beatAt: (time) => (time - offset) / period },
  };
}

// Known drops, as [seconds into the segment, biggest, strength]. biggest may be true, false or undefined.
const KNOWN = [[12, true, 0.8], [22, false, 1], [30, undefined, 1], [41, undefined, 0.5]];
// Drops heard with no warning. The first of each pair is strong enough to strobe on its own.
const FIRST_PLAY = [[40, 1], [47, 0.6], [53.5, 0.95], [55, 1]];

// About four minutes of every kind of input, reduced to one fingerprint of the 8-bit colours.
function playConcert(sliders) {
  const hash = createHash('sha256');
  const random = seededRandom(7041);
  const show = new ConcertShow({ count: 30, settings: SETTINGS, sliders });
  const effects = new Set();
  let strobing = 0;
  const total = BPMS.length * SEGMENT;
  let known = null;
  for (let f = 0; f < total * FPS; f++) {
    const t = f / FPS;
    const seg = Math.floor(t / SEGMENT);
    const at = t - seg * SEGMENT;
    const bpm = BPMS[seg];
    const seen = (seconds) => at >= seconds && at < seconds + 1 / FPS;
    const dropAt = (list) => list.find(([s]) => seen(s));

    // Settings, theme and pattern changes.
    if (seen(1)) show.update({ theme: THEME_IDS[(seg * 2) % THEME_IDS.length], strobePattern: PATTERNS[seg * 2] });
    if (seen(9)) show.update({ theme: THEME_IDS[(seg * 2 + 1) % THEME_IDS.length], strobePattern: PATTERNS[seg * 2 + 1], strobeSteps: 'x..x..x...x.x...' });
    if (seen(35)) show.update({ strobeMode: 'soft', brightness: 0.9, energy: 0.3 });
    if (seen(45)) show.update({ strobeMode: 'off' });
    if (seen(50)) show.update({ strobeMode: 'full', brightness: 0.6, energy: 0.8, strobePower: 0.7 });
    if (seen(57)) show.update({ strobePower: 1 });
    if (seg === 2 && seen(5)) show.update({ autoStrobe: false });
    if (seg === 2 && seen(15)) show.update({ autoStrobe: true });

    // Pads held and released, burst, drop and blackout.
    if (seen(4)) show.pad('strobe', true);
    if (seen(4 + 0.4 + seg * 0.4)) show.pad('strobe', false);
    if (seen(7)) show.pad('blackout', true);
    if (seen(7.6)) show.pad('blackout', false);
    if (seen(16)) show.pad('burst', true);
    if (seen(27)) show.pad('drop', true);
    if (seg === 3 && seen(11.8)) show.pad('strobe', true);
    if (seg === 3 && seen(13.2)) show.pad('strobe', false);

    // Known drops: a countdown, then the drop. Event may or may not carry `biggest`.
    const due = KNOWN.find(([s]) => at <= s && at > s - 7);
    if (due) show.dropDueIn(due[0] - at, { biggest: due[1] });
    else if (KNOWN.some(([s]) => at > s && at < s + 0.2) && f % 2) show.dropDueIn(null);
    const knownDrop = dropAt(KNOWN);
    if (knownDrop) {
      const [, biggest, strength] = knownDrop;
      show.event(biggest === undefined && f % 2 ? { type: 'drop', time: t, strength } : { type: 'drop', time: t, strength, biggest });
    }
    // A drop that was announced and never came.
    if (seg === 1 && at > 56 && at < 58.5) show.dropDueIn(58.7 - at, { biggest: false });
    const first = dropAt(FIRST_PLAY);
    if (first) show.event({ type: 'drop', time: t, strength: first[1] });
    if (seen(3)) show.event({ type: 'drop', time: t, strength: 1 });

    // Everyday hits.
    const roll = random();
    if (roll < 0.05) show.event({ type: 'kick', time: t, strength: random() });
    else if (roll < 0.07) show.event({ type: 'hit', time: t, strength: random() });
    else if (roll < 0.09) show.event({ type: ['snare', 'hat', 'zzz'][f % 3], time: t, strength: random() });

    // Moods follow time, with a build before each known drop and a drop after it.
    let mood = MOODS[Math.floor(t / 5) % MOODS.length];
    let build = (t % 5) / 5;
    for (const [s] of KNOWN) {
      if (at > s - 6 && at <= s) { mood = 'build'; build = 1 - (s - at) / 6; }
      else if (at > s && at < s + 4) mood = 'drop';
    }
    // An unsure tempo for the first 20 s of the second segment, then locked.
    const locked = !(seg === 1 && at < 20) && !(seg === 3 && at > 50 && at < 54);
    const offset = seg === 2 ? 0.137 : 0;
    const m = seg === 0 && at > 58.5 ? undefined : music(t, { bpm, mood, build, locked, offset, bass: random() });
    const { rgb, strobe, effect, strobing: on } = show.render(t, m);
    hash.update(Uint8Array.from(rgb, (v) => Math.round(v * 255)));
    hash.update(`${Math.round(strobe * 255)}${effect}${on}`);
    effects.add(effect);
    if (on) strobing++;
    known = effect;
  }
  assert.ok(known);
  return { hash: hash.digest('hex'), effects, strobing };
}

// Changed on 18 December 2026 when Concert gained partial flashes (small hits flash one segment, medium hits half the strip) and strobe shapes.
// Updated on purpose: silence frames now show the ambient looks (modules/show/ambient). With ambient off the old hash 4a4ceff3 still matched, so music is unchanged.
const CLASSIC_FINGERPRINT = '5907a32e43c15ed7bcfc499f6b190bf4b4fe2d618a9339940a00a5c4e6af6875';
// Changed on 19 December 2026 on purpose: build-up frames now use the build looks (modules/show/builds). The
// only difference is in build frames: with the slider "buildVariety" at 0 the hash above still matches.
const CONCERT_FINGERPRINT = 'b641911e123c8d40c5f809f2790c267523816286e8b7122a1677fb202b7dd733';

// The long run is made once and shared; the determinism test makes one more to compare against it.
let firstRun;
const concertRun = () => (firstRun ??= playConcert());

test('Concert reaches its ladder, bloom, flame, strobe and fill-up', () => {
  const { effects, strobing } = concertRun();
  for (const name of ['ladder', 'bloom', 'flame', 'strobe', 'hold']) assert.ok(effects.has(name), `never showed ${name}: ${[...effects]}`);
  assert.ok([...effects].some((name) => name.startsWith('build-')), `never showed a build look: ${[...effects]}`);
  assert.ok(strobing > 40, `${strobing} strobing frames`);
});

test('Concert gives the same fingerprint every run', () => {
  assert.equal(playConcert().hash, concertRun().hash);
});

test('Concert with the old centre fill looks exactly as it did before the light systems', () => {
  assert.equal(playConcert({ buildVariety: 0 }).hash, CLASSIC_FINGERPRINT);
});

test('Concert with build looks has this fingerprint', () => {
  assert.equal(concertRun().hash, CONCERT_FINGERPRINT);
});
