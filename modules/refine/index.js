import { SongRecorder } from './recorder.js';
import { prepare } from './prepare.js';
import { barOffset, findBeats } from './tempo.js';
import { findDrops } from './drops.js';
import { findSections } from './sections.js';
import { GRID_RATE } from './util.js';

export { SongRecorder };

const MIN_COVERAGE = 0.6;
const DEFAULT_BAR_SECONDS = 2;

/**
 * The same work as refineSong, as a generator that yields now and then so a server
 * can run it in slices. Its return value is the song map, or null.
 */
export function* refineSongInSteps(recorder, duration) {
  if (!(duration > 0)) return null;
  const grid = recorder.snapshot();
  yield;
  const coverage = recorder.coverage(duration, grid);
  if (coverage < MIN_COVERAGE) return null;
  const features = yield* prepare(grid, duration);
  yield;

  const fit = yield* findBeats(features);
  const beatSeconds = fit ? fit.period / GRID_RATE : null;
  const barSeconds = beatSeconds ? 4 * beatSeconds : DEFAULT_BAR_SECONDS;
  const drops = findDrops({ ...features, barSeconds });
  yield;

  let bars = null;
  let beats = null;
  if (fit) {
    const firstBeat = fit.phase / GRID_RATE;
    beats = { first: round(firstBeat, 4), period: round(beatSeconds, 6) };
    bars = { first: firstBeat + barOffset(features.bassFlux, fit.period, fit.phase) * beatSeconds, length: barSeconds };
  }
  const sections = findSections({ ...features, drops, bars });
  yield;

  return {
    version: 1,
    duration,
    coverage: round(coverage, 3),
    bpm: fit ? round(60 / beatSeconds, 2) : null,
    beats,
    drops,
    sections,
    energy: energyPerSecond(features, duration),
  };
}

export function refineSong(recorder, duration) {
  const steps = refineSongInSteps(recorder, duration);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

function energyPerSecond({ n, heard, loud }, duration) {
  const seconds = Math.ceil(duration);
  const energy = [];
  for (let s = 0; s < seconds; s++) {
    let sum = 0;
    let count = 0;
    for (let c = s * GRID_RATE; c < Math.min(n, (s + 1) * GRID_RATE); c++) {
      if (!heard[c]) continue;
      sum += loud[c];
      count++;
    }
    energy.push(count > GRID_RATE / 3 ? round(sum / count, 3) : 0);
  }
  return energy;
}

function round(value, places) {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}
