import { TAU, clamp, clamp01, finiteOr, makeRandom, smoothstep, toLinear } from '../../util.js';
import { BaseSystem } from '../base.js';

// Perceived levels of the dim colour between hits. 0.32 keeps every theme colour within 3 degrees of its hue at brightness 0.6 (peak byte 11 or more).
const HOLD = { silence: 0.2, calm: 0.32, groove: 0.32, build: 0.32, drop: 0.34 };
const DROP_BEATS = 8;
const DROP_REACH = 0.2;
const TRAVEL = 0.09;
const HEAT = 0.08;
const HEAT_TIME = 0.05;
const BUSY = { off: 2, soft: 3.2, full: Infinity };
const SUB_LIFT = 0.16;
const KICK_TAU = 0.11;
const SNARE_TAU = 0.09;
const DROP_TAU = 0.2;
const MAX_HITS = 8;
const MIN_HIT = 0.12;
const SPARK_LIFE = 0.08;
const SPARK_ENERGY = 0.3;
const SPARK_SHARE = 0.09;
const CLOSE_IN = 0.2;
const LIT_FROM = 0.0;
const LONE_HIT = 0.6;
const WALK = [0.12, 0.37, 0.63, 0.88];
const CHANGE_BARS = 16; // A look change is due after this many bars with nothing else to trigger it.
const MIN_BARS = 4; // Looks never change twice within this many bars.
const REMEMBER = 3; // A look is not used again until three others have been.
// The looks Drums moves between. Every one keeps the everyday kicks, snares and hat sparks; each adds one idea.
// swap: kicks at the centre, snares at the ends. halves: the right half swapped. walk: snares walk across the
// strip. drift: the colour slowly moves through the theme. pump: the dim base breathes on the bass. cluster: hat sparks gather.
export const DRUM_LOOKS = [
  { name: 'classic' },
  { name: 'swapped', swap: 1 },
  { name: 'halves', halves: 1 },
  { name: 'walk', walk: 1, cluster: 1 },
  { name: 'drift', drift: 1 },
  { name: 'pump', pump: 1, cluster: 1 },
];
const MIX_KEYS = ['swap', 'halves', 'walk', 'drift', 'pump', 'cluster'];
const looksMix = (look) => Object.fromEntries(MIX_KEYS.map((key) => [key, look[key] ?? 0]));
const LONE_GAP = 1.2;

// How strong a hit is drawn: nothing below MIN_HIT, then a gentle curve so weak hits stay small.
const power = (strength) => Math.pow(clamp01((finiteOr(strength, 0.5) - MIN_HIT) / (1 - MIN_HIT)), 0.85);

const live = (list, t, tail) => {
  let kept = 0;
  for (const item of list) if (t - item.start < tail * item.tau) list[kept++] = item;
  list.length = kept;
};

/**
 * Drums system: standing next to a dhol. A dim colour is held between hits. A kick lights both ends and
 * the light runs inward; a snare (or clap) lights the centre in the accent colour. Hits add up, so two
 * close ones both read, and they brighten a zone that is still lit instead of flashing it from dark.
 * Hats are a few tiny sparks, sub-bass swells the whole strip, a fill runs from centre to ends. As a
 * build rises the two zones close in on each other; a drop hits both at once, then runs brighter.
 */
export class DrumsSystem extends BaseSystem {
  setup() {
    this.kicks = [];
    this.snares = [];
    this.sparks = [];
    this.fills = [];
    this.random = makeRandom(20261218);
    this.holdLevel = HOLD.groove;
    this.sub = 0;
    this.close = 0;
    this.lastDrop = -Infinity;
    this.lastDrum = -Infinity;
    this.look = 0; // Index into DRUM_LOOKS.
    this.mix = looksMix(DRUM_LOOKS[0]);
    this.fromMix = looksMix(DRUM_LOOKS[0]);
    this.fadeAt = -Infinity;
    this.fadeLength = 2;
    this.lastBar = NaN;
    this.changeBar = NaN;
    this.changeDue = false;
    this.recent = [0];
    this.walkIndex = 0;
    this.lastMoment = null;
    this.changes = [];
    this.drifted = new Float32Array(3);
    this.endSide = 0;
    this.centreSide = 0;
    this.dropBoost = 0;
    this.rate = 0;
    this.busy = 0;
    this.mark = new Int32Array(0);
    this.kv = new Float64Array(2 * (MAX_HITS + 2));
    this.sv = new Float64Array(3 * (MAX_HITS + 2));
    this.fv = new Float64Array(2 * 8);
  }

