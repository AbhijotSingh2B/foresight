import { FFT, hannWindow } from './fft.js';

// Live note detector for plucked and struck melodic instruments (guitar, piano, sitar, harmonium, synth leads).
//
// Two stages. A cheap gate runs on the analyser's own 2048-point spectrum every frame: it adds up how much the
// spectral peaks rose above their neighbourhood in the previous frame (a max filter over frequency, so vibrato
// and held notes do not count). When that "peak flux" has a clear maximum, an onset is scheduled. A few frames
// later the heavy stage runs once: two 4096-point spectra, one just after the onset and one just before it.
// Their difference is the new sound only, so a note ringing from before cannot hide or confuse the new one.
// Spectral peaks of the difference are matched to harmonic series, and the best series are the notes.
// Drums fail the match: they have no harmonic series in their new energy.

export const NOTE_LOW_MIDI = 40;
export const NOTE_HIGH_MIDI = 96;

const BIG = 4096;
const RING = 16384;
const GATE_LOW = 80;
const GATE_HIGH = 6000;
const EPS = 2e-3;
const MIN_MAGNITUDE = 2.5e-3;
const RISE_CAP = 3;
const MIN_FLUX = 1.5;
const FLUX_SPREAD = 3;
const STATS_SECONDS = 1;
const CANDIDATE_GAP = 0.04;
const DELAY_SECONDS = 0.04;
const BEFORE_FRAMES = 3;
const ONSET_LATENCY = 0.012;
const BAND_LOW = 60;
const BAND_HIGH = 6000;
const PEAK_FLOOR = 0.03;
const MEDIAN_RATIO = 5;
const MAX_PEAKS = 30;
const SEED_PEAKS = 8;
const SEED_HARMONICS = 4;
const F0_LOW = 78;
const F0_HIGH = 2200;
const TOLERANCE = 0.35;
const MAX_NOTES = 3;
const PER_SECOND = 12;
const SAME_PITCH_GAP = 0.12;
const LEVEL_HALF_LIFE = 10;
const MIN_EXPLAINED = 0.2;
const MIN_NEW = 6e-3;
const MATCH_WEIGHT = 1.5;
const MIN_STRONGEST = 0.12;

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const semitones = (hz) => 69 + 12 * Math.log2(hz / 440);

export class NoteDetector {
  constructor(sampleRate, hop, windowSize, amplitudeScale) {
    this.rate = sampleRate;
    this.hop = hop;
    this.frameSeconds = hop / sampleRate;
    this.ring = new Float32Array(RING);
    this.mask = RING - 1;

    const binWidth = sampleRate / windowSize;
    this.first = Math.max(2, Math.ceil(GATE_LOW / binWidth));
    this.last = Math.min(windowSize / 2 - 2, Math.floor(GATE_HIGH / binWidth));
    this.scale = amplitudeScale;
    const span = this.last - this.first + 3;
    this.magnitude = new Float64Array(span);
    this.logNow = new Float64Array(span);
    this.logBefore = new Float64Array(span);

    this.fft = new FFT(BIG);
    this.window = hannWindow(BIG);
    this.reA = new Float64Array(BIG);
    this.imA = new Float64Array(BIG);
    this.reB = new Float64Array(BIG);
    this.imB = new Float64Array(BIG);
    this.bigScale = 2 / this.window.reduce((a, b) => a + b, 0);
    const bigWidth = sampleRate / BIG;
    this.bandFirst = Math.max(2, Math.ceil(BAND_LOW / bigWidth));
    this.bandLast = Math.min(BIG / 2 - 2, Math.floor(BAND_HIGH / bigWidth));
    this.diff = new Float64Array(this.bandLast - this.bandFirst + 1);
    this.sorted = new Float64Array(this.diff.length);

    this.flux1 = 0;
    this.flux2 = 0;
    this.fluxMean = 0;
    this.fluxDeviation = 0;
    this.threshold = MIN_FLUX;
    this.statsAlpha = 1 - Math.exp(-this.frameSeconds / STATS_SECONDS);
    this.lastCandidate = -Infinity;
    this.pending = [];
    this.delayFrames = Math.max(2, Math.round(DELAY_SECONDS / this.frameSeconds));
    this.levelPeak = 0;
    this.levelDecay = Math.pow(0.5, this.frameSeconds / LEVEL_HALF_LIFE);
    this.recent = [];
    this.lastPitch = new Map();
    this.peakFreq = new Float64Array(MAX_PEAKS);
    this.peakMag = new Float64Array(MAX_PEAKS);
    this.peakUsed = new Uint8Array(MAX_PEAKS);
    this.peakCount = 0;
    this.found = [];
  }

