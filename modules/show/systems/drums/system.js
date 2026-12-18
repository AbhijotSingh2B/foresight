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
    this.dropBoost = 0;
    this.rate = 0;
    this.busy = 0;
    this.mark = new Int32Array(0);
    this.kv = new Float64Array(2 * (MAX_HITS + 2));
    this.sv = new Float64Array(2 * (MAX_HITS + 2));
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
    const a = power(e.strength) * this.hitScale;
    if (a > 0.01 && (e.type === 'kick' || e.type === 'snare' || e.type === 'clap')) this.rate += 1;
    if (e.type === 'kick') this.addKick(t, a);
    else if (e.type === 'snare' || e.type === 'clap') this.addSnare(t, a);
    else if (e.type === 'hat') this.addSparks(t, finiteOr(e.strength, 0.5));
    else if (e.type === 'fill') this.fills.push({ start: t, a: clamp01(0.5 + 0.5 * finiteOr(e.strength, 0.5)), tau: 1, dur: clamp(finiteOr(e.duration, 2 * this.ctx.period), 0.3, 1.5) });
  }

  addKick(t, a) {
    if (a <= 0.01) return;
    this.kicks.push({ start: t, a: Math.min(1, a), tau: KICK_TAU, reach: (0.12 + 0.28 * a) * this.reach * (1 + DROP_REACH * this.dropBoost), full: false });
    if (this.kicks.length > MAX_HITS) this.kicks.shift();
  }

  addSnare(t, a) {
    if (a <= 0.01) return;
    this.snares.push({ start: t, a: Math.min(1, a), tau: SNARE_TAU, half: (0.06 + 0.11 * a) * this.reach * (1 + DROP_REACH * this.dropBoost) });
    if (this.snares.length > MAX_HITS) this.snares.shift();
  }

  addSparks(t, strength) {
    const n = this.count;
    const room = Math.floor(SPARK_SHARE * n);
    if (this.settings.energy < SPARK_ENERGY || strength < 0.1 || this.hitScale === 0) return;
    this.sparks = this.sparks.filter((s) => t - s.start < SPARK_LIFE);
    const each = Math.max(1, Math.round(0.03 * n));
    for (let k = 0; k < each && this.sparks.length < room; k++) {
      this.sparks.push({ start: t, led: Math.floor(this.random() * n), a: clamp01(0.5 + 0.6 * strength) });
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

  draw(t, dt, left, gain) {
    const { base, count, ctx: c } = this;
    const { dist } = c;
    const breath = 1 + 0.05 * Math.cos(TAU * c.beatPhase) * (this.moment === 'silence' ? 0 : 1);
    const hold = this.holdLevel * breath;
    const shift = CLOSE_IN * this.close;
    const main = this.main;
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

    for (let i = 0; i < count; i++) {
      const e = 0.5 * (1 - dist[i]);
      const x = e - shift;
      let notK = 1;
      for (let q = 0; q < nk; q += 2) {
        const front = kv[q];
        const lit = smoothstep(-0.04, 0, x) * (1 - smoothstep(front - 0.05, front, x));
        const edge = 0.85 + 0.15 * clamp01(x / Math.max(front, 0.01));
        notK *= 1 - kv[q + 1] * lit * edge;
      }
      let notS = 1;
      for (let q = 0; q < ns; q += 2) {
        const half = sv[q] * (1 - 0.25 * this.close);
        notS *= 1 - sv[q + 1] * (1 - smoothstep(half - 0.04, half, 0.5 - e));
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

  effectName(t) {
    if (t - this.lastDrop < 0.6) return 'drop-hit';
    if (this.dropBoost > 0.05) return 'drop-run';
    if (this.close > 0.05) return 'closing-in';
    return 'drums';
  }
}
