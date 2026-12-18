import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { Show } from '../index.js';
import { FPS, fakeMusic, seededRandom } from './helpers.js';

// Two minutes of every mood, event, pad and setting, reduced to one fingerprint of the 8-bit colours.
function fingerprint() {
  const hash = createHash('sha256');
  const random = seededRandom(2026);
  const show = new Show({ count: 30, settings: LOOK });
  const moods = ['silence', 'calm', 'groove', 'build', 'drop'];
  for (let f = 0; f < 120 * FPS; f++) {
    const t = f / FPS;
    const mood = moods[Math.floor(t / 6) % moods.length];
    const roll = random();
    if (roll < 0.04) show.event({ type: 'kick', time: t, strength: random() });
    else if (roll < 0.06) show.event({ type: 'hit', time: t, strength: random() });
    else if (roll < 0.065) show.event({ type: 'drop', time: t, strength: 1 });
    else if (roll < 0.07) show.dropDueIn(random());
    if (f === 900 || f === 2500) show.pad('strobe', true);
    if (f === 960 || f === 2540) show.pad('strobe', false);
    if (f === 1500) show.pad('blackout', true);
    if (f === 1520) show.pad('blackout', false);
    if (f === 1700) show.pad('burst');
    if (f === 3000) show.pad('drop');
    const music = fakeMusic({ bpm: 90, moment: mood, build: (t % 6) / 6, levels: { bass: random() } });
    const { rgb, strobe, effect } = show.render(t, music);
    hash.update(Uint8Array.from(rgb, (v) => Math.round(v * 255)));
    hash.update(`${Math.round(strobe * 255)}${effect}`);
  }
  return hash.digest('hex');
}

const LOOK = { system: 'legacy', theme: 'sunset', brightness: 0.6, energy: 0.8, strobeMode: 'full', strobePower: 1, autoStrobe: true, effect: 'auto' };

// Changed on purpose on 18 December 2026: the shared effects now follow the music and the Director picks them by
// fit (was e4b10d24502239e9a968ac6b47367dc622ca100418e222802a829b05e3cc6a55). Strobe, burst, drop and pad
// behaviour is untouched.
test('the Legacy system is exactly the show from 16 December 2026', () => {
  assert.equal(fingerprint(), '1046f2826524cb420d3779969aa6c079d7d5088bae010bf4cab2452b50366a3e');
});
