import { FFT, hannWindow } from './fft.js';
import { Tempo } from './tempo.js';
import { MomentTracker } from './moments.js';
import { SectionTracker } from './sections.js';
import { NoteDetector } from './notes.js';
import { repeatRun } from './repeat.js';

const WINDOW_SIZE = 2048;
const FRAME_RATE = 93.75;
const PEAK_HALF_LIFE = 25;
const BAND_FLOOR = 0.1;
// The drop rules only count bass that is at least this share of the loudest sound. Before a song's first real bass, a faint
// rumble or the bottom of a snare (up to 0.13 in a snare roll) would otherwise read as full bass and set the drop off early.
const SOLID_BASS_SHARE = 0.2;
const ABSOLUTE_SILENCE = 2e-4;
const RELATIVE_SILENCE = 0.01;
const LOG_GAIN = 30;
const LEVEL_CURVE = 0.7;
const LEVEL_RELEASE = 0.15;
const STATS_SECONDS = 1;
const MIN_FLUX = 0.25;
const FLUX_SPREAD = 3;
const ONSET_LATENCY_WINDOWS = 0.15;
const HIT_GAP = 4;
const HIT_BANDS = 3;
const HIT_RATIO = 2;
// A hit is judged against the same place in the last bars (what the pattern usually does there), not only the whole mix.
const LOCAL_BANDS = 2;
const LOCAL_RATIO = 1.8;
const LOCAL_GAP = 4;
// A lone hit this far above the pattern may come within 4 s of the last hit (but not within 1.5 s).
const STRONG_LOCAL = 5;
const STRONG_GAP = 1.5;
const LOCAL_FLOOR = 0.5;
const LOCAL_MIN = 1;
const LOCAL_BARS = 4;
const LOCAL_SLACK = 0.1;
const ACCENT_MERGE = 0.3;
const ACCENT_KEEP = 45;
// An accent that has come at one regular spacing this many times already is part of the groove, not a hit.
const GROOVE_REPEATS = 3;
const REPEAT_FLAG_SECONDS = 1.2;
const STRENGTH_OCTAVES = 3.2;

const BANDS = [
  { name: 'bass', low: 35, high: 150, gap: 0.16, tempoWeight: 1 },
  { name: 'low', low: 150, high: 500, gap: 0.07, tempoWeight: 0.6 },
  { name: 'mid', low: 500, high: 2000, gap: 0.07, tempoWeight: 0.7 },
  { name: 'high', low: 2000, high: 6000, gap: 0.07, tempoWeight: 0.4 },
  { name: 'air', low: 6000, high: 14000, gap: 0.07, tempoWeight: 0.2 },
];
const BASS = 0;
const MID = 2;
const HIGH = 3;
const AIR = 4;
const EVENT_OF_BAND = { 0: 'kick', 2: 'snare', 3: 'hat', 4: 'hat' };

const clamp01 = (v) => Math.min(1, Math.max(0, v));

