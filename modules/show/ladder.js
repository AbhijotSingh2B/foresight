import { FLASH_LIMITS } from './limiter.js';

// Flashes that speed up towards a moment on the beat grid, then stop just before it.
const FLASH_ON = 0.05;
const DIVISIONS = [8, 4, 2, 1, 0.5];
const SAFETY = 0.9;

/** Most flashes per beat that stay under the mode's flash limit. */
export function flashesPerBeat(period, mode) {
  const limit = FLASH_LIMITS[mode] * SAFETY;
  return DIVISIONS.find((perBeat) => perBeat / period <= limit) ?? 0.5;
}

/**
 * Beats before the moment at which each flash starts, latest first. The last beat flashes at full
 * speed, the one before at half, and earlier ones at a quarter, so every flash sits on the grid.
 */
export function ladderBeats(period, mode, beats) {
  const step = 1 / flashesPerBeat(period, mode);
  const out = [];
  let at = step;
  while (at <= beats + 1e-6) {
    out.push(at);
    at += at < 1 ? step : at < 2 ? step * 2 : step * 4;
  }
  return out;
}

/** White level when `left` seconds remain. Later flashes are brighter. */
export function ladderWhite(flashBeats, left, period) {
  const longest = flashBeats[flashBeats.length - 1];
  for (const beats of flashBeats) {
    const since = beats * period - left;
    if (since > -1e-6 && since < FLASH_ON) return 1 - 0.3 * (beats / longest);
  }
  return 0;
}
