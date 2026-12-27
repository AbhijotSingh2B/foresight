import { EventEmitter } from 'node:events';
import { AutoSystem } from './auto-system.js';
import { MAX_LEDS, SHOW_DEFAULTS } from './settings.js';
import { sanitiseSettings } from './messages.js';
import { dimToFit, effectiveLimit } from './power.js';
import { DELAY_DEFAULT, DELAY_RANGE, History, LagEase, NOTHING_YET, TIMING_MODES, clampTiming, validTiming } from './lookahead.js';
import { SyncCheck } from './sync-check.js';
import { Segments } from './segments.js';
import { cleanPreviewStrip, previewCount, previewMilliamps, validPreviewStrip } from './preview-strip.js';

const FRAME_MS = 25;
const FALLBACK_AFTER_MS = 100;
const SLICE_MS = 3;
const NOT_DROP_WINDOW_MS = 10_000;
const TAP_GAP_MS = 2000;
const TAP_KEEP = 8;
const TAP_MIN = 4;
const TEMPO_CONFIDENCE = 0.8;
const TEMPO_EVERY_MS = 10_000;
const EXPECT_DROP_WITHIN_S = 0.5;
const REMEMBERED_STRENGTH = 0.9;
const KNOWN_DROP_WITHIN_S = 1;
const TRUSTED_COVERAGE = 0.9;
const PLANNED_TYPE = 'ws2812b';
const DEFAULT_POWER = { brightness: 255, maxMilliamps: 850, milliampsPerLed: 55 };
const HELD_PADS = ['strobe', 'blackout'];
const MAX_PENDING_EVENTS = 256;
const FIRST_STEP_S = FRAME_MS / 1000;
const THEME_TAGS_EVERY_S = 5;

/** Joins listen, show, leds, the device and song memory into one 40 fps loop. */
export class ShowLoop extends EventEmitter {
  constructor({ Analyser, Show, leds, store, audio = null, device = null, nowPlaying = null, memory = null, refiner = null, Picker = null, autoConfig = null, genres = null, FlashLimiter = null, FLASH_LIMITS = null, now = () => performance.now(), wall = Date.now, log = () => {} }) {
    super();
    Object.assign(this, { Analyser, Show, leds, store, audio, device, nowPlaying, memory, refiner, Picker, autoConfig, genres, FLASH_LIMITS, now, wall, log });
    this.analyser = null;
    this.timeBase = 0;
    this.music = this.#musicView();
    this.show = null;
    this.rate = 48000;
    this.count = store.data.count;
    this.showCount = this.count;
    this.segments = new Segments(store);
    this.nextFrameAt = 0;
    this.lastChunkAt = -Infinity;
    this.fedUntil = 0;
    this.lastFrame = null;
    this.simResult = null;
    this.simOverride = null;
    this.simulator = null;
    this.simKey = '';
    this.meter = null;
    this.dimmed = 1;
    this.deviceDdp = new leds.DdpEncoder();
    this.simDdp = new leds.DdpEncoder();
    this.holds = { strobe: new Set(), blackout: new Set() };
    this.taps = [];
    this.lastDrop = null;
    this.dropPlayed = false;
    this.tempoNotedAt = new Map();
    this.audioInfo = { ok: false, device: '', message: 'Waiting for audio' };
    this.watching = false;
    this.errorAt = new Map();
    this.timer = null;
    this.listeners = [];
    // Delayed mode: the show is drawn for what the listener hears, `lag` seconds behind the analyser.
    this.ease = new LagEase();
    this.history = new History();
    this.pending = [];
    this.heard = null;
    this.lastT = NaN;
    this.lastH = -Infinity;
    this.hint = { nextIn: null, queued: null };
    const saved = store.data.delay;
    this.delayInfo = { on: saved?.on === true, seconds: validSeconds(saved?.seconds) ? saved.seconds : DELAY_DEFAULT, ready: false, input: '', output: '', problem: '' };
    this.delayKey = 'false|';
    this.sync = FlashLimiter && FLASH_LIMITS ? new SyncCheck({ FlashLimiter, FLASH_LIMITS }) : null;
    this.themeTags = { key: null, at: -Infinity, list: [] };
  }

