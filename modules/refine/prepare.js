import { FIELDS } from './recorder.js';
import { GRID_RATE, clamp, maskedMean, median, percentile } from './util.js';

const SEAM_SECONDS = 2;
const SEAM_MIN_CELLS = 80;
const SEAM_TOLERANCE = 0.13;
const SEAM_BANDS = ['loud', 'low', 'mid', 'high', 'air'].map((name) => FIELDS.indexOf(name));
const LEVEL_FLOOR = 1e-5;

function seamRatio(snapshot, cell) {
  const { runOf, fields } = snapshot;
  const leftId = runOf[cell - 1];
  const rightId = runOf[cell];
  const reach = SEAM_SECONDS * GRID_RATE;
  let leftFrom = cell;
  while (leftFrom > 0 && cell - leftFrom < reach && runOf[leftFrom - 1] === leftId) leftFrom--;
  let rightTo = cell;
  while (rightTo < snapshot.used && rightTo - cell < reach && runOf[rightTo] === rightId) rightTo++;
  if (cell - leftFrom < SEAM_MIN_CELLS || rightTo - cell < SEAM_MIN_CELLS) return null;
  const ratios = [];
  for (const f of SEAM_BANDS) {
    let left = 0;
    let right = 0;
    for (let c = leftFrom; c < cell; c++) left += fields[f][c];
    for (let c = cell; c < rightTo; c++) right += fields[f][c];
    left /= cell - leftFrom;
    right /= rightTo - cell;
    if (left > LEVEL_FLOOR && right > LEVEL_FLOOR) ratios.push(right / left);
  }
  if (ratios.length < 3) return null;
  const ratio = median(ratios);
  return Math.abs(ratio - 1) < SEAM_TOLERANCE ? null : ratio;
}

/**
 * Playing at another volume changes every band by the same factor. Where two runs
 * meet at the same song position the music is continuous, so the step across the
 * seam is a volume change and later runs are scaled back to match.
 */
function runGains(snapshot, n) {
  const { runOf } = snapshot;
  let maxId = 0;
  const sizes = new Map();
  const links = new Map();
  for (let c = 0; c < n; c++) {
    const id = runOf[c];
    if (id === 0) continue;
    maxId = Math.max(maxId, id);
    sizes.set(id, (sizes.get(id) || 0) + 1);
    if (c > 0 && runOf[c - 1] !== 0 && runOf[c - 1] !== id) {
      const ratio = seamRatio(snapshot, c);
      if (ratio === null) continue;
      const left = runOf[c - 1];
      if (!links.has(left)) links.set(left, []);
      if (!links.has(id)) links.set(id, []);
      links.get(left).push({ to: id, factor: 1 / ratio });
      links.get(id).push({ to: left, factor: ratio });
    }
  }
  const gains = new Float32Array(maxId + 1).fill(1);
  const seen = new Set();
  const byLength = [...sizes.keys()].sort((a, b) => sizes.get(b) - sizes.get(a));
  for (const start of byLength) {
    if (seen.has(start)) continue;
    seen.add(start);
    const queue = [start];
    while (queue.length) {
      const id = queue.shift();
      for (const link of links.get(id) || []) {
        if (seen.has(link.to)) continue;
        seen.add(link.to);
        gains[link.to] = clamp(gains[id] * link.factor, 0.2, 5);
        queue.push(link.to);
      }
    }
  }
  return gains;
}

/** 0 at the song's own quiet end of the range, 1 at its loud end; the range is at least minRangeDb wide. */
function levelWithinSong(values, heard, minRangeDb) {
  const db = new Float32Array(values.length);
  const used = [];
  for (let i = 0; i < values.length; i++) {
    db[i] = 20 * Math.log10(Math.max(values[i], LEVEL_FLOOR));
    if (heard[i]) used.push(db[i]);
  }
  const low = percentile(used, 0.05);
  const high = percentile(used, 0.95);
  const range = Math.max(high - low, minRangeDb);
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) if (heard[i]) out[i] = clamp(1 - (high - db[i]) / range, 0, 1);
  return out;
}

function positionWithinSong(values, heard, minRange) {
  const used = [];
  for (let i = 0; i < values.length; i++) if (heard[i]) used.push(values[i]);
  const low = percentile(used, 0.05);
  const range = Math.max(percentile(used, 0.95) - low, minRange);
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) if (heard[i]) out[i] = clamp((values[i] - low) / range, 0, 1);
  return out;
}

function* onsetStrength(onset, kick, heard) {
  const n = onset.length;
  const combined = new Float32Array(n);
  for (const source of [onset, kick]) {
    const used = [];
    for (let i = 0; i < n; i++) if (heard[i] && source[i] > 0) used.push(source[i]);
    const scale = percentile(used, 0.95);
    yield;
    if (!(scale > 0)) continue;
    for (let i = 0; i < n; i++) if (heard[i]) combined[i] += source[i] / scale;
  }
  const local = maskedMean(combined, heard, GRID_RATE >> 1);
  for (let i = 0; i < n; i++) combined[i] = heard[i] ? Math.max(0, combined[i] - local[i]) : 0;
  return combined;
}

/** The features the study works from, built one short step at a time. */
export function* prepare(snapshot, duration) {
  const n = Math.min(snapshot.used, Math.ceil(duration * GRID_RATE));
  const gains = runGains(snapshot, n);
  yield;
  const heard = new Uint8Array(n);
  const raw = {};
  for (const [f, name] of FIELDS.entries()) {
    raw[name] = new Float32Array(n);
    for (let c = 0; c < n; c++) {
      const id = snapshot.runOf[c];
      if (id > 0) raw[name][c] = snapshot.fields[f][c] * gains[id];
    }
    yield;
  }
  for (let c = 0; c < n; c++) heard[c] = snapshot.runOf[c] > 0 ? 1 : 0;

  const smoothing = Math.round(0.15 * GRID_RATE);
  const loudSmooth = maskedMean(raw.loud, heard, smoothing);
  yield;
  const bassSmooth = maskedMean(raw.bass, heard, smoothing);
  yield;
  const brightness = new Float32Array(n);
  for (let c = 0; c < n; c++) {
    const total = raw.low[c] + raw.mid[c] + raw.high[c] + raw.air[c];
    brightness[c] = total > 0 ? (raw.high[c] + raw.air[c]) / total : 0;
  }
  const brightSmooth = maskedMean(brightness, heard, 2 * smoothing);
  yield;

  const bassFlux = new Float32Array(n);
  for (let c = 1; c < n; c++) if (heard[c] && heard[c - 1]) bassFlux[c] = Math.max(0, raw.bass[c] - raw.bass[c - 1]);

  const bass = levelWithinSong(bassSmooth, heard, 24);
  yield;
  const loud = levelWithinSong(loudSmooth, heard, 14);
  yield;
  const bright = positionWithinSong(brightSmooth, heard, 0.12);
  yield;
  const onsets = yield* onsetStrength(raw.onset, raw.kick, heard);

  return { n, heard, bass, loud, bright, bassRaw: raw.bass, bassFlux, onsets };
}
