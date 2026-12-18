import { TAU, clamp01, lerp, smoothstep, toLinear } from '../../util.js';
import { BaseSystem } from '../base.js';

const CYCLE_BARS = 8;
const BEATS_PER_BAR = 4;
const FREE_PERIOD = 0.5; // Seconds per beat assumed while the tempo is not locked.
const RISE_TIME = 0.4;
const FALL_TIME = 1.2;
const BLOOM_RISE = 0.6;
const BLOOM_SETTLE = 2;
const FLOOR = 0.5; // Perceived level of the quiet hold. Any dimmer and 8-bit LEDs lose the colour.
const SILENT_FLOOR = 0.34;
// How deep the swells go. A swing this size in mean light stays under the flash threshold of 0.1.
const DEPTH0 = 0.03;
const DEPTH1 = 0.075;
const BLOOM = 0.09;
const MAX_TURN = 90; // Degrees of hue a second at most, so a half turn takes 2 s (4 s in calm parts).
const MAX_WARM = 0.3;
const REFERENCE_SHARE = 0.6;
const EVENNESS = 0.85;

const peakOf = (a, at) => Math.max(a[at], a[at + 1], a[at + 2]) || 1;
// Hue in degrees and saturation (0..1) of a linear colour.
function hueSat([r, g, b]) {
  const max = Math.max(r, g, b) || 1;
  const range = max - Math.min(r, g, b);
  if (range < 0.001 * max) return { hue: 0, sat: 0 };
  const sextant = max === r ? (g - b) / range + 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return { hue: (sextant % 6) * 60, sat: range / max };
}

// A colour of full value with the hue and saturation of `tone`, written to `out`.
function paint(tone, out) {
  const h = tone.hue / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  const parts = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.floor(h) % 6];
  for (let ch = 0; ch < 3; ch++) out[ch] = 1 - tone.sat * (1 - parts[ch]);
}

const follow = (value, target, dt, up, down) => value + (target - value) * (1 - Math.exp(-dt / (target > value ? up : down)));

/**
 * Flow: candlelight that breathes with the singer. Two neighbouring theme colours drift along the strip
 * over about 8 bars, light follows smoothed loudness, vocals warm and lift the centre. Drops are a slow
 * bloom, never a flash. It never starts flashes of its own.
 */
export class FlowSystem extends BaseSystem {
  setup() {
    this.loud = 0;
    this.vocal = 0;
    this.gather = 0;
    this.floor = FLOOR;
    this.phase = 0;
    this.beatLength = FREE_PERIOD;
    this.bloom = null;
    this.first = new Float32Array(3); // The leading colour, eased so a new song part never shows a line.
    this.firstTone = { hue: 0, sat: 0, ready: false };
    this.secondTone = { hue: 0, sat: 0, gap: 0, ready: false };
    this.second = new Float32Array(3); // The colour drifting in, linear RGB at peak 1.
    this.secondSet = false;
    this.rgb = new Float32Array(3);
    this.tone = { first: 0, second: 0, accent: new Float32Array(3) };
  }

  // Flow never flashes part of the strip, and its pads strobe the whole strip.
  get mayPulse() {
    return false;
  }

  autoShape() {
    return 'full';
  }

  get mayStrobe() {
    return false;
  }

  onDrop(t) {
    this.startBloom(t, 0.85);
  }

  onSmallDrop(t) {
    if (!this.bloom || this.bloomAge(t) > BLOOM_RISE) this.startBloom(t, 0.4);
  }

  onStrobe(t) {
    this.startBloom(t, 1);
  }

  onBurst(t) {
    this.startBloom(t, 1);
  }

  startBloom(t, size) {
    this.bloom = { start: t, size };
  }

  bloomAge(t) {
    return this.bloom ? t - this.bloom.start : Infinity;
  }

  // 0..1 envelope: up over 0.6 s, settling to nothing over 2 s.
  bloomLevel(t) {
    const age = this.bloomAge(t);
    if (age >= BLOOM_RISE + BLOOM_SETTLE) {
      this.bloom = null;
      return 0;
    }
    if (age < BLOOM_RISE) return smoothstep(0, BLOOM_RISE, age);
    return 1 - smoothstep(0, BLOOM_SETTLE, age - BLOOM_RISE);
  }

  step(t, dt, left) {
    const c = this.ctx;
    const { bass, low, mid, high } = c.levels;
    const loudness = clamp01(1.25 * (0.3 * bass + 0.3 * low + 0.3 * mid + 0.1 * high));
    this.loud = follow(this.loud, loudness, dt, RISE_TIME, FALL_TIME);
    const heard = this.music.vocals;
    const voice = Number.isFinite(heard) ? clamp01(heard) : 0.5 * c.levels.mid;
    this.vocal = follow(this.vocal, voice, dt, 0.5, FALL_TIME);

    const targetFloor = this.moment === 'silence' ? SILENT_FLOOR : FLOOR;
    this.floor = follow(this.floor, targetFloor, dt, 0.8, 0.8);

    const gathering = Math.max(this.moment === 'build' ? c.build : 0, this.lead && left !== null ? 1 - left / this.lead.run : 0);
    this.gather = follow(this.gather, gathering, dt, 1.6, 1.2);

    const target = this.locked ? c.period : FREE_PERIOD;
    this.beatLength = follow(this.beatLength, target, dt, 3, 3);
    this.phase = (this.phase + dt / (CYCLE_BARS * BEATS_PER_BAR * this.beatLength)) % 1;
    if (!this.secondSet) this.mixColour(t);
    // A new colour pair or base crossfades, turning along the shortest way round the hue circle
    // (a straight mix of far-apart colours would pass through grey): about 2 s, 4 s in calm parts.
    const blend = this.secondSet ? 1 - Math.exp(-dt / (this.moment === 'calm' ? 1.2 : 0.6)) : 1;
    const main = this.mainTo ?? this.main;
    const next = this.nearest();
    const from = hueSat(main);
    const to = hueSat(next);
    const gap = ((to.hue - from.hue + 540) % 360) - 180;
    this.turn(this.firstTone, from.hue, from.sat, blend, (this.moment === 'calm' ? MAX_TURN / 2 : MAX_TURN) * dt * this.slider('drift', 1));
    // The second colour keeps its small distance in hue from the first, however the first moves, so
    // the two never pass through each other and the middle between them never goes grey.
    const second = this.secondTone;
    second.gap = second.ready ? second.gap + (gap - second.gap) * blend : gap;
    second.hue = (this.firstTone.hue + second.gap + 360) % 360;
    second.sat = second.ready ? second.sat + (to.sat - second.sat) * blend : to.sat;
    second.ready = true;
    paint(this.firstTone, this.first);
    paint(second, this.second);
    this.secondSet = true;
  }