  start() {
    this.show = new this.Show({ count: this.count, settings: { ...this.store.data.show } });
    this.#placeSegments();
    const sliders = this.#cleanSliders();
    for (const [id, values] of Object.entries(sliders)) if (id !== 'auto') this.#guard('show', () => this.show.setSliders?.(id, values));
    this.system = new AutoSystem({ picker: this.Picker && new this.Picker({ sliders: this.store.data.systemSliders?.auto }), genres: this.genres, memory: this.memory, ids: this.systems.map(({ id }) => id) });
    this.#newAnalyser(this.rate);
    this.fedUntil = this.now();
    if (this.audio) {
      this.#listen(this.audio, 'format', (info) => this.#guard('audio', () => this.#onFormat(info)));
      this.#listen(this.audio, 'samples', (samples) => this.#onSamples(samples));
      this.#listen(this.audio, 'delay', (info) => this.#guard('audio', () => this.#onDelay(info)));
      this.#guard('audio', () => this.audio.setDelay?.({ on: this.delayInfo.on, seconds: this.delayInfo.seconds }));
      this.#logDelay();
      this.#listen(this.audio, 'error', (err) => {
        this.audioInfo = { ok: false, device: this.audioInfo.device, message: String(err?.message ?? err) };
      });
      this.#guard('audio', () => this.audio.setVolume?.(this.store.data.volume ?? 100));
      this.#guard('audio', () => this.audio.start());
    }
    if (this.nowPlaying) {
      this.#listen(this.nowPlaying, 'change', (song) => {
        if (song && song.playing !== false) this.setSyncCheck(false); // pausing for the check must not end it
        this.#guard('songs', () => this.refiner?.track(song));
      });
      this.#listen(this.nowPlaying, 'seek', (seek) => this.#guard('songs', () => this.#onSeek(seek)));
      this.#guard('songs', () => this.nowPlaying.start?.());
      this.#guard('songs', () => this.refiner?.track(this.nowPlaying.current));
    }
    this.timer = setInterval(() => this.#tick(), 10);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    for (const [emitter, name, fn] of this.listeners) emitter.off(name, fn);
    this.listeners = [];
    this.#guard('audio', () => this.audio?.stop());
    this.#guard('wled', () => this.setWatching(false));
    this.refiner?.stop();
  }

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
    this.#guard('show', () => this.show.update(showPart));
    this.store.save();
    this.emit('settings', this.publicSettings());
  }

  pad(owner, pad, on) {
    if (HELD_PADS.includes(pad)) {
      const holders = this.holds[pad];
      if (on) {
        const first = holders.size === 0;
        holders.add(owner);
        if (first) this.#guard('show', () => this.show.pad(pad, true));
      } else if (holders.delete(owner) && holders.size === 0) {
        this.#guard('show', () => this.show.pad(pad, false));
      }
      return;
    }
    this.#guard('show', () => this.show.pad(pad));
    if (pad === 'drop' && this.store.data.teachSongs === true) this.#recordDrop(true);
  }

  releaseOwner(owner) {
    for (const pad of HELD_PADS) this.pad(owner, pad, false);
  }

  tap() {
    const t = this.now();
    if (this.taps.length && t - this.taps.at(-1) > TAP_GAP_MS) this.taps = [];
    this.taps = [...this.taps, t].slice(-TAP_KEEP);
    if (this.taps.length < TAP_MIN) return;
    const bpm = 60_000 / ((this.taps.at(-1) - this.taps[0]) / (this.taps.length - 1));
    if (bpm < 40 || bpm > 240) return;
    this.#guard('listen', () => this.analyser.tempo.setManual(bpm, this.analyser.time));
  }

  /** A seek or restart: the song position jumped, so what was heard and played near the old spot no longer applies. */
  #onSeek(seek) {
    this.dropPlayed = false;
    this.lastDrop = null;
    this.refiner?.seeked();
    this.emit('seek', seek);
  }

  /** Page controls: 'toggle' | 'back' | 'next' | 'cover' | 'seek' (with seconds). Returns the command sent, or null. */
  media(action, seconds) {
    return this.nowPlaying?.control?.(action, seconds) ?? null;
  }

  notDrop() {
    const last = this.lastDrop;
    this.lastDrop = null;
    if (this.store.data.teachSongs === true && last && this.wall() - last.at < NOT_DROP_WINDOW_MS) {
      this.#guard('songs', () => this.memory?.removeDropNear(last.key, last.position));
    }
  }

  setSim(typeId) {
    this.simOverride = typeId;
  }

  /** The strip the preview shows while no ESP32 is connected. A real strip always wins in #target(). */
  setPreviewStrip(perMetre, metres) {
    if (!validPreviewStrip(perMetre, metres)) return;
    this.store.data.previewStrip = { perMetre, metres };
    this.store.save();
  }

  previewStripInfo() {
    const strip = cleanPreviewStrip(this.store.data.previewStrip);
    return { ...strip, count: this.count, real: Boolean(this.device?.status?.connected) };
  }

  /** Hands the ESP32 back to the show after something else (WLED's own page, an app) took it over. */
  reconnectDdp() {
    return Promise.resolve(this.device?.releaseOverride?.()).catch(() => false);
  }

  setOutput(on) {
    this.store.data.output = on;
    this.store.save();
  }

  /** Our own limit in mA for the whole strip; 0 leaves it to the ESP32's limit. */
  /** Reads the ESP32's own segments into ours (GET only); the outcome is in `state.segments.read`. */
  async readSegments() {
    await this.segments.readFrom(this.device, this.count);
    this.#placeSegments();
  }

  setSegments(list) {
    if (!this.segments.set(list, this.count)) return false;
    this.#placeSegments();
    return true;
  }

  // Brings the show's length and flash regions in line with the segments. The show draws the show line;
  // #output puts it on the real LEDs.
  #placeSegments() {
    const { layout, changed } = this.segments.update(this.count);
    if (!changed || !this.show) return;
    this.showCount = layout.showCount;
    this.show.resize(this.showCount);
    const parts = layout.identity ? null : layout.parts;
    this.show.setParts?.(parts);
    this.sync?.limiter.setParts?.(parts);
  }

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
    Object.assign(this.delayInfo, { on, seconds });
    this.#guard('audio', () => this.audio?.setDelay?.({ on, seconds }));
    this.#logDelay();
  }

  /** How loud the sound that passes through the app is played, 0 to 100. */
  setVolume(level) {
    this.store.data.volume = level;
    this.store.save();
    this.#guard('audio', () => this.audio?.setVolume?.(level));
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
    const { live = 0, delayed = 0 } = this.store.data.timing ?? {};
    return { live, delayed, mode: this.#wantedDelay() > 0 ? 'delayed' : 'live' };
  }

  // Milliseconds the lights are shifted by in the mode in force.
  #offsetMs() {
    const t = this.timing;
    return t.mode === 'delayed' ? t.delayed : Math.max(0, t.live);
  }

  /** The lag the show is drawn at: the delay plus the timing offset (a later light is drawn for an earlier sound). */
  #lagTarget() {
    return Math.max(0, this.#wantedDelay() + this.#offsetMs() / 1000);
  }

  setSyncCheck(on) {
    if (!this.sync || on === this.sync.on) return;
    if (on) this.sync.begin(this.wall());
    else this.sync.end();
    this.emit('syncCheck', { on });
  }

  setWatching(on) {
    if (on === this.watching || !this.device) return;
    this.watching = on;
    if (on) this.device.watchPixels((rgb) => this.emit('pixels', rgb));
    else this.device.stopWatching();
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
  #cleanSliders() {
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
    if (system === 'auto') this.#guard('pick', () => this.system.picker?.setSliders?.(values));
    else this.#guard('show', () => this.show.setSliders?.(system, values));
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

  state() {
    const a = this.analyser;
    const target = this.#target();
    const song = this.nowPlaying?.current ?? null;
    const known = song ? this.memory?.get(song.key) : null;
    const heard = this.heard; // what the listener hears while Delayed mode is on; null otherwise
    return {
      type: 'state',
      bpm: heard ? heard.view.tempo.bpm : a.tempo.bpm,
      confidence: heard ? heard.view.tempo.confidence : a.tempo.confidence,
      locked: heard ? heard.view.tempo.locked : a.tempo.locked,
      beat: heard ? heard.view.tempo.beatAt(heard.time) : a.tempo.beatAt(a.time),
      moment: heard ? heard.view.moment : a.moment,
      build: heard ? heard.view.build : a.build,
      levels: { ...(heard ? heard.view.levels : a.levels) },
      effect: this.lastFrame?.effect ?? '',
      strobing: Boolean(this.lastFrame?.strobing),
      song: song && { ...song, elapsed: this.nowPlaying.positionAt(this.wall()), drops: known?.drops ?? [], known: Boolean(known), mapped: Boolean(known?.map) },
      refining: Boolean(this.refiner?.refining),
      wled: { connected: false, count: target.count, typeId: target.typeId, ...this.device?.status, output: this.store.data.output },
      previewStrip: this.previewStripInfo(),
      segments: this.segments.info(this.count),
      sim: {
        typeId: this.simOverride ?? target.typeId,
        following: this.simOverride === null,
        milliamps: this.simResult?.milliamps ?? 0,
        limited: 1 - (1 - (this.simResult?.limited ?? 0)) * this.dimmed,
        fps: this.simResult?.fps ?? 0,
        count: target.count,
      },
      system: this.system.state(),
      genre: { on: this.store.data.genreLookup },
      teachSongs: this.store.data.teachSongs === true,
      power: { limit: this.store.data.powerLimit, device: target.connected ? target.status.maxMilliamps ?? 0 : DEFAULT_POWER.maxMilliamps },
      audio: { ...this.audioInfo },
      delay: { ...this.delayInfo, active: this.#wantedDelay() },
      timing: this.timing,
      volume: { level: this.store.data.volume ?? 100, ready: this.delayInfo.ready },
      syncCheck: this.sync?.info() ?? { on: false },
      rate: this.rate,
    };
  }

  /** Strip size, LED type and power limits in use now, for drawing another program's lights the same way. */
  get stripSettings() {
    return this.simulator?.config ?? null;
  }

  #listen(emitter, name, fn) {
    emitter.on(name, fn);
    this.listeners.push([emitter, name, fn]);
  }

  #guard(name, fn) {
    try {
      return fn();
    } catch (err) {
      const t = this.now();
      if (t - (this.errorAt.get(name) ?? -Infinity) > 5000) {
        this.errorAt.set(name, t);
        this.log(`${name}: ${err.message}`);
      }
      return undefined;
    }
  }

  /** What the show sees: one clock and one tempo that carry on across analyser changes, so the show (and its flash limiter) is never reset. */
  #musicView() {
    const wrap = (target, overrides) =>
      new Proxy({}, {
        get: (_, prop) => {
          if (prop in overrides) return overrides[prop]();
          const value = target()[prop];
          return typeof value === 'function' ? value.bind(target()) : value;
        },
      });
    const tempo = wrap(() => this.analyser.tempo, { beatAt: () => (t) => this.analyser.tempo.beatAt(t - this.timeBase) });
    return wrap(() => this.analyser, { time: () => this.timeBase + this.analyser.time, tempo: () => tempo });
  }

  #newAnalyser(rate) {
    if (this.analyser) this.timeBase += this.analyser.time;
    this.rate = rate;
    this.analyser = new this.Analyser(rate);
    this.analyser.sensitivity = this.store.data.sensitivity;
    if (this.refiner) {
      this.analyser.onFrame = (frame) => {
        const position = this.nowPlaying?.positionAt(this.wall()) ?? null;
        this.#guard('refine', () => this.refiner.add(frame, position));
      };
    }
  }

  #onFormat({ rate, device }) {
    this.audioInfo = { ok: true, device: device ?? '', message: '' };
    this.#newAnalyser(rate);
    this.fedUntil = this.now();
  }

  #onSamples(samples) {
    const t = this.now();
    this.lastChunkAt = t;
    this.fedUntil = t;
    this.#guard('listen', () => this.#handleEvents(this.analyser.push(samples)));
    this.#maybeRender();
  }

  #tick() {
    const t = this.now();
    if (t - this.lastChunkAt > FALLBACK_AFTER_MS) {
      const n = Math.round((Math.min(t - this.fedUntil, FALLBACK_AFTER_MS) / 1000) * this.rate);
      this.fedUntil = t;
      if (n > 0) this.#guard('listen', () => this.#handleEvents(this.analyser.push(new Float32Array(n))));
    }
    this.#maybeRender();
  }

  #maybeRender() {
    const t = this.now();
    if (t >= this.nextFrameAt) {
      this.#guard('show', () => this.#renderFrame());
      this.nextFrameAt += FRAME_MS;
      if (t >= this.nextFrameAt) this.nextFrameAt = t + FRAME_MS;
    } else if (this.refiner?.refining && this.nextFrameAt - t > SLICE_MS * 2) {
      this.#guard('refine', () => this.refiner.runSlice());
    }
  }

  // Once a whole song has been studied, a drop the study did not find is only an accent.
  #contradictsStudy() {
    const at = this.#position();
    const song = at && this.memory?.get(at.key);
    if (!song?.map || !(song.map.coverage >= TRUSTED_COVERAGE)) return false;
    const known = [...song.map.drops, ...(song.drops ?? []).filter((drop) => drop.manual)];
    return !known.some((drop) => Math.abs(drop.at - at.position) <= KNOWN_DROP_WITHIN_S);
  }

  #handleEvents(events) {
    for (const heard of events) {
      const event = heard.type === 'drop' && this.#contradictsStudy() ? { ...heard, type: 'hit' } : heard;
      if (!this.#delaying()) {
        this.#deliver(event, event.time + this.timeBase, false);
        continue;
      }
      // Delayed mode: the analyser heard it now; the listener hears it at its own time. The chooser may hear a part change early.
      const early = event.type === 'section';
      if (early) this.#guard('system', () => this.system.hear(event));
      const at = Number.isFinite(event.time) ? event.time + this.timeBase : this.music.time;
      if (this.pending.length >= MAX_PENDING_EVENTS) this.pending.shift();
      this.pending.push({ event, at, early });
    }
  }

  // An event at the moment it is heard: it reaches the chooser and the show, is remembered, and goes to the page.
  #deliver(event, time, early) {
    if (!early) this.#guard('system', () => this.system.hear(event));
    this.#guard('show', () => this.show.event({ ...event, time }));
    if (event.type === 'drop') {
      this.#recordDrop(false);
      this.dropPlayed = true;
    }
    if (event.type === 'drop' || event.type === 'hit') this.emit('event', event);
  }

  // Delivers every waiting event whose heard time has come (all of them when `heardTime` is Infinity).
  #deliverDue(heardTime) {
    let n = 0;
    while (n < this.pending.length && this.pending[n].at <= heardTime) n++;
    for (const { event, at, early } of this.pending.splice(0, n)) this.#deliver(event, at, early);
  }

  #delaying() {
    return this.ease.lag > 0 || this.#wantedDelay() > 0 || this.pending.length > 0;
  }

  /** Seconds the listener is behind the analyser: the chosen delay once the helper says it works, else 0. */
  #wantedDelay() {
    const { on, ready, seconds } = this.delayInfo;
    return on && ready && validSeconds(seconds) ? seconds : 0;
  }

  #onDelay(info) {
    if (!info || typeof info !== 'object') return;
    const next = { ...this.delayInfo };
    if (typeof info.on === 'boolean') next.on = info.on;
    if (validSeconds(info.seconds)) next.seconds = info.seconds;
    next.ready = info.ready === true;
    next.input = typeof info.input === 'string' ? info.input : '';
    next.output = typeof info.output === 'string' ? info.output : '';
    next.problem = typeof info.problem === 'string' ? info.problem : info.problem ? String(info.problem) : '';
    this.delayInfo = next;
    this.#logDelay();
  }

  // One line when Delayed mode goes on or off, or its problem changes.
  #logDelay() {
    const { on, seconds, problem } = this.delayInfo;
    const key = `${on}|${problem}`;
    if (key === this.delayKey) return;
    this.delayKey = key;
    this.emit('delay', { on, seconds, problem });
  }

  #position() {
    const song = this.nowPlaying?.current;
    if (!song) return null;
    const position = this.nowPlaying.positionAt(this.wall());
    return position == null ? null : { key: song.key, position };
  }

  // Positions are what the listener hears: the song is `lag` seconds further on for the analyser.
  #recordDrop(manual) {
    this.#guard('songs', () => {
      const now = this.#position();
      const at = now && { key: now.key, position: Math.max(0, now.position - this.ease.lag) };
      if (!at || !this.memory) return;
      this.memory.recordDrop(at.key, at.position, { manual });
      this.lastDrop = { ...at, at: this.wall() };
    });
  }

  #target() {
    const { data } = this.store;
    const status = this.device?.status;
    let { count, typeId } = data;
    // No ESP32: the preview strip chosen in the page. With one: its own count, so we never send more LEDs than it has.
    if (!status?.connected) count = previewCount(cleanPreviewStrip(data.previewStrip));
    if (status?.connected) {
      if (Number.isInteger(status.count) && status.count >= 1 && status.count <= MAX_LEDS) count = status.count;
      if (this.leds.LED_TYPES[status.typeId]) typeId = status.typeId;
      if (count !== data.count || typeId !== data.typeId) {
        Object.assign(data, { count, typeId });
        this.store.save();
      }
    }
    if (!this.leds.LED_TYPES[typeId]) typeId = PLANNED_TYPE;
    return { count, typeId, connected: Boolean(status?.connected), status };
  }

  // `h` is the time being drawn and `lag` how far it is behind the analyser; both are plain "now" without Delayed mode.
  #applySongHints(h, lag) {
    const at = this.#position();
    const now = at && this.memory ? this.memory.nextDrop(at.key, at.position) : null;
    const heardPosition = at && (lag > 0 ? Math.max(0, at.position - lag) : at.position);
    const next = lag > 0 && at && this.memory ? this.memory.nextDrop(at.key, heardPosition) : now;
    let biggest = next ? this.#isBiggestDrop(at.key, heardPosition + next.in) : undefined;
    const coming = next && this.nowPlaying.current.playing !== false;
    let due = coming ? Math.max(0, next.in) : null;
    // A drop the analyser has heard but the listener has not yet is the head start: the nearer of it and song memory wins.
    const queued = this.#queuedDropIn(h);
    if (queued !== null && (due === null || queued < due)) {
      if (!(next && Math.abs(next.in - queued) <= KNOWN_DROP_WITHIN_S)) biggest = undefined;
      due = queued;
    }
    this.hint = { nextIn: next?.in ?? null, queued };
    this.show.dropDueIn(due, { biggest });
    this.analyser.expectDrop = Boolean(now) && now.in <= EXPECT_DROP_WITHIN_S;
    this.analyser.tempo.expectedBpm = (at && this.memory?.get(at.key)?.map?.bpm) || null;
    if (!next || next.in > EXPECT_DROP_WITHIN_S) this.dropPlayed = false;
    else if (next.in <= 0 && !this.dropPlayed && this.nowPlaying.current.playing) this.#playRememberedDrop(at, heardPosition, next, biggest, lag > 0 ? h : null);
  }

  #queuedDropIn(h) {
    let soonest = null;
    for (const { event, at } of this.pending) if (event.type === 'drop' && (soonest === null || at - h < soonest)) soonest = Math.max(0, at - h);
    return soonest;
  }

  // Known only after a song has been studied in full; undefined before that.
  #isBiggestDrop(key, position) {
    const map = this.memory.get(key)?.map;
    if (!map?.drops?.length || !(map.coverage >= TRUSTED_COVERAGE)) return undefined;
    const biggest = map.drops.reduce((a, b) => (b.strength > a.strength ? b : a));
    return Math.abs(biggest.at - position) <= KNOWN_DROP_WITHIN_S;
  }

  // A remembered drop plays on time even when the live listener misses it.
  #playRememberedDrop(at, position, next, biggest, heardTime) {
    this.dropPlayed = true;
    this.lastDrop = { key: at.key, position: position + next.in, at: this.wall() };
    const event = { type: 'drop', time: heardTime ?? this.analyser.time, strength: REMEMBERED_STRENGTH, remembered: true, biggest };
    this.show.event(event);
    this.emit('event', event);
  }

  #applySystem(heard) {
    const a = this.analyser;
    let update;
    if (heard) {
      const { view, time } = heard;
      const { nextIn, queued } = this.hint;
      update = {
        time, beat: view.tempo.beatAt(time), period: view.tempo.period, moment: view.moment, build: view.build, bpm: view.tempo.bpm, locked: view.tempo.locked,
        levels: view.levels, dropIn: queued !== null && (nextIn === null || queued < nextIn) ? queued : nextIn, strobing: Boolean(this.lastFrame?.strobing),
      };
    } else {
      const at = this.#position();
      const next = at && this.memory ? this.memory.nextDrop(at.key, at.position) : null;
      update = {
        time: this.music.time, beat: a.tempo.beatAt(a.time), period: a.tempo.period, moment: a.moment, build: a.build, bpm: a.tempo.bpm, locked: a.tempo.locked,
        levels: a.levels, dropIn: next?.in ?? null, strobing: Boolean(this.lastFrame?.strobing),
      };
    }
    const id = this.system.update(this.nowPlaying?.current ?? null, update);
    if (this.system.pickNote) { this.emit('pick', this.system.pickNote); this.system.pickNote = null; }
    if (id === this.shownSystem || !this.systems.length) return;
    this.shownSystem = id;
    this.show.update({ system: id });
    this.emit('system', this.system.state());
  }

  // Theme "Auto": the show's own rules (modules/show/auto-theme.js) pick a theme per song and per part; the reason goes to the log.
  #applyAutoTheme(heard) {
    if (this.store.data.show.theme !== 'auto' || typeof this.show.autoTheme !== 'function') return;
    const song = this.nowPlaying?.current ?? null;
    const key = song?.title ? song.key : null;
    const time = heard ? heard.time : this.music.time;
    const tags = this.themeTags;
    if (tags.key !== key) Object.assign(tags, { key, at: -Infinity, list: [] });
    if (key && this.genres && time - tags.at >= THEME_TAGS_EVERY_S) {
      tags.at = time;
      const found = this.#guard('genre', () => this.genres.get(song));
      if (found) tags.list = [...(found.song ?? []), ...(found.artist ?? [])];
    }
    const view = heard ? heard.view : this.music;
    const change = this.show.autoTheme({ time, key, tags: tags.list, system: this.shownSystem ?? null, moment: view.moment });
    if (change) this.log(change.reason);
  }

  #noteTempo() {
    const a = this.analyser;
    const at = this.#position();
    if (!at || !this.memory || !a.tempo.locked || a.tempo.confidence < TEMPO_CONFIDENCE) return;
    const t = this.now();
    if (t - (this.tempoNotedAt.get(at.key) ?? -Infinity) < TEMPO_EVERY_MS) return;
    this.tempoNotedAt.set(at.key, t);
    this.memory.recordTempo(at.key, a.tempo.bpm);
  }

  #renderFrame() {
    const a = this.analyser;
    const target = this.#target();
    if (target.count !== this.count) {
      this.count = target.count;
      this.show.resize(this.count);
      this.showCount = this.count;
    }
    this.#placeSegments();
    const heard = this.#stepDelay();
    this.#guard('songs', () => this.#applySongHints(heard ? heard.time : this.music.time, this.ease.lag));
    this.#guard('songs', () => this.#noteTempo());
    this.#guard('system', () => this.#applySystem(heard));
    this.#guard('show', () => this.#applyAutoTheme(heard));
    const drawn = heard ? this.show.render(heard.time, heard.view) : this.show.render(this.music.time, this.music);
    const frame = this.#limitAcrossSync(this.#syncFrame() ?? drawn);
    this.lastFrame = frame;
    this.#guard('leds', () => this.#output(frame, target));
  }

  // The sync check's frame while it runs, else null. The show keeps running underneath, so nothing has to catch up after.
  // The flashes wait for the delay too: the page's clicks go through the same delayed sound path as the music.
  #syncFrame() {
    if (!this.sync?.on) return null;
    const wall = this.wall();
    const shiftMs = this.#lagTarget() * 1000;
    if (!this.sync.finished(wall, shiftMs)) return this.sync.frame(this.showCount, wall, shiftMs);
    this.setSyncCheck(false);
    return null;
  }

  #limitAcrossSync(frame) {
    if (!this.sync) return frame;
    const showMax = this.FLASH_LIMITS[this.store.data.show.strobeMode] ?? this.FLASH_LIMITS.off;
    return this.sync.limit(frame, this.now() / 1000, showMax);
  }

  // Moves the lag towards the delay in force and works out what the listener hears this frame; null when there is no lag.
  #stepDelay() {
    const t = this.music.time;
    const wanted = this.#wantedDelay();
    const dt = Number.isFinite(this.lastT) ? t - this.lastT : FIRST_STEP_S;
    this.lastT = t;
    this.ease.target = this.#lagTarget();
    if (wanted > 0 || this.ease.target > 0 || this.ease.lag > 0) {
      this.#guard('delay', () => this.history.record(t, this.analyser, this.analyser.tempo.beatAt(this.analyser.time)));
      this.ease.step(dt);
    }
    if (this.ease.lag <= 0) {
      // Back to plain "now": anything still waiting is due.
      this.#deliverDue(Infinity);
      this.history.clear();
      this.heard = null;
      this.lastH = -Infinity;
      return null;
    }
    const time = Math.max(t - this.ease.lag, this.lastH);
    this.lastH = time;
    this.#deliverDue(time);
    this.heard = { time, view: this.history.at(time) ?? NOTHING_YET };
    return this.heard;
  }

  // Dims a frame that would draw too much, so Planned, the strip and the ESP32 all show the same colours.
  #fitPower(frame, typeId, power) {
    const { LED_TYPES, encode, Simulator, DdpEncoder } = this.leds;
    const key = `${this.count}|${typeId}|${power.brightness}|${power.milliampsPerLed}`;
    if (this.meter?.key !== key) {
      this.meter = { key, ddp: new DdpEncoder(), strip: new Simulator({ count: this.count, typeId, brightness: power.brightness, maxMilliamps: 0, milliampsPerLed: power.milliampsPerLed }) };
    }
    const bytes = encode(frame, typeId, { whiteAndRgb: false });
    const { milliamps } = this.meter.strip.receive(this.meter.ddp.packets(bytes, LED_TYPES[typeId].channels));
    this.dimmed = dimToFit(milliamps, power.maxMilliamps, this.count);
    if (this.dimmed === 1) return frame;
    return { ...frame, rgb: frame.rgb.map((v) => v * this.dimmed), strobe: frame.strobe * this.dimmed };
  }

  #output(showFrame, target) {
    const { LED_TYPES, encode, Simulator } = this.leds;
    const fullFrame = this.segments.place(showFrame);
    const simType = this.simOverride ?? target.typeId;
    const power = target.connected ? { ...DEFAULT_POWER, ...pickPower(target.status) } : { ...DEFAULT_POWER, maxMilliamps: previewMilliamps(this.count, DEFAULT_POWER.maxMilliamps) };
    power.maxMilliamps = effectiveLimit(this.store.data.powerLimit, power.maxMilliamps);
    const frame = this.#fitPower(fullFrame, target.typeId, power);
    const planned = encode(frame, PLANNED_TYPE);
    const sending = this.store.data.output && target.connected;
    const following = simType === target.typeId;
    let realPackets = null;
    if (sending || following) {
      const bytes = encode(frame, target.typeId, { whiteAndRgb: false });
      realPackets = this.deviceDdp.packets(bytes, LED_TYPES[target.typeId].channels);
    }
    const simPackets = following ? realPackets : this.simDdp.packets(encode(frame, simType, { whiteAndRgb: false }), LED_TYPES[simType].channels);

    const key = `${this.count}|${simType}|${power.brightness}|${power.maxMilliamps}|${power.milliampsPerLed}`;
    if (key !== this.simKey) {
      this.simKey = key;
      this.simulator = new Simulator({ count: this.count, typeId: simType, ...power });
    }
    this.simResult = this.simulator.receive(simPackets);
    if (sending) this.#guard('wled', () => this.device.send(realPackets));
    this.emit('frame', { planned, simulated: withWhite(this.simResult) });
  }
}

/** Folds the white LED into RGB for display, as WLED's own live view does. */
export function withWhite({ rgb, white }) {
  if (!white?.length) return rgb;
  const out = new Uint8Array(rgb.length);
  for (let i = 0; i < white.length; i++) {
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.min(255, rgb[i * 3 + c] + white[i]);
  }
  return out;
}

const validSeconds = (v) => typeof v === 'number' && Number.isFinite(v) && v >= DELAY_RANGE.min && v <= DELAY_RANGE.max;

function pickPower(status) {
  const out = {};
  for (const key of Object.keys(DEFAULT_POWER)) if (Number.isFinite(status?.[key])) out[key] = status[key];
  return out;
}
