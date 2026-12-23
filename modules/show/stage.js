import { EFFECT_LIST } from './effects.js';
import { EnergyGuest } from './energy-guest.js';
import { FLASH_LIMITS, FlashLimiter, UNLIMITED } from './limiter.js';
import { STROBE_PATTERNS, STROBE_SHAPES } from './patterns.js';
import { DEFAULT_SYSTEM, SYSTEMS, cleanSliders } from './systems/index.js';
import { AutoTheme } from './auto-theme.js';
import { PRESETS, THEMES } from './themes.js';
import { clamp, finiteOr } from './util.js';

const BLEND_TIME = 0.5;
const BORROW_TIME = 0.1; // into a borrowed system: a drop has to hit
const RETURN_TIME = 1.5; // and back: the energy fades out
const MAX_DT = 0.25;
const GONE = 1e-6;

// What a system draws through. Normally the real limiter; while it is being blended, it only clamps.
class Gate {
  constructor(real) {
    this.real = real;
    this.free = false;
  }

  limit(rgb, length, time, maxPerSecond, options) {
    return this.free ? UNLIMITED.limit(rgb, length) : this.real.limit(rgb, length, time, maxPerSecond, options);
  }
}

/**
 * One show with a choice of light systems. All systems share one flash limiter, so switching cannot dodge it.
 *
 * A switch blends the old and the new system over 0.5 s. While blending, every system that still has
 * weight draws through an unlimited gate, the weighted mix is made in linear light, and the mix goes
 * through the real limiter exactly once, with quarter limits if any of them uses zones.
 *
 * Quick switches: each system has a weight, the weights always add up to 1 and only ever move
 * continuously. The newest choice gains 1/0.5 s of weight a second and every other system loses
 * weight in proportion, so a second switch half way through carries on from the mix on screen.
 * Nothing restarts and the brightness cannot jump, because the mix is continuous in the weights.
 *
 * `system` is the one chosen; `playing` is the one that draws, which differs while it borrows (EnergyGuest).
 */
export class Show {
  constructor({ count = 30, settings, systems = SYSTEMS, sliders = {} } = {}) {
    this.themes = THEMES;
    this.auto = new AutoTheme({ names: Object.fromEntries(THEMES.map(({ id, name }) => [id, name])) });
    this.presets = PRESETS;
    this.effects = EFFECT_LIST;
    this.strobePatterns = STROBE_PATTERNS;
    this.strobeShapes = STROBE_SHAPES;
    // What the page needs to know about each system; the registry itself also holds create().
    this.systems = systems.map(({ id, name, description, patterns, ready, kind = 'dependent', sliders = [] }) => ({ id, name, description, patterns, ready, kind, sliders }));
    this.configs = Object.fromEntries(systems.map((entry) => [entry.id, entry]));
    this.limiter = new FlashLimiter();
    this.gates = {};
    this.engines = {};
    for (const entry of systems) {
      this.gates[entry.id] = new Gate(this.limiter);
      this.engines[entry.id] = entry.create({ count, settings, limiter: this.gates[entry.id], sliders: cleanSliders(entry, sliders[entry.id]) });
    }
    const wanted = settings?.system;
    this.system = Object.hasOwn(this.engines, wanted) ? wanted : this.engines[DEFAULT_SYSTEM] ? DEFAULT_SYSTEM : systems[0].id;
    this.guest = new EnergyGuest();
    this.playing = this.system;
    this.blendTime = BLEND_TIME;
    this.weights = new Map([[this.system, 1]]);
    this.lastTime = NaN;
    this.blackout = false;
    this.update(settings);
  }

  get active() {
    return this.engines[this.playing];
  }

  get count() {
    return this.active.count;
  }

  get blending() {
    return this.weights.size > 1;
  }

  get settings() {
    return { ...this.active.settings, system: this.system };
  }

  update(partial) {
    if (!partial) return;
    if (typeof partial.system === 'string' && Object.hasOwn(this.engines, partial.system)) this.choose(partial.system);
    if (partial.theme === 'auto' && this.active.settings.theme !== 'auto') this.auto.reset(); // pick afresh when Auto is switched on
    for (const engine of Object.values(this.engines)) engine.update(partial);
  }

  // The Auto theme: call every frame (only while the theme setting is Auto). Applies and returns a change, or null.
  autoTheme(info) {
    const change = this.auto.update(info);
    if (change) this.update({ autoTheme: { id: change.id, fade: change.fade } });
    return change;
  }

