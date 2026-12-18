const SLICE_SECONDS = 0.25;
const WINDOW_SLICES = 16;
const KEEP_SLICES = 2 * WINDOW_SLICES + 2;
const MIN_GAP = 8;
const FLOOR = 1e-5;
const ENTER = 0.5;
const SETTLE_SLICES = 3;
const MIN_SOUND_SLICES = 2 * WINDOW_SLICES;

// Finds where the sound changes character: the last two seconds against the two before, by band level.
export class SectionTracker {
  constructor(frameSeconds, bands) {
    this.framesPerSlice = Math.round(SLICE_SECONDS / frameSeconds);
    this.bands = bands;
    this.sum = new Float64Array(bands);
    this.frames = 0;
    this.slices = [];
    this.quiet = 0;
    this.best = 0;
    this.bestTime = 0;
    this.sinceBest = 0;
    this.lastEmit = -Infinity;
    this.distance = 0;
  }

  // Returns { time, strength } when a new part has just been confirmed, else null.
  update(time, sound, amplitude) {
    if (!sound) {
      this.slices.length = 0;
      this.frames = 0;
      this.sum.fill(0);
      this.best = 0;
      return null;
    }
    for (let b = 0; b < this.bands; b++) this.sum[b] += Math.log(amplitude[b] + FLOOR);
    if (++this.frames < this.framesPerSlice) return null;
    const slice = Float64Array.from(this.sum, (v) => v / this.frames);
    this.sum.fill(0);
    this.frames = 0;
    this.slices.push({ time, v: slice });
    if (this.slices.length > KEEP_SLICES) this.slices.shift();
    if (this.slices.length < MIN_SOUND_SLICES) return null;
    return this.judge(time);
  }

  distanceAt() {
    const n = this.slices.length;
    let total = 0;
    for (let b = 0; b < this.bands; b++) {
      let after = 0;
      let before = 0;
      for (let i = 0; i < WINDOW_SLICES; i++) {
        after += this.slices[n - 1 - i].v[b];
        before += this.slices[n - 1 - WINDOW_SLICES - i].v[b];
      }
      total += Math.abs(after - before) / WINDOW_SLICES;
    }
    return total / this.bands;
  }

  judge(time) {
    const d = this.distanceAt();
    this.distance = d;
    if (d > this.best) {
      this.best = d;
      this.bestTime = this.slices[this.slices.length - 1 - WINDOW_SLICES].time;
      this.sinceBest = 0;
      return null;
    }
    if (this.best < ENTER || ++this.sinceBest < SETTLE_SLICES) return null;
    const found = { time: this.bestTime, strength: Math.min(1, (this.best - ENTER) / 1.5 + 0.3) };
    this.best = 0;
    if (time - this.lastEmit < MIN_GAP) return null;
    this.lastEmit = time;
    return found;
  }
}
