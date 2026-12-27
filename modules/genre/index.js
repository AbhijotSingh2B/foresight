import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { cleanTitle } from './clean-title.js';
import {
  artistCandidates, artistUrl, mergeTags, normalizeName, readArtist, readRecordings, recordingUrl, safeTag,
} from './musicbrainz.js';

export { cleanTitle } from './clean-title.js';

// MusicBrainz wants "AppName/version ( contact )". Set MUSICBRAINZ_CONTACT to a project URL or address;
// with none set, only the name and version are sent (no personal data is ever put here by default).
const CONTACT = (process.env.MUSICBRAINZ_CONTACT ?? '').replace(/[()\r\n]/g, '').trim().slice(0, 100);
export const USER_AGENT = `WLEDLightShow/0.1${CONTACT ? ` ( ${CONTACT} )` : ''}`;
const GAP_MS = 1100;
const TIMEOUT_MS = 10_000;
const MAX_QUEUE = 3;
const MAX_ENTRIES = 2000;
const MAX_BODY = 500_000;
const NOTHING_MS = 30 * 24 * 3600_000;
const FOUND_MS = 365 * 24 * 3600_000;
const BACKOFF_FIRST_MS = 10_000;
const BACKOFF_MAX_MS = 3600_000;
const SAVE_DELAY_MS = 2000;
const MAX_FILE = 5_000_000;

export class GenreLookup extends EventEmitter {
  #file;
  #fetch;
  #now;
  #gap;
  #timeout;
  #enabled;
  #cache = new Map();
  #queue = [];
  #running = null;
  #pumpTimer = null;
  #tried = new Map();
  #nextAt = 0;
  #blockedUntil = 0;
  #fails = 0;
  #timers = new Set();
  #controller = null;
  #saveTimer = null;
  #dirty = false;
  #closed = false;
  #last = { title: undefined, artist: undefined, value: null };

  constructor({ file, fetch = globalThis.fetch, now = Date.now, enabled = true, gapMs = GAP_MS, timeoutMs = TIMEOUT_MS } = {}) {
    super();
    this.#file = file;
    this.#fetch = fetch;
    this.#now = now;
    this.#enabled = enabled !== false;
    this.#gap = gapMs;
    this.#timeout = timeoutMs;
    this.#load();
  }

  get enabled() {
    return this.#enabled;
  }

  set enabled(on) {
    this.#enabled = Boolean(on);
    if (this.#enabled) return;
    this.#cancel();
  }

  #cancel() {
    this.#queue.length = 0;
    if (this.#running) this.#running.cancelled = true;
    this.#controller?.abort();
  }

  get(song) {
    try {
      return this.#get(song);
    } catch {
      return null;
    }
  }

  close() {
    this.#closed = true;
    this.#cancel();
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
    clearTimeout(this.#pumpTimer);
    this.#pumpTimer = null;
    clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    try {
      this.#save();
    } catch {
      // nothing to do at shutdown
    }
  }

  #get(song) {
    const info = this.#identify(song);
    if (!info) return null;
    const answer = this.#answer(info);
    if (this.#enabled && !this.#closed && !this.#complete(info) && !this.#recentlyTried(info)) {
      this.#enqueue(info, typeof song.key === 'string' ? song.key : info.id);
    }
    return answer;
  }

  #identify(song) {
    if (!song || typeof song !== 'object' || song.clip) return null;
    const { title, artist } = song;
    if (this.#last.title !== title || this.#last.artist !== artist) {
      const cleaned = cleanTitle({ title, artist });
      this.#last = { title, artist, value: cleaned && { ...cleaned, candidates: artistCandidates(cleaned.artist) } };
    }
    const value = this.#last.value;
    if (!value || value.candidates.length === 0) return null;
    return { ...value, id: `${normalizeName(value.artist)}|${normalizeName(value.title)}`, songKey: `s:${normalizeName(value.artist)}|${normalizeName(value.title)}` };
  }

