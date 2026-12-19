import { AMBIENT_TIMING, AmbientLayer } from '../ambient/index.js';
import { EFFECT_LIST } from '../effects.js';
import { flashesPerBeat } from '../ladder.js';
import { FLASH_LIMITS, FlashLimiter } from '../limiter.js';
import { PulsePicker, STROBE_PATTERNS, ShapeWalker, fastestFlash, isShape, isSteps, patternIndex, playableSteps, pulseSize, zoneWeights } from '../patterns.js';
import { Strobe } from '../strobe.js';
import { DEFAULT_SETTINGS, Palette, THEMES } from '../themes.js';
import { clamp, clamp01, finiteOr, lerp, smoothstep } from '../util.js';

const FIRST_DT = 1 / 40;
const MAX_DT = 0.25;
const INBOX_LIMIT = 64;
const LANDING_GAP = 6;
const PART_GAP = 8;
const PART_FADE = 0.8;
const FIRST_PLAY_STROBE_GAP = 60;
const FIRST_PLAY_STROBE_STRENGTH = 0.9;
const DARK_BEFORE_DROP = 0.08;
const DUE_GRACE = 0.1;
const FLASH_ON = 0.05;
const LATE_BEAT = 0.09;
const MIN_CONTRAST = 0.6;
const MIN_PULSE = 0.12;
const MAX_PULSES = 6;
const PULSE_LIFE = { off: 0.5, soft: 0.11, full: 0.09 };
const SMALL_TIMING = { ...AMBIENT_TIMING, fadeIn: 0.5, fadeOut: 0.7 }; // the ambient layer of a small drop
const SMALL_DIM = 0.65; // how far a small drop dims the system's own picture (at full weight)
const SMALL_MIX = 0.55; // how much of the ambient look is mixed in (at full weight)
const SMALL_STRONG = 0.7; // from this strength a small drop lasts 2 bars

const linear = (hex) => {
  const palette = new Palette();
  palette.setColors([hex]);
  return palette.linear;
};
const FLAME = linear('#ff5a00');
const GOLD = linear('#ffc46b');

// Flames are orange, unless the main colour is already close to orange.
function accentFor(main) {
  const peak = Math.max(main[0], main[1], main[2]) || 1;
  const distance = Math.hypot(...FLAME.map((v, c) => v - main[c] / peak));
  return distance >= MIN_CONTRAST ? FLAME : GOLD;
}

// The settings every system shares. `system` is chosen by Show, not by a system.
const { system: _system, ...SHARED_SETTINGS } = DEFAULT_SETTINGS;

/**
 * What every light system shares: settings, beat, the main colour per song part, pads, drops, the
 * automatic strobe and the pattern strobe, mixing and the flash limiter. A system extends this class
 * and only draws, through the hooks below. All hooks are optional and called from render() in this order:
 * onEvent / onDrop / onStrobe / onSmallDrop, pads (onBurst, onHold), onRunUp, step, flashes, draw, effectName.
 *
 * Subclasses: keep state in setup(), not in a constructor or class fields (the base constructor calls
 * setup() before settings and size are known, and a subclass constructor would run after it). Do not use
 * #private names for anything a sibling system may want to build on.
 */
