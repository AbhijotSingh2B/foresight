import { BuildRun } from '../../builds/index.js';
import { Director } from '../../director.js';
import { createEffects } from '../../effects.js';
import { ladderBeats, ladderWhite } from '../../ladder.js';
import { TAU, clamp, clamp01, finiteOr, lerp, smoothstep, toLinear } from '../../util.js';
import { BaseSystem } from '../base.js';
import { HIT_LENGTH, bloom, flame, nextHit } from './hits.js';

const MIN_ACCENT_ENERGY = 0.15;
const ACCENT_EVERY = 1.35;
const PICKED_EFFECT_GAIN = 0.35;
const FLASH_ON = 0.05;
const BIG_HIT = 0.75;
const HOLD_CAP = 6; // seconds of plain hold in groove or a drop before another effect takes over
const RELIEF_LENGTH = 14; // seconds the other effect stays before hold may come back
const RELIEF_FADE = 1.5;
const PULSE_TYPES = { hit: false, kick: false, snare: true, clap: true };

/**
 * Concert system: one colour held low, with rare and varied big hits. Between hits the strip only
 * breathes with the bass, or fills from the centre as a drop approaches.
 * tests/concert-lock.test.js guards its output, so change nothing here without a reason.
 */
export class ConcertShow extends BaseSystem {
  setup() {
    this.director = new Director(createEffects());
    this.holdLevel = 0.3;
    this.fill = 0;
    this.hit = null;
    this.lastHit = null;
    this.lastAccent = -Infinity;
    this.accentBar = NaN;
    this.ladderTurn = true;
    this.builds = new BuildRun();
    this.buildOn = false;
    this.buildWeight = 0;
    this.holdFor = 0; // seconds of plain hold in a row while music plays (calm and silence may rest)
    this.reliefFor = 0; // seconds the relief effect has been on
    this.relief = 0; // 0..1 weight of the relief effect
    this.reliefBuf = new Float32Array(0);
    this.buildBuf = new Float32Array(0);
  }

  // Concert is limited as a whole strip only, as it always was, until it flashes part of the strip:
  // then the quarters are limited too.
  get zones() {
    return this.partialUntil > this.ctx.t;
  }

  onResize(n) {
    this.director.resize(n);
    this.reliefBuf = new Float32Array(n * 3);
  }

  onEvent(e, t) {
    this.director.event(e, this.ctx);
    const strength = clamp01(finiteOr(e.strength, 0.5));
    if (e.type === 'hit' && this.moment !== 'drop' && strength > this.slider('bigHit', BIG_HIT)) this.accentHit(t, lerp(4, 1.5, this.settings.energy));
    else if (e.type in PULSE_TYPES && !this.busy(t)) this.pulse(t, strength, { accent: PULSE_TYPES[e.type] });
  }

  onSmallDrop(t) {
    this.accentHit(t, 0.5);
  }

  onStrobe(t) {
    this.fill = 0;
    this.lastAccent = t;
    this.lastHit = 'strobe';
    this.hit = null;
  }

  onDrop(t, { ledIn }) {
    this.fill = 0;
    this.lastAccent = t;
    const allowed = this.mayStrobe && !ledIn ? ['flame', 'ladder', 'bloom'] : ['flame', 'bloom'];
    this.start(t, nextHit(this.lastHit, allowed), 1, true);
  }

  onBurst(t) {
    this.lastAccent = t;
    this.start(t, nextHit(this.lastHit, ['flame', 'bloom']), 1, true);
  }

  onHold() {
    this.hit = null;
  }

  onRunUp(lead) {
    const useLadder = this.mayStrobe && (lead.biggest === true || this.ladderTurn);
    if (lead.biggest !== true) this.ladderTurn = !this.ladderTurn;
    lead.flashes = useLadder ? ladderBeats(lead.period, this.settings.strobeMode, 4) : null;
  }

  step(t) {
    this.timedAccent(t);
  }

  start(t, kind, size, landing) {
    this.lastHit = kind;
    this.hit = { kind, start: t, size, landing };
    if (kind === 'ladder') {
      const { period } = this.ctx;
      const beats = 4 * period <= 2.2 ? 4 : 2;
      this.hit.flashes = ladderBeats(period, this.settings.strobeMode, beats);
      this.hit.length = beats * period;
      this.hit.period = period;
      // A drop is heard just after its beat, so the ladder counts from that beat.
      this.hit.end = t - this.sinceBeat(1) + this.hit.length;
      this.strobeNowUntil = t + FLASH_ON;
    }
  }