  #entry(key) {
    const entry = this.#cache.get(key);
    if (!entry) return null;
    const limit = entry.tags.length > 0 ? FOUND_MS : NOTHING_MS;
    return this.#now() - entry.at > limit ? null : entry;
  }

  #artistEntry(info) {
    for (const name of info.candidates) {
      const entry = this.#entry(`a:${normalizeName(name)}`);
      if (entry?.tags.length > 0) return entry;
    }
    const last = this.#entry(`a:${normalizeName(info.candidates[0])}`);
    return last ?? null;
  }

  #answer(info) {
    const song = this.#entry(info.songKey);
    const artist = this.#artistEntry(info);
    if (!song && !artist) return null;
    return { song: song ? song.tags.map(copy) : [], artist: artist ? artist.tags.map(copy) : [] };
  }

  #complete(info) {
    return Boolean(this.#entry(info.songKey) && this.#artistEntry(info));
  }

  #recentlyTried(info) {
    const at = this.#tried.get(info.id);
    return at !== undefined && this.#now() - at < 600_000;
  }

  #enqueue(info, key) {
    if (this.#running?.info.id === info.id || this.#queue.some((job) => job.info.id === info.id)) return;
    this.#queue.push({ info, key });
    while (this.#queue.length > MAX_QUEUE) this.#queue.shift();
    this.#pump();
  }

  #pump() {
    if (this.#running || this.#closed || !this.#enabled || this.#queue.length === 0) return;
    const blocked = this.#blockedUntil - this.#now();
    if (blocked > 0) {
      if (this.#pumpTimer) return;
      this.#pumpTimer = setTimeout(() => {
        this.#pumpTimer = null;
        this.#blockedUntil = 0;
        this.#pump();
      }, blocked);
      this.#pumpTimer.unref?.();
      return;
    }
    const job = this.#queue.pop();
    this.#running = job;
    this.#controller = new AbortController();
    this.#run(job)
      .then(() => this.#markTried(job))
      .catch((error) => this.#failed(error, job))
      .finally(() => {
        this.#running = null;
        this.#controller = null;
        if (this.#queue.length > 0) this.#pump();
      });
  }

  #markTried({ info }) {
    this.#tried.set(info.id, this.#now());
    if (this.#tried.size > 50) this.#tried.delete(this.#tried.keys().next().value);
  }

  async #run({ info, key }) {
    const signal = this.#controller.signal;
    let artist = null;
    if (!this.#entry(info.songKey)) {
      const found = await this.#findRecording(info, signal);
      this.#store(info.songKey, found.tags);
      artist = found.artist;
      this.#announce(key, info);
    }
    if (this.#artistEntry(info)?.tags.length > 0) return;
    await this.#findArtist(info, artist, signal);
    this.#announce(key, info);
  }

  async #findRecording(info, signal) {
    for (const name of info.candidates) {
      const data = await this.#request(recordingUrl(info.title, name), signal);
      const found = readRecordings(data, info.title, info.candidates);
      if (found.matched > 0) return found;
    }
    return { tags: [], artist: null };
  }

  async #findArtist(info, credited, signal) {
    const names = credited ? [credited.name, ...info.candidates] : info.candidates;
    const byId = Boolean(credited?.id);
    const tried = byId ? [credited] : names.slice(0, 2).map((name) => ({ name }));
    for (const who of tried) {
      if (this.#entry(`a:${normalizeName(who.name)}`)) continue;
      const data = await this.#request(artistUrl(who), signal);
      const found = readArtist(data, names, { byId });
      if (found) {
        this.#store(`a:${normalizeName(found.name)}`, found.tags);
        for (const name of [who.name, ...info.candidates]) {
          if (!this.#entry(`a:${normalizeName(name)}`)) this.#store(`a:${normalizeName(name)}`, found.tags);
        }
        return;
      }
      this.#store(`a:${normalizeName(who.name)}`, []);
    }
    for (const name of info.candidates) if (!this.#entry(`a:${normalizeName(name)}`)) this.#store(`a:${normalizeName(name)}`, []);
  }

  #announce(key, info) {
    const genres = this.#answer(info);
    if (genres && !this.#closed) this.emit('found', { key, genres });
  }

  /** Waits for this caller's turn at MusicBrainz, so everyone shares one rate limit; false while it is resting. */
  async turn(signal = new AbortController().signal) {
    if (this.#closed || this.#now() < this.#blockedUntil) return false;
    await this.#slot(signal);
    return true;
  }

  async #slot(signal) {
    const at = Math.max(this.#nextAt, this.#now());
    this.#nextAt = at + this.#gap;
    if (at > this.#now()) await this.#sleep(at - this.#now(), signal);
    if (signal.aborted) throw aborted();
  }

  async #request(url, signal) {
    await this.#slot(signal);
    const text = await this.#send(url, signal);
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('MusicBrainz sent something that is not JSON');
    }
    if (!data || typeof data !== 'object') throw new Error('MusicBrainz sent an unexpected answer');
    this.#fails = 0;
    return data;
  }

  async #send(url, signal) {
    const timer = setTimeout(() => this.#controller?.abort(new Error('timeout')), this.#timeout);
    this.#timers.add(timer);
    try {
      const response = await race(
        this.#fetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/json' }, signal }),
        signal,
      );
      if (!response || !response.ok) {
        const error = new Error(`MusicBrainz answered ${response?.status ?? 'nothing'}`);
        const after = Number(response?.headers?.get?.('retry-after'));
        if (Number.isFinite(after) && after > 0) error.retryAfterMs = Math.min(after * 1000, BACKOFF_MAX_MS);
        throw error;
      }
      const text = await race(response.text(), signal);
      if (typeof text !== 'string' || text.length > MAX_BODY) throw new Error('MusicBrainz answer too large');
      return text;
    } finally {
      clearTimeout(timer);
      this.#timers.delete(timer);
    }
  }

  #sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        this.#timers.delete(timer);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        this.#timers.delete(timer);
        reject(aborted());
      };
      this.#timers.add(timer);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  #failed(error, job) {
    if (this.#closed || job.cancelled) return;
    this.#fails += 1;
    const wait = Math.max(error?.retryAfterMs ?? 0, Math.min(BACKOFF_FIRST_MS * 2 ** (this.#fails - 1), BACKOFF_MAX_MS));
    this.#blockedUntil = this.#now() + wait;
    this.emit('problem', `Genre lookup failed (${String(error?.message ?? error).slice(0, 100)}); trying again after ${Math.round(wait / 1000)} s`);
  }

  #store(key, tags) {
    this.#cache.set(key, { at: this.#now(), tags: mergeTags([tags]) });
    this.#trim();
    this.#markDirty();
  }

  #trim() {
    const excess = this.#cache.size - MAX_ENTRIES;
    if (excess <= 0) return;
    const oldest = [...this.#cache].sort((a, b) => a[1].at - b[1].at).slice(0, excess);
    for (const [key] of oldest) this.#cache.delete(key);
  }

  #markDirty() {
    this.#dirty = true;
    if (this.#saveTimer || !this.#file) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = null;
      try {
        this.#save();
      } catch (error) {
        this.emit('problem', `Could not save genres: ${String(error?.message ?? error).slice(0, 100)}`);
        this.#dirty = true;
      }
    }, SAVE_DELAY_MS);
    this.#saveTimer.unref?.();
  }

  #save() {
    if (!this.#file || !this.#dirty) return;
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ version: 1, entries: Object.fromEntries(this.#cache) }));
    fs.renameSync(temp, this.#file);
    this.#dirty = false;
  }

  #load() {
    if (!this.#file) return;
    let text;
    try {
      if (fs.statSync(this.#file).size > MAX_FILE) return this.#setAside();
      text = fs.readFileSync(this.#file, 'utf8');
    } catch {
      return;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return this.#setAside();
    }
    if (!data || typeof data.entries !== 'object' || data.entries === null) return this.#setAside();
    for (const [key, entry] of Object.entries(data.entries)) {
      const clean = readEntry(key, entry);
      if (clean) this.#cache.set(key, clean);
    }
    this.#trim();
  }

  #setAside() {
    try {
      fs.renameSync(this.#file, `${this.#file}.corrupt-${this.#now()}`);
    } catch {
      // leave it
    }
  }
}

function readEntry(key, entry) {
  if (!/^[sa]:/.test(key) || key.length > 300 || !entry || !Number.isFinite(entry.at) || !Array.isArray(entry.tags)) return null;
  const tags = entry.tags.slice(0, 20).map(safeTag).filter(Boolean);
  return { at: entry.at, tags };
}

function copy({ name, count }) {
  return { name, count };
}

function aborted() {
  return Object.assign(new Error('aborted'), { name: 'AbortError' });
}

function race(promise, signal) {
  if (signal.aborted) return Promise.reject(aborted());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason?.message === 'timeout' ? new Error('timeout') : aborted());
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}
