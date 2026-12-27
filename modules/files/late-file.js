// A file that is saved now and then without holding up the show: the 40 fps loop shares this thread, and one save
// inside OneDrive can take over 100 ms. Each save goes to a second file that then takes the first one's place, so
// the file is always whole.
import fs from 'node:fs';
import path from 'node:path';

export const SAVE_EVERY_MS = 30_000; // a crash loses at most this much
export const SAVE_SOON_MS = 2000;

export class LateFile {
  #file;
  #text;
  #timer = null;
  #due = Infinity;
  #dirty = false;
  #writing = null; // the save under way; flush() makes it give up

  /** text(): what the file should hold, asked for at each save. */
  constructor(file, text) {
    this.#file = file;
    this.#text = text;
  }

  /** Something changed: save within `ms`. An earlier save already planned is kept. */
  changed(ms = SAVE_EVERY_MS) {
    this.#dirty = true;
    const due = performance.now() + ms;
    if (this.#timer && this.#due <= due) return;
    clearTimeout(this.#timer);
    this.#due = due;
    this.#timer = setTimeout(() => this.#save(), ms);
  }

  /** Saves what is not saved yet, now, and only returns when it is done: for when the show stops. */
  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.#dirty && !this.#writing) return;
    this.#writing = null;
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    fs.rmSync(this.#temp, { force: true }); // so a save under way cannot put older text back afterwards
    const temp = `${this.#file}.last.tmp`;
    fs.writeFileSync(temp, this.#text());
    replaceNow(temp, this.#file);
    this.#dirty = false;
  }

  get #temp() {
    return `${this.#file}.tmp`;
  }

  async #save() {
    this.#timer = null;
    if (this.#writing) return this.changed(SAVE_SOON_MS);
    const mine = (this.#writing = {});
    this.#dirty = false;
    try {
      const text = this.#text();
      await fs.promises.mkdir(path.dirname(this.#file), { recursive: true });
      await fs.promises.writeFile(this.#temp, text);
      if (this.#writing === mine) await fs.promises.rename(this.#temp, this.#file);
    } catch {
      if (this.#writing === mine) this.changed(SAVE_SOON_MS); // a full disk, or something reading the file (OneDrive, a virus scan)
    } finally {
      if (this.#writing === mine) this.#writing = null;
    }
  }
}

// Windows refuses to replace a file while something reads it, usually for a few ms.
function replaceNow(from, to) {
  for (let tries = 5; ; tries--) {
    try {
      return fs.renameSync(from, to);
    } catch (error) {
      if (tries <= 1) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
    }
  }
}
