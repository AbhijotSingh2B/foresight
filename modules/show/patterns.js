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
  return patternIndex(kept, beats, period) >= 0;
}

/** Which flash of the run is lit `beats` after it started (0 for the first), or -1 while dark. Counts the flashes kept in each bar. */
export function patternIndex(kept, beats, period) {
  const steps = beats * 4;
  const step = ((steps % STEPS) + STEPS) % STEPS;
  const at = kept.findIndex((from) => step >= from - 1e-6 && ((step - from) / 4) * period < FLASH_ON);
  if (at < 0) return -1;
  return Math.max(0, Math.floor((steps - step) / STEPS + 0.5)) * kept.length + at;
}

// ---- Shapes: which part of the strip a flash covers. Zones are the quarters of the strip, as the limiter sees them (bit 0 is the first).

export const ZONES = 4;
export const ALL_ZONES = 0b1111;
export const STROBE_SHAPES = [
  { id: 'auto', name: 'Auto' },
  { id: 'full', name: 'Whole strip' },
  { id: 'split', name: 'Halves' },
  { id: 'segments', name: 'Segments' },
  { id: 'centre', name: 'Centre out' },
  { id: 'random', name: 'Random segment' },
];
export const isShape = (value) => STROBE_SHAPES.some(({ id }) => id === value);

// The same split of the strip into quarters that the flash limiter uses.
export const zoneStart = (leds, z) => Math.floor((z * leds) / ZONES);
export const zoneEnd = (leds, z) => Math.floor(((z + 1) * leds) / ZONES);

/** Fills `weights` (one per LED) with 1 inside the zones of `bits` and 0 elsewhere. */
export function zoneWeights(bits, weights) {
  const leds = weights.length;
  weights.fill(0);
  for (let z = 0; z < ZONES; z++) if (bits & (1 << z)) weights.fill(1, zoneStart(leds, z), zoneEnd(leds, z));
  return weights;
}

/** Which size of flash fits an event: 'small' below 0.4, 'medium' to 0.75, then 'big'. */
export const pulseSize = (strength) => (strength < 0.4 ? 'small' : strength <= 0.75 ? 'medium' : 'big');

/** Walks through a run's flashes: flash k of a shape covers these zones. Random never repeats a zone in a row. */
export class ShapeWalker {
  constructor(seed = 1) {
    this.seed = seed >>> 0;
    this.k = -1;
    this.q = this.seed % ZONES;
  }

  restart(seed) {
    this.seed = (seed ?? this.seed + 1) >>> 0;
    this.k = -1;
    this.q = this.seed % ZONES;
  }

  hash(k) {
    let a = (this.seed + Math.imul(k + 1, 0x9e3779b1)) >>> 0;
    a = Math.imul(a ^ (a >>> 15), a | 1);
    a ^= a + Math.imul(a ^ (a >>> 7), a | 61);
    return (a ^ (a >>> 14)) >>> 0;
  }

  zones(shape, k) {
    if (!(k >= 0)) return 0;
    if (shape === 'split') return k % 2 === 0 ? 0b0011 : 0b1100;
    if (shape === 'segments') return 1 << (k % ZONES);
    if (shape === 'centre') return k % 2 === 0 ? 0b0110 : 0b1001;
    if (shape === 'random') {
      if (k < this.k || k - this.k > 64) {
        this.k = k - 1;
        this.q = this.hash(k) % ZONES;
      }
      while (this.k < k) {
        this.k++;
        this.q = this.k === 0 ? this.seed % ZONES : (this.q + 1 + (this.hash(this.k) % (ZONES - 1))) % ZONES;
      }
      return 1 << this.q;
    }
    return ALL_ZONES;
  }
}

/** Picks the zones of small and medium flashes: a small one never lands on the zone of the last small one, a medium one alternates sides. */
export class PulsePicker {
  constructor(seed = 7) {
    this.walker = new ShapeWalker(seed);
    this.lastSmall = -1;
    this.side = 1;
    this.count = 0;
  }

  pick(size) {
    if (size === 'big') return ALL_ZONES;
    if (size === 'medium') {
      this.side ^= 1;
      return this.side ? 0b1100 : 0b0011;
    }
    let bits = this.walker.zones('random', this.count++);
    if (bits === 1 << this.lastSmall) bits = 1 << ((this.lastSmall + 1) % ZONES);
    this.lastSmall = Math.log2(bits);
    return bits;
  }
}
