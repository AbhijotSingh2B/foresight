import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { parseLrc, plainLines } from './lrc.js';
import { isMatch, pickMatch, wantedSong } from './match.js';

const BASE = 'https://lrclib.net/api';
const TIMEOUT_MS = 10_000;
const WAIT_MS = 3000; // a song plays this long before we ask, so skipping through songs asks nothing
const MAX_BODY = 1_000_000;
const MAX_FILE = 20_000_000;
const MAX_SONGS = 500;
const NOTHING_MS = 7 * 24 * 3600_000;
const BACKOFF_FIRST_MS = 15_000;
const BACKOFF_MAX_MS = 3600_000;
const SAVE_DELAY_MS = 2000;
const FOUND = ['timed', 'plain', 'instrumental'];

/**
 * Finds lyrics on LRCLIB for the song that is playing. Sends only its title, artist, album and length, and the
 * app's name and version. Answers are kept in one file on this PC. Lyrics are never logged.
 */
export class LyricsLookup extends EventEmitter {
  #file;
  #fetch;
  #now;
  #agent;
  #timeout;
  #wait;
  #enabled;
  #cache = new Map();
  #wanted = null;
  #songKey = null;
  #since = 0;
  #current = { key: null, status: 'none', lines: [], plain: [] };
  #controller = null;
  #blockedUntil = 0;
  #fails = 0;
  #saveTimer = null;
  #closed = false;

