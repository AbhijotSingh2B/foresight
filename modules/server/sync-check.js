// Sync check: ignores the music and flashes the whole strip white on a steady 120 BPM grid, so the owner can
// move the light timing until the flashes land on the clicks the page plays on the same grid.
import { FLASH_LIMITS, FlashLimiter } from '../show/limiter.js';

export const SYNC_CHECK = { periodMs: 500, flashMs: 60, durationMs: 20_000, leadMs: 600 };

export class SyncCheck {
  constructor() {
    this.start = NaN; // server clock (Date.now style) of the first beat; NaN when off
    this.id = 0;
    this.limiter = new FlashLimiter();
  }

  get on() {
    return Number.isFinite(this.start);
  }

  begin(wallMs) {
    this.start = wallMs + SYNC_CHECK.leadMs;
    this.id++;
    this.limiter = new FlashLimiter();
  }

  end() {
    this.start = NaN;
  }

  info() {
    return { on: this.on, id: this.id, start: this.on ? this.start : 0, periodMs: SYNC_CHECK.periodMs, flashMs: SYNC_CHECK.flashMs, durationMs: SYNC_CHECK.durationMs };
  }

  /** True while the flash is lit at `wallMs`; `offsetMs` positive moves the flashes later. */
  lit(wallMs, offsetMs = 0) {
    const t = wallMs - this.start - offsetMs;
    return t >= 0 && t < SYNC_CHECK.durationMs && t % SYNC_CHECK.periodMs < SYNC_CHECK.flashMs;
  }

  /** True once the 20 seconds are over (the grid itself, not shifted by the offset). */
  finished(wallMs) {
    return this.on && wallMs - this.start >= SYNC_CHECK.durationMs;
  }

  /** A frame for the strip, through the flash limiter. `seconds` is any steadily rising clock. */
  frame(count, wallMs, offsetMs, seconds) {
    const rgb = new Float32Array(count * 3).fill(this.lit(wallMs, offsetMs) ? 1 : 0);
    this.limiter.limit(rgb, rgb.length, seconds, FLASH_LIMITS.off, { zones: true });
    return { rgb, strobe: 0, effect: 'Sync check', strobing: false };
  }
}
