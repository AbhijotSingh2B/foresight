import { GRID_RATE, boxBlur } from './util.js';

const MIN_BPM = 70;
const MAX_BPM = 185;
const PREFERRED_BPM = 128;
const BINS_PER_CELL = 4;
const MIN_HEARD_SECONDS = 10;
const MIN_CONTRAST = 2;
const WINDOW_SECONDS = 15;
const WINDOW_MIN_CONTRAST = 1.8;
const WINDOW_PHASE_TOLERANCE = 0.12;
const MIN_CONSISTENT_SHARE = 0.7;
const LAGS_PER_STEP = 8;

// Each stage narrows the period. Peak width in period shrinks as more of the song is used,
// so the early stages use a short stretch and a blurred signal to avoid missing the peak.
const STAGES = [
  { seconds: 40, blur: 3, step: 1e-3, range: 1.2e-2 },
  { seconds: 120, blur: 3, step: 3e-4, range: 1.5e-3 },
  { seconds: Infinity, blur: 3, step: 1e-4, range: 4e-4 },
  { seconds: Infinity, blur: 2, step: 2e-5, range: 1.2e-4 },
  { seconds: Infinity, blur: 1, step: 3e-6, range: 2.4e-5 },
];

function* autocorrelation(onsets, maxLag) {
  const n = onsets.length;
  const energy = onsets.reduce((sum, value) => sum + value * value, 0) || 1;
  const result = new Float64Array(maxLag + 2);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let c = 0; c + lag < n; c++) sum += onsets[c] * onsets[c + lag];
    result[lag] = (sum / energy) * (n / (n - lag));
    if (lag % LAGS_PER_STEP === 0) yield;
  }
  return result;
}

function sampleAt(values, lag) {
  const low = Math.floor(lag);
  return values[low] + (values[low + 1] - values[low]) * (lag - low);
}

function pickPeriod(acf) {
  const shortest = (GRID_RATE * 60) / MAX_BPM;
  const longest = (GRID_RATE * 60) / MIN_BPM;
  let best = 0;
  let bestScore = 0;
  for (let lag = shortest; lag <= longest; lag += 0.25) {
    const score = sampleAt(acf, lag) + 0.5 * sampleAt(acf, 2 * lag) + 0.25 * sampleAt(acf, 4 * lag);
    const octaves = Math.log2(((GRID_RATE * 60) / lag) / PREFERRED_BPM);
    const weighted = score * Math.exp(-0.5 * octaves * octaves);
    if (weighted > bestScore) {
      bestScore = weighted;
      best = lag;
    }
  }
  return best;
}

function fold(source, from, to, period, bins) {
  const count = Math.round(period * BINS_PER_CELL);
  const scale = count / period;
  bins.fill(0, 0, count + 1);
  for (let c = from; c < to; c++) {
    const value = source[c];
    if (value === 0) continue;
    const position = (c - Math.floor(c / period) * period) * scale;
    let low = Math.floor(position);
    const fraction = position - low;
    if (low >= count) low -= count;
    bins[low] += value * (1 - fraction);
    bins[low + 1 === count ? 0 : low + 1] += value * fraction;
  }
  return count;
}

// Smoothing the folded bins by one cell makes the score the same whether or not the period lands on the cell lattice.
function foldScore(source, from, to, period, bins) {
  const count = fold(source, from, to, period, bins);
  let window = 0;
  for (let k = 0; k < BINS_PER_CELL; k++) window += bins[k];
  let sum = 0;
  for (let b = 0; b < count; b++) {
    sum += window * window;
    window += bins[(b + BINS_PER_CELL) % count] - bins[b];
  }
  return sum;
}

function cellAfterHeard(heard, wanted) {
  let seen = 0;
  for (let c = 0; c < heard.length; c++) {
    seen += heard[c];
    if (seen >= wanted) return c + 1;
  }
  return heard.length;
}

function peakOf(bins, count, reach) {
  let best = -1;
  let bestSum = -1;
  let total = 0;
  for (let b = 0; b < count; b++) total += bins[b];
  for (let b = 0; b < count; b++) {
    let sum = 0;
    for (let k = -reach; k <= reach; k++) sum += bins[(b + k + count) % count];
    if (sum > bestSum) {
      bestSum = sum;
      best = b;
    }
  }
  const contrast = total > 0 ? bestSum / ((total * (2 * reach + 1)) / count) : 0;
  return { bin: best, contrast };
}

