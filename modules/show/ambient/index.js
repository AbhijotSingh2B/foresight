import aurora from './aurora.js';
import breathe from './breathe.js';
import ember from './ember.js';
import starfield from './starfield.js';
import tide from './tide.js';
import { makeRandom, smoothstep } from '../util.js';

// Ambient looks for silence and very quiet moments. Each is { id, name, render(out, c, state) } and fills
// `out` (linear RGB, 3 floats per LED) at 3 to 12% with the theme colours and no flashes: the fastest
// thing in any of them is a 12 s swell. Add a look by adding a file and listing it here.
export const AMBIENT_LOOKS = [breathe, starfield, aurora, ember, tide];

export const AMBIENT_TIMING = {
  fadeIn: 3, // s from the system's own look to the ambient one
  fadeOut: 0.3, // s back when music returns
  rotateMin: 120, // s of continued silence before the next look
  rotateMax: 240,
  crossfade: 8, // s between two looks
};

/**
 * The layer a system mixes over its own picture in silence. step() returns its weight 0..1 (0 in music);
 * `out` then holds the picture to mix. The caller blends: own * (1 - weight) + out * weight.
 */
export class AmbientLayer {
  constructor({ looks = AMBIENT_LOOKS, timing = AMBIENT_TIMING, seed = 20261221 } = {}) {
    this.looks = looks;
    this.timing = timing;
    this.rand = makeRandom(seed);
    this.weight = 0;
    this.out = new Float32Array(0);
    this.spare = new Float32Array(0);
    this.states = looks.map(() => ({}));
    this.index = 0;
    this.from = -1; // the look being faded out, or -1
    this.fadeAt = 0;
    this.silentFor = 0;
    this.rotateAt = this.nextRotation();
    this.started = false;
  }

  nextRotation() {
    const { rotateMin, rotateMax } = this.timing;
    return rotateMin + (rotateMax - rotateMin) * this.rand();
  }

  get look() {
    return this.looks[this.index];
  }

  step(c, silent) {
    const { fadeIn, fadeOut } = this.timing;
    if (silent) {
      if (!this.started) {
        this.started = true;
        this.index = (this.index + 1) % this.looks.length; // a different look each time the room goes quiet
      }
      this.silentFor += c.dt;
      this.weight = Math.min(1, this.weight + c.dt / fadeIn);
    } else {
      this.started = false;
      this.silentFor = 0;
      this.rotateAt = this.nextRotation();
      this.from = -1;
      this.weight = Math.max(0, this.weight - c.dt / fadeOut);
    }
    if (this.weight <= 0) return 0;
    if (silent && this.silentFor >= this.rotateAt) {
      this.from = this.index;
      this.index = (this.index + 1) % this.looks.length;
      this.fadeAt = c.t;
      this.silentFor = 0;
      this.rotateAt = this.nextRotation();
    }
    const size = c.n * 3;
    if (this.out.length !== size) {
      this.out = new Float32Array(size);
      this.spare = new Float32Array(size);
    }
    this.look.render(this.out, c, this.states[this.index]);
    if (this.from >= 0) {
      const k = smoothstep(0, this.timing.crossfade, c.t - this.fadeAt);
      this.looks[this.from].render(this.spare, c, this.states[this.from]);
      for (let i = 0; i < size; i++) this.out[i] = this.spare[i] + (this.out[i] - this.spare[i]) * k;
      if (k >= 1) this.from = -1;
    }
    return this.weight;
  }
}