  // Live slider values for one system: checked against its config, unknown ids dropped.
  setSliders(id, values) {
    const engine = this.engines[id];
    if (!engine?.setSliders) return;
    const given = values && typeof values === 'object' ? values : {};
    const clean = cleanSliders(this.configs[id], given, {});
    engine.setSliders(Object.fromEntries(Object.entries(clean).filter(([key]) => Object.hasOwn(given, key))));
  }

  choose(id) {
    if (id === this.system) return;
    this.system = id;
    this.guest.reset();
    this.play(id, BLEND_TIME);
  }

  // Blends over to another system's drawing in `seconds`.
  play(id, seconds) {
    if (id === this.playing || !this.engines[id]) return;
    this.playing = id;
    this.blendTime = seconds;
    if (!this.weights.has(id)) this.weights.set(id, 0);
  }

  followGuest(id) {
    this.play(id, id === this.system ? RETURN_TIME : BORROW_TIME);
  }

  resize(count) {
    for (const engine of Object.values(this.engines)) engine.resize(count);
  }

  /** Segments of the show line, `[{ from, to }]` or null: the flash limit then holds for each of them as well. */
  setParts(parts) {
    this.limiter.setParts(parts);
  }

  // Held pads reach every system, so letting go after a switch always works.
  pad(name, on) {
    if (name === 'drop' && on !== false) {
      this.guest.drop(this.system, this.lastTime);
      this.followGuest(this.guest.id ?? this.system);
    }
    if (name === 'strobe' || name === 'blackout') {
      if (name === 'blackout') this.blackout = on !== false;
      for (const engine of Object.values(this.engines)) engine.pad(name, on);
    } else {
      this.active.pad(name, on);
    }
  }

  // Events and drop warnings go to the system that was just chosen only.
  event(e) {
    this.guest.hear(this.system, e, this.lastTime);
    this.followGuest(this.guest.id ?? this.system);
    this.active.event(e);
  }

  dropDueIn(seconds, info) {
    this.guest.dropDueIn(seconds);
    this.active.dropDueIn(seconds, info);
  }

  render(time, music) {
    const t = Number.isFinite(time) ? time : this.lastTime;
    const dt = Number.isFinite(this.lastTime) && Number.isFinite(t) ? clamp(t - this.lastTime, 0, MAX_DT) : 0;
    if (Number.isFinite(t)) this.lastTime = Math.max(t, finiteOr(this.lastTime, t));
    this.followGuest(this.guest.pick(this.system, this.lastTime, music));
    if (!this.blending) return this.active.render(time, music);
    this.advanceBlend(dt);
    if (!this.blending) return this.active.render(time, music);
    return this.renderBlend(time, music);
  }

  // The chosen system gains weight at a steady rate; every other system keeps its share of what is left.
  advanceBlend(dt) {
    const target = this.weights.get(this.playing);
    const gained = Math.min(1, target + dt / this.blendTime);
    const others = 1 - target;
    for (const [id, weight] of this.weights) {
      if (id !== this.playing) this.weights.set(id, others > 0 ? (weight * (1 - gained)) / others : 0);
    }
    this.weights.set(this.playing, gained);
    for (const [id, weight] of this.weights) if (id !== this.playing && weight <= GONE) this.weights.delete(id);
  }

  renderBlend(time, music) {
    const parts = [];
    for (const [id, weight] of this.weights) {
      this.gates[id].free = true;
      parts.push({ id, weight, engine: this.engines[id], frame: this.engines[id].render(time, music) });
      this.gates[id].free = false;
    }
    const length = parts[0].frame.rgb.length;
    const mix = new Float32Array(length);
    let strobe = 0;
    let strobing = false;
    let main = parts[0];
    for (const part of parts) {
      const { rgb } = part.frame;
      for (let i = 0; i < length; i++) mix[i] += rgb[i] * part.weight;
      strobe += part.frame.strobe * part.weight;
      strobing ||= part.frame.strobing;
      if (part.weight >= main.weight) main = part;
    }
    if (this.blackout) mix.fill(0);
    const t = Math.max(...parts.map(({ engine }) => engine.lastTime));
    const { strobeMode } = this.active.settings;
    const zones = parts.some(({ engine }) => engine.zones === true);
    const scale = this.limiter.limit(mix, length, t, FLASH_LIMITS[strobeMode], { zones });
    return { rgb: mix, strobe: this.blackout ? 0 : strobe * scale, effect: main.frame.effect, strobing };
  }
}
