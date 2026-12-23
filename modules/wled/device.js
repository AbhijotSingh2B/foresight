import { EventEmitter } from 'node:events';
import dgram from 'node:dgram';
import { typeFromWled } from '../leds/index.js';
import { segmentsFromWled } from './segments.js';
import { getJson, looksLikeWled, normaliseMac, scanAll, scanSubnet, subnetOf } from './scan.js';

const DDP_PORT = 4048;
const MAX_UDP_BACKLOG = 8;
const LIVE_VIEW_MAGIC = 0x4c;
const LIVE_VIEW_VERSION = 1;
const CONFIG_REFRESH_MS = 30000;
const RECONNECT_FIRST_MS = 1000;
const RECONNECT_MAX_MS = 5000;

const BLANK_STATUS = {
  connected: false, host: null, name: null, version: null, count: 0, typeId: 'ws2812b', brightness: 255,
  maxMilliamps: 0, milliampsPerLed: 55, live: false, override: false, fps: 0, signal: 0, milliamps: 0, mac: null,
};

export class WledDevice extends EventEmitter {
  #options;
  #host;
  #mac;
  #status;
  #closed = false;
  #abort = new AbortController();
  #pollTimer = null;
  #failures = 0;
  #configAt = 0;
  #nextScanAt = 0;
  #scanDelayMs;
  #scanning = null; // the generation a scan is running for
  #generation = 0; // goes up with each retarget; answers for an older one are dropped
  #udp = null;
  #udpReady = false;
  #watcher = null;
  #socket = null;
  #socketTimer = null;
  #socketDelayMs = RECONNECT_FIRST_MS;

  constructor({
    host, mac = null, pollMs = 2000, timeoutMs = 1500, scanTimeoutMs = 600, scanConcurrency = 24,
    scanFirstDelayMs = 3000, scanMaxDelayMs = 60000, offlineAfterFailures = 2, httpPort = 80, ddpPort = DDP_PORT,
  }) {
    super();
    this.#options = { pollMs, timeoutMs, scanTimeoutMs, scanConcurrency, scanFirstDelayMs, scanMaxDelayMs, offlineAfterFailures, httpPort, ddpPort };
    this.#host = host;
    this.#mac = mac;
    this.#scanDelayMs = scanFirstDelayMs;
    this.#status = { ...BLANK_STATUS, host, mac };
  }

  get status() {
    return this.#status;
  }