export class Analyser {
  constructor(sampleRate) {
    this.rate = sampleRate;
    this.hop = Math.round(sampleRate / FRAME_RATE);
    this.frameSeconds = this.hop / sampleRate;
    this.sensitivity = 0.5;
    this.expectDrop = false;
    this.onFrame = null;
    this.noteDetection = true;
    this.levels = { bass: 0, low: 0, mid: 0, high: 0, air: 0 };
    this.sampleCount = 0;
    this.frames = 0;
    this.noteWrite = 0;

    this.latency = (ONSET_LATENCY_WINDOWS * WINDOW_SIZE) / sampleRate;
    this.tempo = new Tempo(sampleRate, this.hop, this.latency);
    this.tracker = new MomentTracker(this.frameSeconds);
    this.sectionTracker = new SectionTracker(this.frameSeconds, BANDS.length);

    this.ring = new Float32Array(WINDOW_SIZE);
    this.ringPos = 0;
    this.sinceFrame = 0;
    this.fft = new FFT(WINDOW_SIZE);
    this.window = hannWindow(WINDOW_SIZE);
    this.re = new Float64Array(WINDOW_SIZE);
    this.im = new Float64Array(WINDOW_SIZE);
    this.amplitudeScale = 2 / this.window.reduce((a, b) => a + b, 0);
    this.notes = new NoteDetector(sampleRate, this.hop, WINDOW_SIZE, this.amplitudeScale);

    this.bins = BANDS.map((band) => {
      const binWidth = sampleRate / WINDOW_SIZE;
      const first = Math.max(1, Math.ceil(band.low / binWidth));
      const last = Math.min(WINDOW_SIZE / 2 - 1, Math.floor(band.high / binWidth));
      return [first, Math.max(first, last)];
    });
    const count = BANDS.length;
    this.amplitude = new Float64Array(count);
    this.peak = new Float64Array(count);
    this.norm = new Float64Array(count);
    this.previousNorm = new Float64Array(count);
    this.flux = new Float64Array(count);
    this.flux1 = new Float64Array(count);
    this.flux2 = new Float64Array(count);
    this.threshold1 = new Float64Array(count);
    this.fluxMean = new Float64Array(count);
    this.fluxDeviation = new Float64Array(count);
    this.lastOnset = new Float64Array(count).fill(-Infinity);
    this.loudnessPeak = 0;
    this.peakDecay = Math.pow(0.5, this.frameSeconds / PEAK_HALF_LIFE);
    this.statsAlpha = 1 - Math.exp(-this.frameSeconds / STATS_SECONDS);
    this.levelDecay = Math.exp(-this.frameSeconds / LEVEL_RELEASE);
    this.lastHat = -Infinity;
    this.lastHit = -Infinity;
    this.hitReference = 0;
    this.onsetLog = [];
    this.accents = [];
    this.repeatUntil = -Infinity;
    this.repeatAt = -Infinity;
    this.frame = { time: 0, loud: 0, bass: 0, low: 0, mid: 0, high: 0, air: 0, onset: 0, kick: 0 };
  }

  get time() {
    return this.sampleCount / this.rate;
  }

  get moment() {
    return this.tracker.moment;
  }

  get build() {
    return this.tracker.build;
  }

  push(samples) {
    const events = [];
    const mask = WINDOW_SIZE - 1;
    for (let i = 0; i < samples.length; i++) {
      this.ring[this.ringPos] = samples[i];
      this.notes.ring[this.noteWrite++ & this.notes.mask] = samples[i];
      this.ringPos = (this.ringPos + 1) & mask;
      if (++this.sinceFrame === this.hop) {
        this.sinceFrame = 0;
        this.analyseFrame(events);
      }
    }
    this.sampleCount += samples.length;
    return events;
  }

  measureSpectrum() {
    const { re, im, ring, window } = this;
    const mask = WINDOW_SIZE - 1;
    for (let i = 0; i < WINDOW_SIZE; i++) {
      re[i] = ring[(this.ringPos + i) & mask] * window[i];
      im[i] = 0;
    }
    this.fft.transform(re, im);
    let total = 0;
    for (let b = 0; b < BANDS.length; b++) {
      const [first, last] = this.bins[b];
      let power = 0;
      for (let k = first; k <= last; k++) power += re[k] * re[k] + im[k] * im[k];
      power *= this.amplitudeScale * this.amplitudeScale;
      this.amplitude[b] = Math.sqrt(power);
      total += power;
    }
    return Math.sqrt(total);
  }

  analyseFrame(events) {
    this.frames++;
    const loudness = this.measureSpectrum();
    if (this.noteDetection) this.notes.frame(this.re, this.im, this.frames, events);
    this.decideFrame(loudness, events);
  }

  // The decision half of a frame: from the loudness and the five band amplitudes to onsets, hits, tempo, moments, drops and sections.
  // Replaying a stored trace feeds this directly.
  feedFrame(loudness, amplitudes) {
    const events = [];
    this.frames++;
    this.sampleCount = this.frames * this.hop;
    for (let b = 0; b < BANDS.length; b++) this.amplitude[b] = amplitudes[b];
    this.decideFrame(loudness, events);
    return events;
  }

