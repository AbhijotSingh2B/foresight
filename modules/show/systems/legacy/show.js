import { Director } from '../../director.js';
import { EFFECT_LIST, createEffects } from '../../effects.js';
import { FLASH_LIMITS, FlashLimiter } from '../../limiter.js';
import { ShapeWalker, STROBE_SHAPES, zoneWeights } from '../../patterns.js';
import { AUTO_GAP, FADE_TIME, Strobe } from '../../strobe.js';
import { DEFAULT_SETTINGS, Palette, THEMES } from '../../themes.js';
import { clamp, clamp01, finiteOr, smoothstep, toLinear } from '../../util.js';

const FIRST_DT = 1 / 40;
const MAX_DT = 0.25;
const INBOX_LIMIT = 64;
const MIN_ACCENT_ENERGY = 0.15;
const DEFAULT_BURST = 0.9;
const DUE_WINDOW = 0.25;
const DUE_DARK_BY = 0.03;
const DUE_GRACE = 0.35;

// The show as it was on 16 December 2026, kept as the Legacy look. tests/legacy-lock.test.js guards its output.
export class LegacyShow {
  constructor({ count = 30, settings, limiter = new FlashLimiter(), sliders } = {}) {
    this.sliderValues = { ...sliders };
    this.themes = THEMES;
    this.effects = EFFECT_LIST;
    this.settings = { ...DEFAULT_SETTINGS };
    this.palette = new Palette();
    this.strobe = new Strobe();
    this.limiter = limiter;
    this.director = new Director(createEffects());
    this.ctx = {
      t: 0, dt: FIRST_DT, n: 0, pos: null, dist: null, energy: 0, beat: 0, beatPhase: 0, period: 0.5,
      levels: { bass: 0, low: 0, mid: 0, high: 0, air: 0 }, build: 0, pal: this.palette,
    };
    this.lastTime = -Infinity;
    this.inbox = [];
    this.holdPad = false;
    this.blackoutPad = false;
    this.pendingBurst = false;
    this.pendingPadDrop = false;
    this.burstStart = -Infinity;
    this.burstHue = 0;
    this.accentStart = -Infinity;
    this.accentLevel = 0;
    this.lastAccent = -Infinity;
    this.dueRequest = null;
    this.dueAt = NaN;
    this.dueArmed = false;
    this.recovering = false;
    this.recoverFrom = 0;
    this.recoverStart = 0;
    this.preGain = 1;
    // Legacy strobes the whole strip unless the owner picks a shape; 'auto' means the whole strip.
    this.shape = 'full';
    this.walker = new ShapeWalker(20261218);
    this.weights = new Float32Array(0);
    this.update(settings || {});
    this.resize(count);
  }

  // One slider value; `fallback` is the number the code always used.
  slider(id, fallback) {
    const v = this.sliderValues[id];
    return Number.isFinite(v) ? v : fallback;
  }

  setSliders(values) {
    if (!values || typeof values !== 'object') return;
    for (const [id, v] of Object.entries(values)) if (Number.isFinite(v)) this.sliderValues[id] = v;
  }

  update(partial) {
    const s = this.settings;
    if (!partial) return;
    for (const key of ['brightness', 'energy', 'strobePower']) {
      if (Number.isFinite(partial[key])) s[key] = clamp01(partial[key]);
    }
    if (typeof partial.autoStrobe === 'boolean') s.autoStrobe = partial.autoStrobe;
    if (partial.strobeMode in FLASH_LIMITS) s.strobeMode = partial.strobeMode;
    if (STROBE_SHAPES.some(({ id }) => id === partial.strobeShape)) this.shape = partial.strobeShape === 'auto' ? 'full' : partial.strobeShape;
    if (partial.effect === 'auto' || this.director.effects.has(partial.effect)) s.effect = partial.effect;
    const theme = THEMES.find((candidate) => candidate.id === partial.theme);
    if (theme) {
      s.theme = theme.id;
      this.palette.setColors(theme.colors);
    } else if (!this.palette.size) {
      this.palette.setColors(THEMES[0].colors);
    }
  }