  onResize(n) {
    this.sparks.length = 0;
    this.mark = new Int32Array(n).fill(-1);
  }

  get reach() {
    return 0.55 + 0.45 * this.settings.energy;
  }

  // Hits fade out in calm parts and are ignored in silence.
  get hitScale() {
    return this.moment === 'silence' ? 0 : this.moment === 'calm' ? 0.6 : 1;
  }

  onEvent(e, t) {
    if (e.type === 'section') this.changeDue = true;
    this.segmentFlash(e, t);
    const a = power(e.strength) * this.hitScale;
    if (a > 0.01 && (e.type === 'kick' || e.type === 'snare' || e.type === 'clap')) this.rate += 1;
    if (e.type === 'kick') this.addKick(t, a);
    else if (e.type === 'snare' || e.type === 'clap') this.addSnare(t, a);
    else if (e.type === 'hat') this.addSparks(t, finiteOr(e.strength, 0.5));
    else if (e.type === 'fill') this.fills.push({ start: t, a: clamp01(0.5 + 0.5 * finiteOr(e.strength, 0.5)), tau: 1, dur: clamp(finiteOr(e.duration, 2 * this.ctx.period), 0.3, 1.5) });
  }

  // The everyday kicks, snares and hat sparks are drawn as they always were. A segment flash comes only on top
  // of a lone prominent hit: kicks at the ends, snares in the centre, one segment of each, then both.
  segmentFlash(e, t) {
    const drum = e.type === 'kick' || e.type === 'snare' || e.type === 'clap';
    const since = t - this.lastDrum;
    if (drum) this.lastDrum = t;
    if (!drum || !Number.isFinite(since) || since < Math.max(LONE_GAP, 2 * this.ctx.period) || finiteOr(e.strength, 0) < LONE_HIT) return;
    const kick = e.type === 'kick';
    const side = kick ? 'endSide' : 'centreSide';
    const zones = (size) => {
      if (size !== 'small') return kick ? 0b1001 : 0b0110;
      this[side] ^= 1;
      return kick ? (this[side] ? 0b0001 : 0b1000) : this[side] ? 0b0010 : 0b0100;
    };
    this.pulse(t, e.strength, { accent: !kick, zones });
  }

  addKick(t, a) {
    if (a <= 0.01) return;
    this.kicks.push({ start: t, a: Math.min(1, a), tau: KICK_TAU, reach: (0.12 + 0.28 * a) * this.reach * (1 + DROP_REACH * this.dropBoost), full: false });
    if (this.kicks.length > MAX_HITS) this.kicks.shift();
  }

  addSnare(t, a) {
    if (a <= 0.01) return;
    this.snares.push({ start: t, a: Math.min(1, a), tau: SNARE_TAU, at: WALK[this.walkIndex++ % WALK.length], half: (0.06 + 0.11 * a) * this.reach * (1 + DROP_REACH * this.dropBoost) });
    if (this.snares.length > MAX_HITS) this.snares.shift();
  }

  addSparks(t, strength) {
    const n = this.count;
    const room = Math.floor(this.slider('sparks', SPARK_SHARE) * n);
    if (this.settings.energy < SPARK_ENERGY || strength < 0.1 || this.hitScale === 0) return;
    this.sparks = this.sparks.filter((s) => t - s.start < SPARK_LIFE);
    const each = Math.max(1, Math.round(0.03 * n));
    const gather = this.mix.cluster >= 0.5 ? Math.floor(this.random() * n) : -1;
    for (let k = 0; k < each && this.sparks.length < room; k++) {
      const led = gather < 0 ? Math.floor(this.random() * n) : clamp(gather + Math.floor((this.random() - 0.5) * 0.14 * n), 0, n - 1);
      this.sparks.push({ start: t, led, a: clamp01(0.5 + 0.6 * strength) });
    }
  }

  // A drop and a burst hit both zones at once, across the whole strip.
  both(t, size) {
    const a = Math.min(1, size);
    this.kicks.push({ start: t, a, tau: DROP_TAU, reach: 0.34, full: true });
    this.snares.push({ start: t, a, tau: DROP_TAU, half: 0.18 });
    if (this.kicks.length > MAX_HITS + 1) this.kicks.shift();
    if (this.snares.length > MAX_HITS + 1) this.snares.shift();
    this.lastDrop = t;
  }

  onDrop(t) {
    this.both(t, 1);
  }

  onStrobe(t) {
    this.both(t, 1);
  }

  onSmallDrop(t) {
    this.both(t, 0.55);
  }

  onBurst(t) {
    this.both(t, 0.85);
  }

