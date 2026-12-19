// Delayed mode, show side. The analyser hears the music `d` seconds before the listener does, so the
// show is drawn for the moment the listener is hearing: now - d. These two small parts do the work.

export const DELAY_RANGE = { min: 0.5, max: 3 };
export const DELAY_DEFAULT = 1.5;

// Light timing in milliseconds: positive fires the lights later. Live mode can only go later, so it starts at 0.
export const TIMING_RANGE = { min: -300, max: 300 };
export const TIMING_MODES = ['live', 'delayed'];
export const validTiming = (v) => Number.isInteger(v) && v >= TIMING_RANGE.min && v <= TIMING_RANGE.max;
export const clampTiming = (mode, ms) => Math.max(mode === 'live' ? 0 : TIMING_RANGE.min, Math.min(TIMING_RANGE.max, ms));

const LEVELS = ['bass', 'low', 'mid', 'high', 'air'];
const FIELDS = LEVELS.length + 8; // levels, vocals, sub, build, bpm, period, confidence, locked, beat
const VOCALS = 5;
const SUB = 6;
const BUILD = 7;
const BPM = 8;
const PERIOD = 9;
const CONFIDENCE = 10;
const LOCKED = 11;
const BEAT = 12;
const CAPACITY = 512; // 12 s at 40 frames a second

/**
 * What the analyser said each frame, in a ring of fixed size: no allocation per frame.
 * The oldest entry is dropped when it is full. Times only ever go forward.
 */
export class History {
  constructor(capacity = CAPACITY) {
    this.capacity = capacity;
    this.times = new Float64Array(capacity);
    this.values = new Float64Array(capacity * FIELDS);
    this.moments = new Array(capacity).fill('calm');
    this.clear();
  }

  clear() {
    this.start = 0;
    this.size = 0;
  }

  get oldest() {
    return this.size ? this.times[this.start] : NaN;
  }

  get newest() {
    return this.size ? this.times[(this.start + this.size - 1) % this.capacity] : NaN;
  }

  /** `music` is shaped like the Analyser; `beat` is its beat number at this moment. */
  record(time, music, beat) {
    if (this.size && !(time > this.newest)) return;
    let slot;
    if (this.size < this.capacity) slot = (this.start + this.size++) % this.capacity;
    else {
      slot = this.start;
      this.start = (this.start + 1) % this.capacity;
    }
    const v = this.values;
    const o = slot * FIELDS;
    const num = (x, fallback) => (Number.isFinite(x) ? x : fallback);
    LEVELS.forEach((key, i) => { v[o + i] = num(music.levels?.[key], 0); });
    v[o + VOCALS] = num(music.vocals, NaN);
    v[o + SUB] = num(music.sub, NaN);
    v[o + BUILD] = num(music.build, 0);
    v[o + BPM] = num(music.tempo?.bpm, 0);
    v[o + PERIOD] = num(music.tempo?.period, 0);
    v[o + CONFIDENCE] = num(music.tempo?.confidence, 0);
    v[o + LOCKED] = music.tempo?.locked ? 1 : 0;
    v[o + BEAT] = num(beat, NaN);
    this.moments[slot] = music.moment;
    this.times[slot] = time;
  }

  // The newest entry at or before `time`, as an offset from `start`; -1 if there is none.
  #find(time) {
    let lo = 0;
    let hi = this.size - 1;
    if (hi < 0 || time < this.times[this.start]) return -1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.times[(this.start + mid) % this.capacity] <= time) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /**
   * What was heard at `time`, shaped like the Analyser, or null before the first entry (the listener
   * has heard nothing yet). Levels and build blend between frames; moment and tempo come from the
   * frame before, and the beat number carries on from there at that frame's tempo.
   */
  at(time) {
    const i = this.#find(time);
    if (i < 0) return null;
    const a = (this.start + i) % this.capacity;
    const b = i + 1 < this.size ? (a + 1) % this.capacity : a;
    const span = this.times[b] - this.times[a];
    const f = span > 0 ? Math.min(1, Math.max(0, (time - this.times[a]) / span)) : 0;
    const v = this.values;
    const mix = (k) => v[a * FIELDS + k] + (v[b * FIELDS + k] - v[a * FIELDS + k]) * f;
    const levels = {};
    LEVELS.forEach((key, k) => { levels[key] = mix(k); });
    const period = v[a * FIELDS + PERIOD];
    const beat = v[a * FIELDS + BEAT];
    const from = this.times[a];
    const out = {
      levels,
      moment: this.moments[a],
      build: mix(BUILD),
      tempo: {
        bpm: v[a * FIELDS + BPM],
        period,
        confidence: v[a * FIELDS + CONFIDENCE],
        locked: v[a * FIELDS + LOCKED] === 1,
        // The beat number at that frame, carried on at that frame's tempo.
        beatAt: (t) => (Number.isFinite(beat) ? beat + (period > 0 ? (t - from) / period : 0) : NaN),
      },
    };
    const vocals = v[a * FIELDS + VOCALS];
    const sub = v[a * FIELDS + SUB];
    if (Number.isFinite(vocals)) out.vocals = vocals;
    if (Number.isFinite(sub)) out.sub = sub;
    return out;
  }
}

/** The silence the listener hears before the first delayed sound arrives. */
export const NOTHING_YET = Object.freeze({
  levels: Object.freeze({ bass: 0, low: 0, mid: 0, high: 0, air: 0 }),
  moment: 'silence',
  build: 0,
  tempo: Object.freeze({ bpm: 0, period: 0.5, confidence: 0, locked: false, beatAt: () => NaN }),
});

/**
 * How far the lag is behind now. It follows the wanted delay without ever running time backwards or
 * skipping more than a fraction of a frame: its speed is limited to `maxRate` seconds per second and
 * eases in and out. A change of 0.5 s takes about 1 s; a change of 3 s takes about 4 s.
 */
export class LagEase {
  constructor({ maxRate = 0.9, accel = 4, maxStep = 0.025 } = {}) {
    Object.assign(this, { maxRate, accel, maxStep });
    this.lag = 0;
    this.target = 0;
    this.rate = 0;
  }

  get settled() {
    return this.lag === this.target;
  }

  /** Moves by `dt` seconds of now-time; returns the lag. */
  step(dt) {
    if (this.settled) return this.lag;
    const step = Math.min(Math.max(dt, 0), this.maxStep);
    const gap = this.target - this.lag;
    if (Math.abs(gap) < 0.002 && Math.abs(this.rate) < 0.05) {
      this.lag = this.target;
      this.rate = 0;
      return this.lag;
    }
    const wanted = Math.sign(gap) * Math.min(this.maxRate, Math.sqrt(2 * this.accel * Math.abs(gap)));
    const change = this.accel * step;
    this.rate += Math.max(-change, Math.min(change, wanted - this.rate));
    const next = this.lag + this.rate * step;
    // Never run past the target; never a negative lag.
    this.lag = Math.max(0, gap > 0 ? Math.min(next, this.target) : Math.max(next, this.target));
    if (this.lag === this.target) this.rate = 0;
    return this.lag;
  }
}
