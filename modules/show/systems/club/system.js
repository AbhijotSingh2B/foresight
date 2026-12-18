import { flashesPerBeat } from '../../ladder.js';
import { FLASH_LIMITS } from '../../limiter.js';
import { clamp, frac, smoothstep, toLinear } from '../../util.js';
import { BaseSystem } from '../base.js';

const BEAM_WIDTH = [0.32, 0.22, 0.14]; // Full width as a share of the strip, per build step.
const CROSS_BEATS = [4, 2, 1]; // Beats per crossing, per build step.
const UNLOCKED_BAR = 8;
const SAFETY = 0.9;
const LATE_BEAT = 0.09;
const SOON = 0.04;
const FADE_BACK = 0.35;
const HIT_ORDER = ['strobe', 'blackout', 'split'];
const SHOWN = { strobe: 'colour-strobe', blackout: 'blackout', split: 'split-burst', swell: 'swell' };
const LEAD_KEEP = 0.4;
const DARK_RAMP = 0.12;
const PEAK_DARK_BEAT = 0.8;

const sin2 = (x) => Math.pow(Math.sin(Math.PI * x), 2);

/**
 * Club system: a tight warehouse. A soft beam crosses the strip once a bar over a base that ducks on each
 * beat. Drops alternate halves on the beat, and rare hits (colour strobe, blackout, split burst) rotate.
 * Everything sits on the beat grid. Flashes are chosen from the flash limit, so the limiter almost never acts.
 */
export class ClubSystem extends BaseSystem {
  setup() {
    this.bar = NaN;
    this.start = 0; // Which end the bar's first crossing starts from: 0 left, 1 right.
    this.cross = 1;
    this.stage = 0;
    this.barBeats = 4;
    this.dropStart = null;
    this.hit = null;
    this.lastSlot = null;
    this.hitEnd = -Infinity;
    this.leadSeen = -Infinity;
    this.effect = 'beam';
    this.beamX = 0;
    this.lvl = new Float32Array(0);
    this.acc = new Float32Array(0);
  }

  onResize(n) {
    this.lvl = new Float32Array(n);
    this.acc = new Float32Array(n);
  }

  enterMoment(moment, t) {
    const was = this.moment;
    super.enterMoment(moment, t);
    if (moment === 'drop' && was !== 'drop') this.dropStart = this.ctx.beat;
  }

  // Small hits flash a part of the strip, sized by strength. The big hits stay with drops and Burst.
  onEvent(e, t) {
    if (this.hit || !this.strobesOn) return;
    if (e.type === 'hit' || e.type === 'snare' || e.type === 'clap') {
      const strength = Math.min(0.75, Number.isFinite(e.strength) ? e.strength : 0.5);
      this.pulse(t, strength, { accent: e.type !== 'hit', gap: 0.5 * this.ctx.period });
    }
  }

  // Drops and Burst keep the whole strip: Club's own halves, colour strobe and blackout.
  autoShape({ source }) {
    return source === 'drop' ? 'split' : this.moment === 'build' ? 'segments' : 'centre';
  }

  // ---- Hits: only on drops and Burst, never on plain hit events.

  onDrop(t) {
    this.dropStart = this.ctx.beat;
    this.startHit(t, t - this.leadSeen < LEAD_KEEP);
  }

  onStrobe(t) {
    this.dropStart = this.ctx.beat;
    this.hit = null;
    this.lastSlot = 'strobe';
    this.hitEnd = t;
  }

  onSmallDrop() {
    this.kick = Math.max(this.kick, 0.7);
  }

  onBurst(t) {
    if (!this.strobe.active) this.startHit(t, false);
  }

  onHold() {
    this.hit = null;
  }

  get strobesOn() {
    return this.locked && this.mayStrobe;
  }

  startHit(t, lead) {
    const slot = HIT_ORDER[(HIT_ORDER.indexOf(this.lastSlot) + 1) % HIT_ORDER.length];
    this.lastSlot = slot;
    const { period: p, beat } = this.ctx;
    const since = this.sinceBeat(1);
    const hit = { slot, kind: slot, born: t, t0: t - (since < SOON ? since : 0), p, impact: lead, end: t + 2 * p };
    if (slot === 'strobe') {
      if (this.strobesOn) {
        const k = clamp(flashesPerBeat(p, this.settings.strobeMode), 1, 4);
        hit.gap = p / k;
        hit.on = clamp(0.3 * hit.gap, 0.035, 0.07);
        hit.end = hit.t0 + 3 * hit.gap + hit.on;
        hit.impact = false;
      } else {
        hit.kind = 'swell';
        hit.end = t + 4 * p;
      }
    } else if (slot === 'blackout') {
      hit.darkEnd = lead ? t : this.locked ? t + (Math.floor(beat) + (frac(beat) <= 0.5 ? 1 : 2) - beat) * p : t + p;
      hit.end = hit.darkEnd + 2 * p;
    } else {
      hit.end = t + 3 * p;
    }
    this.hit = hit;
  }

