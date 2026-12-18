import { repeatRun } from './repeat.js';

const SILENCE_AFTER = 0.8;
const SOUND_CAP = 10;
const GAP_FORGIVEN = 2.5;
const GAP_COST = 2;
const BASS_PRESENT = 0.2;
const BASS_HOLD_SECONDS = 0.5;
const ARM_WINDOW = 0.25;
// One drop per 16 s, unless song memory says another is due now.
const MIN_DROP_GAP = 16;
const MIN_DROP_GAP_KNOWN = 6;
// A drop needs real contrast with the last 8 s: a build, a bass gap clearly longer than the usual ones, or much more energy.
const CONTRAST_SECONDS = 8;
const CONTRAST_LOUDER = 1.5;
const GAP_LONGER = 1.5;
const MIN_HISTORY_TICKS = 50;
const SUSTAINED_HISTORY_TICKS = 80;
const SETTLED_TICKS = 100;
const GAPS_KEEP_SECONDS = 24;
const PRIOR_SKIP_TICKS = 5;
// A mood holds this long (2 bars, or 4 s with no tempo) before it may change; silence and drops are never held back.
const HOLD_BARS = 2;
const HOLD_UNLOCKED = 4;
const HOLD_MAX = 9;
// Songs without EDM drops: a cut to silence and back, the first big bass note after a quiet part, a beat switch.
const CUT_MIN = 0.3;
const CUT_MAX = 2.4;
const CUT_RUN = 6;
const CUT_WINDOW = 0.6;
const QUIET_PART = 4;
const BIG_BASS = 0.5;
const BIG_LOUDER = 1.8;
const BIG_CONFIRM = 0.15;
const BIG_GIVE_UP = 0.45;
const SWITCH_RECENT = 8;
const SWITCH_BEFORE = 60;
const SWITCH_BRIGHT = 0.12;
const SWITCH_DENSITY = 0.6;
const SWITCH_LOUD = 0.9;
const SWITCH_STEADY = 0.5;
// Slow builds: longer windows, kept rising until the part ends.
const SLOW_TICKS = 40;
const SLOW_NO_BASS_GAP = 0.55;
const BUILD_FALL = 0.6;
const FALL_WINDOW = 10;
const DEFAULT_BAR_TICKS = 40;
// While a pattern keeps repeating accents, a build must also be clearly above the bars before it.
const REPEAT_MEMORY = 12;
const RISING_TICKS = 10;
// An onset this close to a repeated accent is that accent.
const REPEAT_BEFORE = 0.3;
const REPEAT_AFTER = 0.55;
const RISE_SPAN = 40;
const RISE_BASE_START = 120;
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
const KEEP_TICKS = 150;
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
    this.priorMean = 0;
    this.gaps = [];
    this.lastBuildAt = -Infinity;
    this.momentSince = 0;
    this.runSeconds = 0;
    this.cutUntil = -Infinity;
    this.quietBase = 0;
    this.bigPending = null;
    this.bigTimes = [];
    this.switched = null;
    this.buildHeld = false;
    this.buildPeakLoud = 0;
    this.fallTicks = 0;
    this.risingTicks = 0;
    this.trendSeen = 0;
    this.repeatSeenAt = -Infinity;
    this.quietNow = false;
    this.quietWas = 0;
    this.armContrast = false;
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
      if (this.silentTime >= CUT_MIN && this.silentTime <= CUT_MAX && this.runSeconds >= CUT_RUN) {
        this.cutUntil = f.time + CUT_WINDOW;
        this.runSeconds = 0;
      } else if (this.silentTime > CUT_MAX) this.runSeconds = 0;
      this.runSeconds += this.dt;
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
    if (f.repeating) this.repeatSeenAt = f.time;
    this.accumulateTick(f);
    const quietNow = this.bassHold < 0.15 || this.fastLoud < 0.2 * f.loudnessPeak;
    this.quietWas = this.quietTime;
    this.quietTime = quietNow ? this.quietTime + this.dt : 0;
    if (quietNow) this.quietBase = this.quietTime <= this.dt * 1.5 ? this.fastLoud : this.quietBase + (this.fastLoud - this.quietBase) * 0.02;
    this.quietNow = quietNow;

    let drop = null;
    // A second drop inside 16 s needs a build of its own in between.
    const spaced = f.time - this.lastDrop >= MIN_DROP_GAP || (f.time - this.lastDrop >= MIN_DROP_GAP_KNOWN && (expectDrop || this.lastBuildAt > this.lastDrop));
    const ready = spaced && this.soundSeconds >= soundNeeded;
    const readyKnown = f.time - this.lastDrop >= MIN_DROP_GAP_KNOWN && this.soundSeconds >= soundNeeded;
    const history = this.loudTicks.length >= MIN_HISTORY_TICKS;
    // A louder part with no gap before it is only trusted once the song has played long enough to have a pattern to break.
    const settled = this.loudTicks.length >= SETTLED_TICKS;
    // A loud accent that keeps coming back at the same level is never a drop.
    const near = (t) => t - f.repeatAt >= -REPEAT_BEFORE && t - f.repeatAt <= REPEAT_AFTER;
    const louder = this.priorMean > 0 && this.fastLoud >= CONTRAST_LOUDER * this.priorMean;
    const inTail = f.time < this.tailUntil;
    if (f.bass >= BASS_PRESENT) {
      if (this.bassAbsent >= absentNeeded && !this.pending && (!inTail || f.kickStrength > 0)) {
        this.armedUntil = f.time + ARM_WINDOW;
        this.armedTime = f.onsetTime;
        this.armAbsent = this.bassAbsent;
        this.armContrast = this.gapContrast(f, this.bassAbsent, absentNeeded, expectDrop, history);
      }
      if (!this.pending && !inTail) {
        if (this.bassAbsent >= 0.6) this.noteGap(f.time, this.bassAbsent);
        this.bassAbsent = 0;
      }
    } else {
      this.bassAbsent += this.dt;
    }
    if (this.pending) drop = this.confirm(f);
    else if (ready && f.time <= this.armedUntil && f.bass >= strongBass) {
      this.pending = { time: this.armedTime, strength: clamp01(0.5 + f.bass * 0.5), started: f.time, absent: this.armAbsent, body: 0, contrast: this.armContrast, loud: 0, frames: 0 };
      this.armedUntil = -Infinity;
    }
    const stepped = this.stepHeld(f, surgeRatio) && ready && louder && history && settled && !near(this.stepStart);
    if (!drop && stepped) {
      this.path = 'step';
      drop = { time: this.stepStart, strength: clamp01(this.fastLoud / this.surgeReference / (2 * surgeRatio)) };
    } else if (
      !drop &&
      !this.pending &&
      ready &&
      f.bass >= 0.4 &&
      louder &&
      history &&
      settled &&
      !near(f.onsetTime) &&
      (f.kickStrength >= 0.5 || f.hit) &&
      this.surgeReference > 0 &&
      this.fastLoud / this.surgeReference >= surgeRatio
    ) {
      drop = { time: f.onsetTime, strength: clamp01(this.fastLoud / this.surgeReference / (2 * surgeRatio)) };
      this.path = 'surge';
    }
    const before = drop;
    if (!drop) drop = this.otherBigMoments(f, readyKnown, ready, history, near);
    if (drop) {
      this.lastDrop = f.time;
      this.bigPending = null;
      this.cutUntil = -Infinity;
      this.dropUntil = f.time + DROP_HOLD;
      this.armedUntil = -Infinity;
      this.pending = null;
      this.stepSince = null;
      this.stepStart = null;
      this.stepBody = 0;
      this.build = 0;
      this.buildTarget = 0;
      this.buildHeld = false;
    }

    const smoothing = this.buildTarget > this.build ? this.attack : this.release;
    this.build += (this.buildTarget - this.build) * smoothing;
    if (this.build >= BUILD_ENTER) this.lastBuildAt = f.time;
    const quiet = this.quietNow;
    let target;
    if (this.silentTime >= SILENCE_AFTER) {
      target = 'silence';
      this.build = 0;
      this.buildTarget = 0;
      this.buildHeld = false;
    } else if (f.time < this.dropUntil) {
      target = 'drop';
    } else if (this.build >= (this.moment === 'build' ? BUILD_LEAVE : BUILD_ENTER)) {
      target = 'build';
    } else if (quiet && (this.moment !== 'groove' || this.quietTime >= CALM_AFTER)) {
      target = 'calm';
    } else {
      target = 'groove';
    }
    if (target !== this.moment) {
      const free = target === 'silence' || target === 'drop' || this.moment === 'silence' || this.moment === 'drop';
      const hold = f.barSeconds > 0 ? Math.min(HOLD_MAX, HOLD_BARS * f.barSeconds) : HOLD_UNLOCKED;
      if (free || f.time - this.momentSince >= hold) {
        this.moment = target;
        this.momentSince = f.time;
      }
    }
    return drop;
  }

  noteGap(time, length) {
    this.gaps.push({ t: time, len: length });
    while (this.gaps.length && time - this.gaps[0].t > GAPS_KEEP_SECONDS) this.gaps.shift();
  }

  // Is a bass return after `absent` seconds a break from the last 8 s? Not when gaps like it have been coming at a steady spacing.
  gapContrast(f, absent, needed, expectDrop, history) {
    if (expectDrop) return true;
    if (!history) return false;
    const recent = this.gaps.filter((g) => f.time - g.t <= CONTRAST_SECONDS);
    const previous = recent.reduce((m, g) => Math.max(m, g.len), 0);
    const built = f.time - this.lastBuildAt <= CONTRAST_SECONDS;
    const repeated = repeatRun(this.gaps.map((g) => ({ t: g.t, size: g.len })), f.time, absent, 3, f.barSeconds) >= 2;
    return built || (!repeated && absent >= Math.max(needed, GAP_LONGER * previous));
  }

  // Big moments in songs without EDM drops.
  otherBigMoments(f, readyKnown, ready, history, near) {
    // A cut to silence and straight back in.
    if (f.time < this.cutUntil && readyKnown && f.bass >= BIG_BASS && f.kickStrength > 0) {
      return { time: f.onsetTime, strength: 0.85 };
    }
    // The first big bass note after a quiet part (not part of a pattern that keeps repeating, not the hit before a build's drop).
    const quietNow = this.quietNow;
    const wasQuiet = this.quietWas;
    if (!quietNow && wasQuiet >= QUIET_PART && ready && f.bass >= BIG_BASS && f.kickStrength > 0 && this.build < 0.15 && this.buildTarget < 0.15 && !this.pending && f.time - this.lastBuildAt > 12 && !near(f.onsetTime)) {
      this.bigPending = { time: f.onsetTime, started: f.time, base: Math.max(this.quietBase, 1e-6) };
    }
    const p = this.bigPending;
    if (p) {
      const ratio = this.fastLoud / p.base;
      if (f.time - p.started >= BIG_CONFIRM && ratio >= BIG_LOUDER && f.bass >= 0.3) {
        this.bigPending = null;
        if (repeatRun(this.bigTimes, f.time, ratio, 3, f.barSeconds) < 2) {
          this.bigTimes.push({ t: f.time, size: ratio });
          return { time: p.time, strength: clamp01(0.5 + 0.2 * Math.log2(ratio / BIG_LOUDER + 1)) };
        }
        this.bigTimes.push({ t: f.time, size: ratio });
      } else if (f.time - p.started > BIG_GIVE_UP) this.bigPending = null;
    }
    // A beat switch: the texture (brightness, how busy it is) changes for good while the level holds.
    if (ready && history && this.switched) {
      const found = this.switched;
      this.switched = null;
      return found;
    }
    return null;
  }

  // Waits a moment after a strong bass return for other sounds to follow it.
  confirm(f) {
    const p = this.pending;
    if (f.time - p.started > CONFIRM_SKIP) p.body += f.body;
    p.loud += f.loudness;
    p.frames++;
    if (p.body >= CONFIRM_BODY || f.hit) {
      const sustained = this.loudTicks.length >= SUSTAINED_HISTORY_TICKS && this.priorMean > 0 && !(p.time - f.repeatAt >= -REPEAT_BEFORE && p.time - f.repeatAt <= REPEAT_AFTER) && p.loud / p.frames >= CONTRAST_LOUDER * this.priorMean;
      if (!p.contrast && !sustained) {
        if (f.time - p.started > CONFIRM_SECONDS) this.pending = null;
        return null;
      }
      this.pending = null;
      this.path = p.contrast ? 'pending-gap' : 'pending-sustained';
      return { time: p.time, strength: p.strength };
    }
    if (f.time - p.started > Math.max(CONFIRM_MIN, Math.min(CONFIRM_SECONDS, CONFIRM_BEATS * f.beatSeconds))) {
      this.bassAbsent = p.absent + (f.time - p.started);
      // The lone hit was not a return to the groove, so the gap before it carries on.
      if (this.gaps.length && this.gaps[this.gaps.length - 1].t >= p.started - 0.3) this.gaps.pop();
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
    const keep = KEEP_TICKS;
    if (this.loudTicks.length > keep) {
      this.loudTicks.shift();
      this.brightTicks.shift();
      this.onsetTicks.shift();
    }
    const n = this.loudTicks.length;
    if (n >= SURGE_WINDOW_START) {
      this.surgeReference = mean(this.loudTicks, n - SURGE_WINDOW_START, n - SURGE_WINDOW_END);
    }
    const priorFrom = Math.max(0, n - 80);
    this.priorMean = n - PRIOR_SKIP_TICKS - priorFrom >= 30 ? mean(this.loudTicks, priorFrom, n - PRIOR_SKIP_TICKS) : 0;
    let target = 0;
    if (n >= HISTORY_TICKS) {
      const fast = this.bassGoneTime >= BUILD_BASS_GONE ? this.buildTrend(f.loudnessPeak, TREND_TICKS) : 0;
      const slow = n >= 2 * SLOW_TICKS ? this.buildTrend(f.loudnessPeak, SLOW_TICKS) : 0;
      target = Math.max(fast, slow >= SLOW_NO_BASS_GAP ? slow * 0.9 : 0);
      // In a repeating pattern a rise that comes back every bar is not a build.
      if (n >= RISE_BASE_START && f.time - this.repeatSeenAt < REPEAT_MEMORY) target = Math.min(target, this.risenSince(f.loudnessPeak));
    }
    // A build keeps rising for bars; a one-bar swell does not count until it has lasted a moment.
    this.trendSeen = Math.max(target, this.trendSeen * 0.98);
    this.risingTicks = target >= BUILD_LEAVE ? this.risingTicks + 1 : 0;
    if (this.risingTicks < RISING_TICKS && this.build < BUILD_ENTER) target = 0;
    // Once a build is sensed it is held, and only ever rises, until the drop (or a cut) or until the energy has stayed clearly
    // below the build's peak for a whole bar. A dip such as a snare-roll gap or a filter sweep does not end it.
    if (!this.buildHeld && target >= BUILD_ENTER && f.time >= this.dropUntil && this.silentTime < SILENCE_AFTER) {
      this.buildHeld = true;
      this.buildPeakLoud = 0;
      this.fallTicks = 0;
    }
    if (this.buildHeld) {
      this.buildPeakLoud = Math.max(this.buildPeakLoud, mean(this.loudTicks, n - FALL_WINDOW, n));
      this.fallTicks = mean(this.loudTicks, n - FALL_WINDOW, n) < BUILD_FALL * this.buildPeakLoud ? this.fallTicks + 1 : 0;
      const barTicks = f.barSeconds > 0 ? Math.round(f.barSeconds / TICK_SECONDS) : DEFAULT_BAR_TICKS;
      if (this.fallTicks >= barTicks) {
        this.buildHeld = false;
        target = 0;
      } else target = Math.max(target, this.buildTarget);
    }
    this.buildTarget = target;
    this.checkSwitch(f);
  }

  // How far the last 4 s are above the best of the two 4 s stretches before. A pattern that rises and falls every bar is level.
  risenSince(loudnessPeak) {
    const n = this.loudTicks.length;
    const epsilon = 0.05 * loudnessPeak;
    let best = -Infinity;
    for (const end of [n - RISE_SPAN, n - 2 * RISE_SPAN]) {
      const old = [end - RISE_SPAN, end];
      const now = [n - RISE_SPAN, n];
      const loud = Math.log((mean(this.loudTicks, ...now) + epsilon) / (mean(this.loudTicks, ...old) + epsilon)) / 0.5;
      const bright = (mean(this.brightTicks, ...now) - mean(this.brightTicks, ...old)) / 0.15;
      const density = (mean(this.onsetTicks, ...now) - mean(this.onsetTicks, ...old)) * 10 / 6;
      best = Math.max(best, loud, bright, density);
    }
    return clamp01(best * 1.5);
  }

  // The last 0.8 s against the 6 s before: much brighter or busier, not quieter, after a steady stretch.
  checkSwitch(f) {
    const n = this.loudTicks.length;
    if (n < SWITCH_BEFORE + SWITCH_RECENT + 2 || this.soundSeconds < 9) return;
    const from = n - SWITCH_RECENT;
    const before = from - SWITCH_BEFORE;
    const loudBefore = mean(this.loudTicks, before, from);
    if (loudBefore <= 0) return;
    let spread = 0;
    for (let i = before; i < from; i++) spread += Math.abs(this.loudTicks[i] - loudBefore);
    if (spread / SWITCH_BEFORE / loudBefore > SWITCH_STEADY) return;
    const loud = mean(this.loudTicks, from, n) / loudBefore;
    const bright = mean(this.brightTicks, from, n) - mean(this.brightTicks, before, from);
    const densityBefore = mean(this.onsetTicks, before, from);
    const density = (mean(this.onsetTicks, from, n) - densityBefore) / Math.max(0.1, densityBefore);
    // Abrupt: the 1 s just before the new part still looked like the old one, and nothing was building.
    const lead = mean(this.brightTicks, from - 10, from) - mean(this.brightTicks, before, from - 10);
    if (Math.abs(lead) >= 0.5 * SWITCH_BRIGHT || this.trendSeen > 0.1 || this.build > 0.1 || f.time - this.lastBuildAt < CONTRAST_SECONDS) return;
    const steady = Math.abs(bright) >= SWITCH_BRIGHT && Math.abs(density) >= SWITCH_DENSITY && loud >= SWITCH_LOUD;
    if (!steady || f.repeating || f.time - this.lastDrop < MIN_DROP_GAP) return;
    this.switched = { time: f.time - SWITCH_RECENT * TICK_SECONDS, strength: clamp01(0.55 + 0.15 * Math.min(2, Math.abs(bright) / SWITCH_BRIGHT) + 0.1 * Math.min(2, loud - 1)) };
  }

  buildTrend(loudnessPeak, ticks = TREND_TICKS) {
    const n = this.loudTicks.length;
    const mid = n - ticks;
    const start = mid - ticks;
    const epsilon = 0.05 * loudnessPeak;
    const loud = Math.log((mean(this.loudTicks, mid, n) + epsilon) / (mean(this.loudTicks, start, mid) + epsilon)) / 0.5;
    const bright = (mean(this.brightTicks, mid, n) - mean(this.brightTicks, start, mid)) / 0.15;
    const density = (mean(this.onsetTicks, mid, n) - mean(this.onsetTicks, start, mid)) * ticks / 6;
    return clamp01(Math.max(loud, bright, density));
  }
}
