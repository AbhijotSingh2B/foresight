import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';

const POLL_MS = 1000;
/** UxPlay prints a progress line each second while the song position moves; none for 3 s means paused. */
const FRESH_MS = 3000;
/** After new track text arrives, wait this long for its progress line (it carries the length) before showing it. */
const LENGTH_WAIT_MS = 3000;
const MAX_TEXT = 200;
const MAX_META_BYTES = 16_384;
const MAX_ART_BYTES = 1_000_000;
/** UxPlay writes a 95-byte placeholder PNG when a stream starts. */
const PLACEHOLDER_BYTES = 128;
const PROGRESS = /audio progress \(min:sec\):\s*(\d+):(\d+); remaining:\s*\d+:\d+; track length (\d+):(\d+)/;

/** Text from the phone: control characters out, whitespace tidied, length capped. */
export function cleanText(value) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

/**
 * UxPlay -md file: lines "Title: ...", "Artist: ...", "Album: ..." (written with a trailing NUL).
 * "no data" means a stream just started. Returns { title, artist, album } or null.
 */
export function parseMetadata(raw) {
  const fields = {};
  for (const line of String(raw ?? '').slice(0, MAX_META_BYTES).split(/\r?\n/)) {
    const at = line.indexOf(': ');
    if (at < 1) continue;
    const key = line.slice(0, at);
    if (key === 'Title' || key === 'Artist' || key === 'Album') fields[key.toLowerCase()] ??= cleanText(line.slice(at + 2));
  }
  if (!fields.title && !fields.artist) return null;
  return { title: fields.title ?? '', artist: fields.artist ?? '', album: fields.album ?? '' };
}

/** UxPlay's "audio progress (min:sec):   1:05; remaining: 2:10; track length 3:15" -> { position, duration } in seconds, or null. */
export function parseProgress(line) {
  const m = PROGRESS.exec(line);
  if (!m) return null;
  const position = Number(m[1]) * 60 + Number(m[2]);
  const duration = Number(m[3]) * 60 + Number(m[4]);
  return duration > 0 && position <= duration ? { position, duration } : null;
}

/**
 * The files UxPlay writes while a phone plays (-md text, -ca cover art, -dacp ids) in an app-owned
 * folder under the OS temp dir, and what they say. Everything in them is untrusted.
 * Events: 'now' (snapshot like the Windows watcher's, or null), 'art' (Buffer or null), 'disconnected'.
 * The -dacp file exists only while a phone is connected, so it tells connect and disconnect; its
 * contents (remote-control keys) are never read.
 */
export class AirPlayFeed extends EventEmitter {
  constructor({ root = tmpdir(), now = Date.now, setTimer = setInterval, clearTimer = clearInterval } = {}) {
    super();
    Object.assign(this, { root, now, setTimer, clearTimer });
    this.dir = null;
    this.timer = null;
    this.#reset();
  }

  get files() {
    return this.dir && { md: join(this.dir, 'meta.txt'), ca: join(this.dir, 'cover.img'), dacp: join(this.dir, 'remote.dacp') };
  }

  /** Extra uxplay arguments; makes the folder and the (empty) files uxplay needs to find. */
  open() {
    this.close();
    this.dir = mkdtempSync(join(this.root, 'wled-lightshow-airplay-'));
    const { md, ca, dacp } = this.files;
    writeFileSync(md, '');
    writeFileSync(ca, '');
    this.#reset();
    this.timer = this.setTimer(() => this.poll(), POLL_MS);
    this.timer?.unref?.();
    return ['-md', md, '-ca', ca, '-dacp', dacp];
  }

  close() {
    this.clearTimer(this.timer);
    this.timer = null;
    if (this.dir) {
      try { rmSync(this.dir, { recursive: true, force: true }); } catch { /* temp folder, cleaned by the OS later */ }
    }
    this.dir = null;
    this.#emitGone();
    this.#reset();
  }

  #reset() {
    this.connected = false;
    this.meta = null;
    this.metaSince = 0;
    this.metaStamp = '';
    this.artStamp = '';
    this.progress = null;
    this.progressAt = 0;
    this.shown = false;
    this.hasArt = false;
  }

  #emitGone() {
    if (this.shown) this.emit('now', null);
    if (this.hasArt) this.emit('art', null);
  }

  /** A line of uxplay output; picks out progress lines. */
  line(text) {
    const p = parseProgress(text);
    if (!p) return;
    this.progress = p;
    this.progressAt = this.now();
  }

  poll() {
    if (!this.dir) return;
    const { md, ca, dacp } = this.files;
    const connected = existsSync(dacp);
    if (connected) this.connected = true;
    else if (this.connected) {
      this.#emitGone();
      this.#reset();
      // UxPlay leaves the last song's files behind: remember them as old so they are not shown again.
      this.metaStamp = this.#stamp(md)?.key ?? '';
      this.artStamp = this.#stamp(ca)?.key ?? '';
      this.emit('disconnected');
      return;
    }
    this.#readMeta(md);
    this.#readArt(ca);
    this.#emitNow();
  }

  #stamp(file) {
    try {
      const info = statSync(file);
      return { size: info.size, key: `${info.size}:${info.mtimeMs}` };
    } catch {
      return null;
    }
  }

  #readMeta(file) {
    const stamp = this.#stamp(file);
    if (!stamp || stamp.key === this.metaStamp) return;
    this.metaStamp = stamp.key;
    let meta = null;
    try { meta = parseMetadata(readFileSync(file, 'utf8')); } catch { /* being rewritten; next poll */ }
    const same = meta && this.meta && meta.title === this.meta.title && meta.artist === this.meta.artist;
    this.meta = meta;
    if (!same) {
      this.metaSince = this.now();
      this.progress = null;
    }
  }

  #readArt(file) {
    const stamp = this.#stamp(file);
    if (!stamp || stamp.key === this.artStamp) return;
    this.artStamp = stamp.key;
    if (stamp.size <= PLACEHOLDER_BYTES || stamp.size > MAX_ART_BYTES) {
      if (this.hasArt) this.emit('art', null);
      this.hasArt = false;
      return;
    }
    try {
      this.emit('art', readFileSync(file));
      this.hasArt = true;
    } catch { /* being rewritten */ }
  }

  #emitNow() {
    const meta = this.meta;
    const t = this.now();
    if (!meta) {
      if (this.shown) this.emit('now', null);
      this.shown = false;
      return;
    }
    if (!this.progress && t - this.metaSince < LENGTH_WAIT_MS) return;
    // Without progress lines (not ALAC audio) there is no way to see a pause: a connected phone counts as playing.
    const playing = this.progress ? t - this.progressAt < FRESH_MS : this.connected;
    this.shown = true;
    this.emit('now', {
      title: meta.title,
      artist: meta.artist,
      album: meta.album,
      duration: this.progress?.duration ?? 0,
      position: this.progress?.position ?? null,
      updatedAt: this.progress ? this.progressAt : null,
      playing,
      seekable: false,
      canNext: false,
      canPrev: false,
    });
  }
}
