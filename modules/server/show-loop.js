import { AutoSystem } from './auto-system.js';
import { SyncCheck } from './sync-check.js';
import { Segments } from './segments.js';
import { LoopControls } from './loop/controls.js';
import { makeGuard } from './loop/guard.js';
import { Heard } from './loop/heard.js';
import { LightOutput } from './loop/output.js';
import { SongHints } from './loop/song-hints.js';

const FRAME_MS = 25;
const FALLBACK_AFTER_MS = 100;
const SLICE_MS = 3;
const TAP_GAP_MS = 2000;
const TAP_KEEP = 8;
const TAP_MIN = 4;
const HELD_PADS = ['strobe', 'blackout'];
const THEME_TAGS_EVERY_S = 5;

/** Joins listen, show, leds, the device and song memory into one 40 fps loop. */
export class ShowLoop extends LoopControls {
  constructor({ Analyser, Show, leds, store, audio = null, device = null, nowPlaying = null, memory = null, refiner = null, Picker = null, autoConfig = null, genres = null, FlashLimiter = null, FLASH_LIMITS = null, now = () => performance.now(), wall = Date.now, log = () => {} }) {
    super();
    Object.assign(this, { Analyser, Show, leds, store, audio, device, nowPlaying, memory, refiner, Picker, autoConfig, genres, FLASH_LIMITS, now, wall, log });
    this.guard = makeGuard({ now: () => this.now(), log: (line) => this.log(line) });
    this.output = new LightOutput({ leds, store, device, guard: this.guard });
    this.heard = new Heard({ store, guard: this.guard, deliver: (...args) => this.#deliver(...args), changed: (info) => this.emit('delay', info) });
    this.hints = new SongHints({ nowPlaying, memory, heard: this.heard, guard: this.guard, now, wall, play: (event) => this.#play(event) });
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
    this.holds = { strobe: new Set(), blackout: new Set() };
    this.taps = [];
    this.audioInfo = { ok: false, device: '', message: 'Waiting for audio' };
    this.watching = false;
    this.timer = null;
    this.listeners = [];
    this.sync = FlashLimiter && FLASH_LIMITS ? new SyncCheck({ FlashLimiter, FLASH_LIMITS }) : null;
    this.themeTags = { key: null, at: -Infinity, list: [] };
  }

  start() {
    this.show = new this.Show({ count: this.count, settings: { ...this.store.data.show } });
    this.#placeSegments();
    const sliders = this.cleanSliders();
    for (const [id, values] of Object.entries(sliders)) if (id !== 'auto') this.guard('show', () => this.show.setSliders?.(id, values));
    this.system = new AutoSystem({ picker: this.Picker && new this.Picker({ sliders: this.store.data.systemSliders?.auto }), genres: this.genres, memory: this.memory, ids: this.systems.map(({ id }) => id) });
    this.#newAnalyser(this.rate);
    this.fedUntil = this.now();
    if (this.audio) {
      this.#listen(this.audio, 'format', (info) => this.guard('audio', () => this.#onFormat(info)));
      this.#listen(this.audio, 'samples', (samples) => this.#onSamples(samples));
      this.#listen(this.audio, 'delay', (info) => this.guard('audio', () => this.heard.update(info)));
      this.guard('audio', () => this.audio.setDelay?.({ on: this.delayInfo.on, seconds: this.delayInfo.seconds }));
      this.heard.report();
      this.#listen(this.audio, 'error', (err) => {
        this.audioInfo = { ok: false, device: this.audioInfo.device, message: String(err?.message ?? err) };
      });
      this.guard('audio', () => this.audio.setVolume?.(this.store.data.volume ?? 100));
      this.guard('audio', () => this.audio.start());
    }
    if (this.nowPlaying) {
      this.#listen(this.nowPlaying, 'change', (song) => {
        if (song && song.playing !== false) this.setSyncCheck(false); // pausing for the check must not end it
        this.guard('songs', () => this.refiner?.track(song));
      });
      this.#listen(this.nowPlaying, 'seek', (seek) => this.guard('songs', () => this.#onSeek(seek)));
      this.guard('songs', () => this.nowPlaying.start?.());
      this.guard('songs', () => this.refiner?.track(this.nowPlaying.current));
    }
    this.timer = setInterval(() => this.#tick(), 10);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    for (const [emitter, name, fn] of this.listeners) emitter.off(name, fn);
    this.listeners = [];
    this.guard('audio', () => this.audio?.stop());
    this.guard('wled', () => this.setWatching(false));
    this.refiner?.stop();
  }

  pad(owner, pad, on) {
    if (HELD_PADS.includes(pad)) {
      const holders = this.holds[pad];
      if (on) {
        const first = holders.size === 0;
        holders.add(owner);
        if (first) this.guard('show', () => this.show.pad(pad, true));
      } else if (holders.delete(owner) && holders.size === 0) {
        this.guard('show', () => this.show.pad(pad, false));
      }
      return;
    }
    this.guard('show', () => this.show.pad(pad));
    if (pad === 'drop' && this.store.data.teachSongs === true) this.hints.recordDrop(true);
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
    this.guard('listen', () => this.analyser.tempo.setManual(bpm, this.analyser.time));
  }

  /** A seek or restart: the song position jumped, so what was heard and played near the old spot no longer applies. */
  #onSeek(seek) {
    this.hints.seeked();
    this.refiner?.seeked();
    this.emit('seek', seek);
  }

