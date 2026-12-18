import { BaseSystem, FlashLimiter } from '../index.js';
import { Show } from '../index.js';
import { flashTimes, quarterMean, rgbMean, worstWindow } from './helpers.js';

// ---- Test systems, injected into Show through its `systems` option.

const entry = (id, Class, patterns = true) => ({ id, name: id, description: id, patterns, create: (options) => new Class(options) });

// Draws one steady level in every LED, so a blend between two of them is easy to read.
const steady = (level, id) => class extends BaseSystem {
  draw(t, dt, left, gain) {
    this.base.fill(level * gain);
    return 0;
  }

  effectName() {
    return id;
  }
};

// Opposite halves flash in turn, 20 times a second. Every quarter flashes 10 times a second, the whole strip never.
class Halves extends BaseSystem {
  draw(t, dt, left, gain) {
    const first = Math.floor(t * 20) % 2 === 0;
    for (let i = 0; i < this.count; i++) {
      const lit = (i < this.count / 2) === first ? 1 : 0;
      for (let ch = 0; ch < 3; ch++) this.base[i * 3 + ch] = lit * gain;
    }
    return 0;
  }
}

// Each quarter flashes at its own rate, so the whole strip and the quarters disagree all the time.
class Quarters extends BaseSystem {
  draw(t, dt, left, gain) {
    for (let i = 0; i < this.count; i++) {
      const z = Math.min(3, Math.floor((i * 4) / this.count));
      const lit = z === 0 ? 0.5 : Math.floor(t * (8 + z * 3) + z) % 2;
      for (let ch = 0; ch < 3; ch++) this.base[i * 3 + ch] = lit * gain;
    }
    return 0;
  }
}

class Unzoned extends Quarters {
  get zones() {
    return false;
  }
}

export const TEST_SYSTEMS = [entry('lo', steady(0.2, 'lo')), entry('hi', steady(0.7, 'hi')), entry('mid', steady(0.45, 'mid')), entry('halves', Halves), entry('quarters', Quarters), entry('unzoned', Unzoned), entry('unzoned2', Unzoned)];

export const showOf = (settings = {}, systems = TEST_SYSTEMS) => new Show({ count: 32, systems, settings: { brightness: 1, ...settings } });

// Counts flashes with the independent counter on the whole strip and on each quarter of the OUTPUT.
export class Observer {
  constructor() {
    this.times = [];
    this.means = [[], [], [], [], []];
  }

  add(t, rgb) {
    this.times.push(t);
    this.means[0].push(rgbMean(rgb));
    for (let z = 0; z < 4; z++) this.means[z + 1].push(quarterMean(rgb, z));
  }

  flashes(region) {
    return flashTimes(this.times, this.means[region]);
  }

  worst(limit) {
    return [0, 1, 2, 3, 4].map((region) => worstWindow(this.flashes(region), () => limit));
  }
}

