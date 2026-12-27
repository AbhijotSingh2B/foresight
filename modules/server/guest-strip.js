import { createSocket } from 'node:dgram';
import { EventEmitter } from 'node:events';
import { withWhite } from './loop/output.js';

const QUIET_AFTER_MS = 2000;
const SHARED_SETTINGS = ['count', 'typeId', 'brightness', 'maxMilliamps', 'milliampsPerLed'];

/**
 * A pretend WLED strip for another light program on this PC, such as LedFx. It listens for DDP and
 * draws it with the same simulator and power limits as our own show. Nothing here reaches the ESP32.
 */
export class GuestStrip extends EventEmitter {
  #socket = null;
  #simulator = null;
  #lastFrameAt = -Infinity;
  #result = null;

  constructor({ Simulator, settings, port = 4048, now = () => performance.now(), log = () => {} }) {
    super();
    Object.assign(this, { Simulator, settings, port, now, log });
  }

  /** Resolves once listening, or after logging why it cannot; the show runs either way. */
  start() {
    return new Promise((resolve) => {
      const socket = createSocket('udp4');
      this.#socket = socket;
      socket.on('error', (err) => {
        this.log(`LedFx view is unavailable: ${err.message}`);
        this.stop();
        resolve();
      });
      socket.on('message', (packet) => this.receive(packet));
      socket.bind(this.port, '127.0.0.1', () => {
        this.port = socket.address().port;
        resolve();
      });
    });
  }

  stop() {
    const socket = this.#socket;
    this.#socket = null;
    try {
      socket?.close();
    } catch {
      // Already closed.
    }
  }

  receive(packet) {
    const wanted = this.settings();
    if (!wanted) return;
    const changed = this.#simulator && SHARED_SETTINGS.some((key) => this.#simulator.config[key] !== wanted[key]);
    if (!this.#simulator || changed) {
      this.#simulator = new this.Simulator(Object.fromEntries(SHARED_SETTINGS.map((key) => [key, wanted[key]])));
      this.#result = null;
    }
    const result = this.#simulator.receive([packet]);
    // The simulator makes a new picture only when a packet completes a frame.
    if (result.rgb === this.#result?.rgb) return;
    const first = this.#result === null;
    this.#result = result;
    if (first && !(packet[0] & 1)) return;
    this.#lastFrameAt = this.now();
    this.emit('frame', withWhite(result));
  }

  info() {
    const active = this.now() - this.#lastFrameAt < QUIET_AFTER_MS;
    return { active, fps: active ? this.#result?.fps ?? 0 : 0, milliamps: active ? this.#result?.milliamps ?? 0 : 0 };
  }
}
