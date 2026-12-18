import { LED_TYPES } from './types.js';

const HEADER_BYTES = 10;
const FLAG_PUSH = 0x01;
const FLAG_QUERY = 0x02;
const FLAG_REPLY = 0x04;
const FLAG_STORAGE = 0x08;
const FLAG_TIMECODE = 0x10;
const IGNORED_DESTINATIONS = new Set([246, 250, 251]);

// WLED's MA_FOR_ESP on ESP32: kept off the LED budget, and added back in leds.pwr.
const MILLIAMPS_FOR_ESP = 120;
const RESET_MICROS = 300;
const FPS_WINDOW_MS = 1000;

const AUTO_WHITE = { manual: 0, brighter: 1, accurate: 2, dual: 3, max: 4 };

// WLED 16.0.1's color_fade(..., video = true), in place on [r, g, b, w]. A faint channel may reach
// zero, but one that carries the hue (above about a quarter of the peak) stays lit.
export function fade(pixel, amount) {
  if (amount === 255) return pixel;
  if (amount === 0) return pixel.fill(0);
  const hueFloor = (Math.max(pixel[0], pixel[1], pixel[2]) >> 2) + 1;
  for (let c = 0; c < 4; c++) {
    const keepLit = c === 3 ? pixel[c] > 0 : pixel[c] > hueFloor;
    pixel[c] = ((pixel[c] * amount + 127) >> 8) | (keepLit ? 1 : 0);
  }
  return pixel;
}

function autoWhite(pixel, mode) {
  if (mode === AUTO_WHITE.manual) return;
  if (mode === AUTO_WHITE.dual && pixel[3] > 0) return;
  if (mode === AUTO_WHITE.max) {
    pixel[3] = Math.max(pixel[0], pixel[1], pixel[2]);
    return;
  }
  const white = Math.min(pixel[0], pixel[1], pixel[2]);
  pixel[3] = white;
  if (mode === AUTO_WHITE.accurate) {
    pixel[0] -= white;
    pixel[1] -= white;
    pixel[2] -= white;
  }
}

export class Simulator {
  #pixels;
  #frameTimes = [];
  #pushSeen = false;
  #result;

  constructor(config) {
    this.config = { brightness: 255, maxMilliamps: 0, milliampsPerLed: 55, now: () => performance.now(), autoWhite: 'dual', ...config };
    this.#pixels = new Uint8Array(this.config.count * 4);
    this.#result = this.render();
  }

  // Changing count clears the pixels, as WLED does when its LED setup changes.
  configure(changes) {
    const countChanged = changes.count !== undefined && changes.count !== this.config.count;
    Object.assign(this.config, changes);
    if (countChanged) this.#pixels = new Uint8Array(this.config.count * 4);
    this.#result = this.render();
    return this.#result;
  }

  receive(packets) {
    let render = false;
    for (const packet of packets) render = this.#handlePacket(packet) || render;
    if (render) {
      this.#frameTimes.push(this.config.now());
      this.#result = this.render();
    } else {
      this.#result = { ...this.#result, fps: this.#fps() };
    }
    return this.#result;
  }

  // Mirrors handleDDPPacket; returns true when the packet should draw a frame.
  #handlePacket(packet) {
    const flags = packet[0];
    if (packet.length < HEADER_BYTES) return false;
    if (IGNORED_DESTINATIONS.has(packet[3])) return false;
    if (flags & (FLAG_QUERY | FLAG_REPLY)) return false;
    const push = (flags & FLAG_PUSH) !== 0;
    if (!push && (flags & FLAG_STORAGE)) return false;

    const channels = (packet[2] & 0x38) >> 3 === 3 ? 4 : 3;
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    const start = Math.floor(view.getUint32(4) / channels);
    const dataLength = view.getUint16(8);
    const dataStart = HEADER_BYTES + (flags & FLAG_TIMECODE ? 4 : 0);
    if (packet.length < dataStart + dataLength) return false;

    const ledCount = Math.floor(dataLength / channels);
    for (let i = 0; i < ledCount && start + i < this.config.count; i++) {
      const from = dataStart + i * channels;
      const to = (start + i) * 4;
      this.#pixels[to] = packet[from];
      this.#pixels[to + 1] = packet[from + 1];
      this.#pixels[to + 2] = packet[from + 2];
      this.#pixels[to + 3] = channels === 4 ? packet[from + 3] : 0;
    }
    this.#pushSeen ||= push;
    return !this.#pushSeen || push;
  }

  // Applies device brightness, estimates current, then dims everything to fit the limit.
  render() {
    const { count, brightness, maxMilliamps, milliampsPerLed } = this.config;
    const type = LED_TYPES[this.config.typeId];
    const hasWhite = type.channels === 4;
    const mode = AUTO_WHITE[this.config.autoWhite];
    const scaled = new Uint8Array(count * 4);
    const pixel = [0, 0, 0, 0];
    let colorSum = 0;
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 4; c++) pixel[c] = this.#pixels[i * 4 + c];
      if (hasWhite) autoWhite(pixel, mode);
      else pixel[3] = 0;
      const [r, g, b, w] = fade(pixel, brightness);
      scaled.set(pixel, i * 4);
      colorSum += milliampsPerLed === 255 ? Math.max(r, g, b) : r + g + b + w;
    }

    let perLed = milliampsPerLed;
    if (milliampsPerLed === 255) {
      colorSum *= 3;
      perLed = 12;
    }
    const unitsPerChannel = hasWhite ? 4 * 255 : 3 * 255;
    let milliamps = milliampsPerLed === 0 ? 0 : Math.floor((colorSum * perLed) / unitsPerChannel) + count;

    let limitBrightness = 255;
    if (maxMilliamps > 0 && milliampsPerLed > 0) {
      const budget = maxMilliamps > MILLIAMPS_FOR_ESP ? maxMilliamps - MILLIAMPS_FOR_ESP : 1;
      if (budget > count) {
        if (milliamps > budget) {
          limitBrightness = Math.floor((budget * 255) / milliamps) + 1;
          milliamps = budget;
        }
      } else {
        limitBrightness = 1;
        milliamps = count;
      }
    }

    const rgb = new Uint8Array(count * 3);
    const white = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const lit = fade(scaled.subarray(i * 4, i * 4 + 4), limitBrightness);
      rgb.set(lit.subarray(0, 3), i * 3);
      white[i] = lit[3];
    }
    const reported = milliampsPerLed === 0 ? 0 : milliamps + MILLIAMPS_FOR_ESP;
    return { rgb, white, milliamps: reported, limited: 1 - limitBrightness / 255, fps: this.#fps() };
  }

  #fps() {
    const now = this.config.now();
    const times = this.#frameTimes;
    while (times.length && now - times[0] > FPS_WINDOW_MS) times.shift();
    if (times.length < 2) return 0;
    const measured = ((times.length - 1) * 1000) / (times[times.length - 1] - times[0]);
    const type = LED_TYPES[this.config.typeId];
    const wireLimit = 1e6 / (this.config.count * type.microsPerLed + RESET_MICROS);
    return Math.min(measured, wireLimit);
  }
}