  /** Page controls: 'toggle' | 'back' | 'next' | 'cover' | 'seek' (with seconds). Returns the command sent, or null. */
  media(action, seconds) {
    return this.nowPlaying?.control?.(action, seconds) ?? null;
  }

  notDrop() {
    this.hints.notDrop(this.store.data.teachSongs === true);
  }

  /** Hands the ESP32 back to the show after something else (WLED's own page, an app) took it over. */
  reconnectDdp() {
    return Promise.resolve(this.device?.releaseOverride?.()).catch(() => false);
  }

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
  // the segments put it on the real LEDs.
  #placeSegments() {
    const { layout, changed } = this.segments.update(this.count);
    if (!changed || !this.show) return;
    this.showCount = layout.showCount;
    this.show.resize(this.showCount);
    const parts = layout.identity ? null : layout.parts;
    this.show.setParts?.(parts);
    this.sync?.limiter.setParts?.(parts);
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

  state() {
    const a = this.analyser;
    const target = this.output.target();
    const song = this.nowPlaying?.current ?? null;
    const known = song ? this.memory?.get(song.key) : null;
    const heard = this.heard.now; // what the listener hears while Delayed mode is on; null otherwise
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
      sim: this.output.simInfo(target),
      system: this.system.state(),
      genre: { on: this.store.data.genreLookup },
      teachSongs: this.store.data.teachSongs === true,
      power: this.output.powerInfo(target),
      audio: { ...this.audioInfo },
      delay: { ...this.delayInfo, active: this.heard.wanted },
      timing: this.timing,
      volume: { level: this.store.data.volume ?? 100, ready: this.delayInfo.ready },
      syncCheck: this.sync?.info() ?? { on: false },
      rate: this.rate,
    };
  }

  /** Strip size, LED type and power limits in use now, for drawing another program's lights the same way. */
  get stripSettings() {
    return this.output.simulator?.config ?? null;
  }

  #listen(emitter, name, fn) {
    emitter.on(name, fn);
    this.listeners.push([emitter, name, fn]);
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
        this.guard('refine', () => this.refiner.add(frame, position));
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
    this.guard('listen', () => this.#handleEvents(this.analyser.push(samples)));
    this.#maybeRender();
  }

  #tick() {
    const t = this.now();
    if (t - this.lastChunkAt > FALLBACK_AFTER_MS) {
      const n = Math.round((Math.min(t - this.fedUntil, FALLBACK_AFTER_MS) / 1000) * this.rate);
      this.fedUntil = t;
      if (n > 0) this.guard('listen', () => this.#handleEvents(this.analyser.push(new Float32Array(n))));
    }
    this.#maybeRender();
  }

  #maybeRender() {
    const t = this.now();
    if (t >= this.nextFrameAt) {
      this.guard('show', () => this.#renderFrame());
      this.nextFrameAt += FRAME_MS;
      if (t >= this.nextFrameAt) this.nextFrameAt = t + FRAME_MS;
    } else if (this.refiner?.refining && this.nextFrameAt - t > SLICE_MS * 2) {
      this.guard('refine', () => this.refiner.runSlice());
    }
  }

  #handleEvents(events) {
    for (const heard of events) {
      const event = heard.type === 'drop' && this.hints.contradictsStudy() ? { ...heard, type: 'hit' } : heard;
      if (!this.heard.delaying) {
        this.#deliver(event, event.time + this.timeBase, false);
        continue;
      }
      // Delayed mode: the analyser heard it now; the listener hears it at its own time. The chooser may hear a part change early.
      const early = event.type === 'section';
      if (early) this.guard('system', () => this.system.hear(event));
      const at = Number.isFinite(event.time) ? event.time + this.timeBase : this.music.time;
      this.heard.wait(event, at, early);
    }
  }

  // An event at the moment it is heard: it reaches the chooser and the show, is remembered, and goes to the page.
  #deliver(event, time, early) {
    if (!early) this.guard('system', () => this.system.hear(event));
    this.guard('show', () => this.show.event({ ...event, time }));
    if (event.type === 'drop') {
      this.hints.recordDrop(false);
      this.hints.dropPlayed = true;
    }
    if (event.type === 'drop' || event.type === 'hit') this.emit('event', event);
  }

  #play(event) {
    this.show.event(event);
    this.emit('event', event);
  }

  #applySystem(heard) {
    const a = this.analyser;
    const { time, view, beat } = heard
      ? { ...heard, beat: heard.view.tempo.beatAt(heard.time) }
      : { time: this.music.time, view: a, beat: a.tempo.beatAt(a.time) };
    const update = {
      time, beat, period: view.tempo.period, moment: view.moment, build: view.build, bpm: view.tempo.bpm, locked: view.tempo.locked,
      levels: view.levels, dropIn: this.hints.dropIn(heard), strobing: Boolean(this.lastFrame?.strobing),
    };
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
      const found = this.guard('genre', () => this.genres.get(song));
      if (found) tags.list = [...(found.song ?? []), ...(found.artist ?? [])];
    }
    const view = heard ? heard.view : this.music;
    const change = this.show.autoTheme({ time, key, tags: tags.list, system: this.shownSystem ?? null, moment: view.moment });
    if (change) this.log(change.reason);
  }

  #renderFrame() {
    const a = this.analyser;
    const target = this.output.target();
    if (target.count !== this.count) {
      this.count = target.count;
      this.show.resize(this.count);
      this.showCount = this.count;
    }
    this.#placeSegments();
    const heard = this.heard.step(this.music.time, this.analyser);
    this.guard('songs', () => this.hints.apply(heard ? heard.time : this.music.time, this));
    this.guard('songs', () => this.hints.noteTempo(a));
    this.guard('system', () => this.#applySystem(heard));
    this.guard('show', () => this.#applyAutoTheme(heard));
    const drawn = heard ? this.show.render(heard.time, heard.view) : this.show.render(this.music.time, this.music);
    const frame = this.#limitAcrossSync(this.#syncFrame() ?? drawn);
    this.lastFrame = frame;
    this.guard('leds', () => this.emit('frame', this.output.send(this.segments.place(frame), target)));
  }

  // The sync check's frame while it runs, else null. The show keeps running underneath, so nothing has to catch up after.
  // The flashes wait for the delay too: the page's clicks go through the same delayed sound path as the music.
  #syncFrame() {
    if (!this.sync?.on) return null;
    const wall = this.wall();
    const shiftMs = this.heard.lagTarget * 1000;
    if (!this.sync.finished(wall, shiftMs)) return this.sync.frame(this.showCount, wall, shiftMs);
    this.setSyncCheck(false);
    return null;
  }

  #limitAcrossSync(frame) {
    if (!this.sync) return frame;
    const showMax = this.FLASH_LIMITS[this.store.data.show.strobeMode] ?? this.FLASH_LIMITS.off;
    return this.sync.limit(frame, this.now() / 1000, showMax);
  }
}
