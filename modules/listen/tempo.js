const MIN_BPM = 60;
const MAX_BPM = 190;
const BPM_STEP = 0.25;
const WINDOW_SECONDS = 8;
const ANALYSIS_INTERVAL = 0.5;
const MIN_HISTORY = 3.5;
const MULTIPLE_WEIGHTS = [2, 1, 0.7, 0.5];
const PRIOR_BPM = 125;
const PRIOR_SPREAD = 0.5;
const OCTAVE_SPREAD = 0.25;
const PHASE_BINS = 64;
const PHASE_SMOOTH_RADIUS = 3;
const PHASE_MEMORY = 4;
const PHASE_GAIN = 0.2;
const ADOPT_CONFIDENCE = 0.25;
const JUMP_CONFIDENCE = 0.3;
const JUMP_RUNS = 4;
// Half and double time both fit the same music, so swapping between them needs a long, clear lead.
const OCTAVE_RUNS = 30;
const SAME_TEMPO = 0.04;
// Near 176 and 88 the pulse fits both. A bass pulse on every fast beat says fast; real slow songs score under 0.32.
const FAST_ZONE = 120;
const FAST_KICK = 0.42;
const EARLY_SECONDS = 6;
const EARLY_KICK = 0.25;
// A bass pulse this clear on every beat of a tempo settles it as the real one, even against a held half-time tempo.
const CLEAR_KICK = 0.6;
const SLOW_PEAK_SHARE = 0.75;
const OCTAVE_RUNS_DOWN = 6;
// A new tempo has to fit the music at least this much better than the one already held.
const JUMP_FIT = 1.1;
const UNLOCK_RUNS = 16;
const MANUAL_HOLD = 60;
// A locked tempo only moves for clear evidence: a small wobble is ignored, and a jump to 3:2, 2:3, 4:3, 3:4 or an octave
// (the same music fits both) must beat the held tempo's fit by a wide margin for a long time.
const HOLD_BAND = 0.015;
const LOCKED_GAIN = 0.15;
const HARMONIC_TOLERANCE = 0.05;
const HARMONIC_FIT = 1.4;
const HARMONIC_RUNS = 16;
const EARLY_HARMONIC_FIT = 1.25;
const EARLY_HARMONIC_RUNS = 6;
const OCTAVE_RUNS_LOCKED = 90;
const HARMONICS = [1.5, 2 / 3, 4 / 3, 3 / 4];

const prior = (bpm, spread) => Math.exp(-0.5 * (Math.log(bpm / PRIOR_BPM) / spread) ** 2);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

export class Tempo {
  constructor(rate, hop, latency) {
    this.hopSeconds = hop / rate;
    this.fps = rate / hop;
    this.latency = latency;
    this.size = Math.ceil(WINDOW_SECONDS * this.fps);
    this.ring = new Float32Array(this.size);
    this.kickRing = new Float32Array(this.size);
    this.slowVerdict = false;
    this.candidatePulse = 0;
    this.recent = new Float64Array(this.size);
    this.frames = 0;
    this.nextAnalysis = MIN_HISTORY;
    this.period = 0.5;
    this.confidence = 0;
    this.locked = false;
    this.hasEstimate = false;
    this.timeZero = 0;
    this.beatZero = 0;
    this.candidateBpm = 0;
    this.candidateRuns = 0;
    this.octaveRuns = 0;
    this.expectedBpm = null; // from song memory; only settles half against double time
    this.stableRuns = 0;
    this.weakRuns = 0;
    this.manualUntil = -Infinity;
    this.maxLag = Math.ceil(MULTIPLE_WEIGHTS.length * (60 / MIN_BPM) * this.fps) + 2;
    this.autocorrelation = new Float64Array(this.maxLag + 2);
    const steps = Math.round((MAX_BPM - MIN_BPM) / BPM_STEP) + 1;
    this.scores = new Float64Array(steps);
    this.plain = new Float64Array(steps);
  }

  get bpm() {
    return 60 / this.period;
  }

  beatAt(time) {
    return this.beatZero + (time - this.timeZero) / this.period;
  }