function centroidPhase(bins, count, period, peak, reach) {
  let weight = 0;
  let moment = 0;
  for (let k = -reach; k <= reach; k++) {
    const value = bins[(peak + k + count) % count];
    weight += value;
    moment += value * k;
  }
  const bin = weight > 0 ? peak + moment / weight : peak;
  return (((bin / count) * period) % period + period) % period;
}

function isSteady(onsets, heard, period, phase) {
  const windowCells = WINDOW_SECONDS * GRID_RATE;
  const bins = new Float64Array(Math.ceil(period * BINS_PER_CELL) + 2);
  const rows = [];
  let count = 0;
  for (let from = 0; from < heard.length; from += windowCells) {
    const to = Math.min(heard.length, from + windowCells);
    let heardCells = 0;
    for (let c = from; c < to; c++) heardCells += heard[c];
    if (heardCells < windowCells / 2) continue;
    count = fold(onsets, from, to, period, bins);
    const { bin, contrast } = peakOf(bins, count, BINS_PER_CELL);
    let energy = 0;
    for (let b = 0; b < count; b++) energy += bins[b];
    rows.push({ bin, contrast, energy });
  }
  const energies = rows.map((row) => row.energy).sort((a, b) => a - b);
  const typical = energies[energies.length >> 1];
  const active = rows.filter((row) => row.energy > 0 && row.energy >= 0.3 * typical);
  if (active.length === 0) return false;
  const expected = (phase / period) * count;
  const consistent = active.filter((row) => {
    const gap = Math.abs(row.bin - expected);
    return row.contrast >= WINDOW_MIN_CONTRAST && Math.min(gap, count - gap) <= WINDOW_PHASE_TOLERANCE * count;
  });
  return consistent.length / active.length >= MIN_CONSISTENT_SHARE;
}

/** Fits a beat grid to the whole song; returns null when there is no steady tempo. */
export function* findBeats({ onsets, heard }) {
  const n = onsets.length;
  const heardCells = heard.reduce((sum, value) => sum + value, 0);
  if (heardCells < MIN_HEARD_SECONDS * GRID_RATE) return null;

  const sharp = boxBlur(onsets, 1);
  yield;
  const acf = yield* autocorrelation(sharp, 4 * Math.ceil((GRID_RATE * 60) / MIN_BPM) + 2);
  yield;
  let period = pickPeriod(acf);
  if (period === 0) return null;

  const blurred = new Map([[1, sharp]]);
  for (const half of [3, 2]) {
    blurred.set(half, boxBlur(onsets, half));
    yield;
  }
  const bins = new Float64Array(Math.ceil(period * 1.1 * BINS_PER_CELL) + 2);
  for (const stage of STAGES) {
    const source = blurred.get(stage.blur);
    const to = stage.seconds === Infinity ? n : cellAfterHeard(heard, stage.seconds * GRID_RATE);
    const steps = Math.round(stage.range / stage.step);
    const scores = [];
    for (let k = -steps; k <= steps; k++) {
      const candidate = period * (1 + k * stage.step);
      scores.push({ candidate, score: foldScore(source, 0, to, candidate, bins) });
      yield;
    }
    const top = Math.max(...scores.map((entry) => entry.score));
    const plateau = scores.filter((entry) => entry.score >= 0.999 * top);
    period = plateau.reduce((sum, entry) => sum + entry.candidate, 0) / plateau.length;
  }

  const count = fold(onsets, 0, n, period, bins);
  const { bin, contrast } = peakOf(bins, count, BINS_PER_CELL);
  if (contrast < MIN_CONTRAST) return null;
  const phase = centroidPhase(bins, count, period, bin, BINS_PER_CELL * 2);
  if (!isSteady(onsets, heard, period, phase)) return null;
  return { period, phase };
}

/** Which beat of the four in a bar carries the kicks. */
export function barOffset(bassFlux, period, phase) {
  const sums = [0, 0, 0, 0];
  const n = bassFlux.length;
  for (let k = 0; phase + k * period < n; k++) {
    const centre = Math.round(phase + k * period);
    let strongest = 0;
    for (let c = Math.max(0, centre - 2); c <= Math.min(n - 1, centre + 2); c++) strongest = Math.max(strongest, bassFlux[c]);
    sums[k % 4] += strongest;
  }
  return sums.indexOf(Math.max(...sums));
}
