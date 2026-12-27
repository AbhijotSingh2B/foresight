import { EventEmitter } from 'node:events';
import { SHOW_DEFAULTS } from '../settings.js';
import { sanitiseSettings } from '../messages.js';
import { DELAY_DEFAULT, TIMING_MODES, clampTiming, validTiming } from '../lookahead.js';
import { cleanPreviewStrip, validPreviewStrip } from '../preview-strip.js';
import { validSeconds } from './heard.js';

/** What the page can read and change, each kept in the store. ShowLoop builds on it and supplies the show, audio, output and the rest. */
export class LoopControls extends EventEmitter {
  publicSettings() {
    return { ...this.store.data.show, sensitivity: this.store.data.sensitivity };
  }

  updateSettings(partial) {
    const { sensitivity, ...showPart } = sanitiseSettings(partial);
    Object.assign(this.store.data.show, showPart);
    if (sensitivity !== undefined) {
      this.store.data.sensitivity = sensitivity;
      this.analyser.sensitivity = sensitivity;
    }
    this.guard('show', () => this.show.update(showPart));
    this.store.save();
    this.emit('settings', this.publicSettings());
  }

  setSim(typeId) {
    this.output.simOverride = typeId;
  }

  /** The strip the preview shows while no ESP32 is connected. A real strip always wins in LightOutput.target(). */
  setPreviewStrip(perMetre, metres) {
    if (!validPreviewStrip(perMetre, metres)) return;
    this.store.data.previewStrip = { perMetre, metres };
    this.store.save();
  }

  previewStripInfo() {
    const strip = cleanPreviewStrip(this.store.data.previewStrip);
    return { ...strip, count: this.count, real: Boolean(this.device?.status?.connected) };
  }

  setOutput(on) {
    this.store.data.output = on;
    this.store.save();
  }

  /** Our own limit in mA for the whole strip; 0 leaves it to the ESP32's limit. */
  setPowerLimit(milliamps) {
    this.store.data.powerLimit = milliamps;
    this.store.save();
  }

  setGenreLookup(on) {
    this.store.data.genreLookup = on;
    if (this.genres) this.genres.enabled = on;
    this.store.save();
  }

  /** Delayed mode: the analyser hears the music `seconds` before the listener does. The capture does the delaying. */
  setDelay(on, seconds) {
    if (typeof on !== 'boolean' || !validSeconds(seconds)) return;
    this.store.data.delay = { on, seconds };
    this.store.save();
    Object.assign(this.heard.info, { on, seconds });
    this.guard('audio', () => this.audio?.setDelay?.({ on, seconds }));
    this.heard.report();
  }

  /** How loud the sound that passes through the app is played, 0 to 100. */
  setVolume(level) {
    this.store.data.volume = level;
    this.store.save();
    this.guard('audio', () => this.audio?.setVolume?.(level));
  }

  /** Light timing in ms for 'live' or 'delayed'; positive fires the lights later. Live mode can't run ahead of the sound. */
  setTiming(mode, ms) {
    if (!TIMING_MODES.includes(mode) || !validTiming(ms)) return;
    const timing = (this.store.data.timing ??= { live: 0, delayed: 0 });
    const next = clampTiming(mode, ms);
    if (timing[mode] === next) return;
    timing[mode] = next;
    this.store.save();
    this.emit('timing', { mode, ms: next });
  }

  get timing() {
    return this.heard.timing;
  }

  /** Delayed mode as asked for and as the capture reports it: { on, seconds, ready, input, output, problem }. */
  get delayInfo() {
    return this.heard.info;
  }

  get themes() {
    return this.show.themes ?? [];
  }

  get presets() {
    return this.show.presets ?? [];
  }

  get systems() {
    return (this.show.systems ?? []).filter((system) => system.ready !== false).map(({ id, name, description, patterns, kind = 'dependent', sliders = [] }) => ({ id, name, description, patterns, kind, sliders }));
  }

  /** Auto's own config for the page: { name, kind, sliders }. */
  get auto() {
    const { name = 'Auto', kind = 'independent', sliders = [] } = this.autoConfig ?? {};
    return { name, kind, sliders };
  }

  /** What every setting the page can change goes back to. */
  get defaults() {
    return { show: { ...SHOW_DEFAULTS }, sensitivity: 0.5, teachSongs: false, delay: { on: false, seconds: DELAY_DEFAULT }, timing: { live: 0, delayed: 0 }, powerLimit: 0 };
  }

  get systemSliders() {
    return this.store.data.systemSliders ?? {};
  }

  // The slider list of one system ('auto' for the chooser), or null when there is none.
  #sliderList(system) {
    if (system === 'auto') return this.auto.sliders;
    return this.systems.find(({ id }) => id === system)?.sliders ?? null;
  }

  // Checks the saved values against each config (unknown ids dropped, values clamped), keeps them, and returns the map.
  cleanSliders() {
    const saved = this.store.data.systemSliders ?? {};
    const clean = {};
    for (const system of [...this.systems.map(({ id }) => id), 'auto']) {
      const list = this.#sliderList(system) ?? [];
      const values = {};
      for (const { id, min, max } of list) {
        const v = saved[system]?.[id];
        if (typeof v === 'number' && Number.isFinite(v)) values[id] = Math.min(max, Math.max(min, v));
      }
      if (Object.keys(values).length) clean[system] = values;
    }
    this.store.data.systemSliders = clean;
    return clean;
  }

  /** Sets one slider of one system (or 'auto'). Unknown systems and ids are ignored; the value is clamped. */
  setSlider(system, id, value) {
    const spec = this.#sliderList(system)?.find((slider) => slider.id === id);
    if (!spec || !Number.isFinite(value)) return;
    const v = Math.min(spec.max, Math.max(spec.min, value));
    const values = { ...(this.store.data.systemSliders?.[system] ?? {}), [id]: v };
    this.store.data.systemSliders = { ...this.store.data.systemSliders, [system]: values };
    if (system === 'auto') this.guard('pick', () => this.system.picker?.setSliders?.(values));
    else this.guard('show', () => this.show.setSliders?.(system, values));
    this.store.save();
    this.emit('sliders', this.systemSliders);
  }

  /** When off, pads still play live but nothing they do is written to song memory. */
  setTeachSongs(on) {
    this.store.data.teachSongs = on === true;
    this.store.save();
  }

  get strobeShapes() {
    return this.show.strobeShapes ?? [];
  }

  get strobePatterns() {
    return this.show.strobePatterns ?? [];
  }

  get effects() {
    return Array.isArray(this.show.effects) ? this.show.effects : ['auto'];
  }
}