export class BaseSystem {
  constructor({ count = 30, settings, limiter = new FlashLimiter(), sliders, look } = {}) {
    this.sliderValues = { ...sliders }; // The config's slider values. A system reads them with slider(id, fallback).
    this.options = { look }; // Extra construction options (look: a config-only system's look).
    this.settings = { ...SHARED_SETTINGS, strobeShape: 'auto' };
    this.limiter = limiter;
    this.limitOptions = { zones: false };
    this.palette = new Palette();
    this.strobe = new Strobe();
    // Everything a system needs to know about this frame. Filled by render() before any hook runs.
    this.ctx = {
      t: 0, dt: FIRST_DT, n: 0, pos: null, dist: null, energy: 0, beat: 0, beatPhase: 0, period: 0.5,
      levels: { bass: 0, low: 0, mid: 0, high: 0, air: 0 }, build: 0, pal: this.palette,
    };
    this.music = {}; // The latest listening data, or {} when there is none. Every field may be missing.
    this.lastTime = -Infinity;
    this.inbox = [];
    this.ambient = new AmbientLayer(); // gentle looks for silence; mixed over the system's own picture
    this.smallAmbient = new AmbientLayer({ timing: SMALL_TIMING, seed: 20261222 }); // the same looks, under a small drop
    this.small = null; // The small drop now playing: { start, end, bars, quarters, beat, flashes }, or null.
    this.holdPad = false;
    this.blackoutPad = false;
    this.pendingBurst = false;
    this.pendingPadDrop = false;

    this.part = 0; // Counts song parts. A part starts at a drop or when the song turns calm.
    this.partAt = -Infinity;
    this.moment = null; // 'silence' | 'calm' | 'groove' | 'build' | 'drop'
    this.main = new Float32Array(3); // The part's colour, linear RGB with its peak at 1.
    this.mainFrom = new Float32Array(3);
    this.mainFadeAt = -Infinity;
    this.mainTo = null;
    this.accent = FLAME; // Linear RGB that stands out from `main`.

    this.kick = 0; // 0..1, jumps on a kick event and decays with a 0.16 s time constant.
    this.lastLanding = -Infinity; // When the last drop landed.
    this.lastStrobe = -Infinity;
    this.strobeNowUntil = -Infinity; // The strip is white until this time: an instant first flash.
    this.locked = false; // The tempo is trusted, so the beat grid can be aligned to.
    this.strobeBeat = 0; // The beat the pattern strobe counts from.
    this.snapStrobe = false;
    this.partialUntil = -Infinity; // Quarter limits matter until this time: a part of the strip flashed.
    this.runShape = 'full'; // The shape of the strobe run now playing.
    this.lastBiggest = undefined;
    this.walker = new ShapeWalker(20261218);
    this.picker = new PulsePicker(20261219);
    this.pulses = []; // Short partial flashes: { start, bits, size, amp, accent, life, attack }.
    this.lastPulse = -Infinity;
    this.lastBigPulse = -Infinity;
    this.flashIndex = -1;
    this.runWeights = new Float32Array(0);
    this.pulseWeights = new Float32Array(0);
    this.accentWeights = new Float32Array(0);
    this.zoneScratch = new Float32Array(0);

    this.due = null;
    this.dueAt = NaN;
    this.dueBiggest = undefined;
    // The run-up to a known drop: { run, biggest, period, flashes }. `flashes` is the system's own and
    // optional: set it in onRunUp() to say the system is flashing into the drop.
    this.lead = null;

    this.setup();
    this.update(settings || {});
    this.resize(count);
  }

  // ---- Hooks. A system overrides the ones it needs. `t` is seconds; `left` is seconds to a known drop, or null.

  setup() {} // Once, before settings are applied. Create the system's own state here.

  onResize(n) {} // The strip now has n LEDs. this.base is already the new size.

  onEvent(e, t) {} // Every event except 'drop', unknown types included. 'kick' has already set this.kick.

  onDrop(t, { ledIn }) {} // A drop without an automatic strobe. ledIn: a run-up with flashes just led into it.

  onStrobe(t) {} // The automatic strobe began on a drop. The base plays the strobe itself.

  onSmallDrop(t) {} // A drop within 6 s of the last one. Nothing landed: a small accent fits.

  onBurst(t) {} // The Burst pad was pressed.

  onHold(t) {} // Each frame the Strobe pad is held. The base strobes; stop competing effects here.

  onRunUp(lead, t) {} // Once, when the run-up to a known drop begins (about 2 to 5 s before it).

  step(t, dt, left) {} // Every frame, after events and pads and before drawing. Advance your own timers.

  // Your own white flashes, 0..1. A number darkens the base to nothing and counts as strobing;
  // null means no flash this frame. Flashes still pass the flash limiter.
  flashes(t, left) {
    return null;
  }

  // Fill this.base (linear RGB, three floats per LED) times `gain`. `gain` is 0 while a strobe or flash
  // owns the strip and 1 otherwise. Return extra white for the whole strip, 0..1.
  draw(t, dt, left, gain) {
    return 0;
  }

  // The name shown for this moment. The base says 'strobe' itself while a strobe runs.
  effectName(t, left, flash) {
    return 'hold';
  }

  // Whether this system may start flashes of its own on drops. Flow returns false.
  get mayStrobe() {
    return this.settings.autoStrobe && this.settings.strobeMode !== 'off';
  }

  // Whether this system may flash a part of the strip on a hit. Flow returns false.
  get mayPulse() {
    return this.settings.autoStrobe;
  }