  accentHit(t, gap) {
    if (this.settings.energy < MIN_ACCENT_ENERGY || this.strobe.active || this.lead) return;
    if (t - this.lastAccent < gap || this.busy(t)) return;
    this.lastAccent = t;
    this.start(t, nextHit(this.lastHit, ['flame', 'bloom']), 0.65 + 0.2 * this.settings.energy, false);
  }

  busy(t) {
    if (!this.hit) return false;
    return t - this.hit.start < (this.hit.kind === 'ladder' ? this.hit.length : 0.4);
  }

  // After a drop, one accent on the beat about every 1.35 s, as in the concert clips.
  timedAccent(t) {
    const { beat, period } = this.ctx;
    const every = this.slider('accentEvery', ACCENT_EVERY);
    const beats = [1, 2, 4].reduce((a, b) => (Math.abs(b * period - every) < Math.abs(a * period - every) ? b : a));
    const bar = Math.floor(beat / beats);
    const crossed = bar !== this.accentBar;
    this.accentBar = bar;
    if (crossed && this.moment === 'drop') this.accentHit(t, 0.9);
  }

  // The ladder: flashes that speed up into a drop. Returns the white level, or null when there is none.
  flashes(t, left) {
    if (this.strobe.active) return null;
    const lead = this.lead;
    if (lead?.flashes && left !== null && left <= lead.flashes.at(-1) * lead.period) return ladderWhite(lead.flashes, left, lead.period);
    const hit = this.hit;
    if (hit?.kind !== 'ladder') return null;
    const remaining = hit.end - t;
    if (remaining > 0 && this.settings.strobeMode !== 'off') return ladderWhite(hit.flashes, remaining, hit.period);
    this.hit = null;
    return null;
  }

  // Drawing. Levels are perceived brightness until toLinear().
  draw(t, dt, left, gain) {
    this.drawBase(t, dt, left, gain);
    return this.drawHit(t);
  }

  drawBase(t, dt, left, gain) {
    const { base, count } = this;
    const c = this.ctx;
    const { energy, effect } = this.settings;

    const fillTarget = Math.max(this.moment === 'build' ? c.build : 0, this.lead && left !== null ? 1 - left / this.lead.run : 0);
    const speed = fillTarget > this.fill ? 8 : 3;
    this.fill += clamp(fillTarget - this.fill, -speed * dt, speed * dt);

    const auto = effect === 'auto';
    if (!auto) {
      this.director.render(base, c, effect, this.moment);
      for (let i = 0; i < count * 3; i++) base[i] *= gain * PICKED_EFFECT_GAIN;
    }
    const classic = this.slider('buildVariety', 1) < 0.5;
    this.stepBuild(t, dt, left, classic);
    const relieving = auto && this.stepRelief(dt);

    const breathe = 0.5 + 0.5 * Math.sin((TAU * c.beat) / 8);
    const depth = 0.1 + 0.25 * energy;
    // Any dimmer and 8-bit LEDs lose the colour.
    const targets = { silence: 0.2, calm: 0.42, groove: 0.46, build: 0.42, drop: 0.5 };
    this.holdLevel += ((targets[this.moment] ?? targets.groove) - this.holdLevel) * Math.min(1, dt / 0.3);
    const pulse = Math.max(this.kick, 0.5 * c.levels.bass);
    const moves = { silence: 0.08 * breathe, calm: 0.12 * breathe + 0.08 * pulse, build: 0.5 * depth * pulse, drop: 0.75 * depth * pulse };
    const hold = this.holdLevel + (moves[this.moment] ?? depth * pulse);

    const filling = classic && this.fill > 0.01;
    const edge = this.fill * 1.1;
    const inside = Math.max(hold, 0.45 + 0.3 * this.fill);
    for (let i = 0; i < count; i++) {
      const d = c.dist[i];
      let level = hold * (0.9 - 0.2 * d + 0.1 * Math.sin(TAU * (c.pos[i] - t * 0.05)));
      let rim = 0;
      if (filling) {
        const within = 1 - smoothstep(edge - 0.08, edge + 0.08, d);
        level = lerp(level * (1 - 0.5 * this.fill), inside, within);
        const off = (d - edge) / 0.07;
        rim = toLinear(0.4 + 0.6 * this.fill) * Math.exp(-off * off) * Math.min(1, this.fill * 4);
      }
      const k = i * 3;
      const L = toLinear(level) * gain;
      const keep = auto ? 0 : 1;
      for (let ch = 0; ch < 3; ch++) {
        const colour = keep && !filling ? base[k + ch] : this.main[ch] * L;
        base[k + ch] = colour * (1 - rim) + this.accent[ch] * rim * gain;
      }
    }
    if (relieving) {
      const w = this.relief;
      const buf = this.reliefBuf;
      for (let i = 0; i < count * 3; i++) base[i] = base[i] * (1 - w) + buf[i] * gain * PICKED_EFFECT_GAIN * w;
    }
    if (this.buildWeight > 0.005) {
      const w = this.buildWeight;
      const buf = this.buildBuf;
      this.builds.render(buf, { ...c, n: count, t }, { left, main: this.main, accent: this.accent });
      for (let i = 0; i < count * 3; i++) base[i] = base[i] * (1 - w) + buf[i] * gain * w;
    }
  }

