import { FFT, hannWindow } from './fft.js';
import { Tempo } from './tempo.js';
import { MomentTracker } from './moments.js';
import { SectionTracker } from './sections.js';
import { NoteDetector } from './notes.js';

const WINDOW_SIZE = 2048;
const FRAME_RATE = 93.75;
const PEAK_HALF_LIFE = 25;
const BAND_FLOOR = 0.1;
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
    const end = (this.frames * this.hop) / this.rate;
    const loudness = this.measureSpectrum();
    if (this.noteDetection) this.notes.frame(this.re, this.im, this.frames, events);
    const sound = loudness > Math.max(ABSOLUTE_SILENCE, RELATIVE_SILENCE * this.loudnessPeak);

    if (sound) {
      this.loudnessPeak = Math.max(this.loudnessPeak * this.peakDecay, loudness);
      for (let b = 0; b < BANDS.length; b++) {
        this.peak[b] = Math.max(this.peak[b] * this.peakDecay, this.amplitude[b]);
      }
    }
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
    const hit = this.detectHit(previousEnd, onsetTime, fired, events);

    let tempoOnset = 0;
    for (let b = 0; b < BANDS.length; b++) tempoOnset += BANDS[b].tempoWeight * this.flux[b];
    this.tempo.push(tempoOnset);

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
        brightness: bright,
        onsets: texture,
        kickStrength: fired[BASS],
        body: this.flux[MID] + this.flux[HIGH] + this.flux[AIR],
        hit,
        beatSeconds: this.tempo.hasEstimate && this.tempo.confidence > 0.3 ? this.tempo.period : 1,
      },
      this.sensitivity,
      this.expectDrop,
    );
    if (drop) {
      events.push({ type: 'drop', time: drop.time, strength: drop.strength });
      this.tempo.alignBar(drop.time);
    }
    const part = this.sectionTracker.update(end, sound, this.amplitude);
    if (part) events.push({ type: 'section', time: part.time, strength: part.strength });
    this.reportFrame(end, loudness, tempoOnset);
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

  // A rare broadband standout: several bands at once, well above the usual onset size.
  detectHit(previousEnd, onsetTime, fired, events) {
    if (!fired.some((v) => v > 0)) return false;
    let bands = 0;
    let size = 0;
    for (let b = 0; b < BANDS.length; b++) {
      if (fired[b] > 0 || this.flux2[b] > 0.5 * MIN_FLUX) bands++;
      size += BANDS[b].tempoWeight * this.flux2[b];
    }
    const standout = this.hitReference > 0 && size >= HIT_RATIO * this.hitReference;
    this.hitReference = this.hitReference === 0 ? size : this.hitReference + 0.1 * (size - this.hitReference);
    if (bands >= HIT_BANDS && standout && previousEnd - this.lastHit >= HIT_GAP && this.tracker.soundSeconds >= 2) {
      this.lastHit = previousEnd;
      events.push({ type: 'hit', time: onsetTime, strength: clamp01(size / (3 * this.hitReference)) });
      return true;
    }
    return false;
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
