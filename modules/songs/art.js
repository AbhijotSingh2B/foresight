import { createHash } from 'node:crypto';

/** Biggest cover image kept; bigger ones are dropped. */
export const MAX_ART_BYTES = 1_000_000;
export const ART_PATH = /^\/art\/([0-9a-f]{16})$/;

/** 'image/jpeg' | 'image/png' by the first bytes, otherwise null. Never trusts a name or type from the player. */
export function sniffImage(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  return null;
}

/** Holds only the current cover image, in memory (never written to disk). */
export class ArtStore {
  #image = null;

  /** Keeps the image if it is a small JPEG/PNG; returns '/art/<hash>' or null (and clears the old one). */
  set(buffer) {
    const bytes = buffer instanceof Uint8Array ? Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength) : null;
    const type = bytes && bytes.length <= MAX_ART_BYTES ? sniffImage(bytes) : null;
    if (!type) {
      this.#image = null;
      return null;
    }
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    this.#image = { hash, type, bytes: Buffer.from(bytes) };
    return this.path;
  }

  clear() {
    this.#image = null;
  }

  get path() {
    return this.#image ? `/art/${this.#image.hash}` : null;
  }

  /** { type, bytes } when the hash is the current image. */
  get(hash) {
    return this.#image && this.#image.hash === hash ? { type: this.#image.type, bytes: this.#image.bytes } : null;
  }
}