  // ---- The beam: one crossing per step of the build, always starting on a bar line.

  step(t, dt, left) {
    const c = this.ctx;
    this.beatNow = this.locked ? c.beat : c.t / c.period;
    this.barBeats = this.locked ? 4 : UNLOCKED_BAR;
    const bar = Math.floor(this.beatNow / this.barBeats);
    if (bar !== this.bar) this.newBar(bar);
    if (left !== null && left <= Math.min(c.period, PEAK_DARK_BEAT)) this.leadSeen = t;
    if (this.hit && t >= this.hit.end) {
      this.hitEnd = this.hit.end;
      this.hit = null;
    }
  }

  newBar(bar) {
    const follows = Number.isFinite(this.bar) && bar === this.bar + 1;
    this.start = follows ? this.start ^ (this.cross & 1) : ((bar % 2) + 2) % 2;
    this.bar = bar;
    let stage = 0;
    if (this.locked && this.moment === 'build') stage = this.ctx.build >= 0.7 ? 2 : this.ctx.build >= 0.35 ? 1 : 0;
    const limit = FLASH_LIMITS[this.settings.strobeMode] * this.slider('strobeShare', SAFETY);
    while (stage > 0 && 1 / (CROSS_BEATS[stage] * this.ctx.period) > limit) stage--;
    this.stage = stage;
    this.cross = this.locked ? 4 / CROSS_BEATS[stage] : 1;
  }

  beamPosition() {
    const into = this.beatNow - this.bar * this.barBeats;
    const length = this.locked ? CROSS_BEATS[this.stage] : this.barBeats;
    const j = clamp(Math.floor(into / length), 0, this.cross - 1);
    const u = clamp(into / length - j, 0, 1);
    return (this.start ^ (j & 1)) === 1 ? 1 - u : u;
  }

  // ---- Drawing. Levels are perceived brightness until toLinear().

  alternating() {
    if (!this.locked || this.moment !== 'drop' || this.dropStart === null) return false;
    const cycle = this.beatNow - Math.round(this.dropStart / 4) * 4;
    return cycle < 0 || cycle % 16 < 8;
  }

  baseLevels(t) {
    const c = this.ctx;
    const { moment, locked } = this;
    const depth = 0.5 + 0.5 * this.settings.energy;
    const phase = frac(this.beatNow);
    const hi = { silence: 0.2, calm: 0.3, build: 0.3 }[moment] ?? 0.32;
    const dip = moment === 'silence' ? 0 : moment === 'calm' ? 0.04 : 0.13 * depth;
    const pump = locked ? smoothstep(0, 0.85, phase) : 1;
    const bump = locked ? 0 : 0.1 * this.kick;
    const beamPeak = { silence: 0, calm: 0.5, build: 0.85 }[moment] ?? 0.7 + 0.3 * this.settings.energy;
    const peak = beamPeak * (locked ? 0.88 + 0.12 * (1 - smoothstep(0, 0.5, phase)) : 1) + 0.1 * this.kick * (locked ? 0 : 1);
    return { base: hi - dip * (1 - pump) + bump, peak };
  }