  constructor({ file, fetch = globalThis.fetch, now = Date.now, enabled = true, version = '', timeoutMs = TIMEOUT_MS, waitMs = WAIT_MS } = {}) {
    super();
    this.#file = file;
    this.#fetch = fetch;
    this.#now = now;
    this.#enabled = enabled !== false;
    this.#agent = `WLEDLightShow${version ? `/${String(version).split('+')[0]}` : ''}`;
    this.#timeout = timeoutMs;
    this.#wait = waitMs;
    this.#load();
    if (!this.#enabled) this.#current.status = 'off';
  }

  get enabled() {
    return this.#enabled;
  }

  set enabled(on) {
    if (this.#enabled === Boolean(on)) return;
    this.#enabled = Boolean(on);
    if (!this.#enabled) this.#controller?.abort();
    this.#since = this.#now();
    this.#show(this.#enabled ? this.#known() : { status: 'off' });
  }

  /** The lyrics of the song given last: { key, status, lines, plain }. */
  current() {
    return this.#current;
  }

  /** Call with the playing song as often as you like; asks at most once per song. */
  song(song) {
    if (this.#closed) return;
    const key = song?.key ?? null;
    if (key !== this.#songKey) {
      this.#songKey = key;
      this.#since = this.#now();
      this.#wanted = wantedSong(song);
      this.#controller?.abort();
      this.#show(this.#enabled ? this.#known() : { status: 'off' });
    } else if (song && this.#wanted && this.#wanted.duration === null && song.duration > 0) {
      this.#wanted = wantedSong(song); // some players tell the length a moment later
    }
    if (!this.#enabled || !this.#wanted || this.#controller || song.playing === false) return;
    if (this.#now() - this.#since < this.#wait || this.#now() < this.#blockedUntil) return;
    if (this.#cached(this.#wanted)) return;
    this.#ask(this.#wanted);
  }

  close() {
    this.#closed = true;
    this.#controller?.abort();
    clearTimeout(this.#saveTimer);
    if (this.#saveTimer) this.#save();
    this.#saveTimer = null;
  }

  #id({ title, artist, duration }) {
    return `${artist}|${title}|${duration ?? ''}`.toLowerCase();
  }

  #cached(wanted) {
    const entry = this.#cache.get(this.#id(wanted));
    if (!entry) return null;
    return entry.status === 'none' && this.#now() - entry.at > NOTHING_MS ? null : entry;
  }

  #known() {
    if (!this.#wanted) return { status: 'none' };
    return this.#cached(this.#wanted) ?? { status: 'loading' };
  }

  #show({ status, lines = [], plain = [] }) {
    const before = this.#current;
    this.#current = { key: this.#songKey, status, lines, plain };
    if (before.key !== this.#songKey || before.status !== status) this.emit('change', this.#current);
  }

  async #ask(wanted) {
    const controller = new AbortController();
    this.#controller = controller;
    const timer = setTimeout(() => controller.abort(new Error('timeout')), this.#timeout);
    let answer;
    try {
      answer = await this.#find(wanted, controller.signal);
      this.#fails = 0;
      this.#keep(wanted, answer);
    } catch (error) {
      // Called off because the song changed or lookups were switched off: nothing went wrong.
      const calledOff = controller.signal.aborted && controller.signal.reason?.message !== 'timeout';
      if (!calledOff) {
        this.#fails += 1;
        this.#blockedUntil = this.#now() + Math.max(error?.retryAfterMs ?? 0, Math.min(BACKOFF_FIRST_MS * 2 ** (this.#fails - 1), BACKOFF_MAX_MS));
        answer = { status: 'error' };
      }
    } finally {
      clearTimeout(timer);
      this.#controller = null;
    }
    if (answer && !this.#closed && this.#enabled && this.#songKey === wanted.key) this.#show(answer);
  }

  async #find(wanted, signal) {
    const { title, artist, album, duration } = wanted;
    let record = null;
    if (album && duration !== null) {
      const exact = await this.#request('get', { track_name: title, artist_name: artist, album_name: album, duration }, signal);
      if (isMatch(exact, wanted)) record = exact;
    }
    if (!record?.syncedLyrics && !record?.instrumental) {
      const results = await this.#request('search', { track_name: title, artist_name: artist }, signal);
      record = pickMatch(record ? [record, ...(Array.isArray(results) ? results : [])] : results, wanted);
    }
    return read(record, duration !== null);
  }

  // null for "not found"
  async #request(what, fields, signal) {
    const url = `${BASE}/${what}?${new URLSearchParams(fields)}`;
    const response = await this.#fetch(url, { headers: { 'user-agent': this.#agent, accept: 'application/json' }, signal });
    if (response.status === 404) return null;
    if (!response.ok) {
      const error = new Error(`LRCLIB answered ${response.status}`);
      const after = Number(response.headers?.get?.('retry-after'));
      if (after > 0) error.retryAfterMs = Math.min(after * 1000, BACKOFF_MAX_MS);
      throw error;
    }
    const text = await response.text();
    if (text.length > MAX_BODY) throw new Error('LRCLIB answer too large');
    return JSON.parse(text);
  }

  #keep(wanted, answer) {
    const id = this.#id(wanted);
    this.#cache.delete(id); // so the newest is last
    this.#cache.set(id, { at: this.#now(), ...answer });
    while (this.#cache.size > MAX_SONGS) this.#cache.delete(this.#cache.keys().next().value);
    if (!this.#file || this.#saveTimer || this.#closed) return;
    this.#saveTimer = setTimeout(() => this.#save(), SAVE_DELAY_MS);
    this.#saveTimer.unref?.();
  }

  #save() {
    this.#saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(this.#file), { recursive: true });
      const temp = `${this.#file}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ version: 1, songs: [...this.#cache] }));
      fs.renameSync(temp, this.#file);
    } catch (error) {
      this.emit('problem', `could not save (${error.code ?? 'unknown'})`);
    }
  }

  #load() {
    try {
      if (!this.#file || fs.statSync(this.#file).size > MAX_FILE) return;
      const { songs } = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
      for (const [id, entry] of songs.slice(-MAX_SONGS)) if (typeof id === 'string' && validEntry(entry)) this.#cache.set(id, entry);
    } catch {
      // no file yet, or a damaged one: start empty
    }
  }
}

function read(record, timed) {
  if (!record) return { status: 'none' };
  const lines = parseLrc(record.syncedLyrics);
  if (timed && lines.some((line) => line.text)) return { status: 'timed', lines };
  const plain = plainLines(record.plainLyrics);
  if (plain.length) return { status: 'plain', plain };
  if (lines.length) return { status: 'plain', plain: lines.map((line) => line.text) };
  return { status: record.instrumental ? 'instrumental' : 'none' };
}

function validEntry(entry) {
  if (!entry || !Number.isFinite(entry.at) || ![...FOUND, 'none'].includes(entry.status)) return false;
  if (entry.status === 'timed') return Array.isArray(entry.lines) && entry.lines.every((l) => Number.isFinite(l?.at) && typeof l.text === 'string');
  if (entry.status === 'plain') return Array.isArray(entry.plain) && entry.plain.every((l) => typeof l === 'string');
  return true;
}
