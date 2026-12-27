// Covers saved on this PC: one file each plus an index. Misses are remembered too. The oldest go when it is full.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { sniffImage } from '../songs/art.js';

const MAX_ENTRIES = 3000;
const MISS_MS = 7 * 24 * 3600_000;
const HASH = /^[0-9a-f]{16}$/;
const MISS_RULE = 2; // raise it when the lookup finds more, so earlier misses are asked again

export class CoverStore {
  #dir;
  #now;
  #max;
  #entries = new Map(); // insertion order is age

  constructor({ dir, now = Date.now, maxBytes }) {
    this.#dir = dir;
    this.#now = now;
    this.#max = maxBytes;
    try {
      for (const [id, entry] of JSON.parse(fs.readFileSync(this.#index, 'utf8'))) {
        if (entry.hash === undefined || HASH.test(entry.hash)) this.#entries.set(id, entry);
      }
    } catch {
      // no index yet, or a damaged one: start empty
    }
  }

  get #index() {
    return path.join(this.#dir, 'index.json');
  }

  #file(hash) {
    return path.join(this.#dir, `${hash}.img`);
  }

  /** { hash, link } for a saved cover, {} for a remembered miss, null when it should be asked. */
  get(id) {
    const entry = this.#entries.get(id);
    if (!entry || (!entry.hash && (entry.rule !== MISS_RULE || this.#now() - entry.at > MISS_MS))) return null;
    return entry;
  }

  /** { type, bytes } for a saved picture. */
  image(hash) {
    if (!HASH.test(hash) || ![...this.#entries.values()].some((e) => e.hash === hash)) return null;
    try {
      const bytes = fs.readFileSync(this.#file(hash));
      return { type: sniffImage(bytes), bytes };
    } catch {
      return null;
    }
  }

  /** Saves what was found (or, with null, that nothing was) and returns the entry. */
  put(id, found) {
    const entry = { at: this.#now() };
    fs.mkdirSync(this.#dir, { recursive: true });
    if (found) {
      Object.assign(entry, { hash: createHash('sha256').update(found.image).digest('hex').slice(0, 16), size: found.image.length, link: found.link });
      fs.writeFileSync(this.#file(entry.hash), found.image);
    } else entry.rule = MISS_RULE;
    this.#remove(id);
    this.#entries.set(id, entry);
    let bytes = [...this.#entries.values()].reduce((sum, e) => sum + (e.size ?? 0), 0);
    for (const [old, e] of this.#entries) {
      if (old === id || (bytes <= this.#max && this.#entries.size <= MAX_ENTRIES)) break;
      bytes -= e.size ?? 0;
      this.#remove(old);
    }
    this.#save();
    return entry;
  }

  forget(id) {
    this.#remove(id);
    this.#save();
  }

  #remove(id) {
    const hash = this.#entries.get(id)?.hash;
    this.#entries.delete(id);
    if (hash && ![...this.#entries.values()].some((e) => e.hash === hash)) fs.rmSync(this.#file(hash), { force: true });
  }

  #save() {
    try {
      fs.mkdirSync(this.#dir, { recursive: true });
      fs.writeFileSync(`${this.#index}.tmp`, JSON.stringify([...this.#entries]));
      fs.renameSync(`${this.#index}.tmp`, this.#index);
    } catch {
      // the next save tries again
    }
  }
}