  // Called once per analyser frame with the 2048-point FFT of the newest window; `frame` counts frames so far.
  frame(re, im, frame, events) {
    const { first, last, magnitude, logNow, logBefore, scale } = this;
    const span = last - first + 3;
    for (let i = 0; i < span; i++) {
      const k = first - 1 + i;
      const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * scale;
      magnitude[i] = m;
      logNow[i] = Math.log(m + EPS);
    }
    let flux = 0;
    for (let i = 1; i < span - 1; i++) {
      const m = magnitude[i];
      if (m < MIN_MAGNITUDE || m <= magnitude[i - 1] || m < magnitude[i + 1]) continue;
      const before = Math.max(logBefore[i - 1], logBefore[i], logBefore[i + 1]);
      const rise = logNow[i] - before;
      if (rise > 0) flux += rise < RISE_CAP ? rise : RISE_CAP;
    }
    logBefore.set(logNow);

    // The peak is the previous frame: it is higher than both neighbours.
    const f1 = this.flux1;
    const seconds = (frame - 1) * this.frameSeconds;
    if (f1 > this.threshold && f1 >= this.flux2 && f1 > flux && seconds - this.lastCandidate >= CANDIDATE_GAP) {
      this.lastCandidate = seconds;
      this.pending.push({ due: frame - 1 + this.delayFrames, peak: frame - 1 });
    }
    this.threshold = Math.max(MIN_FLUX, this.fluxMean + FLUX_SPREAD * this.fluxDeviation);
    this.fluxMean += (flux - this.fluxMean) * this.statsAlpha;
    this.fluxDeviation += (Math.abs(flux - this.fluxMean) - this.fluxDeviation) * this.statsAlpha;
    this.flux2 = f1;
    this.flux1 = flux;
    this.levelPeak *= this.levelDecay;

    while (this.pending.length && this.pending[0].due <= frame) {
      this.analyse(this.pending.shift(), events);
    }
  }

  spectrum(endSample, re, im) {
    const { ring, mask, window } = this;
    const start = endSample - BIG;
    for (let i = 0; i < BIG; i++) {
      const s = start + i;
      re[i] = s < 0 ? 0 : ring[s & mask] * window[i];
      im[i] = 0;
    }
    this.fft.transform(re, im);
  }

  analyse({ due, peak }, events) {
    const { hop, reA, imA, reB, imB, diff, bandFirst, bandLast, bigScale } = this;
    this.spectrum(due * hop, reA, imA);
    this.spectrum((peak - BEFORE_FRAMES) * hop, reB, imB);
    let top = 0;
    for (let k = bandFirst; k <= bandLast; k++) {
      const a = Math.sqrt(reA[k] * reA[k] + imA[k] * imA[k]) * bigScale;
      const b = Math.sqrt(reB[k] * reB[k] + imB[k] * imB[k]) * bigScale;
      const d = a > b ? a - b : 0;
      diff[k - bandFirst] = d;
      if (d > top) top = d;
    }
    if (top < MIN_NEW) return;

    this.sorted.set(diff);
    this.sorted.sort();
    const median = this.sorted[this.sorted.length >> 1];
    const floor = Math.max(PEAK_FLOOR * top, MEDIAN_RATIO * median, MIN_MAGNITUDE);
    this.collectPeaks(top, floor);
    if (this.peakCount < 2) return;

    const found = this.findSeries();
    if (!found.length) return;

    const onset = peak * this.frameSeconds - ONSET_LATENCY;
    this.levelPeak = Math.max(this.levelPeak, top);
    const strength = clamp01(Math.sqrt(top / Math.max(this.levelPeak, 0.02)));
    this.emit(found, onset, strength, events);
  }