  onHold() {
    this.kicks.length = 0;
    this.snares.length = 0;
  }

  step(t, dt, left) {
    const c = this.ctx;
    this.stepLook(t);
    live(this.kicks, t, 6);
    live(this.snares, t, 6);
    this.fills = this.fills.filter((f) => t - f.start < f.dur + 0.25);
    this.sparks = this.sparks.filter((s) => t - s.start < SPARK_LIFE);

    this.rate *= Math.exp(-dt);
    const busy = clamp01((this.rate - BUSY[this.settings.strobeMode]) / 3);
    this.busy += (busy - this.busy) * Math.min(1, dt / 0.25);
    const sub = clamp01(finiteOr(this.music.sub, 0));
    this.sub += (sub - this.sub) * (1 - Math.exp(-dt / (sub > this.sub ? 0.35 : 0.9)));

    const lead = this.lead && left !== null ? 1 - left / this.lead.run : 0;
    const target = clamp01(Math.max(this.moment === 'build' ? c.build : 0, lead));
    this.close += clamp(target - this.close, -3 * dt, 1.5 * dt);

    const end = this.lastLanding + DROP_BEATS * c.period;
    const since = t - this.lastLanding;
    this.dropBoost = since >= 0 && t < end ? smoothstep(0, 0.1, since) * clamp01((end - t) / c.period) : 0;
    const aim = (HOLD[this.moment] ?? HOLD.groove) + SUB_LIFT * this.sub + 0.04 * this.close + 0.07 * this.busy;
    this.holdLevel += (aim - this.holdLevel) * Math.min(1, dt / 0.3);
  }

  // A new look starts on a bar line, when a section or mood change is waiting or 16 bars have passed, and fades in over one bar.
  stepLook(t) {
    const { beat, period } = this.ctx;
    const bar = Math.floor((this.locked ? beat : t / period) / 4);
    if (this.moment !== this.lastMoment) {
      if (this.lastMoment !== null) this.changeDue = true;
      this.lastMoment = this.moment;
    }
    if (Number.isNaN(this.lastBar) || bar < this.changeBar) {
      this.lastBar = bar;
      this.changeBar = bar;
    }
    if (bar !== this.lastBar) {
      this.lastBar = bar;
      const since = bar - this.changeBar;
      if (since >= MIN_BARS && (this.changeDue || since >= this.slider('lookBars', CHANGE_BARS))) this.changeLook(t, bar);
    }
    const k = smoothstep(0, 1, (t - this.fadeAt) / this.fadeLength);
    const to = looksMix(DRUM_LOOKS[this.look]);
    for (const key of MIX_KEYS) this.mix[key] = this.fromMix[key] + (to[key] - this.fromMix[key]) * k;
  }

  changeLook(t, bar) {
    const choices = DRUM_LOOKS.map((_, i) => i).filter((i) => !this.recent.includes(i));
    const next = choices[Math.floor(this.random() * choices.length)];
    Object.assign(this.fromMix, this.mix);
    this.look = next;
    this.recent.push(next);
    if (this.recent.length > REMEMBER) this.recent.shift();
    this.fadeAt = t;
    this.fadeLength = 4 * this.ctx.period;
    this.changeBar = bar;
    this.changeDue = false;
    this.changes.push({ t, bar, look: next });
    if (this.changes.length > 64) this.changes.shift();
  }

