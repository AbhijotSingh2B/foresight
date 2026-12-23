import { EventEmitter } from 'node:events';
import { FLASH_LIMITS, FlashLimiter } from '../../show/index.js';
import { ShowLoop } from '../show-loop.js';
import { parseMessage } from '../messages.js';

export class FakeAnalyser {
  static instances = [];
  static queuedEvents = [];

  constructor(rate) {
    this.rate = rate;
    this.time = 0;
    this.sensitivity = 0.5;
    this.expectDrop = false;
    this.levels = { bass: 0, low: 0, mid: 0, high: 0, air: 0 };
    this.moment = 'calm';
    this.build = 0;
    this.manual = [];
    this.tempo = {
      bpm: 120,
      period: 0.5,
      confidence: 0.9,
      locked: true,
      beatAt: (t) => t * 2,
      setManual: (bpm, time) => this.manual.push({ bpm, time }),
    };
    FakeAnalyser.instances.push(this);
  }

  push(samples) {
    this.time += samples.length / this.rate;
    return FakeAnalyser.queuedEvents.splice(0);
  }
}

export class FakeShow {
  static instances = [];

  constructor({ count, settings }) {
    this.count = count;
    this.settings = settings;
    this.calls = [];
    this.themes = [{ id: 'neon', name: 'Neon', colors: ['#ff00ff'] }];
    this.looks = [];
    this.renders = 0;
    this.rendered = [];
    FakeShow.instances.push(this);
  }

  update(s) { this.calls.push(['update', s]); }
  resize(n) { this.count = n; this.calls.push(['resize', n]); }
  event(e) { this.calls.push(['event', e]); }
  pad(...args) { this.calls.push(['pad', ...args]); }
  dropDueIn(s) { this.calls.push(['dropDueIn', s]); }
  render(time, music) {
    this.renders++;
    this.rendered.push({ time, beat: music.tempo.beatAt(time), bpm: music.tempo.bpm });
    return { rgb: new Float32Array(this.count * 3), strobe: 0, effect: 'test', strobing: false };
  }
  padCalls() { return this.calls.filter((c) => c[0] === 'pad').map((c) => c.slice(1)); }
}

export function makeLeds() {
  const leds = {
    LED_TYPES: { ws2812b: { id: 'ws2812b', channels: 3 }, sk6812rgbw: { id: 'sk6812rgbw', channels: 4 } },
    encoded: [],
    simulators: [],
    encode(frame, typeId) {
      leds.encoded.push(typeId);
      return new Uint8Array((frame.rgb.length / 3) * leds.LED_TYPES[typeId].channels);
    },
    DdpEncoder: class {
      packets(bytes, channels) { return [{ bytes, channels }]; }
    },
    Simulator: class {
      constructor(config) {
        this.config = config;
        this.received = [];
        leds.simulators.push(this);
      }
      receive(packets) {
        this.received.push(packets);
        const white = this.config.typeId === 'sk6812rgbw' ? new Uint8Array(this.config.count).fill(200) : new Uint8Array(0);
        return { rgb: new Uint8Array(this.config.count * 3).fill(10), white, milliamps: 12, limited: 0, fps: 40 };
      }
    },
  };
  return leds;
}

export class FakeDevice extends EventEmitter {
  constructor(status = { connected: false }) {
    super();
    this.status = status;
    this.sent = [];
  }
  send(packets) { this.sent.push(packets); }
  watchPixels() {}
  stopWatching() {}
  connect() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
}

export class FakeNowPlaying extends EventEmitter {
  constructor() {
    super();
    this.current = null;
    this.position = 10;
  }
  positionAt() { return this.position; }
  control(action, seconds) { (this.commands ??= []).push({ action, seconds }); return action; }
}

export class FakeMemory {
  constructor() {
    this.drops = [];
    this.removed = [];
    this.tempos = [];
    this.maps = [];
    this.next = null;
    this.entries = {};
  }
  recordDrop(key, position, opts) { this.drops.push({ key, position, ...opts }); }
  removeDropNear(key, position) { this.removed.push({ key, position }); }
  recordTempo(key, bpm) { this.tempos.push({ key, bpm }); }
  saveMap(key, map) { this.maps.push({ key, map }); }
  nextDrop() { return this.next; }
  get(key) { return this.entries[key] ?? null; }
}

export function makeStore(overrides = {}) {
  return {
    data: {
      port: 4100,
      device: { host: '', mac: '' },
      show: { theme: 'neon', brightness: 0.8, strobeMode: 'soft' },
      sensitivity: 0.5,
      count: 30,
      typeId: 'ws2812b',
      output: false,
      teachSongs: true,
      ...overrides,
    },
    save() {},
    flush() {},
  };
}

/** A loop on a fake clock; time.t is milliseconds. */
export function makeLoop(options = {}) {
  FakeAnalyser.instances.length = 0;
  FakeAnalyser.queuedEvents.length = 0;
  FakeShow.instances.length = 0;
  const time = { t: 1000, wall: 1_000_000 };
  const leds = makeLeds();
  const audio = new EventEmitter();
  audio.start = () => {};
  audio.stop = () => {};
  const loop = new ShowLoop({
    Analyser: FakeAnalyser,
    Show: FakeShow,
    FlashLimiter,
    FLASH_LIMITS,
    leds,
    store: makeStore(),
    audio,
    now: () => time.t,
    wall: () => time.wall,
    log: () => {},
    ...options,
  });
  loop.start();
  const chunk = new Float32Array(480);
  const feed = (ms = 10) => {
    time.t += ms;
    time.wall += ms;
    audio.emit('samples', chunk);
  };
  return { loop, time, leds, audio, feed, show: () => FakeShow.instances.at(-1), analyser: () => FakeAnalyser.instances.at(-1) };
}

/** A page message as it arrives on the socket, read by the real parser. */
export const parse = (m) => parseMessage(Buffer.from(JSON.stringify(m)), {});
