const SILENCE_AFTER = 0.8;
const SOUND_CAP = 10;
const GAP_FORGIVEN = 2.5;
const GAP_COST = 2;
const BASS_PRESENT = 0.2;
const BASS_HOLD_SECONDS = 0.5;
const ARM_WINDOW = 0.25;
const MIN_DROP_GAP = 6;
// A bass return only counts as a drop once mid and high sounds start too (summed onset size); a lone deep hit does not.
const CONFIRM_SECONDS = 0.3;
const CONFIRM_BEATS = 0.75;
const CONFIRM_MIN = 0.2;
const CONFIRM_BODY = 0.22;
const CONFIRM_SKIP = 0.08;
const HIT_TAIL = 1.5;
// A louder part that holds for this long is a drop even with no bass gap before it.
const STEP_HOLD = 0.4;
const STEP_SOUND = 9;
const STEP_ONSET = 0.1;
const DROP_HOLD = 8;
const TICK_SECONDS = 0.1;
const TREND_TICKS = 15;
const HISTORY_TICKS = 2 * TREND_TICKS;
const SURGE_WINDOW_START = 38;
const SURGE_WINDOW_END = 8;
const BUILD_ENTER = 0.35;
const BUILD_LEAVE = 0.2;
const BUILD_BASS_GONE = 1.2;
// Sparse bass lines leave gaps of about a second inside a groove; only a longer one is a calm part.
const CALM_AFTER = 2;

const clamp01 = (v) => Math.min(1, Math.max(0, v));

function mean(values, from, to) {
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i];
  return sum / (to - from);
}

export class MomentTracker {
  constructor(frameSeconds) {
    this.dt = frameSeconds;
    this.framesPerTick = Math.round(TICK_SECONDS / frameSeconds);
    this.moment = 'silence';
    this.build = 0;
    this.silentTime = 0;
    this.quietTime = 0;
    this.bassGoneTime = 0;
    this.soundSeconds = 0;
    this.bassAbsent = 0;
    this.bassHold = 0;
    this.holdDecay = Math.exp(-frameSeconds / BASS_HOLD_SECONDS);
    this.armedUntil = -Infinity;
    this.armedTime = 0;
    this.pending = null;
    this.armAbsent = 0;
    this.tailUntil = -Infinity;
    this.stepSince = null;
    this.stepStart = null;
    this.stepBody = 0;
    this.lastDrop = -Infinity;
    this.dropUntil = -Infinity;
    this.fastLoud = 0;
    this.fastAlpha = 1 - Math.exp(-frameSeconds / 0.12);
    this.buildTarget = 0;
    this.attack = 1 - Math.exp(-frameSeconds / 0.4);
    this.release = 1 - Math.exp(-frameSeconds / 1.5);
    this.tickFrames = 0;
    this.tickLoud = 0;
    this.tickBright = 0;
    this.tickOnsets = 0;
    this.loudTicks = [];
    this.brightTicks = [];
    this.onsetTicks = [];
    this.surgeReference = 0;
  }

  // Returns a drop { time, strength } or null.
  update(f, sensitivity, expectDrop) {
    const bias = 0.5 - Math.min(1, Math.max(0, sensitivity));
    let absentNeeded = 1.7 * (1 + 0.6 * bias);
    let strongBass = 0.5 * (1 + 0.4 * bias);
    let surgeRatio = 2.2 * (1 + 0.5 * bias);
    let soundNeeded = 3;
    if (expectDrop) {
      absentNeeded *= 0.5;
      strongBass *= 0.8;
      surgeRatio *= 0.75;
      soundNeeded = 1.5;
    }

    if (f.sound) {
      this.silentTime = 0;
      this.soundSeconds = Math.min(SOUND_CAP, this.soundSeconds + this.dt);
    } else {
      this.silentTime += this.dt;
      this.soundSeconds =
        this.silentTime >= GAP_FORGIVEN ? 0 : Math.max(0, this.soundSeconds - GAP_COST * this.dt);
    }
    this.bassHold = Math.max(f.bass, this.bassHold * this.holdDecay);
    this.bassGoneTime = this.bassHold < BASS_PRESENT ? this.bassGoneTime + this.dt : 0;
    this.fastLoud += (f.loudness - this.fastLoud) * this.fastAlpha;
    this.accumulateTick(f);

    let drop = null;
    const ready = f.time - this.lastDrop >= MIN_DROP_GAP && this.soundSeconds >= soundNeeded;
    const inTail = f.time < this.tailUntil;
    if (f.bass >= BASS_PRESENT) {
      if (this.bassAbsent >= absentNeeded && !this.pending && (!inTail || f.kickStrength > 0)) {
        this.armedUntil = f.time + ARM_WINDOW;
        this.armedTime = f.onsetTime;
        this.armAbsent = this.bassAbsent;
      }
      if (!this.pending && !inTail) this.bassAbsent = 0;
    } else {
      this.bassAbsent += this.dt;
    }
    if (this.pending) drop = this.confirm(f);
    else if (ready && f.time <= this.armedUntil && f.bass >= strongBass) {
      this.pending = { time: this.armedTime, strength: clamp01(0.5 + f.bass * 0.5), started: f.time, absent: this.armAbsent, body: 0 };
      this.armedUntil = -Infinity;
    }
    const stepped = this.stepHeld(f, surgeRatio) && ready;
    if (!drop && stepped) {
      drop = { time: this.stepStart, strength: clamp01(this.fastLoud / this.surgeReference / (2 * surgeRatio)) };
    } else if (
      !drop &&
      !this.pending &&
      ready &&
      f.bass >= 0.4 &&
      (f.kickStrength >= 0.5 || f.hit) &&
      this.surgeReference > 0 &&
      this.fastLoud / this.surgeReference >= surgeRatio
    ) {
      drop = { time: f.onsetTime, strength: clamp01(this.fastLoud / this.surgeReference / (2 * surgeRatio)) };
    }
    if (drop) {
      this.lastDrop = f.time;
      this.dropUntil = f.time + DROP_HOLD;
      this.armedUntil = -Infinity;
      this.pending = null;
      this.stepSince = null;
      this.stepStart = null;
      this.stepBody = 0;
      this.build = 0;
      this.buildTarget = 0;
    }

    const smoothing = this.buildTarget > this.build ? this.attack : this.release;
    this.build += (this.buildTarget - this.build) * smoothing;
    const quiet = this.bassHold < 0.15 || this.fastLoud < 0.2 * f.loudnessPeak;
    this.quietTime = quiet ? this.quietTime + this.dt : 0;
    if (this.silentTime >= SILENCE_AFTER) {
      this.moment = 'silence';
      this.build = 0;
    } else if (f.time < this.dropUntil) {
      this.moment = 'drop';
    } else if (this.build >= (this.moment === 'build' ? BUILD_LEAVE : BUILD_ENTER)) {
      this.moment = 'build';
    } else if (quiet && (this.moment !== 'groove' || this.quietTime >= CALM_AFTER)) {
      this.moment = 'calm';
    } else {
      this.moment = 'groove';
    }
    return drop;
  }