  // `kick` is the bass-only onset; without it the combined onset stands in.
  push(onset, kick = onset) {
    this.ring[this.frames % this.size] = onset;
    this.kickRing[this.frames % this.size] = kick;
    this.frames++;
    const now = this.frames * this.hopSeconds;
    if (now >= this.nextAnalysis) {
      this.nextAnalysis = now + ANALYSIS_INTERVAL;
      this.analyse(now);
    }
  }

  setManual(bpm, time) {
    this.setPeriod(60 / bpm, time);
    this.beatZero = Math.round(this.beatAt(time));
    this.timeZero = time;
    this.manualUntil = time + MANUAL_HOLD;
    this.hasEstimate = true;
    this.locked = true;
    this.confidence = Math.max(this.confidence, 0.8);
  }

  // Renumbers beats so the beat nearest `time` starts a bar.
  alignBar(time) {
    if (!this.hasEstimate) return;
    const beat = Math.round(this.beatAt(time));
    this.beatZero += Math.round(beat / 4) * 4 - beat;
  }

  setPeriod(period, now) {
    this.beatZero = this.beatAt(now);
    this.timeZero = now;
    this.period = period;
  }

  analyse(now) {
    const count = Math.min(this.frames, this.size);
    const first = this.frames - count;
    const env = this.recent;
    let mean = 0;
    for (let i = 0; i < count; i++) {
      env[i] = this.ring[(first + i) % this.size];
      mean += env[i];
    }
    mean /= count;
    let energy = 0;
    for (let i = 0; i < count; i++) {
      env[i] -= mean;
      energy += env[i] * env[i];
    }
    const manual = now < this.manualUntil;
    if (energy < 1e-9 * count) {
      this.noteWeak();
      return;
    }

    const usableLag = Math.floor(count * 0.6);
    const lags = Math.min(this.maxLag, usableLag);
    const acf = this.autocorrelation;
    for (let lag = 0; lag <= lags + 1; lag++) {
      let sum = 0;
      for (let i = 0; i + lag < count; i++) sum += env[i] * env[i + lag];
      acf[lag] = ((sum / energy) * count) / Math.max(1, count - lag);
    }

    const steps = this.scores.length;
    let best = -1;
    for (let s = 0; s < steps; s++) {
      const bpm = MIN_BPM + s * BPM_STEP;
      const lagFrames = (60 / bpm) * this.fps;
      let sum = 0;
      let weights = 0;
      for (let m = 0; m < MULTIPLE_WEIGHTS.length; m++) {
        const lag = lagFrames * (m + 1);
        if (lag > lags) break;
        const lo = Math.floor(lag);
        const value = acf[lo] + (acf[lo + 1] - acf[lo]) * (lag - lo);
        sum += MULTIPLE_WEIGHTS[m] * value;
        weights += MULTIPLE_WEIGHTS[m];
      }
      const plain = weights > 0 ? sum / weights : 0;
      this.plain[s] = plain;
      this.scores[s] = plain * prior(bpm, PRIOR_SPREAD);
      if (best < 0 || this.scores[s] > this.scores[best]) best = s;
    }
    best = this.settleOctave(best, count);
    let offset = 0;
    if (best > 0 && best < steps - 1) {
      const a = this.scores[best - 1];
      const b = this.scores[best];
      const c = this.scores[best + 1];
      const denom = a - 2 * b + c;
      if (denom < 0) offset = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom));
    }
    const candidateBpm = MIN_BPM + (best + offset) * BPM_STEP;
    this.candidatePulse = candidateBpm >= FAST_ZONE ? this.pulseAt(60 / candidateBpm, count) : 0;
    const confidence = clamp01((this.plain[best] - 0.08) / 0.4);
    this.confidence += (confidence - this.confidence) * 0.5;

    let snap = false;
    if (!manual) snap = this.decide(candidateBpm, confidence, now);
    if (!this.hasEstimate) return;
    if (this.confidence < ADOPT_CONFIDENCE && !manual) {
      this.noteWeak();
      return;
    }
    this.weakRuns = 0;
    this.correctPhase(now, count, snap);
  }

  // Beats at b, 2b and b/2 all fit a steady pulse, so a tighter prior picks the octave nearest 125.
  settleOctave(best, count) {
    const steps = this.scores.length;
    this.slowVerdict = false;
    const bpm = MIN_BPM + best * BPM_STEP;
    let chosen = best;
    let chosenScore = this.plain[best] * prior(bpm, OCTAVE_SPREAD);
    for (const factor of [0.5, 2]) {
      const index = Math.round((bpm * factor - MIN_BPM) / BPM_STEP);
      if (index < 0 || index >= steps) continue;
      let peak = index;
      for (let k = Math.max(0, index - 4); k <= Math.min(steps - 1, index + 4); k++) {
        if (this.plain[k] > this.plain[peak]) peak = k;
      }
      const score = this.plain[peak] * prior(MIN_BPM + peak * BPM_STEP, OCTAVE_SPREAD);
      if (score > chosenScore) {
        chosen = peak;
        chosenScore = score;
      }
    }
    return this.demoteFast(chosen, count);
  }

  // Without a bass pulse on every fast beat, a fast pick is really the slow tempo at double speed.
  demoteFast(chosen, count) {
    const steps = this.scores.length;
    const bpm = MIN_BPM + chosen * BPM_STEP;
    if (bpm < FAST_ZONE) return chosen;
    const index = Math.round((bpm / 2 - MIN_BPM) / BPM_STEP);
    if (index < 0) return chosen;
    let peak = index;
    for (let k = Math.max(0, index - 4); k <= Math.min(steps - 1, index + 4); k++) if (this.plain[k] > this.plain[peak]) peak = k;
    if (this.plain[peak] < SLOW_PEAK_SHARE * this.plain[chosen]) return chosen;
    // With under 6 s of music the bass pulse is still rough, so only a clearly missing pulse counts.
    const threshold = count < EARLY_SECONDS * this.fps ? EARLY_KICK : FAST_KICK;
    if (this.pulseAt(60 / bpm, count) >= threshold) return chosen;
    this.slowVerdict = true;
    return peak;
  }

  // How strongly the bass onsets repeat at this lag, 0..1, over the history held.
  pulseAt(seconds, count) {
    const first = this.frames - count;
    const kick = this.kickEnv ?? (this.kickEnv = new Float64Array(this.size));
    let mean = 0;
    for (let i = 0; i < count; i++) {
      kick[i] = this.kickRing[(first + i) % this.size];
      mean += kick[i];
    }
    mean /= count;
    let energy = 0;
    for (let i = 0; i < count; i++) {
      kick[i] -= mean;
      energy += kick[i] * kick[i];
    }
    if (energy < 1e-9 * count) return 0;
    const lag = Math.round(seconds * this.fps);
    let best = 0;
    for (let l = lag - 2; l <= lag + 2; l++) {
      let sum = 0;
      for (let i = 0; i + l < count; i++) sum += kick[i] * kick[i + l];
      best = Math.max(best, ((sum / energy) * count) / Math.max(1, count - l));
    }
    return best;
  }

  // Best plain score within a few steps of a tempo; 0 before any analysis.
  fitAt(bpm) {
    const index = Math.round((bpm - MIN_BPM) / BPM_STEP);
    let best = 0;
    for (let k = Math.max(0, index - 4); k <= Math.min(this.plain.length - 1, index + 4); k++) best = Math.max(best, this.plain[k]);
    return best;
  }

  noteWeak() {
    this.confidence *= 0.8;
    if (++this.weakRuns >= UNLOCK_RUNS) {
      this.locked = false;
      this.stableRuns = 0;
    }
  }

  decide(candidateBpm, confidence, now) {
    const expected = this.expectedBpm;
    const known = expected > 0 && [0.5, 1, 2].find((factor) => Math.abs((candidateBpm * factor) / expected - 1) < SAME_TEMPO);
    if (known) candidateBpm *= known;
    if (!this.hasEstimate) {
      if (confidence < ADOPT_CONFIDENCE) return false;
      this.hasEstimate = true;
      this.setPeriod(60 / candidateBpm, now);
      return true;
    }
    const ratio = candidateBpm / this.bpm;
    if (Math.abs(ratio - 1) < SAME_TEMPO) {
      this.candidateRuns = 0;
      this.octaveRuns = Math.max(0, this.octaveRuns - 1);
      if (confidence >= JUMP_CONFIDENCE && ++this.stableRuns >= 2) this.locked = true;
      if (!(this.locked && Math.abs(ratio - 1) < HOLD_BAND)) this.setPeriod(this.period + (60 / candidateBpm - this.period) * (this.locked ? LOCKED_GAIN : 0.3), now);
      return false;
    }
    if (confidence < JUMP_CONFIDENCE) {
      this.candidateRuns = 0;
      return false;
    }
    const octave = Math.abs(ratio / 2 - 1) < SAME_TEMPO || Math.abs(ratio * 2 - 1) < SAME_TEMPO;
    if (!octave && this.fitAt(candidateBpm) < JUMP_FIT * this.fitAt(this.bpm)) {
      this.candidateRuns = 0;
      return false;
    }
    const toSlow = this.slowVerdict && candidateBpm < this.bpm;
    // Half-time held, but the bass hits every beat of the faster tempo: that is the real one.
    const toFast = octave && candidateBpm > this.bpm && this.candidatePulse >= CLEAR_KICK;
    const harmonic = !octave && HARMONICS.some((h) => Math.abs(ratio / h - 1) < HARMONIC_TOLERANCE);
    if (harmonic && !known && (this.fitAt(candidateBpm) < (this.locked ? HARMONIC_FIT : EARLY_HARMONIC_FIT) * this.fitAt(this.bpm) || ++this.octaveRuns < (this.locked ? HARMONIC_RUNS : EARLY_HARMONIC_RUNS))) {
      this.candidateRuns = 0;
      return false;
    }
    if (octave && !toSlow && !toFast && this.locked && !known && (this.fitAt(candidateBpm) < HARMONIC_FIT * this.fitAt(this.bpm) || ++this.octaveRuns < OCTAVE_RUNS_LOCKED)) {
      this.candidateRuns = 0;
      return false;
    }
    const octaveRuns = toSlow || toFast ? OCTAVE_RUNS_DOWN : this.locked ? OCTAVE_RUNS_LOCKED : OCTAVE_RUNS;
    if (octave && !known && ++this.octaveRuns < octaveRuns) return false;
    if (Math.abs(candidateBpm / this.candidateBpm - 1) < SAME_TEMPO) this.candidateRuns++;
    else {
      this.candidateBpm = candidateBpm;
      this.candidateRuns = 1;
    }
    if (this.candidateRuns < JUMP_RUNS) return false;
    this.candidateRuns = 0;
    this.octaveRuns = 0;
    this.stableRuns = 0;
    this.setPeriod(60 / candidateBpm, now);
    return true;
  }

  // Folds the recent onset envelope at the beat period and nudges the beat grid toward the peak.
  correctPhase(now, count, snap) {
    const period = this.period;
    const bins = new Float64Array(PHASE_BINS);
    const first = this.frames - count;
    for (let i = 0; i < count; i++) {
      const value = this.recent[i];
      if (value <= 0) continue;
      const time = (first + i + 1) * this.hopSeconds - this.latency;
      const weight = Math.exp(-(now - time) / PHASE_MEMORY);
      const fraction = time / period - Math.floor(time / period);
      bins[Math.min(PHASE_BINS - 1, Math.floor(fraction * PHASE_BINS))] += value * weight;
    }
    const smooth = new Float64Array(PHASE_BINS);
    let total = 0;
    for (let k = 0; k < PHASE_BINS; k++) {
      let sum = 0;
      for (let d = -PHASE_SMOOTH_RADIUS; d <= PHASE_SMOOTH_RADIUS; d++) {
        sum += bins[(k + d + PHASE_BINS) % PHASE_BINS] * (PHASE_SMOOTH_RADIUS + 1 - Math.abs(d));
      }
      smooth[k] = sum;
      total += sum;
    }
    let peak = 0;
    for (let k = 1; k < PHASE_BINS; k++) if (smooth[k] > smooth[peak]) peak = k;
    if (total <= 0 || smooth[peak] < 1.5 * (total / PHASE_BINS)) return;
    const a = smooth[(peak + PHASE_BINS - 1) % PHASE_BINS];
    const b = smooth[peak];
    const c = smooth[(peak + 1) % PHASE_BINS];
    const denom = a - 2 * b + c;
    const offset = denom < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0;
    const target = (peak + 0.5 + offset) / PHASE_BINS;
    const model = this.timeZero / period - this.beatZero;
    let error = target - (model - Math.floor(model));
    error -= Math.round(error);
    const gain = snap || Math.abs(error) > 0.3 ? 1 : PHASE_GAIN;
    this.beatZero -= gain * error;
  }
}