  draw(t, dt, left, gain) {
    const c = this.ctx;
    const { lvl, acc, count: n } = this;
    const { base, peak } = this.baseLevels(t);
    const x = this.beamPosition();
    this.beamX = x;
    const width = (this.locked ? BEAM_WIDTH[this.stage] : 0.3) * this.slider('beam', 1);
    const half = Math.max(width / 2, 1.5 / Math.max(n - 1, 1));
    const alt = this.alternating();
    const strobes = this.strobesOn && this.settings.strobeMode !== 'off';
    const phase = frac(this.beatNow);
    const beat = Math.floor(this.beatNow);
    let effect = peak > 0 ? 'beam' : 'hold';
    const swelling = alt && !strobes;
    const swell = swelling ? sin2(frac(this.beatNow / 4)) : 0;
    if (swelling) effect = 'swell';
    else if (alt) effect = 'halves';
    const litLeft = beat % 2 === 0;
    for (let i = 0; i < n; i++) {
      const pos = c.pos[i];
      acc[i] = 0;
      if (alt && strobes) {
        const lit = (pos < 0.5) === litLeft;
        lvl[i] = lit ? 0.95 * (1 - 0.4 * phase) : 0.06;
        continue;
      }
      const d = Math.abs(pos - x);
      const shape = swelling ? 0 : d < half ? 0.5 * (1 + Math.cos((Math.PI * d) / half)) : 0;
      lvl[i] = base + (peak - base) * shape + (0.85 - base) * swell;
    }
    // Before a known drop: dark for the last beat.
    let dark = 1;
    if (left !== null) dark = smoothstep(Math.min(c.period, PEAK_DARK_BEAT), Math.min(c.period, PEAK_DARK_BEAT) + DARK_RAMP, left);
    if (dark < 1) effect = 'dark';
    const white = this.strobe.active ? 0 : this.drawHit(t, dark, base);
    if (this.hit && !this.strobe.active) effect = SHOWN[this.hit.kind];
    this.effect = effect;
    const after = smoothstep(0, FADE_BACK, t - this.hitEnd);
    const fade = this.hit ? 1 : after;
    const { main, accent, base: out } = this;
    for (let i = 0; i < n; i++) {
      const q = acc[i];
      const L = toLinear(lvl[i]) * dark * fade * gain;
      for (let ch = 0; ch < 3; ch++) out[i * 3 + ch] = (main[ch] * (1 - q) + accent[ch] * q) * L;
    }
    return white * gain;
  }

  // Changes lvl for the running hit. `fade` is applied to everything afterwards, so a hit sets its own light
  // directly through lvl and marks itself done by clearing this.hit. Returns the white flash.
  drawHit(t, dark, base) {
    const hit = this.hit;
    if (!hit) return 0;
    let white = this.drawKind(t, base);
    if (hit.impact) {
      const burst = Math.exp(-(t - hit.born) / 0.1);
      for (let i = 0; i < this.count; i++) this.lvl[i] = Math.max(this.lvl[i], burst);
      white += 0.35 * burst;
    }
    return white;
  }

  drawKind(t, base) {
    const hit = this.hit;
    const { lvl, acc, count: n } = this;
    const age = t - hit.t0;
    const { p } = hit;
    const white = 0;
    if (hit.kind === 'colour-strobe' || hit.kind === 'strobe') {
      const i = Math.floor(age / hit.gap);
      const within = age - i * hit.gap;
      const on = i >= 0 && i <= 3 && (within < hit.on || (i === 0 && t - hit.born < hit.on));
      for (let k = 0; k < n; k++) lvl[k] = on ? 1 : 0;
      return on && i === 3 ? 1 : 0;
    }
    if (hit.kind === 'swell') {
      const s = sin2(frac((t - hit.born) / (2 * p)));
      for (let k = 0; k < n; k++) lvl[k] = base + (0.9 - base) * s;
      return 0;
    }
    if (hit.kind === 'blackout') {
      const since = t - hit.darkEnd;
      if (since < 0) {
        lvl.fill(0);
        return 0;
      }
      const k = Math.exp(-since / (0.5 * p));
      for (let i = 0; i < n; i++) lvl[i] = Math.max(lvl[i], base + (1 - base) * k);
      return white + 0.5 * Math.exp(-since / 0.08);
    }
    this.drawSplit(t, age, p, base);
    return white;
  }

  // The left half fires outward from the centre, then the right half does the same.
  drawSplit(t, age, p, base) {
    const { lvl, acc, count: n } = this;
    const { pos, dist } = this.ctx;
    const sweep = 0.5 * p;
    for (let i = 0; i < n; i++) {
      const side = pos[i] < 0.5 ? 0 : 1;
      const since = age - side * sweep - dist[i] * sweep;
      const v = since < 0 ? 0 : Math.exp(-since / (0.3 * p));
      lvl[i] = Math.max(0.25 * lvl[i], v);
      acc[i] = since < 0 ? 0 : 0.6 * Math.exp(-since / 0.05);
    }
  }

  effectName() {
    return this.effect;
  }
}