  // The shape of an automatic strobe run: 'full', 'split', 'segments', 'centre' or 'random'. `source` is
  // 'drop' or 'pad'. A system may override this to prefer its own.
  autoShape({ source, biggest }) {
    if (source === 'drop' && biggest === true) return 'full';
    if (this.moment === 'build') return 'segments';
    if (source === 'pad') return 'full'; // A held Strobe pad is the whole strip, except in a build-up.
    if (this.moment === 'drop') return this.settings.energy >= 0.7 ? 'centre' : 'split';
    if (this.moment === 'groove') return this.part % 2 ? 'random' : 'split';
    return source === 'drop' ? 'centre' : 'random';
  }

  // Whether the quarter limits apply. Concert returns false, to stay exactly as it was.
  get zones() {
    return true;
  }

  // ---- Public API

  // One slider value; `fallback` is the number the code always used, so no slider means no change.
  slider(id, fallback) {
    const v = this.sliderValues[id];
    return Number.isFinite(v) ? v : fallback;
  }

  // Live slider changes: only finite numbers are taken (the server has already checked ranges).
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
    if (partial.effect === 'auto' || EFFECT_LIST.some(({ id }) => id === partial.effect)) s.effect = partial.effect;
    if (STROBE_PATTERNS.some(({ id }) => id === partial.strobePattern)) s.strobePattern = partial.strobePattern;
    if (isShape(partial.strobeShape)) s.strobeShape = partial.strobeShape;
    if (isSteps(partial.strobeSteps)) s.strobeSteps = partial.strobeSteps;
    const theme = THEMES.find((candidate) => candidate.id === partial.theme) ?? (this.palette.size ? null : THEMES[0]);
    if (theme) {
      const same = theme.id === 'auto' && this.autoOn; // Auto stays on the theme it picked
      s.theme = theme.id;
      this.autoOn = theme.id === 'auto';
      if (!same) {
        this.themeFade = null;
        this.palette.setColors(theme.colors);
        this.aimColour(this.lastTime, false);
      }
    }
    if (partial.autoTheme && s.theme === 'auto') this.fadeTheme(partial.autoTheme);
  }

  // Cross-fades the palette to a theme picked by Auto over `fade` seconds (steps in stepTheme).
  fadeTheme({ id, fade }) {
    const next = THEMES.find((candidate) => candidate.id === id && id !== 'auto');
    if (!next) return;
    const to = new Palette();
    to.setColors(next.colors);
    const from = { linear: this.palette.linear.slice(), size: this.palette.size };
    const start = this.lastTime;
    this.themeFade = start === -Infinity || !(fade > 0) ? null : { from, to, start, fade };
    if (!this.themeFade) this.palette.setColors(next.colors);
    this.aimColour(this.lastTime, false, to.linear, to.size);
  }

  stepTheme(t) {
    const f = this.themeFade;
    if (!f) return;
    const k = clamp01((t - f.start) / f.fade);
    this.palette.blend(f.from, f.to, k * k * (3 - 2 * k));
    if (k >= 1) this.themeFade = null;
  }

  resize(count) {
    const n = Math.max(1, Math.floor(finiteOr(count, 1)));
    this.count = n;
    this.ctx.n = n;
    this.ctx.pos = Float32Array.from({ length: n }, (_, i) => (n > 1 ? i / (n - 1) : 0.5));
    this.ctx.dist = this.ctx.pos.map((p) => Math.abs(p - 0.5) * 2);
    this.base = new Float32Array(n * 3);
    this.runWeights = new Float32Array(n);
    this.pulseWeights = new Float32Array(n);
    this.accentWeights = new Float32Array(n);
    this.zoneScratch = new Float32Array(n);
    this.pulses.length = 0;
    this.onResize(n);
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

  // `biggest` is true or false once the whole song is known, and undefined before that.
  dropDueIn(seconds, { biggest } = {}) {
    this.due = { seconds: Number.isFinite(seconds) ? seconds : null, biggest };
  }

  render(time, music) {
    const first = this.lastTime === -Infinity;
    const t = Number.isFinite(time) ? Math.max(time, this.lastTime) : first ? 0 : this.lastTime;
    const dt = first ? FIRST_DT : Math.min(MAX_DT, t - this.lastTime);
    this.lastTime = t;
    const c = this.ctx;
    c.t = t;
    c.dt = dt;
    this.readMusic(music);
    this.stepTheme(t);
    this.enterMoment(typeof music?.moment === 'string' ? music.moment : 'groove', t);

    this.kick *= Math.exp(-dt / 0.16);
    for (const e of this.inbox) this.handleEvent(e, t);
    this.inbox.length = 0;
    this.handlePads(t);
    const left = this.watchDrop(t);
    this.step(t, dt, left);
    this.stepSmallDrop(t);
    this.strobe.step(t, this.settings.strobeMode, c.period);

    const strobeWhite = this.strobeWhite(t);
    const run = this.shapedRun(t, strobeWhite);
    const flash = this.flashes(t, left);
    const { brightness, strobePower, strobeMode } = this.settings;
    const waiting = left !== null && left <= DARK_BEFORE_DROP;
    this.mixColour(t);
    const drawn = this.draw(t, dt, left, flash !== null || waiting ? 0 : run ? 1 : this.strobe.baseGain);

    const n3 = this.count * 3;
    const wet = this.ambient.step(c, this.moment === 'silence');
    const quiet = wet > 0 && !this.strobe.active && flash === null && !run && !waiting;
    if (quiet) {
      const { base: own } = this;
      const amb = this.ambient.out;
      for (let i = 0; i < n3; i++) own[i] += (amb[i] - own[i]) * wet;
    }
    this.mixSmallDrop(t, n3);
    const rgb = new Float32Array(n3);
    const limit = FLASH_LIMITS[strobeMode];
    this.limitOptions.zones = this.zones;
    const strobing = this.strobe.strobing || flash !== null;
    const effect = this.strobe.active ? 'strobe' : quiet && wet > 0.5 ? this.ambient.look.id : this.effectName(t, left, flash);
    if (this.blackoutPad) {
      this.limiter.limit(rgb, n3, t, limit, this.limitOptions);
      return { rgb, strobe: 0, effect, strobing };
    }
    const { base } = this;
    const pulsing = this.stepPulses(t);
    if (run || pulsing) {
      const level = brightness * strobePower;
      const whole = Math.max(run ? 0 : strobeWhite, run || t >= this.strobeNowUntil ? 0 : 1, flash ?? 0, drawn);
      const { runWeights, pulseWeights, accentWeights, accent } = this;
      let top = 0;
      for (let i = 0; i < this.count; i++) {
        const w = clamp01(Math.max(whole, run ? run.level * runWeights[i] : 0, pulseWeights[i]) * level);
        const a = clamp01(accentWeights[i] * brightness);
        top = Math.max(top, w);
        for (let ch = 0; ch < 3; ch++) {
          const k = i * 3 + ch;
          rgb[k] = (base[k] * brightness * (1 - w) + w) * (1 - a) + accent[ch] * a;
        }
      }
      const scale = this.limiter.limit(rgb, n3, t, limit, this.limitOptions);
      return { rgb, strobe: top * scale, effect, strobing };
    }
    const white = clamp01(Math.max(strobeWhite, t < this.strobeNowUntil ? 1 : 0, flash ?? 0, drawn) * brightness * strobePower);
    for (let i = 0; i < n3; i++) rgb[i] = base[i] * brightness * (1 - white) + white;
    const scale = this.limiter.limit(rgb, n3, t, limit, this.limitOptions);
    return { rgb, strobe: white * scale, effect, strobing };
  }

  readMusic(music) {
    const c = this.ctx;
    this.music = music && typeof music === 'object' ? music : {};
    c.energy = this.settings.energy;
    for (const key of Object.keys(c.levels)) c.levels[key] = clamp01(finiteOr(music?.levels?.[key], 0));
    c.build = clamp01(finiteOr(music?.build, 0));
    const tempo = music?.tempo;
    const bpm = finiteOr(tempo?.bpm, 0);
    const period = finiteOr(tempo?.period, 0);
    c.period = clamp(period > 0 ? period : bpm > 0 ? 60 / bpm : 0.5, 0.25, 1.5);
    const beat = typeof tempo?.beatAt === 'function' ? tempo.beatAt(c.t) : NaN;
    c.beat = Number.isFinite(beat) ? beat : c.t / c.period;
    c.beatPhase = c.beat - Math.floor(c.beat);
    this.locked = Boolean(tempo?.locked) && Number.isFinite(beat);
  }

  // ---- Colour: one per song part. A part starts at a drop or when the song turns calm.

  enterMoment(moment, t) {
    if (moment === this.moment) return;
    const turnedCalm = moment === 'calm' && this.moment !== null && this.moment !== 'silence';
    this.moment = moment;
    if (turnedCalm) this.nextPart(t, false);
  }

  // Moves to the next theme colour, unless a part began less than 8 s ago. `instant` skips the fade.
  nextPart(t, instant) {
    if (t - this.partAt < PART_GAP) return;
    this.partAt = t;
    this.part++;
    this.aimColour(t, instant);
  }

  aimColour(t, instant, linear = this.palette.linear, size = this.palette.size) {
    this.mixColour(t);
    this.mainFrom.set(this.main);
    this.mainFadeAt = instant ? -Infinity : t;
    const at = (this.part % size) * 3;
    // Every colour gets the same peak, so dark theme colours don't fall apart on 8-bit LEDs when held low.
    const colour = linear.slice(at, at + 3);
    const peak = Math.max(...colour) || 1;
    this.mainTo = colour.map((v) => v / peak);
    this.accent = accentFor(this.mainTo);
  }

  mixColour(t) {
    if (!this.mainTo) return;
    const k = smoothstep(0, PART_FADE, t - this.mainFadeAt);
    const mix = this.mainFadeAt === -Infinity ? 1 : k;
    for (let c = 0; c < 3; c++) this.main[c] = lerp(this.mainFrom[c], this.mainTo[c], mix);
  }

  // ---- Events, drops and pads

  handleEvent(e, t) {
    if (e.type === 'drop') {
      if (e.size === 'small' && this.smallDrop(t, clamp01(finiteOr(e.strength, 0.5)))) return;
      this.drop(t, clamp01(finiteOr(e.strength, 0.5)), 'biggest' in e ? e.biggest : this.lead?.biggest);
      return;
    }
    if (e.type === 'kick') this.kick = Math.max(this.kick, 0.5 + 0.5 * clamp01(finiteOr(e.strength, 0.5)));
    this.onEvent(e, t);
  }

  drop(t, strength, biggest) {
    if (this.strobe.active) return;
    if (t - this.lastLanding < LANDING_GAP) {
      this.onSmallDrop(t);
      return;
    }
    this.lastBiggest = biggest;
    const strobeNow = biggest ?? (strength >= FIRST_PLAY_STROBE_STRENGTH && t - this.lastStrobe >= FIRST_PLAY_STROBE_GAP);
    this.land(t, strobeNow && this.mayStrobe);
  }

  land(t, withStrobe) {
    const ledIn = Boolean(this.lead?.flashes);
    const known = !Number.isNaN(this.dueAt);
    this.lead = null;
    this.dueAt = NaN;
    this.lastLanding = t;
    this.small = null; // a big drop takes over
    this.nextPart(t, true);
    if (withStrobe) {
      const { strobeMode: mode, energy } = this.settings;
      const { period } = this.ctx;
      this.strobe.begin(t, { period, mode, energy, hold: false });
      this.strobe.end = t + period * (4 * period <= 2 ? 4 : 2);
      this.alignStrobe(t, known, 'drop');
      this.lastStrobe = t;
      this.onStrobe(t);
      return;
    }
    this.onDrop(t, { ledIn });
  }

  handlePads(t) {
    if (this.pendingPadDrop) {
      this.pendingPadDrop = false;
      if (!this.strobe.active) this.land(t, false);
    }
    if (this.holdPad) {
      const { strobeMode: mode, energy } = this.settings;
      if (!this.strobe.holding) {
        this.strobe.hold(t, { period: this.ctx.period, mode, energy, hold: true });
        this.alignStrobe(t, false);
      }
      this.lead = null;
      this.onHold(t);
    } else if (this.strobe.holding) {
      this.strobe.release(t);
    }
    if (this.pendingBurst) {
      this.pendingBurst = false;
      this.onBurst(t);
    }
  }

  // ---- The beat grid and the strobe

  // Seconds since the last point on a grid of `perBeat`, or 0 while the tempo is unsure.
  sinceBeat(perBeat) {
    if (!this.locked) return 0;
    const steps = this.ctx.beat * perBeat;
    const since = ((steps - Math.floor(steps)) / perBeat) * this.ctx.period;
    return perBeat === 1 && since > LATE_BEAT ? 0 : since;
  }

  // Puts the strobe's flashes on the beat grid. A remembered drop is itself the beat.
  alignStrobe(t, dropIsBeat, source = 'pad') {
    const { strobe } = this;
    this.strobeBeat = this.ctx.beat;
    this.runShape = this.chooseShape(source);
    this.walker.restart();
    if (strobe.mode === 'off') return;
    if (this.settings.strobePattern === 'fast') {
      strobe.flashPeriod = fastestFlash(strobe.mode);
      strobe.anchor = t;
      return;
    }
    if (this.patternSteps()) {
      // Until the tempo is sure the pattern counts from the press; strobeWhite() snaps it to the beat later.
      this.snapStrobe = !dropIsBeat;
      return;
    }
    const perBeat = flashesPerBeat(this.ctx.period, strobe.mode);
    strobe.flashPeriod = this.ctx.period / perBeat;
    const late = dropIsBeat ? 0 : this.sinceBeat(perBeat);
    strobe.anchor = t - late;
    if (late > 0 && late < LATE_BEAT) this.strobeNowUntil = t + FLASH_ON;
  }

  patternSteps() {
    const { strobePattern, strobeSteps } = this.settings;
    return strobePattern === 'custom' ? strobeSteps : STROBE_PATTERNS.find(({ id }) => id === strobePattern)?.steps;
  }

  strobeWhite(t) {
    const steps = this.patternSteps();
    if (!steps || !this.strobe.strobing || this.strobe.mode === 'off') return this.strobe.white;
    const { beat, period } = this.ctx;
    if (this.snapStrobe && this.locked) {
      this.snapStrobe = false;
      this.strobeBeat = Math.round(this.strobeBeat);
    }
    this.flashIndex = patternIndex(playableSteps(steps, period, this.strobe.mode), beat - this.strobeBeat, period);
    return this.flashIndex >= 0 ? 1 : 0;
  }

  chooseShape(source) {
    const wanted = this.settings.strobeShape;
    if (wanted !== 'auto') return wanted;
    const shape = this.autoShape({ source, biggest: this.lastBiggest });
    return isShape(shape) && shape !== 'auto' ? shape : 'full';
  }

  // The part of a strobe run that is lit now, or null for a whole-strip run. Fills runWeights with the
  // lit zones; `level` is the white of the flash, 0..1.
  shapedRun(t, strobeWhite) {
    if (!this.strobe.active) return null;
    const wanted = this.settings.strobeShape;
    const shape = wanted !== 'auto' ? wanted : this.runShape;
    if (shape === 'full') return null;
    this.partialUntil = t + 1.2;
    const pattern = this.patternSteps() && this.strobe.mode !== 'off';
    const level = this.strobe.strobing ? Math.max(strobeWhite, t < this.strobeNowUntil ? 1 : 0) : 0;
    const index = pattern ? this.flashIndex : this.strobe.index;
    zoneWeights(level > 0 ? this.walker.zones(shape, Math.max(0, index)) : 0, this.runWeights);
    return { level };
  }

  // ---- Partial flashes: one segment for a small hit, half the strip for a medium one, the whole strip for a big one.

  /**
   * Flashes part of the strip on a hit of strength 0..1. `accent` flashes in the accent colour instead of
   * white. `zones(size)` lets a system choose the zones (a bit mask of quarters). `gap` is a longer
   * minimum time since the last partial flash. Returns whether it flashed.
   */
  pulse(t, strength, { accent = false, zones = null, gap = 0 } = {}) {
    const s = clamp01(finiteOr(strength, 0));
    if (!this.mayPulse || s < MIN_PULSE || this.moment === 'silence' || this.small) return false;
    if (this.strobe.active || this.lead || this.holdPad || this.blackoutPad) return false;
    const mode = this.settings.strobeMode;
    if (t - this.lastPulse < Math.max(fastestFlash(mode), gap)) return false;
    let size = pulseSize(s);
    if (size === 'big') {
      if (t - this.lastBigPulse < Math.max(this.ctx.period, 0.5)) size = 'medium';
      else this.lastBigPulse = t;
    }
    const bits = zones ? zones(size) : this.picker.pick(size);
    this.lastPulse = t;
    this.partialUntil = t + 1.2;
    if (this.pulses.length >= MAX_PULSES) this.pulses.shift();
    this.pulses.push({ start: t, bits, size, amp: 0.55 + 0.45 * s, accent, life: PULSE_LIFE[mode], attack: mode === 'off' ? 0.15 : 0 });
    return true;
  }

  // Works out the per-LED weights of the running pulses. Returns whether any is lit.
  stepPulses(t) {
    const { pulseWeights, accentWeights, zoneScratch } = this;
    pulseWeights.fill(0);
    accentWeights.fill(0);
    let any = false;
    let kept = 0;
    for (const p of this.pulses) {
      const age = t - p.start;
      if (age >= p.life) continue;
      this.pulses[kept++] = p;
      const shape = p.attack > 0 ? Math.sin(Math.PI * Math.min(1, age / p.life)) * smoothstep(0, p.attack, age) : age < 0.03 ? 1 : 1 - smoothstep(0.03, p.life, age);
      const v = p.amp * shape;
      zoneWeights(p.bits, zoneScratch);
      const target = p.accent ? accentWeights : pulseWeights;
      for (let i = 0; i < zoneScratch.length; i++) if (zoneScratch[i] > 0 && v > target[i]) target[i] = v;
      any = true;
    }
    this.pulses.length = kept;
    return any;
  }

  // ---- A small drop (an 808, a low bass moment, a beat cut or switch): the look keeps running, dimmed to an
  // ambient level, and halves (or quarters, from strength 0.5) flash in turn on the beat for 1 bar (2 if strong).
  // No mood or theme change and no whole-strip white. With strobe Off the flashes are soft swells.

  // Starts a small drop. Returns false when it cannot play (then the event is handled as a normal drop).
  smallDrop(t, strength) {
    if (this.strobe.active || this.holdPad || this.blackoutPad || this.moment === 'silence') return true; // nothing to add: ignored
    if (this.small && t < this.small.end) return true;
    const { period } = this.ctx;
    const bars = strength >= SMALL_STRONG ? 2 : 1;
    this.small = { start: t, end: t + 4 * period * bars, quarters: strength >= 0.5, beat: -Infinity, flashes: 0 };
    this.partialUntil = t + 4 * period * bars + 1.2;
    return true;
  }

  stepSmallDrop(t) {
    const s = this.small;
    if (!s) return;
    if (t >= s.end + 1.5) {
      this.small = null;
      return;
    }
    if (t >= s.end || !this.mayPulse) return;
    const { beat, period } = this.ctx;
    const mode = this.settings.strobeMode;
    // One flash per beat, on the beat grid when the tempo is trusted; a flash needs the limiter's gap since the last.
    const index = this.locked ? Math.floor(beat + 1e-6) : Math.floor((t - s.start) / period);
    if (s.flashes > 0 && index === s.beat) return;
    if (t - this.lastPulse < fastestFlash(mode)) return;
    s.beat = index;
    const k = s.flashes++;
    const bits = s.quarters ? 1 << (k % 4) : k % 2 === 0 ? 0b0011 : 0b1100;
    this.lastPulse = t;
    this.partialUntil = s.end + 1.2;
    if (this.pulses.length >= MAX_PULSES) this.pulses.shift();
    const soft = mode === 'off';
    this.pulses.push({ start: t, bits, size: s.quarters ? 'small' : 'medium', amp: soft ? 0.5 : 0.8, accent: false, life: PULSE_LIFE[mode], attack: soft ? 0.15 : 0 });
  }

  // Dims the system's own picture and mixes the ambient look under the flashes of a small drop.
  mixSmallDrop(t, n3) {
    const s = this.small;
    const w = this.smallAmbient.step(this.ctx, Boolean(s) && t < s.end);
    if (!(w > 0)) return;
    const { base } = this;
    const amb = this.smallAmbient.out;
    const dim = 1 - SMALL_DIM * w;
    for (let i = 0; i < n3; i++) base[i] = base[i] * dim + amb[i] * SMALL_MIX * w;
  }

  // ---- The run-up to a drop we know is coming. Returns the seconds left, or null.

  watchDrop(t) {
    const request = this.due;
    this.due = null;
    if (request) {
      this.dueAt = request.seconds === null ? NaN : t + request.seconds;
      this.dueBiggest = request.biggest;
    }
    const left = this.dueAt - t;
    const run = clamp(8 * this.ctx.period, 2, 5);
    if (!(left <= run && left > -DUE_GRACE) || this.strobe.active || this.dueAt - this.lastLanding < LANDING_GAP) {
      this.lead = null;
      return null;
    }
    if (!this.lead) {
      this.lead = { run, biggest: this.dueBiggest, period: this.ctx.period, flashes: null };
      this.onRunUp(this.lead, t);
    }
    if (this.lead.flashes && !this.mayStrobe) this.lead.flashes = null;
    return left;
  }
}
