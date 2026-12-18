import { EventEmitter } from 'node:events';
import { AutoSystem } from './auto-system.js';
import { MAX_LEDS } from './settings.js';
import { sanitiseSettings } from './messages.js';
import { dimToFit, effectiveLimit } from './power.js';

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

/** Joins listen, show, leds, the device and song memory into one 40 fps loop. */
export class ShowLoop extends EventEmitter {
  constructor({ Analyser, Show, leds, store, audio = null, device = null, nowPlaying = null, memory = null, refiner = null, Picker = null, genres = null, now = () => performance.now(), wall = Date.now, log = () => {} }) {
    super();
    Object.assign(this, { Analyser, Show, leds, store, audio, device, nowPlaying, memory, refiner, Picker, genres, now, wall, log });
    this.analyser = null;
    this.timeBase = 0;
    this.music = this.#musicView();
    this.show = null;
    this.rate = 48000;
    this.count = store.data.count;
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
  }

  start() {
    this.show = new this.Show({ count: this.count, settings: { ...this.store.data.show } });
    this.system = new AutoSystem({ picker: this.Picker && new this.Picker(), genres: this.genres, memory: this.memory, ids: this.systems.map(({ id }) => id) });
    this.#newAnalyser(this.rate);
    this.fedUntil = this.now();
    if (this.audio) {
      this.#listen(this.audio, 'format', (info) => this.#guard('audio', () => this.#onFormat(info)));
      this.#listen(this.audio, 'samples', (samples) => this.#onSamples(samples));
      this.#listen(this.audio, 'error', (err) => {
        this.audioInfo = { ok: false, device: this.audioInfo.device, message: String(err?.message ?? err) };
      });
      this.#guard('audio', () => this.audio.start());
    }
    if (this.nowPlaying) {
      this.#listen(this.nowPlaying, 'change', (song) => this.#guard('songs', () => this.refiner?.track(song)));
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
    if (pad === 'drop') this.#recordDrop(true);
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

  notDrop() {
    const last = this.lastDrop;
    this.lastDrop = null;
    if (last && this.wall() - last.at < NOT_DROP_WINDOW_MS) {
      this.#guard('songs', () => this.memory?.removeDropNear(last.key, last.position));
    }
  }

  setSim(typeId) {
    this.simOverride = typeId;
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
    return (this.show.systems ?? []).filter((system) => system.ready !== false).map(({ id, name, description, patterns }) => ({ id, name, description, patterns }));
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
    return {
      type: 'state',
      bpm: a.tempo.bpm,
      confidence: a.tempo.confidence,
      locked: a.tempo.locked,
      beat: a.tempo.beatAt(a.time),
      moment: a.moment,
      build: a.build,
      levels: { ...a.levels },
      effect: this.lastFrame?.effect ?? '',
      strobing: Boolean(this.lastFrame?.strobing),
      song: song && { ...song, drops: known?.drops ?? [], known: Boolean(known), mapped: Boolean(known?.map) },
      refining: Boolean(this.refiner?.refining),
      wled: { connected: false, count: target.count, typeId: target.typeId, ...this.device?.status, output: this.store.data.output },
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
      power: { limit: this.store.data.powerLimit, device: target.connected ? target.status.maxMilliamps ?? 0 : DEFAULT_POWER.maxMilliamps },
      audio: { ...this.audioInfo },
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
      this.#guard('system', () => this.system.hear(event));
      this.#guard('show', () => this.show.event({ ...event, time: event.time + this.timeBase }));
      if (event.type === 'drop') {
        this.#recordDrop(false);
        this.dropPlayed = true;
      }
      if (event.type === 'drop' || event.type === 'hit') this.emit('event', event);
    }
  }

  #position() {
    const song = this.nowPlaying?.current;
    if (!song) return null;
    const position = this.nowPlaying.positionAt(this.wall());
    return position == null ? null : { key: song.key, position };
  }

  #recordDrop(manual) {
    this.#guard('songs', () => {
      const at = this.#position();
      if (!at || !this.memory) return;
      this.memory.recordDrop(at.key, at.position, { manual });
      this.lastDrop = { ...at, at: this.wall() };
    });
  }

  #target() {
    const { data } = this.store;
    const status = this.device?.status;
    let { count, typeId } = data;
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

  #applySongHints() {
    const at = this.#position();
    const next = at && this.memory ? this.memory.nextDrop(at.key, at.position) : null;
    const biggest = next ? this.#isBiggestDrop(at.key, at.position + next.in) : undefined;
    const coming = next && this.nowPlaying.current.playing !== false;
    this.show.dropDueIn(coming ? Math.max(0, next.in) : null, { biggest });
    this.analyser.expectDrop = Boolean(next) && next.in <= EXPECT_DROP_WITHIN_S;
    this.analyser.tempo.expectedBpm = (at && this.memory?.get(at.key)?.map?.bpm) || null;
    if (!next || next.in > EXPECT_DROP_WITHIN_S) this.dropPlayed = false;
    else if (next.in <= 0 && !this.dropPlayed && this.nowPlaying.current.playing) this.#playRememberedDrop(at, next, biggest);
  }

  // Known only after a song has been studied in full; undefined before that.
  #isBiggestDrop(key, position) {
    const map = this.memory.get(key)?.map;
    if (!map?.drops?.length || !(map.coverage >= TRUSTED_COVERAGE)) return undefined;
    const biggest = map.drops.reduce((a, b) => (b.strength > a.strength ? b : a));
    return Math.abs(biggest.at - position) <= KNOWN_DROP_WITHIN_S;
  }

  // A remembered drop plays on time even when the live listener misses it.
  #playRememberedDrop(at, next, biggest) {
    this.dropPlayed = true;
    this.lastDrop = { key: at.key, position: at.position + next.in, at: this.wall() };
    const event = { type: 'drop', time: this.analyser.time, strength: REMEMBERED_STRENGTH, remembered: true, biggest };
    this.show.event(event);
    this.emit('event', event);
  }

  #applySystem() {
    const a = this.analyser;
    const at = this.#position();
    const next = at && this.memory ? this.memory.nextDrop(at.key, at.position) : null;
    const time = this.music.time;
    const id = this.system.update(this.nowPlaying?.current ?? null, {
      time, beat: a.tempo.beatAt(a.time), period: a.tempo.period, moment: a.moment, build: a.build, bpm: a.tempo.bpm, locked: a.tempo.locked,
      levels: a.levels, dropIn: next?.in ?? null, strobing: Boolean(this.lastFrame?.strobing),
    });
    if (id === this.shownSystem || !this.systems.length) return;
    this.shownSystem = id;
    this.show.update({ system: id });
    this.emit('system', this.system.state());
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
    }
    this.#guard('songs', () => this.#applySongHints());
    this.#guard('songs', () => this.#noteTempo());
    this.#guard('system', () => this.#applySystem());
    const frame = this.show.render(this.music.time, this.music);
    this.lastFrame = frame;
    this.#guard('leds', () => this.#output(frame, target));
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

  #output(fullFrame, target) {
    const { LED_TYPES, encode, Simulator } = this.leds;
    const simType = this.simOverride ?? target.typeId;
    const power = target.connected ? { ...DEFAULT_POWER, ...pickPower(target.status) } : { ...DEFAULT_POWER };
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

function pickPower(status) {
  const out = {};
  for (const key of Object.keys(DEFAULT_POWER)) if (Number.isFinite(status?.[key])) out[key] = status[key];
  return out;
}
