import { EventEmitter } from 'node:events';

/**
 * Chooses which player is "now playing": AirPlay while it plays; the Windows session
 * when AirPlay is stopped, or paused while a PC player plays. Same interface as NowPlaying.
 */
export class NowSource extends EventEmitter {
  #pc;
  #air;
  #last;

  constructor({ pc, air }) {
    super();
    this.#pc = pc;
    this.#air = air;
    this.#last = this.active;
    for (const source of [pc, air]) {
      source.on('change', () => this.#onChange(source));
      source.on('seek', (seek) => {
        if (source === this.active) this.emit('seek', seek);
      });
    }
  }

  get active() {
    const air = this.#air.current;
    if (air && (air.playing || !this.#pc.current?.playing)) return this.#air;
    return this.#pc;
  }

  get current() {
    return this.active.current;
  }

  start() {
    this.#pc.start();
    this.#air.start();
  }

  stop() {
    this.#pc.stop();
    this.#air.stop();
  }

  positionAt(nowMs) {
    return this.active.positionAt(nowMs);
  }

  control(action, seconds) {
    return this.active.control(action, seconds);
  }

  /** { type, bytes } for the current cover image of either source. */
  artFor(hash) {
    return this.#air.artFor(hash) ?? this.#pc.artFor(hash);
  }

  #onChange(source) {
    const now = this.active;
    const moved = now !== this.#last;
    this.#last = now;
    if (source === now || moved) this.emit('change', now.current);
  }
}
