import { applyLayout, buildLayout, cleanSegments, validSegments } from '../layout/index.js';

/**
 * The strip's segments (saved in settings.json as `segments`) and the layout built from them for the LEDs the
 * ESP32 has. If the saved segments no longer fit (the strip got shorter), the plain strip is used and `fits` is false
 * until the owner changes them; the saved list is kept, so putting the strip back brings the layout back.
 */
export class Segments {
  constructor(store) {
    this.store = store;
    this.key = '';
    this.layout = buildLayout([], 0);
    this.read = { busy: false, at: 0, source: '', skipped: [], error: '' };
  }

  /**
   * Fills the list from the ESP32's own segments and outputs (`device.readSegments()`, GET only) and saves it.
   * The result, or why it failed, stays in `read` for the page. Nothing is written to the ESP32.
   */
  async readFrom(device, ledCount) {
    if (this.read.busy) return;
    this.read = { busy: true, at: 0, source: '', skipped: [], error: '' };
    try {
      if (!device?.readSegments) throw new Error('No ESP32 to read from');
      const { list, source, skipped } = await device.readSegments();
      if (!this.set(list, ledCount)) throw new Error('What the ESP32 reported does not fit the strip');
      this.read = { busy: false, at: Date.now(), source, skipped, error: '' };
    } catch (err) {
      this.read = { busy: false, at: Date.now(), source: '', skipped: [], error: err.message || 'Could not read the ESP32' };
    }
  }

  get list() {
    return Array.isArray(this.store.data.segments) ? this.store.data.segments : [];
  }

  /** The layout for `ledCount` LEDs, and whether it changed since the last call. */
  update(ledCount) {
    const key = `${ledCount}|${JSON.stringify(this.list)}`;
    if (key === this.key) return { layout: this.layout, changed: false };
    this.key = key;
    this.layout = buildLayout(this.list, ledCount);
    return { layout: this.layout, changed: true };
  }

  /** Saves a new list. False (and nothing changes) when it does not fit a strip of `ledCount` LEDs. */
  set(list, ledCount) {
    if (!validSegments(list, ledCount)) return false;
    this.store.data.segments = cleanSegments(list, ledCount);
    this.store.save();
    return true;
  }

  info(ledCount) {
    const { layout } = this.update(ledCount);
    return { list: this.list, ledCount, showCount: layout.showCount, fits: this.list.length === 0 || !layout.identity, read: this.read };
  }

  place(frame) {
    return applyLayout(frame, this.layout);
  }
}
