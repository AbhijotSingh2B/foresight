import { FLASH_LIMITS } from './limiter.js';
import { clamp, smoothstep, toLinear } from './util.js';

export const DARK_TIME = 0.05;
export const FADE_TIME = 0.4;
export const MAX_LENGTH = 4;
export const AUTO_GAP = 8;

const SAFETY = 0.9;
const BEAT_DIVISIONS = [4, 2, 1, 0.5];
const EPSILON = 1e-9;

const swellPeriod = (period) => clamp(period * 2, 0.8, 2);

// Fastest division of the beat that stays under the mode's flash limit.
export function flashRate(period, mode) {
  const limit = FLASH_LIMITS[mode] * SAFETY;
  for (const perBeat of BEAT_DIVISIONS) {
    if (perBeat / period <= limit) return perBeat / period;
  }
  return 0.5 / period;
}

// One strobe sequence: dark, white flashes, then a fade back. Each step()
// leaves the share of the base effect in baseGain and the white strobe
// envelope in white. Mode 'off' swaps flashes for slow white swells.
export class Strobe {
  constructor() {
    this.active = false;
    this.holding = false;
    this.strobing = false;
    this.baseGain = 1;
    this.lastGain = 0;
    this.white = 0;
    this.index = -1; // Which flash of the run is lit now (0 for the first), or -1 while dark.
    this.start = 0;
    this.end = 0;
    this.cooldownFrom = -Infinity;
    this.mode = 'full';
    this.anchor = 0;
    this.flashPeriod = 1;
    this.onTime = 0.05;
  }

  begin(t, { period, mode, energy, hold }) {
    this.active = true;
    this.holding = hold;
    this.start = t;
    const length = mode === 'off' ? 2 * swellPeriod(period) : (1 + energy) * 4 * period;
    this.end = hold ? Infinity : t + Math.min(MAX_LENGTH, length);
    this.cooldownFrom = this.end + FADE_TIME;
    this.tune(mode === 'off' ? t : t + DARK_TIME, period, mode);
  }

  hold(t, options) {
    if (this.active && t < this.end) this.holding = true;
    else this.begin(t, { ...options, hold: true });
    this.end = Infinity;
    this.cooldownFrom = Infinity;
  }

  release(t) {
    if (!this.holding) return;
    this.holding = false;
    this.end = Math.max(t, this.start);
    this.cooldownFrom = this.end + FADE_TIME;
  }

  tune(anchor, period, mode) {
    this.mode = mode;
    this.anchor = anchor;
    if (mode === 'off') {
      this.flashPeriod = swellPeriod(period);
    } else {
      this.flashPeriod = 1 / flashRate(period, mode);
      this.onTime = clamp(0.3 * this.flashPeriod, 0.035, 0.07);
    }
  }

  step(t, mode, period) {
    this.white = 0;
    this.index = -1;
    this.strobing = false;
    this.baseGain = 1;
    if (!this.active) return;
    if (t >= this.end) {
      const age = t - this.end;
      if (age >= FADE_TIME) this.active = false;
      else this.baseGain = this.lastGain + (1 - this.lastGain) * toLinear(smoothstep(0, FADE_TIME, age));
      return;
    }
    this.strobing = true;
    if (mode !== this.mode) this.tune(t, period, mode);
    const sinceAnchor = t - this.anchor;
    if (this.mode === 'off') {
      const swell = Math.pow(Math.sin((Math.PI * (sinceAnchor % this.flashPeriod)) / this.flashPeriod), 2);
      this.baseGain = 1 - 0.65 * swell;
      this.lastGain = this.baseGain;
      this.white = 0.75 * swell;
      this.index = Math.max(0, Math.floor(sinceAnchor / this.flashPeriod));
      return;
    }
    this.baseGain = 0;
    this.lastGain = 0;
    if (sinceAnchor >= -EPSILON && sinceAnchor % this.flashPeriod < this.onTime) {
      this.white = 1;
      this.index = Math.max(0, Math.floor((sinceAnchor + EPSILON) / this.flashPeriod));
    }
  }
}