  draw(t, dt, left, gain) {
    const { base, count, ctx: c } = this;
    const { dist } = c;
    const breath = 1 + 0.05 * Math.cos(TAU * c.beatPhase) * (this.moment === 'silence' ? 0 : 1);
    const pump = this.mix.pump * 0.1 * Math.max(this.kick, 0.8 * this.ctx.levels.bass, this.sub);
    const hold = this.holdLevel * breath + pump;
    const shift = CLOSE_IN * this.close;
    const main = this.mixedMain();
    const accent = this.accent;

    const { kv, sv, fv, mark } = this;
    const swing = 1 - 0.5 * this.busy;
    let nk = 0;
    for (const k of this.kicks) {
      const age = t - k.start;
      kv[nk++] = k.full ? k.reach : k.reach * (0.2 + 0.8 * smoothstep(0, TRAVEL, age));
      kv[nk++] = k.a * swing * Math.exp(-age / k.tau);
    }
    let ns = 0;
    for (const s of this.snares) {
      const age = t - s.start;
      sv[ns++] = s.half * (0.75 + 0.25 * (1 - Math.exp(-age / 0.03)));
      sv[ns++] = s.a * swing * Math.exp(-age / s.tau);
      sv[ns++] = s.at;
    }
    let nf = 0;
    for (const f of this.fills) {
      if (nf >= fv.length) break;
      fv[nf++] = (t - f.start) / f.dur;
      fv[nf++] = f.a * swing * Math.max(0, 1 - Math.max(0, t - f.start - f.dur) / 0.25);
    }
    for (const s of this.sparks) mark[s.led] = this.sparks.indexOf(s);
    let newest = Infinity;
    for (const k of this.kicks) newest = Math.min(newest, t - k.start);
    const heatNow = newest < HEAT_TIME ? HEAT * (1 - newest / HEAT_TIME) : 0;

    const { pos } = c;
    const mix = this.mix;
    const notKick = (x) => {
      let n = 1;
      for (let q = 0; q < nk; q += 2) {
        const front = kv[q];
        const lit = smoothstep(-0.04, 0, x) * (1 - smoothstep(front - 0.05, front, x));
        const edge = 0.85 + 0.15 * clamp01(x / Math.max(front, 0.01));
        n *= 1 - kv[q + 1] * lit * edge;
      }
      return n;
    };
    // Classic snares light around their own centre (the strip's middle unless they walk); swapped ones light the ends.
    const notSnare = (i, swapped, e) => {
      let n = 1;
      for (let q = 0; q < ns; q += 3) {
        const half = sv[q] * (1 - 0.25 * this.close);
        const d = swapped ? e : Math.abs(pos[i] - (0.5 + mix.walk * (sv[q + 2] - 0.5)));
        n *= 1 - sv[q + 1] * (1 - smoothstep(half - 0.04, half, d));
      }
      return n;
    };
    for (let i = 0; i < count; i++) {
      const e = 0.5 * (1 - dist[i]);
      const x = e - shift;
      let notK = notKick(x);
      let notS = notSnare(i, false, e);
      const sw = clamp01(mix.swap + (pos[i] >= 0.5 ? mix.halves : 0));
      if (sw > 0.001) {
        notK = notK * (1 - sw) + notKick(0.5 - e - shift) * sw;
        notS = notS * (1 - sw) + notSnare(i, true, e) * sw;
      }
      let notF = 1;
      for (let q = 0; q < nf; q += 2) {
        const off = (dist[i] - fv[q]) / 0.14;
        notF *= 1 - fv[q + 1] * Math.exp(-off * off) * (1 - 0.3 * fv[q]);
      }
      const kick = 1 - notK;
      const accented = 1 - notS + 1 - notF;
      const excess = 1 - notK * notS * notF;
      let perceived = hold * (1 - 0.06 * dist[i]) + (1 - hold) * excess;
      const w = (accented / (accented + kick + 1e-6)) * clamp01(excess * 4);
      const heat = heatNow * kick * (1 - w);
      let cr = (main[0] * (1 - w) + accent[0] * w) * (1 - heat) + heat;
      let cg = (main[1] * (1 - w) + accent[1] * w) * (1 - heat) + heat;
      let cb = (main[2] * (1 - w) + accent[2] * w) * (1 - heat) + heat;
      const si = mark[i];
      if (si >= 0) {
        const spark = this.sparks[si];
        perceived = Math.max(perceived, 0.45 + 0.5 * spark.a * (1 - (t - spark.start) / SPARK_LIFE));
        cr = accent[0] * 0.7 + 0.3;
        cg = accent[1] * 0.7 + 0.3;
        cb = accent[2] * 0.7 + 0.3;
      }
      const L = toLinear(perceived) * gain;
      const k = i * 3;
      base[k] = cr * L;
      base[k + 1] = cg * L;
      base[k + 2] = cb * L;
    }
    for (const s of this.sparks) mark[s.led] = -1;
    return 0;
  }

  // The song's colour, drifting slowly through the theme while the drift look is on.
  mixedMain() {
    const drift = this.mix.drift;
    if (drift < 0.001 || !this.palette.size) return this.main;
    const { palette, drifted, main } = this;
    palette.sample(this.ctx.beat / 32);
    const peak = Math.max(palette.r, palette.g, palette.b) || 1;
    drifted[0] = main[0] + (palette.r / peak - main[0]) * drift;
    drifted[1] = main[1] + (palette.g / peak - main[1]) * drift;
    drifted[2] = main[2] + (palette.b / peak - main[2]) * drift;
    return drifted;
  }

  effectName(t) {
    if (t - this.lastDrop < 0.6) return 'drop-hit';
    if (this.dropBoost > 0.05) return 'drop-run';
    if (this.close > 0.05) return 'closing-in';
    return 'drums';
  }
}
