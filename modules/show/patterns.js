import { FLASH_LIMITS } from './limiter.js';

// One bar as 16 steps, four per beat: x flashes, . stays dark.
export const STEPS = 16;
export const STROBE_PATTERNS = [
  { id: 'auto', name: 'Auto' },
  { id: 'fast', name: 'Fast' },
  { id: 'beat', name: 'Every beat', steps: 'x...x...x...x...' },
  { id: 'double', name: 'Double', steps: 'x.x.x.x.x.x.x.x.' },
  { id: 'offbeat', name: 'Offbeat', steps: '..x...x...x...x.' },
  { id: 'gallop', name: 'Gallop', steps: 'x.xxx.xxx.xxx.xx' },
  { id: 'rise', name: 'Speed up', steps: 'x...x...x.x.xxxx' },
  { id: 'custom', name: 'My pattern' },
];

const FLASH_ON = 0.05;
const SAFETY = 0.9;

export const isSteps = (value) => typeof value === 'string' && /^[x.]{16}$/.test(value);

export const fastestFlash = (mode) => 1 / (FLASH_LIMITS[mode] * SAFETY);

/** Leaves out flashes that would come too soon after the one before, so fast songs stay inside the flash limit evenly. */
export function playableSteps(steps, period, mode) {
  const gap = Math.ceil((fastestFlash(mode) / period) * 4 - 1e-6);
  const kept = [];
  for (let i = 0; i < STEPS; i++) {
    if (steps[i] !== 'x') continue;
    const fromLast = kept.length ? i - kept[kept.length - 1] : Infinity;
    const toFirst = kept.length ? kept[0] + STEPS - i : Infinity;
    if (fromLast >= gap && toFirst >= gap) kept.push(i);
  }
  return kept;
}

/** Whether the strobe is lit `beats` after it started. */
export function patternLit(kept, beats, period) {
  const step = ((beats * 4) % STEPS + STEPS) % STEPS;
  return kept.some((at) => step >= at - 1e-6 && ((step - at) / 4) * period < FLASH_ON);
}
