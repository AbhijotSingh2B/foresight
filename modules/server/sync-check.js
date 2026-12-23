// Sync check: ignores the music and flashes the whole strip white on a steady 120 BPM grid, so the owner can
// move the light timing until the flashes land on the clicks the page plays on the same grid.

export const SYNC_CHECK = { periodMs: 500, flashMs: 60, durationMs: 20_000, leadMs: 600 };
// The limiter counts flashes over about a second, so this long after the check its flashes still count.
const TAIL_S = 1.1;

export class SyncCheck {
  /** The show module's flash limiter and its limits, handed in: no flash goes out without them. */
  constructor({ FlashLimiter, FLASH_LIMITS }) {
    this.maxFlashes = FLASH_LIMITS.off;
    this.start = NaN; // server clock (Date.now style) of the first beat; NaN when off
    this.id = 0;
    // Sees every frame that goes out, the show's too, so the two never count their flashes apart.
    this.limiter = new FlashLimiter();
    this.tailUntil = -Infinity;
  }

  get on() {
    return Number.isFinite(this.start);
  }

  begin(wallMs) {
    this.start = wallMs + SYNC_CHECK.leadMs;
    this.id++;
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

  /** The check's own frame; `limit` must still be run on it before it is sent. */
  frame(count, wallMs, offsetMs) {
    const rgb = new Float32Array(count * 3).fill(this.lit(wallMs, offsetMs) ? 1 : 0);
    return { rgb, strobe: 0, effect: 'Sync check', strobing: false };
  }

  /**
   * Every frame passes here on its way out, `seconds` being any steadily rising clock. During the check and just
   * after it the frame is held to the limit; otherwise it is only counted and returned as it is.
   */
  limit(frame, seconds, showMax) {
    if (this.on) this.tailUntil = seconds + TAIL_S;
    const holding = seconds <= this.tailUntil;
    const max = this.on ? this.maxFlashes : holding ? showMax : Infinity;
    const rgb = Float32Array.from(frame.rgb);
    const scale = this.limiter.limit(rgb, rgb.length, seconds, max, { zones: true });
    return holding ? { ...frame, rgb, strobe: frame.strobe * scale } : frame;
  }
}