  resize(count) {
    const n = Math.max(1, Math.floor(finiteOr(count, 1)));
    this.count = n;
    this.ctx.n = n;
    this.ctx.pos = new Float32Array(n);
    this.ctx.dist = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.ctx.pos[i] = n > 1 ? i / (n - 1) : 0.5;
      this.ctx.dist[i] = Math.abs(this.ctx.pos[i] - 0.5) * 2;
    }
    this.base = new Float32Array(n * 3);
    this.weights = new Float32Array(n);
    this.director.resize(n);
  }

  event(e) {
    if (!e || typeof e.type !== 'string') return;
    if (this.inbox.length >= INBOX_LIMIT) this.inbox.shift();
    this.inbox.push(e);
  }

  pad(name, on) {
    const pressed = on !== false;
    if (name === 'strobe') this.holdPad = pressed;
    else if (name === 'blackout') this.blackoutPad = pressed;
    else if (name === 'burst' && pressed) this.pendingBurst = true;
    else if (name === 'drop' && pressed) this.pendingPadDrop = true;
  }

  dropDueIn(seconds) {
    this.dueRequest = { seconds: Number.isFinite(seconds) ? seconds : null };
  }

  render(time, music) {
    const first = this.lastTime === -Infinity;
    const t = Number.isFinite(time) ? Math.max(time, this.lastTime) : first ? 0 : this.lastTime;
    const dt = first ? FIRST_DT : Math.min(MAX_DT, t - this.lastTime);
    this.lastTime = t;
    const s = this.settings;
    const c = this.ctx;
    c.t = t;
    c.dt = dt;
    c.energy = s.energy;
    this.readMusic(c, music);
    const moment = typeof music?.moment === 'string' ? music.moment : 'groove';

    for (const e of this.inbox) this.handleEvent(e, t);
    this.inbox.length = 0;
    this.handlePads(t);
    this.strobe.step(t, s.strobeMode, c.period);
    const preGain = this.watchDrop(t);

    this.director.render(this.base, c, s.effect, moment);
    const n3 = this.count * 3;
    const shaped = this.shape !== 'full' && this.strobe.active;
    const gain = (shaped ? 1 : this.strobe.baseGain) * preGain * s.brightness;
    const base = this.base;
    for (let i = 0; i < n3; i++) base[i] *= gain;
    this.applyBurst(t, s.brightness);

    const level = s.brightness * s.strobePower;
    const white = clamp01(Math.max(this.strobe.white * level, this.accentWhite(t)));
    const rgb = new Float32Array(n3);
    if (this.blackoutPad) {
      this.limiter.limit(rgb, n3, t, FLASH_LIMITS[s.strobeMode]);
      return { rgb, strobe: 0, effect: this.director.current, strobing: this.strobe.strobing };
    }
    if (shaped) {
      const lit = this.strobe.strobing ? this.strobe.white * level : 0;
      zoneWeights(lit > 0 ? this.walker.zones(this.shape, this.strobe.index) : 0, this.weights);
      for (let i = 0; i < this.count; i++) {
        const w = clamp01(Math.max(lit * this.weights[i], this.accentWhite(t)));
        for (let ch = 0; ch < 3; ch++) rgb[i * 3 + ch] = base[i * 3 + ch] * (1 - w) + w;
      }
    } else {
      for (let i = 0; i < n3; i++) rgb[i] = base[i] * (1 - white) + white;
    }
    // Once a shape is picked the quarters are limited all the time, not only during the strobe: the effects can flash a quarter too.
    const scale = this.shape !== 'full' ? this.limiter.limit(rgb, n3, t, FLASH_LIMITS[s.strobeMode], { zones: true }) : this.limiter.limit(rgb, n3, t, FLASH_LIMITS[s.strobeMode]);
    return { rgb, strobe: white * scale, effect: this.director.current, strobing: this.strobe.strobing };
  }

  readMusic(c, music) {
    const levels = music?.levels;
    for (const key of ['bass', 'low', 'mid', 'high', 'air']) c.levels[key] = clamp01(finiteOr(levels?.[key], 0));
    c.build = clamp01(finiteOr(music?.build, 0));
    const tempo = music?.tempo;
    let period = finiteOr(tempo?.period, 0);
    if (!(period > 0)) {
      const bpm = finiteOr(tempo?.bpm, 0);
      period = bpm > 0 ? 60 / bpm : 0.5;
    }
    c.period = clamp(period, 0.25, 1.5);
    const beat = typeof tempo?.beatAt === 'function' ? tempo.beatAt(c.t) : NaN;
    c.beat = Number.isFinite(beat) ? beat : c.t / c.period;
    c.beatPhase = c.beat - Math.floor(c.beat);
  }

  canAutoStrobe(t) {
    return this.settings.autoStrobe && !this.strobe.active && t - this.strobe.cooldownFrom >= AUTO_GAP;
  }

  strobeOptions(hold) {
    return { period: this.ctx.period, mode: this.settings.strobeMode, energy: this.settings.energy, hold };
  }

  handleEvent(e, t) {
    this.director.event(e, this.ctx);
    if (e.type === 'hit') this.requestAccent(t, clamp01(finiteOr(e.strength, 0.5)));
    if (e.type !== 'drop') return;
    if (this.canAutoStrobe(t)) {
      this.strobe.begin(t, this.strobeOptions(false));
      this.clearDue();
    } else {
      if (this.settings.autoStrobe) this.requestAccent(t, 0.8);
      if (this.dueArmed) this.disarmDue();
    }
  }

  handlePads(t) {
    if (this.pendingPadDrop) {
      this.pendingPadDrop = false;
      if (!this.strobe.active) this.strobe.begin(t, this.strobeOptions(false));
      this.clearDue();
    }
    if (this.holdPad) {
      if (!this.strobe.holding) this.strobe.hold(t, this.strobeOptions(true));
      this.clearDue();
    } else if (this.strobe.holding) {
      this.strobe.release(t);
    }
    if (this.pendingBurst) {
      this.pendingBurst = false;
      this.burstStart = t;
      this.burstHue += 0.31;
    }
  }

  requestAccent(t, strength) {
    const s = this.settings;
    if (s.strobeMode === 'off' || s.energy < MIN_ACCENT_ENERGY || this.strobe.active) return;
    if (t - this.lastAccent < (1.5 - 1.15 * s.energy) * this.slider('accentGap', 1)) return;
    this.lastAccent = t;
    this.accentStart = t;
    this.accentLevel = 0.55 + 0.45 * strength;
  }

  accentWhite(t) {
    const age = t - this.accentStart;
    if (age < 0 || age > 0.4) return 0;
    const envelope = age < 0.05 ? 1 : Math.exp(-(age - 0.05) / 0.04);
    return envelope * this.accentLevel * this.settings.brightness * this.settings.strobePower;
  }

  applyBurst(t, brightness) {
    const age = t - this.burstStart;
    const BURST_LENGTH = this.slider('burstLength', DEFAULT_BURST);
    if (age < 0 || age > BURST_LENGTH) return;
    const { pal, dist } = this.ctx;
    const life = 1 - age / BURST_LENGTH;
    const radius = 1.3 * Math.pow(age / BURST_LENGTH, 0.7);
    const flash = Math.max(0, 1 - age * 6) * 0.6;
    const base = this.base;
    for (let i = 0; i < this.count; i++) {
      const off = dist[i] - radius;
      const v = clamp01(Math.exp(-(off * off) / 0.08) * life * life + flash * (1 - 0.5 * dist[i]));
      pal.sample(dist[i] * 0.7 + this.burstHue);
      const L = toLinear(v) * brightness;
      const k = i * 3;
      base[k] = base[k] * (1 - v) + pal.r * L;
      base[k + 1] = base[k + 1] * (1 - v) + pal.g * L;
      base[k + 2] = base[k + 2] * (1 - v) + pal.b * L;
    }
  }

  clearDue() {
    this.dueArmed = false;
    this.dueAt = NaN;
    this.recovering = false;
  }

  disarmDue() {
    this.dueArmed = false;
    this.dueAt = NaN;
    this.recovering = true;
    this.recoverFrom = this.preGain;
    this.recoverStart = this.lastTime;
  }

  // Fades the base to dark just before a remembered drop, and eases it back
  // if the drop never arrives.
  watchDrop(t) {
    const request = this.dueRequest;
    if (request) {
      this.dueRequest = null;
      if (request.seconds === null) {
        if (this.dueArmed) this.disarmDue();
        this.dueAt = NaN;
      } else {
        this.dueAt = t + request.seconds;
      }
    }
    const left = this.dueAt - t;
    if (!this.dueArmed && left >= 0 && left <= DUE_WINDOW && this.settings.strobeMode !== 'off' && this.canAutoStrobe(t)) {
      this.dueArmed = true;
      this.recovering = false;
    }
    if (this.dueArmed) {
      if (left < -DUE_GRACE || !this.canAutoStrobe(t)) {
        this.preGain = left < 0 ? 0 : this.preGain;
        this.disarmDue();
      } else {
        this.preGain = left > 0 ? toLinear(smoothstep(DUE_DARK_BY, DUE_WINDOW, left)) : 0;
        return this.preGain;
      }
    } else if (left < -DUE_GRACE) {
      this.dueAt = NaN;
    }
    if (this.recovering) {
      const progress = (t - this.recoverStart) / FADE_TIME;
      if (progress >= 1) {
        this.recovering = false;
      } else {
        this.preGain = this.recoverFrom + (1 - this.recoverFrom) * toLinear(smoothstep(0, 1, progress));
        return this.preGain;
      }
    }
    this.preGain = 1;
    return 1;
  }
}
