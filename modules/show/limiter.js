export const FLASH_LIMITS = { off: 3, soft: 4, full: 10 };

const SWING = 0.1;
// When a mean is worked out rather than measured, a rise this close to SWING is held back as if it were one:
// the shown Float32 values can add up to a hair more.
const CAREFUL_RISE = SWING - 2e-7;
const BRIGHT_TROUGH = 0.8;
// Slightly over one second so float rounding can never push a flash out of the window.
const WINDOW = 1.002;
const HISTORY = 16;
const MIN_ZONE_LEDS = 8;
const ZONES = 4;
const MAX_ROUNDS = 8;

const clampInPlace = (rgb, length) => {
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const v = rgb[i];
    const c = v > 0 ? (v < 1 ? v : 1) : 0;
    rgb[i] = c;
    sum += c;
  }
  return sum;
};

/** What a system draws to while it is being blended: only clamps to 0..1, never limits. */
export const UNLIMITED = {
  limit(rgb, length) {
    clampInPlace(rgb, length);
    return 1;
  },
};

// A flash is a rise of at least SWING in mean linear light from a trough below
// BRIGHT_TROUGH that followed a fall of at least SWING. When a rise would break
// the per-second limit the frame is scaled so it stays just under the rise threshold.
//
// One FlashLimiter watches one region (the whole strip, or one quarter). Deciding and remembering
// are separate steps so that several regions can agree on one frame before any of them remembers it.
export class FlashLimiter {
  constructor() {
    this.falling = true;
    this.reference = NaN;
    this.lastTime = -Infinity;
    this.rises = new Float64Array(HISTORY);
    this.riseCount = 0;
    this.zoneLimiters = null;
    this.parts = null;
    this.partLimiters = null;
  }

  /**
   * Segments of the strip, `[{ from, to }]` in LEDs of the show line, or null for none. With segments, each one is
   * limited too, as well as the whole strip (and the quarters of a zoned system), see limitParts().
   */
  setParts(parts) {
    this.parts = parts?.length ? parts : null;
    this.partLimiters = null;
  }

  recentRises(time) {
    let count = 0;
    for (let i = 0; i < this.riseCount; i++) if (this.rises[i] > time - WINDOW) count++;
    return count;
  }

  recordRise(time) {
    let kept = 0;
    for (let i = 0; i < this.riseCount; i++) {
      if (this.rises[i] > time - WINDOW) this.rises[kept++] = this.rises[i];
    }
    this.rises[kept++] = time;
    this.riseCount = kept;
  }

  // The highest mean this region may show now: Infinity when `mean` passes as it is. Changes nothing.
  ceiling(mean, time, maxPerSecond, rise = SWING) {
    if (Number.isNaN(this.reference) || !this.falling) return Infinity;
    if (time < this.lastTime) time = this.lastTime;
    if (mean < this.reference || mean - this.reference < rise) return Infinity;
    if (this.reference >= BRIGHT_TROUGH || this.recentRises(time) < maxPerSecond) return Infinity;
    return this.reference + SWING * 0.99;
  }

  // Remembers a mean that was shown, which must be one that ceiling() lets through.
  observe(mean, time) {
    if (time < this.lastTime) time = this.lastTime;
    this.lastTime = time;
    if (Number.isNaN(this.reference)) this.reference = mean;

    if (!this.falling) {
      if (mean > this.reference) this.reference = mean;
      else if (this.reference - mean >= SWING) {
        this.falling = true;
        this.reference = mean;
      }
      return;
    }
    if (mean < this.reference) {
      this.reference = mean;
      return;
    }
    if (mean - this.reference < SWING) return;
    if (this.reference < BRIGHT_TROUGH) this.recordRise(time);
    this.falling = false;
    this.reference = mean;
  }

  // Clamps rgb[0..length) to 0..1, limits it in place and returns the scale applied.
  // With zones, each quarter of the strip is limited too, as well as the whole strip; see limitZones().
  limit(rgb, length, time, maxPerSecond, { zones = false } = {}) {
    if (!this.zoneLimiters) this.zoneLimiters = Array.from({ length: ZONES }, () => new FlashLimiter());
    const leds = Math.floor(length / 3);
    const quartered = leds >= MIN_ZONE_LEDS;
    if (this.parts) return this.limitParts(rgb, length, leds, time, maxPerSecond, zones && quartered);
    if (zones && quartered) return this.limitZones(rgb, length, leds, time, maxPerSecond);
    const mean = clampInPlace(rgb, length) / length;
    const cap = this.ceiling(mean, time, maxPerSecond);
    let scale = 1;
    if (cap !== Infinity) {
      scale = cap / mean;
      for (let i = 0; i < length; i++) rgb[i] *= scale;
      this.lastTime = Math.max(this.lastTime, time);
    } else {
      this.observe(mean, time);
    }
    // Quarters stay up to date, so a switch to a zoned system finds their real history.
    if (quartered) {
      const means = quarterMeans(rgb, leds);
      for (let z = 0; z < ZONES; z++) this.zoneLimiters[z].observe(means[z], time);
    }
    return scale;
  }

