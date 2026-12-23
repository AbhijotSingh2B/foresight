import assert from 'node:assert/strict';
import { slow } from './slow.js';
import { Analyser } from '../index.js';
import { makeGroove } from './groove-synth.js';
import { RATE } from './helpers.js';

// Rap-style half-time beat at 90 BPM with the beat stopping for a vocal line every 8 to 13 s, and a big 808 hit when it comes back.
export function makeCutBeat({ seconds = 120, bpm = 90 } = {}) {
  const g = makeGroove({ bpm, seconds, accentEvery: 0, hats: 16, kickSteps: [0, 0.75, 2.5], snareBeats: [1, 3] });
  const samples = g.samples;
  const cuts = [9, 17.5, 26, 38, 47, 58.5, 66, 79, 90, 101, 111];
  for (const at of cuts) {
    const from = Math.round(at * RATE);
    const length = Math.round((0.7 + (at % 3) * 0.3) * RATE);
    samples.fill(0, from, from + length);
    const back = from + length;
    let phase = 0;
    for (let i = 0; i < 1.2 * RATE && back + i < samples.length; i++) {
      phase += (2 * Math.PI * (42 + 40 * Math.exp(-i / (0.06 * RATE)))) / RATE;
      samples[back + i] += 0.8 * Math.sin(phase) * Math.exp(-i / (0.4 * RATE));
    }
  }
  return { samples, rate: RATE, cuts };
}

slow('a rap beat with frequent beat cuts and 808 hits gives mostly small drops, at most 2 big ones a minute, and no mood drop for small ones', () => {
  const song = makeCutBeat();
  const a = new Analyser(RATE);
  a.noteDetection = false;
  const drops = [];
  const rows = [];
  for (let i = 0; i < song.samples.length; i += 480) {
    for (const e of a.push(song.samples.subarray(i, i + 480))) if (e.type === 'drop') drops.push(e);
    rows.push({ time: a.time, moment: a.moment });
  }
  const big = drops.filter((d) => d.size !== 'small');
  const small = drops.filter((d) => d.size === 'small');
  assert.ok(big.length <= 3, `${big.length} big drops in 2 minutes: ${big.map((d) => d.time.toFixed(1))}`);
  assert.ok(small.length >= big.length, 'the beat cuts are small drops');
  for (let i = 1; i < drops.length; i++) assert.ok(drops[i].time - drops[i - 1].time >= 3.5, 'drops are at least about 4 s apart');
  for (const d of small) assert.ok(d.strength <= 0.6);
  const moodDrops = rows.filter((r) => r.moment === 'drop');
  const bigOnly = moodDrops.every((r) => big.some((d) => r.time >= d.time && r.time <= d.time + 9));
  assert.ok(bigOnly, 'Mood drop only follows big drops');
});