  collectPeaks(top, floor) {
    const { diff, bandFirst } = this;
    const width = this.rate / BIG;
    let count = 0;
    const freq = this.peakFreq;
    const mag = this.peakMag;
    for (let i = 1; i < diff.length - 1; i++) {
      const d = diff[i];
      if (d < floor || d <= diff[i - 1] || d < diff[i + 1]) continue;
      const l = Math.log(diff[i - 1] + 1e-9);
      const c = Math.log(d);
      const r = Math.log(diff[i + 1] + 1e-9);
      const denominator = l - 2 * c + r;
      const shift = denominator < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / denominator)) : 0;
      const f = (bandFirst + i + shift) * width;
      if (count < MAX_PEAKS) {
        freq[count] = f;
        mag[count++] = d / top;
      } else {
        let weakest = 0;
        for (let j = 1; j < MAX_PEAKS; j++) if (mag[j] < mag[weakest]) weakest = j;
        if (d / top > mag[weakest]) {
          freq[weakest] = f;
          mag[weakest] = d / top;
        }
      }
    }
    this.peakCount = count;
    this.peakUsed.fill(0);
  }

  // Matches the harmonic series of f0 to the unused peaks.
  series(f0, claim) {
    const { peakFreq, peakMag, peakUsed, peakCount } = this;
    const maxHarmonic = Math.min(20, Math.floor(5500 / f0));
    const judged = Math.min(maxHarmonic, 6);
    let score = 0;
    let matched = 0;
    let low = 0;
    let missing = 0;
    let numerator = 0;
    let denominator = 0;
    let energy = 0;
    const hits = claim ? [] : null;
    for (let h = 1; h <= maxHarmonic; h++) {
      const target = h * f0;
      let best = -1;
      let bestMag = 0;
      for (let p = 0; p < peakCount; p++) {
        if (peakUsed[p]) continue;
        if (Math.abs(12 * Math.log2(peakFreq[p] / target)) <= TOLERANCE && peakMag[p] > bestMag) {
          best = p;
          bestMag = peakMag[p];
        }
      }
      if (best < 0) {
        if (h <= judged) missing++;
        continue;
      }
      matched++;
      if (h <= 4) low++;
      score += MATCH_WEIGHT * Math.pow(bestMag, 0.7);
      energy += bestMag * bestMag;
      numerator += bestMag * h * peakFreq[best];
      denominator += bestMag * h * h;
      if (hits) hits.push(best);
    }
    score -= 0.5 * missing;
    return { score, matched, low, judged, energy, hits, f0: denominator > 0 ? numerator / denominator : f0 };
  }

  findSeries() {
    const { peakFreq, peakMag, peakUsed, peakCount } = this;
    const order = Array.from({ length: peakCount }, (_, i) => i).sort((a, b) => peakMag[b] - peakMag[a]);
    const found = this.found;
    found.length = 0;
    let firstScore = 0;
    for (let round = 0; round < MAX_NOTES; round++) {
      const seeds = [];
      let used = 0;
      for (const p of order) {
        if (peakUsed[p]) continue;
        if (used++ === SEED_PEAKS) break;
        for (let h = 1; h <= SEED_HARMONICS; h++) {
          const f0 = peakFreq[p] / h;
          if (f0 < F0_LOW || f0 > F0_HIGH) continue;
          if (!seeds.some((s) => Math.abs(12 * Math.log2(s / f0)) < 0.3)) seeds.push(f0);
        }
      }
      let best = null;
      for (const seed of seeds) {
        let trial = this.series(seed, false);
        if (trial.matched < 2) continue;
        trial = this.series(trial.f0, false);
        if (!best || trial.score > best.score) best = trial;
      }
      if (!best) break;
      const accepted = this.series(best.f0, true);
      const enough = (accepted.matched >= 3 && accepted.low >= 2) || (accepted.f0 > 900 && accepted.matched >= 2);
      const covered = accepted.matched >= 0.5 * accepted.judged;
      let strongest = 0;
      for (const p of accepted.hits) strongest = Math.max(strongest, peakMag[p]);
      if (!enough || !covered || strongest < MIN_STRONGEST || accepted.f0 < F0_LOW || accepted.f0 > F0_HIGH * 1.02) break;
      if (round === 0) {
        // Noise has many peaks that no series explains. Peaks below the note (a kick) do not count against it.
        let above = 0;
        for (let p = 0; p < peakCount; p++) if (peakFreq[p] > 0.8 * accepted.f0) above += peakMag[p] * peakMag[p];
        if (accepted.energy < (accepted.matched >= 3 ? MIN_EXPLAINED : 0.5) * above) break;
        firstScore = accepted.score;
      } else if (accepted.score < 0.45 * firstScore) {
        break;
      }
      for (const p of accepted.hits) peakUsed[p] = 1;
      found.push({ midi: semitones(accepted.f0), score: accepted.score });
    }
    return found;
  }

  emit(found, onset, strength, events) {
    const cutoff = onset - 1;
    while (this.recent.length && this.recent[0] < cutoff) this.recent.shift();
    const room = PER_SECOND - this.recent.length;
    if (room <= 0) return;
    const sorted = found.slice().sort((a, b) => b.score - a.score);
    let sent = 0;
    for (const note of sorted) {
      if (sent >= room) break;
      const rounded = Math.round(note.midi);
      const again = this.lastPitch.get(rounded);
      if (again !== undefined && onset - again < SAME_PITCH_GAP) continue;
      this.lastPitch.set(rounded, onset);
      this.recent.push(onset);
      sent++;
      events.push({
        type: 'note',
        time: onset,
        pitch: clamp01((note.midi - NOTE_LOW_MIDI) / (NOTE_HIGH_MIDI - NOTE_LOW_MIDI)),
        strength,
      });
    }
  }
}