  // Waits a moment after a strong bass return for other sounds to follow it.
  confirm(f) {
    const p = this.pending;
    if (f.time - p.started > CONFIRM_SKIP) p.body += f.body;
    if (p.body >= CONFIRM_BODY || f.hit) {
      this.pending = null;
      return { time: p.time, strength: p.strength };
    }
    if (f.time - p.started > Math.max(CONFIRM_MIN, Math.min(CONFIRM_SECONDS, CONFIRM_BEATS * f.beatSeconds))) {
      this.bassAbsent = p.absent + (f.time - p.started);
      this.tailUntil = f.time + HIT_TAIL;
      this.pending = null;
    }
    return null;
  }

  // The sound has been far louder than the last few seconds for a short while.
  stepHeld(f, ratio) {
    const surging = this.soundSeconds >= STEP_SOUND && this.surgeReference > 0 && this.bassHold >= 0.4 && this.fastLoud >= ratio * this.surgeReference;
    if (!surging) {
      this.stepSince = null;
      this.stepStart = null;
      this.stepBody = 0;
      return false;
    }
    this.stepSince ??= f.onsetTime;
    this.stepBody += f.body;
    if (this.stepStart === null && f.body >= STEP_ONSET) this.stepStart = f.onsetTime;
    return f.time - this.stepSince >= STEP_HOLD && this.stepStart !== null && this.stepBody >= CONFIRM_BODY;
  }

  accumulateTick(f) {
    this.tickFrames++;
    this.tickLoud += f.loudness;
    this.tickBright += f.brightness;
    this.tickOnsets += f.onsets;
    if (this.tickFrames < this.framesPerTick) return;
    this.loudTicks.push(this.tickLoud / this.tickFrames);
    this.brightTicks.push(this.tickBright / this.tickFrames);
    this.onsetTicks.push(this.tickOnsets);
    this.tickFrames = 0;
    this.tickLoud = 0;
    this.tickBright = 0;
    this.tickOnsets = 0;
    const keep = Math.max(HISTORY_TICKS, SURGE_WINDOW_START + 2);
    if (this.loudTicks.length > keep) {
      this.loudTicks.shift();
      this.brightTicks.shift();
      this.onsetTicks.shift();
    }
    const n = this.loudTicks.length;
    if (n >= SURGE_WINDOW_START) {
      this.surgeReference = mean(this.loudTicks, n - SURGE_WINDOW_START, n - SURGE_WINDOW_END);
    }
    this.buildTarget = this.bassGoneTime >= BUILD_BASS_GONE && n >= HISTORY_TICKS ? this.buildTrend(f.loudnessPeak) : 0;
  }

  buildTrend(loudnessPeak) {
    const n = this.loudTicks.length;
    const mid = n - TREND_TICKS;
    const start = mid - TREND_TICKS;
    const epsilon = 0.05 * loudnessPeak;
    const loud = Math.log((mean(this.loudTicks, mid, n) + epsilon) / (mean(this.loudTicks, start, mid) + epsilon)) / 0.5;
    const bright = (mean(this.brightTicks, mid, n) - mean(this.brightTicks, start, mid)) / 0.15;
    const density = (mean(this.onsetTicks, mid, n) - mean(this.onsetTicks, start, mid)) * TREND_TICKS / 6;
    return clamp01(Math.max(loud, bright, density));
  }
}
