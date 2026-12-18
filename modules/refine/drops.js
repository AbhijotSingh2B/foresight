import { GRID_RATE, clamp, prefixSums } from './util.js';

const BEFORE_SECONDS = 2;
const BEFORE_GAP = 6;
const AFTER_GAP = 14;
const MIN_AFTER_SECONDS = 3;
const MIN_HEARD_SHARE = 0.6;
const SUSTAIN_LEVEL = 0.45;
const MIN_SUSTAIN = 0.7;
const MIN_AFTER_LEVEL = 0.55;
const MAX_BASS_BEFORE = 0.35;
const MAX_BASS_BEFORE_RISING = 0.5;
const MIN_BASS_JUMP = 0.3;
const MIN_RISE = 0.1;
const MIN_SEPARATION_SECONDS = 8;
const KEEP_SHARE = 0.4;
const MAX_DROPS = 8;
const LOCALISE_BACK = Math.round(0.4 * GRID_RATE);
const LOCALISE_FORWARD = 3 * GRID_RATE;
const INTRO_STRENGTH_CAP = 0.4;

/**
 * Finds the cells where bass and loudness come back strongly and stay. The returned
 * cell is the first kick of the return, found from the raw bass rise.
 */
export function findDrops({ n, heard, bass, loud, bassRaw, bassFlux, barSeconds }) {
  const bassSums = prefixSums(bass);
  const loudSums = prefixSums(loud);
  const heardSums = prefixSums(heard);
  const strong = new Uint8Array(n);
  for (let c = 0; c < n; c++) strong[c] = heard[c] && bass[c] >= SUSTAIN_LEVEL ? 1 : 0;
  const strongSums = prefixSums(strong);
  const afterCells = Math.round(clamp(4 * barSeconds, 4, 8) * GRID_RATE);
  const beforeCells = BEFORE_SECONDS * GRID_RATE;

  const window = (from, to) => {
    const a = Math.max(0, from);
    const b = Math.min(n, to);
    const heardCount = heardSums[b] - heardSums[a];
    return { a, b, heardCount, share: b > a ? heardCount / (to - from) : 0 };
  };
  const mean = (sums, w) => (sums[w.b] - sums[w.a]) / w.heardCount;

  const candidates = [];
  for (let c = 2; c < n; c += 2) {
    if (!heard[c] || !heard[c - 1]) continue;
    const before = window(c - beforeCells, c - BEFORE_GAP);
    const after = window(c + AFTER_GAP, c + afterCells);
    if (before.share < MIN_HEARD_SHARE || before.heardCount < GRID_RATE) continue;
    if (after.share < MIN_HEARD_SHARE || after.heardCount < MIN_AFTER_SECONDS * GRID_RATE) continue;
    const bassAfter = mean(bassSums, after);
    const loudAfter = mean(loudSums, after);
    if (bassAfter < MIN_AFTER_LEVEL || loudAfter < MIN_AFTER_LEVEL) continue;
    if ((strongSums[after.b] - strongSums[after.a]) / after.heardCount < MIN_SUSTAIN) continue;

    const bassBefore = mean(bassSums, before);
    const loudBefore = mean(loudSums, before);
    const earlier = window(c - 2 * beforeCells, c - beforeCells);
    const rising = earlier.share >= MIN_HEARD_SHARE && loudBefore - mean(loudSums, earlier) >= MIN_RISE;
    if (bassBefore > (rising ? MAX_BASS_BEFORE_RISING : MAX_BASS_BEFORE)) continue;
    const bassJump = bassAfter - bassBefore;
    const loudJump = loudAfter - loudBefore;
    if (bassJump < MIN_BASS_JUMP) continue;
    candidates.push({ cell: c, raw: 0.55 * bassJump + 0.45 * Math.max(0, loudJump), rising });
  }

  candidates.sort((x, y) => y.raw - x.raw);
  const accepted = [];
  for (const candidate of candidates) {
    if (accepted.every((other) => Math.abs(other.cell - candidate.cell) >= MIN_SEPARATION_SECONDS * GRID_RATE)) {
      accepted.push(candidate);
    }
  }

  const located = accepted
    .map((candidate) => ({ ...candidate, cell: localise(candidate.cell, bassFlux, heard, n) }))
    .filter((drop) => drop.cell !== null)
    .sort((x, y) => y.raw - x.raw);
  const separated = [];
  for (const drop of located) {
    if (separated.every((other) => Math.abs(other.cell - drop.cell) >= MIN_SEPARATION_SECONDS * GRID_RATE)) separated.push(drop);
  }
  if (separated.length === 0) return [];

  const best = separated[0].raw;
  const firstBass = strong.indexOf(1);
  const kept = separated.filter((drop) => drop.raw >= KEEP_SHARE * best).slice(0, MAX_DROPS);
  const damping = clamp(best / 0.6, 0.5, 1);
  return kept
    .map((drop) => {
      let strength = (drop.raw / best) * damping;
      const startsTheSong = Math.abs(drop.cell - firstBass) < 2 * GRID_RATE && !drop.rising;
      if (startsTheSong) strength = Math.min(INTRO_STRENGTH_CAP, strength * 0.5);
      return { at: drop.cell / GRID_RATE, strength: Math.round(strength * 100) / 100 };
    })
    .sort((x, y) => x.at - y.at);
}

// The scored cell can sit up to a couple of seconds before the return, so look ahead for the first strong kick.
function localise(centre, flux, heard, n) {
  const from = Math.max(1, centre - LOCALISE_BACK);
  const to = Math.min(n - 1, centre + LOCALISE_FORWARD);
  let peak = 0;
  for (let c = from; c <= to; c++) peak = Math.max(peak, flux[c]);
  if (peak <= 0) return null;
  let first = from;
  while (flux[first] < 0.5 * peak) first++;
  while (first > from && flux[first - 1] >= 0.35 * flux[first]) first--;
  return heard[first] && heard[first - 1] ? first : null;
}