  async connect() {
    if (!this.#pollTimer && !this.#closed) {
      await this.#poll(true);
      if (!this.#status.connected) this.emit('status', this.#status);
    }
    return this.#status;
  }

  async #poll(scanNow = false) {
    clearTimeout(this.#pollTimer);
    this.#pollTimer = null;
    const generation = this.#generation;
    try {
      await this.#readDevice(generation);
      if (generation !== this.#generation) return;
      this.#failures = 0;
      this.#scanDelayMs = this.#options.scanFirstDelayMs;
      this.#nextScanAt = 0;
    } catch {
      if (this.#closed || generation !== this.#generation) return;
      this.#failures += 1;
      if (this.#failures >= this.#options.offlineAfterFailures && this.#status.connected) {
        this.#setStatus({ connected: false, live: false, fps: 0, milliamps: 0 });
      }
      const offline = this.#failures >= this.#options.offlineAfterFailures;
      if (!this.#status.connected && (scanNow || (offline && Date.now() >= this.#nextScanAt))) {
        await this.#findDevice(generation);
      }
    }
    if (this.#closed || generation !== this.#generation) return;
    clearTimeout(this.#pollTimer); // two polls can overlap (releaseOverride); keep one chain
    this.#pollTimer = setTimeout(() => this.#poll(), this.#options.pollMs);
  }

  /** Every WLED device on the local network (GET /json/info only); for the setup wizard. */
  async scan() {
    const subnet = subnetOf(this.#host);
    if (!subnet || this.#closed) return [];
    const { httpPort, scanTimeoutMs, scanConcurrency } = this.#options;
    return scanAll({ subnet, port: httpPort, timeoutMs: scanTimeoutMs, concurrency: scanConcurrency, signal: this.#abort.signal });
  }

  /** Follows another WLED device from now on (the owner chose it in setup). Resolves to the new status. */
  async retarget(host) {
    if (this.#closed || typeof host !== 'string') return this.#status;
    this.#generation += 1;
    this.#host = host;
    this.#mac = null;
    this.#failures = 0;
    this.#nextScanAt = 0;
    this.#scanDelayMs = this.#options.scanFirstDelayMs;
    this.#setStatus({ ...BLANK_STATUS, host, mac: null });
    clearTimeout(this.#pollTimer);
    this.#pollTimer = null;
    await this.#poll(true);
    this.#restartWatching();
    return this.#status;
  }

  async #readDevice(generation) {
    const base = `http://${this.#host}:${this.#options.httpPort}`;
    const { timeoutMs } = this.#options;
    const signal = this.#abort.signal;
    const [info, state] = await Promise.all([getJson(`${base}/json/info`, timeoutMs, signal), getJson(`${base}/json/state`, timeoutMs, signal)]);
    if (generation !== this.#generation) return;
    if (!looksLikeWled(info)) throw new Error('not a WLED device');
    if (this.#mac && normaliseMac(info.mac) !== normaliseMac(this.#mac)) throw new Error('another WLED device answered');
    this.#mac ??= info.mac;
    let config = {};
    if (this.#status.connected && Date.now() - this.#configAt < CONFIG_REFRESH_MS && info.leds.count === this.#status.count) {
      config = this.#cachedConfig();
    } else {
      const cfg = await getJson(`${base}/json/cfg`, timeoutMs, signal);
      if (generation !== this.#generation) return;
      config = this.#parseConfig(cfg);
      this.#configAt = Date.now();
    }
    this.#setStatus({
      connected: true, host: this.#host, mac: info.mac, name: info.name, version: info.ver, count: info.leds.count,
      brightness: state.on ? state.bri : 0, live: Boolean(info.live), override: Number(state.lor) > 0, fps: info.leds.fps ?? 0, signal: info.wifi?.signal ?? 0,
      milliamps: info.leds.pwr ?? 0, ...config,
    });
  }

  /** WLED's own segments and LED outputs as ours (GET /json/state and /json/cfg only). Throws when the device does not answer. */
  async readSegments() {
    if (!this.#status.connected) throw new Error('The ESP32 is not connected');
    const base = `http://${this.#host}:${this.#options.httpPort}`;
    const { timeoutMs } = this.#options;
    const signal = this.#abort.signal;
    const [state, cfg] = await Promise.all([getJson(`${base}/json/state`, timeoutMs, signal), getJson(`${base}/json/cfg`, timeoutMs, signal)]);
    return segmentsFromWled(state, cfg, this.#status.count);
  }

  /** Ends WLED's live override (`lor`), so the ESP32 listens to the show's DDP again. Only the runtime flag changes. */
  async releaseOverride() {
    if (!this.#status.connected || this.#closed) return false;
    const url = `http://${this.#host}:${this.#options.httpPort}/json/state`;
    const response = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lor: 0 }),
      signal: AbortSignal.any([AbortSignal.timeout(this.#options.timeoutMs), this.#abort.signal]),
    }).catch(() => null);
    if (!response?.ok) return false;
    this.#poll();
    return true;
  }

  #cachedConfig() {
    const { typeId, maxMilliamps, milliampsPerLed } = this.#status;
    return { typeId, maxMilliamps, milliampsPerLed };
  }

  #parseConfig(config) {
    const led = config.hw.led;
    const bus = led.ins[0];
    return {
      typeId: typeFromWled(bus.type).id,
      maxMilliamps: led.maxpwr || bus.maxpwr || 0,
      milliampsPerLed: bus.ledma,
    };
  }

  async #findDevice(generation) {
    if (this.#scanning === generation || this.#closed) return;
    this.#scanning = generation;
    try {
      const subnet = subnetOf(this.#host);
      const { httpPort, scanTimeoutMs, scanConcurrency } = this.#options;
      const found = subnet && await scanSubnet({ subnet, port: httpPort, mac: this.#mac, timeoutMs: scanTimeoutMs, concurrency: scanConcurrency, signal: this.#abort.signal });
      if (generation !== this.#generation) return;
      this.#nextScanAt = Date.now() + this.#scanDelayMs;
      this.#scanDelayMs = Math.min(this.#scanDelayMs * 2, this.#options.scanMaxDelayMs);
      if (found && !this.#closed) {
        this.#host = found;
        await this.#readDevice(generation).then(() => { this.#failures = 0; }, () => {});
        if (generation === this.#generation) this.#restartWatching();
      }
    } finally {
      if (this.#scanning === generation) this.#scanning = null;
    }
  }

  #setStatus(changes) {
    this.#status = { ...this.#status, ...changes };
    this.emit('status', this.#status);
  }

  send(packets) {
    try {
      if (this.#closed || !this.#status.host) return;
      const udp = this.#udpSocket();
      if (!this.#udpReady || udp.getSendQueueCount() > MAX_UDP_BACKLOG) return;
      for (const packet of packets) udp.send(packet, this.#options.ddpPort, this.#host, () => {});
    } catch {
      this.#dropUdp();
    }
  }

  #udpSocket() {
    if (this.#udp) return this.#udp;
    const udp = dgram.createSocket('udp4');
    this.#udp = udp;
    this.#udpReady = false;
    udp.on('error', () => this.#dropUdp(udp));
    udp.bind(0, () => {
      if (this.#udp === udp) this.#udpReady = true;
    });
    return udp;
  }

  #dropUdp(udp = this.#udp) {
    if (udp === this.#udp) {
      this.#udp = null;
      this.#udpReady = false;
    }
    try {
      udp?.close();
    } catch {
      // already closed
    }
  }

  watchPixels(fn) {
    this.#watcher = fn;
    this.#socketDelayMs = RECONNECT_FIRST_MS;
    this.#openSocket();
  }

  stopWatching() {
    this.#watcher = null;
    clearTimeout(this.#socketTimer);
    this.#socketTimer = null;
    this.#closeSocket();
  }

  #restartWatching() {
    if (!this.#watcher) return;
    this.#closeSocket();
    this.#openSocket();
  }

  #openSocket() {
    if (this.#closed || !this.#watcher || this.#socket || !this.#host) return;
    const socket = new WebSocket(`ws://${this.#host}:${this.#options.httpPort}/ws`);
    socket.binaryType = 'arraybuffer';
    this.#socket = socket;
    socket.addEventListener('open', () => {
      this.#socketDelayMs = RECONNECT_FIRST_MS;
      socket.send(JSON.stringify({ lv: true }));
    });
    socket.addEventListener('message', (event) => {
      if (typeof event.data === 'string') return;
      const bytes = new Uint8Array(event.data);
      if (bytes[0] === LIVE_VIEW_MAGIC && bytes[1] === LIVE_VIEW_VERSION) this.#watcher?.(bytes.subarray(2));
    });
    const lost = () => {
      if (this.#socket !== socket) return;
      this.#socket = null;
      if (!this.#watcher || this.#closed) return;
      this.#socketTimer = setTimeout(() => this.#openSocket(), this.#socketDelayMs);
      this.#socketDelayMs = Math.min(this.#socketDelayMs * 2, RECONNECT_MAX_MS);
    };
    socket.addEventListener('close', lost);
    socket.addEventListener('error', lost);
  }

  #closeSocket() {
    const socket = this.#socket;
    this.#socket = null;
    if (!socket) return;
    try {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ lv: false }));
      socket.close();
    } catch {
      // closing a socket that is already gone is fine
    }
  }

  async close() {
    this.#closed = true;
    this.#abort.abort();
    clearTimeout(this.#pollTimer);
    this.#pollTimer = null;
    this.stopWatching();
    const udp = this.#udp;
    this.#udp = null;
    this.#udpReady = false;
    if (udp) await new Promise((resolve) => { try { udp.close(resolve); } catch { resolve(); } });
  }
}