  decideFrame(loudness, events) {
    const end = (this.frames * this.hop) / this.rate;
    const sound = loudness > Math.max(ABSOLUTE_SILENCE, RELATIVE_SILENCE * this.loudnessPeak);

    this.trackPeaks(loudness, sound);
    const floor = BAND_FLOOR * this.loudnessPeak;
    for (let b = 0; b < BANDS.length; b++) {
      this.norm[b] = sound ? Math.min(1, this.amplitude[b] / Math.max(this.peak[b], floor)) : 0;
      const level = Math.pow(this.norm[b], LEVEL_CURVE);
      const name = BANDS[b].name;
      this.levels[name] = Math.max(level, this.levels[name] * this.levelDecay);
      this.flux[b] = Math.max(0, Math.log1p(LOG_GAIN * this.norm[b]) - Math.log1p(LOG_GAIN * this.previousNorm[b]));
      this.previousNorm[b] = this.norm[b];
    }

    const previousEnd = end - this.frameSeconds;
    const onsetTime = previousEnd - this.latency;
    const fired = this.detectOnsets(previousEnd, onsetTime, events);
    const hit = this.detectHit(previousEnd, onsetTime, fired, events, loudness);

    let tempoOnset = 0;
    for (let b = 0; b < BANDS.length; b++) tempoOnset += BANDS[b].tempoWeight * this.flux[b];
    this.tempo.push(tempoOnset, this.flux[BASS]);

    const texture = (fired[MID] > 0) + (fired[HIGH] > 0 || fired[AIR] > 0);
    const bright = loudness > 0 ? (this.amplitude[HIGH] ** 2 + this.amplitude[AIR] ** 2) / (loudness * loudness) : 0;
    const drop = this.tracker.update(
      {
        time: end,
        onsetTime: end - this.latency,
        sound,
        loudness,
        loudnessPeak: this.loudnessPeak,
        bass: this.norm[BASS],
        solidBass: this.amplitude[BASS] >= SOLID_BASS_SHARE * this.loudnessPeak ? this.norm[BASS] : 0,
        brightness: bright,
        onsets: texture,
        kickStrength: fired[BASS],
        body: this.flux[MID] + this.flux[HIGH] + this.flux[AIR],
        hit,
        repeating: previousEnd < this.repeatUntil,
        repeatAt: this.repeatAt,
        barSeconds: this.tempo.hasEstimate && this.tempo.confidence > 0.3 ? 4 * this.tempo.period : 0,
        beatSeconds: this.tempo.hasEstimate && this.tempo.confidence > 0.3 ? this.tempo.period : 1,
      },
      this.sensitivity,
      this.expectDrop,
    );
    if (drop) {
      events.push({ type: 'drop', time: drop.time, strength: drop.strength, size: drop.size });
      this.tempo.alignBar(drop.time);
    }
    const part = this.sectionTracker.update(end, sound, this.amplitude);
    if (part) events.push({ type: 'section', time: part.time, strength: part.strength });
    this.reportFrame(end, loudness, tempoOnset);
  }

  // The peaks come down through anything that isn't true silence: after a very loud passage, quieter sound that
  // counts as silence against the old peak is heard again. Only sound can raise them.
  trackPeaks(loudness, sound) {
    if (loudness <= ABSOLUTE_SILENCE) return;
    this.loudnessPeak *= this.peakDecay;
    if (sound) this.loudnessPeak = Math.max(this.loudnessPeak, loudness);
    for (let b = 0; b < BANDS.length; b++) {
      this.peak[b] *= this.peakDecay;
      if (sound) this.peak[b] = Math.max(this.peak[b], this.amplitude[b]);
    }
  }

  detectOnsets(previousEnd, onsetTime, events) {
    const fired = [0, 0, 0, 0, 0];
    for (let b = 0; b < BANDS.length; b++) {
      const f1 = this.flux1[b];
      const isPeak = f1 > this.threshold1[b] && f1 >= this.flux2[b] && f1 > this.flux[b];
      if (isPeak && previousEnd - this.lastOnset[b] >= BANDS[b].gap) {
        this.lastOnset[b] = previousEnd;
        fired[b] = clamp01(f1 / 2.5);
        const type = EVENT_OF_BAND[b];
        if (type && (type !== 'hat' || previousEnd - this.lastHat >= BANDS[HIGH].gap)) {
          if (type === 'hat') this.lastHat = previousEnd;
          events.push({ type, time: onsetTime, strength: fired[b] });
        }
      }
      const f = this.flux[b];
      const mean = this.fluxMean[b];
      this.threshold1[b] = Math.max(MIN_FLUX, mean + FLUX_SPREAD * this.fluxDeviation[b]);
      this.fluxMean[b] += (f - mean) * this.statsAlpha;
      this.fluxDeviation[b] += (Math.abs(f - mean) - this.fluxDeviation[b]) * this.statsAlpha;
      this.flux2[b] = f1;
      this.flux1[b] = f;
    }
    return fired;
  }

