const HEADER_BYTES = 5;
const MAX_PAYLOAD_BYTES = 1 << 24;
export const JSON_MESSAGE = 1;
export const SAMPLES_MESSAGE = 2;

/** Splits the helper's byte stream into messages, whatever the chunk boundaries. */
export class MessageParser {
  #pending = Buffer.alloc(0);

  /** Returns complete messages: { type: 1, json } or { type: 2, samples }. Throws on a corrupt stream. */
  push(chunk) {
    const bytes = this.#pending.length ? Buffer.concat([this.#pending, chunk]) : chunk;
    const messages = [];
    let offset = 0;
    try {
      while (bytes.length - offset >= HEADER_BYTES) {
        const type = bytes[offset];
        const length = bytes.readUInt32LE(offset + 1);
        const valid = (type === JSON_MESSAGE || (type === SAMPLES_MESSAGE && length % 4 === 0)) && length <= MAX_PAYLOAD_BYTES;
        if (!valid) throw new Error('Corrupt data from the audio helper');
        const end = offset + HEADER_BYTES + length;
        if (end > bytes.length) break;
        const payload = bytes.subarray(offset + HEADER_BYTES, end);
        if (type === JSON_MESSAGE) {
          messages.push({ type, json: JSON.parse(payload.toString('utf8')) });
        } else {
          const samples = new Float32Array(length / 4);
          new Uint8Array(samples.buffer).set(payload);
          messages.push({ type, samples });
        }
        offset = end;
      }
    } catch (error) {
      this.#pending = Buffer.alloc(0);
      throw error;
    }
    this.#pending = Buffer.from(bytes.subarray(offset));
    return messages;
  }
}
