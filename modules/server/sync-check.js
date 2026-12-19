// Sync check: ignores the music and flashes the whole strip white on a steady 120 BPM grid, so the owner can
// move the light timing until the flashes land on the clicks the page plays on the same grid.

export const SYNC_CHECK = { periodMs: 500, flashMs: 60, durationMs: 20_000, leadMs: 600 };

export class SyncCheck {
  /** The show module's flash limiter and its limits, handed in: no flash goes out without them. */
  constructor({ FlashLimiter, FLASH_LIMITS }) {
    this.FlashLimiter = FlashLimiter;
    this.maxFlashes = FLASH_LIMITS.off;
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
    this.limiter = new this.FlashLimiter();
  }

  end() {
    this.start = NaN;
  }

  info() {
    return { on: this.on, id: this.id, start: this.on ? this.start : 0, periodMs: SYNC_CHECK.periodMs, flashMs: SYNC_CHECK.flashMs, durationMs: SYNC_CHECK.durationMs };
  }

  /** True while the flash is lit at `wallMs`; `offsetMs` (the delay plus the light timing) moves the flashes later. */
  lit(wallMs, offsetMs = 0) {
    const t = wallMs - this.start - offsetMs;
    return t >= 0 && t < SYNC_CHECK.durationMs && t % SYNC_CHECK.periodMs < SYNC_CHECK.flashMs;
  }

  /** True once the last flash, moved by `offsetMs`, is over. */
  finished(wallMs, offsetMs = 0) {
    return this.on && wallMs - this.start >= SYNC_CHECK.durationMs + Math.max(0, offsetMs);
  }

  /** A frame for the strip, through the flash limiter. `seconds` is any steadily rising clock. */
  frame(count, wallMs, offsetMs, seconds) {
    const rgb = new Float32Array(count * 3).fill(this.lit(wallMs, offsetMs) ? 1 : 0);
    this.limiter.limit(rgb, rgb.length, seconds, this.maxFlashes, { zones: true });
    return { rgb, strobe: 0, effect: 'Sync check', strobing: false };
  }
}