  // A standout onset: a broadband one well above the usual, or any drum hit that rises well above what the
  // pattern does at this place in the bar. One that keeps coming back at a regular spacing becomes part of the groove.
  // Strength: under 0.4 small, 0.4 to 0.75 medium, above 0.75 big.
  detectHit(previousEnd, onsetTime, fired, events, loudness) {
    if (!fired.some((v) => v > 0)) return false;
    let bands = 0;
    let size = 0;
    for (let b = 0; b < BANDS.length; b++) {
      if (fired[b] > 0 || this.flux2[b] > 0.5 * MIN_FLUX) bands++;
      size += BANDS[b].tempoWeight * this.flux2[b];
    }
    const reference = this.hitReference;
    const expected = this.expectedSize(previousEnd);
    this.hitReference = reference === 0 ? size : reference + 0.1 * (size - reference);
    this.onsetLog.push({ t: previousEnd, size });
    while (this.onsetLog[0].t < previousEnd - 4 * LOCAL_BARS - 4) this.onsetLog.shift();
    if (reference <= 0 || this.tracker.soundSeconds < 2) return false;

    const global = bands >= HIT_BANDS && size >= HIT_RATIO * reference;
    const local = expected !== null && bands >= LOCAL_BANDS && size >= LOCAL_MIN * reference && size >= LOCAL_RATIO * Math.max(expected, LOCAL_FLOOR * reference);
    if (!global && !local) return false;
    const last = this.accents.length ? this.accents[this.accents.length - 1].t : -Infinity;
    if (previousEnd - last < ACCENT_MERGE) return false;

    const strong = expected !== null && size >= STRONG_LOCAL * Math.max(expected, LOCAL_FLOOR * reference);
    const run = repeatRun(this.accents, previousEnd, size, GROOVE_REPEATS, this.tempo.hasEstimate && this.tempo.confidence > 0.3 ? 4 * this.tempo.period : 0, loudness);
    this.accents.push({ t: previousEnd, size, level: loudness });
    while (this.accents[0].t < previousEnd - ACCENT_KEEP) this.accents.shift();
    // Seen once before at a bar spacing is already a pattern for deciding on drops; three in a row also marks the part as a repeating one.
    if (run >= 1) this.repeatAt = onsetTime;
    if (run >= GROOVE_REPEATS - 1) this.repeatUntil = previousEnd + REPEAT_FLAG_SECONDS;
    if (run >= GROOVE_REPEATS || previousEnd - this.lastHit < (global ? HIT_GAP : LOCAL_GAP) && !(strong && previousEnd - this.lastHit >= STRONG_GAP)) return false;

    let ratio = size / reference;
    if (expected !== null) ratio = Math.max(local ? size / Math.max(expected, LOCAL_FLOOR * reference) : 0, global ? ratio : 0);
    this.lastHit = previousEnd;
    events.push({ type: 'hit', time: onsetTime, strength: clamp01(Math.log2(Math.max(1, ratio)) / STRENGTH_OCTAVES) });
    return global;
  }

  // The usual size of an onset at this place in the bar: the median over the last few bars of the biggest onset near that moment.
  // Null when the tempo or the history does not allow it yet.
  expectedSize(t) {
    const tempo = this.tempo;
    if (!tempo.hasEstimate || tempo.confidence <= 0.3) return null;
    const bar = 4 * tempo.period;
    const log = this.onsetLog;
    if (!log.length) return null;
    const bars = Math.min(LOCAL_BARS, Math.floor((t - log[0].t) / bar));
    if (bars < 2) return null;
    const sizes = [];
    for (let k = 1; k <= bars; k++) {
      const at = t - k * bar;
      let biggest = 0;
      for (const o of log) if (Math.abs(o.t - at) <= LOCAL_SLACK && o.size > biggest) biggest = o.size;
      sizes.push(biggest);
    }
    sizes.sort((x, y) => x - y);
    return sizes[Math.floor(sizes.length / 2)];
  }

  reportFrame(end, loudness, tempoOnset) {
    if (!this.onFrame) return;
    const f = this.frame;
    const rms = 1 / Math.SQRT2;
    f.time = end;
    f.loud = loudness * rms;
    f.bass = this.amplitude[0] * rms;
    f.low = this.amplitude[1] * rms;
    f.mid = this.amplitude[2] * rms;
    f.high = this.amplitude[3] * rms;
    f.air = this.amplitude[4] * rms;
    f.onset = tempoOnset;
    f.kick = this.flux[BASS];
    this.onFrame(f);
  }
}