  // The build-up look: starts with the build, ends when it does, fades in and out.
  stepBuild(t, dt, left, classic) {
    const building = this.moment === 'build' || (Boolean(this.lead) && left !== null);
    if (building && !this.buildOn) this.builds.start(t, this.music?.song?.key ?? null);
    if (!building && this.buildOn) this.builds.stop();
    this.buildOn = building;
    const aim = building && !classic ? 1 : 0;
    this.buildWeight += (aim - this.buildWeight) * Math.min(1, dt * (aim ? 8 : 4));
    if (this.buildBuf.length !== this.count * 3) this.buildBuf = new Float32Array(this.count * 3);
  }

  // Hold may not fill a whole groove: after HOLD_CAP seconds of plain hold in a row another effect (the next
  // best fit from the director) takes the strip for RELIEF_LENGTH seconds. Calm and silence may rest.
  // Returns true while the other effect is on. The director is fed every groove frame so its pick is current.
  stepRelief(dt) {
    const music = this.moment === 'groove' || this.moment === 'drop';
    if (music) this.director.render(this.reliefBuf, this.ctx, 'auto', this.moment);
    let aim = 0;
    if (!music) {
      this.holdFor = 0;
      this.reliefFor = 0;
    } else if (this.reliefFor > 0) {
      this.reliefFor += dt;
      aim = 1;
      if (this.reliefFor > RELIEF_LENGTH) {
        this.reliefFor = 0;
        this.holdFor = 0;
        aim = 0;
      }
    } else if (this.fill <= 0.05 && !this.hit) {
      this.holdFor += dt;
      if (this.holdFor > this.slider('holdCap', HOLD_CAP)) {
        this.reliefFor = dt;
        aim = 1;
      }
    }
    this.relief += clamp(aim - this.relief, -dt / RELIEF_FADE, dt / RELIEF_FADE);
    return this.relief > 0.001;
  }

  // Draws a bloom or flame over the base and returns its white level.
  drawHit(t) {
    const hit = this.hit;
    if (!hit || hit.kind === 'ladder' || this.strobe.active) return 0;
    const age = t - hit.start;
    if (age > HIT_LENGTH) {
      this.hit = null;
      return 0;
    }
    const { base, count } = this;
    const { dist } = this.ctx;
    const isFlame = hit.kind === 'flame';
    const whole = isFlame ? null : bloom(age, hit.size, this.settings.strobeMode === 'off');
    const colour = isFlame ? this.accent : this.main;
    for (let i = 0; i < count; i++) {
      const v = isFlame ? flame(age, hit.size, dist[i]) : whole.level;
      const L = toLinear(v);
      const k = i * 3;
      for (let ch = 0; ch < 3; ch++) base[k + ch] = base[k + ch] * (1 - v) + colour[ch] * L;
    }
    return isFlame ? 0 : whole.white;
  }

  // Names the big moments only: accents come too often to be worth showing or logging.
  effectName(t, left, flash) {
    if (flash !== null) return 'ladder';
    if (this.hit?.landing && t - this.hit.start < 0.6) return this.hit.kind;
    if (this.slider('buildVariety', 1) < 0.5) {
      if (this.fill > 0.05) return 'fill-up';
    } else if (this.buildWeight > 0.3) return `build-${this.builds.look.id}`;
    if (this.settings.effect !== 'auto') return this.settings.effect;
    return this.relief > 0.5 ? this.director.current : 'hold';
  }
}