  // The second colour is the theme colour nearest to the main one, so the two always sit close in hue.
  nearest() {
    const { linear, size } = this.palette;
    const main = this.mainTo ?? this.main;
    if (size < 2) return main;
    const own = this.part % size;
    let best = own;
    let bestDistance = Infinity;
    for (let j = 0; j < size; j++) {
      if (j === own) continue;
      const peakJ = peakOf(linear, j * 3);
      let distance = 0;
      for (let ch = 0; ch < 3; ch++) distance += (linear[j * 3 + ch] / peakJ - main[ch]) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = j;
      }
    }
    const peak = peakOf(linear, best * 3);
    return Array.from({ length: 3 }, (_, ch) => linear[best * 3 + ch] / peak);
  }

  // Moves a colour's hue along the shortest way round the circle, and its saturation, one step on.
  turn(tone, hue, sat, blend, most) {
    const turned = ((hue - tone.hue + 540) % 360) - 180;
    const step = Math.max(-most, Math.min(most, turned * blend));
    tone.hue = tone.ready ? (tone.hue + step + 360) % 360 : hue;
    tone.sat = tone.ready ? tone.sat + (sat - tone.sat) * blend : sat;
    tone.ready = true;
  }

  // Colour of an LED: a mix of the two colours in linear light, brought back to the saturation they
  // would have had, so a middle of two bright colours is never grey or muddy.
  colourAt(x, warm, out) {
    const { first, second, accent, tone } = this;
    const m0 = lerp(first[0], second[0], x);
    const m1 = lerp(first[1], second[1], x);
    const m2 = lerp(first[2], second[2], x);
    const peak = Math.max(m0, m1, m2) || 1;
    const current = 1 - Math.min(m0, m1, m2) / peak;
    const boost = current > 0.001 ? Math.min(3, lerp(tone.first, tone.second, x) / current) : 1;
    out[0] = lerp(Math.max(0, 1 - (1 - m0 / peak) * boost), tone.accent[0], warm);
    out[1] = lerp(Math.max(0, 1 - (1 - m1 / peak) * boost), tone.accent[1], warm);
    out[2] = lerp(Math.max(0, 1 - (1 - m2 / peak) * boost), tone.accent[2], warm);
  }

  // Per frame, what colourAt() needs to know about the two colours and the accent.
  readTone() {
    const sat = (c) => 1 - Math.min(c[0], c[1], c[2]) / peakOf(c, 0);
    const { tone, accent } = this;
    tone.first = sat(this.first);
    tone.second = sat(this.second);
    const peak = peakOf(accent, 0);
    for (let ch = 0; ch < 3; ch++) tone.accent[ch] = accent[ch] / peak;
  }

  draw(t, dt, left, gain) {
    const c = this.ctx;
    const { energy } = this.settings;
    const bloom = this.bloomLevel(t) * (this.bloom?.size ?? 0);
    const depth = (DEPTH0 + DEPTH1 * energy) * this.slider('swell', 1);
    const swell = this.floor + depth * this.loud + 0.012 * this.kick;
    const voice = this.vocal;
    const rgb = this.rgb;
    this.readTone();
    for (let i = 0; i < this.count; i++) {
      const centre = 1 - c.dist[i] * c.dist[i];
      const wave = Math.cos(TAU * (this.phase - 0.8 * c.pos[i]));
      const x = smoothstep(-1.1, 1.3, wave);
      const warm = MAX_WARM * (0.7 * voice + bloom) * centre * centre;
      this.colourAt(x, Math.min(0.5, warm), rgb);
      const level =
        swell + 0.06 * voice * (centre - 0.3) + BLOOM * bloom * (1 - 0.5 * c.dist[i]) + this.gather * (0.07 * centre - 0.04 * c.dist[i]);
      // Colours with less light in them (blue) get a little more, so drifting never changes the mean light.
      const share = (rgb[0] + rgb[1] + rgb[2]) / 3;
      const lin = Math.min(1, toLinear(level) * Math.pow(REFERENCE_SHARE / share, EVENNESS)) * gain;
      const k = i * 3;
      for (let ch = 0; ch < 3; ch++) this.base[k + ch] = rgb[ch] * lin;
    }
    return 0;
  }

  effectName(t) {
    if (this.bloom && this.bloomAge(t) < BLOOM_RISE + BLOOM_SETTLE) return 'bloom';
    return this.gather > 0.05 ? 'gather' : 'flow';
  }
}