  // Every quarter and the whole strip must pass, and each is judged on what is really shown. The
  // whole-strip scale shrinks every quarter, which can make a quarter rise again later, so the
  // quarters are never judged first and the whole strip second. Instead all five are settled together:
  // each pass only ever turns things down, a limiter that passes keeps passing as things get dimmer,
  // so this ends after at most five changes. Only then does each remember what it will show.
  limitZones(rgb, length, leds, time, maxPerSecond) {
    const mean = clampInPlace(rgb, length) / length;
    const raw = quarterMeans(rgb, leds);
    const share = [0, 1, 2, 3].map((z) => (quarterEnd(leds, z) - quarterStart(leds, z)) / leds);
    const own = new Float64Array(ZONES).fill(1);
    let whole = 1;
    const shown = (z) => whole * own[z] * raw[z];
    const wholeMean = () => (own.every((v) => v === 1) ? mean * whole : whole * raw.reduce((sum, m, z) => sum + m * own[z] * share[z], 0));
    for (let round = 0; round < MAX_ROUNDS; round++) {
      let changed = false;
      for (let z = 0; z < ZONES; z++) {
        const m = shown(z);
        const cap = this.zoneLimiters[z].ceiling(m, time, maxPerSecond, CAREFUL_RISE);
        if (cap !== Infinity) {
          own[z] *= cap / m;
          changed = true;
        }
      }
      const m = wholeMean();
      const cap = this.ceiling(m, time, maxPerSecond, CAREFUL_RISE);
      if (cap !== Infinity) {
        whole *= cap / m;
        changed = true;
      }
      if (!changed) break;
    }
    let average = 0;
    for (let z = 0; z < ZONES; z++) {
      const scale = whole * own[z];
      average += scale * share[z];
      if (scale === 1) continue;
      for (let i = quarterStart(leds, z) * 3; i < quarterEnd(leds, z) * 3; i++) rgb[i] *= scale;
    }
    // Each limiter remembers what is really shown, measured from the stored values.
    const measured = quarterMeans(rgb, leds);
    for (let z = 0; z < ZONES; z++) this.zoneLimiters[z].observe(measured[z], time);
    let sum = 0;
    for (let i = 0; i < length; i++) sum += rgb[i];
    this.observe(sum / length, time);
    return average;
  }

  // The same settling as limitZones() for any set of overlapping regions: the whole strip, every segment and, for a zoned
  // system, every quarter. A region's shown mean is worked out from the raw frame times the scales of every region
  // an LED is in, so a turn-down anywhere is seen by all the others, and the passes only ever turn things down.
  limitParts(rgb, length, leds, time, maxPerSecond, quartered) {
    clampInPlace(rgb, length);
    const quarters = leds >= MIN_ZONE_LEDS ? Array.from({ length: ZONES }, (_, z) => ({ from: quarterStart(leds, z), to: quarterEnd(leds, z) })) : [];
    const spans = [{ from: 0, to: leds }, ...this.parts, ...quarters];
    this.partLimiters ??= spans.slice(1).map(() => new FlashLimiter());
    const limiters = [this, ...this.partLimiters];
    const active = spans.map((_, r) => r < spans.length - quarters.length || quartered);
    const raw = Float32Array.from(rgb.subarray(0, length));
    const scale = new Float64Array(spans.length).fill(1);
    const seen = new Float64Array(leds);
    const shownMeans = () => {
      seen.fill(1);
      spans.forEach((span, r) => {
        if (scale[r] === 1) return;
        for (let i = span.from; i < span.to; i++) seen[i] *= scale[r];
      });
      return spans.map((span) => {
        let sum = 0;
        for (let i = span.from; i < span.to; i++) sum += (raw[i * 3] + raw[i * 3 + 1] + raw[i * 3 + 2]) * seen[i];
        return sum / ((span.to - span.from) * 3);
      });
    };
    const rounds = MAX_ROUNDS + spans.length * 2;
    for (let round = 0; round < rounds; round++) {
      let changed = false;
      for (let r = 0; r < spans.length; r++) {
        if (!active[r]) continue;
        const m = shownMeans()[r];
        const cap = limiters[r].ceiling(m, time, maxPerSecond, CAREFUL_RISE);
        if (cap !== Infinity) {
          scale[r] *= cap / m;
          changed = true;
        }
      }
      if (!changed) break;
    }
    shownMeans();
    let before = 0;
    let after = 0;
    for (let i = 0; i < leds; i++) {
      for (let c = 0; c < 3; c++) {
        before += raw[i * 3 + c];
        rgb[i * 3 + c] = raw[i * 3 + c] * seen[i];
        after += rgb[i * 3 + c];
      }
    }
    // Each limiter remembers what is really shown, measured from the stored values.
    spans.forEach((span, r) => {
      let sum = 0;
      for (let i = span.from * 3; i < span.to * 3; i++) sum += rgb[i];
      limiters[r].observe(sum / ((span.to - span.from) * 3), time);
    });
    return before > 0 ? after / before : 1;
  }
}

const quarterStart = (leds, z) => Math.floor((z * leds) / ZONES);
const quarterEnd = (leds, z) => Math.floor(((z + 1) * leds) / ZONES);

function quarterMeans(rgb, leds) {
  const means = new Float64Array(ZONES);
  for (let z = 0; z < ZONES; z++) {
    const from = quarterStart(leds, z) * 3;
    const to = quarterEnd(leds, z) * 3;
    let sum = 0;
    for (let i = from; i < to; i++) sum += rgb[i];
    means[z] = sum / (to - from);
  }
  return means;
}
