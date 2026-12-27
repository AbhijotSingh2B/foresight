import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { artistCandidates } from '../genre/musicbrainz.js';
import { answerGarbled, answerScript, readRecords } from './answer.js';
import { askLrcmux } from './lrcmux.js';
import { wantedSong } from './match.js';

const BASE = 'https://lrclib.net/api';
const TIMEOUT_MS = 10_000;
const WAIT_MS = 3000; // a song plays this long before we ask, so skipping through songs asks nothing
const MAX_BODY = 1_000_000;
const MAX_FILE = 20_000_000;
const MAX_SONGS = 500;
const NOTHING_MS = 7 * 24 * 3600_000;
const BACKOFF_FIRST_MS = 15_000;
const BACKOFF_MAX_MS = 3600_000;
const MUX_BACKOFF_MS = 60_000;
const MUX_RETRY_MS = 3600_000; // a song lrcmux could not be asked about is tried again after this
const SAVE_DELAY_MS = 2000;
const FOUND = ['timed', 'plain', 'instrumental'];
const VERSION = 3; // earlier ones searched or matched more strictly, so their "nothing found" answers are asked again
export const SCRIPTS = ['any', 'native', 'roman'];
export const SHIFT_MAX_MS = 10_000; // how far the words can be moved, earlier or later

/**
 * Finds lyrics for the song that is playing: on LRCLIB (its title, artist, album and length), and, when switched on,
 * on lrcmux (title and artist only) if LRCLIB has no timed words. Both get the app's name and version. Answers are
 * kept in one file on this PC. Lyrics are never logged.
 */
export class LyricsLookup extends EventEmitter {
  #file;
  #fetch;
  #now;
  #agent;
  #timeout;
  #wait;
  #enabled;
  #script = 'any';
  #shown = '';
  #cache = new Map();
  #wanted = null;
  #songKey = null;
  #since = 0;
  #current = { key: null, status: 'none', lines: [], plain: [] };
  #controller = null;
  #blockedUntil = 0; // LRCLIB is left alone until then
  #muxBlockedUntil = 0;
  #songRetryAt = 0; // neither is asked about the playing song before then
  #fallback = false;
  #fails = 0;
  #saveTimer = null;
  #closed = false;

  constructor({ file, fetch = globalThis.fetch, now = Date.now, enabled = true, version = '', timeoutMs = TIMEOUT_MS, waitMs = WAIT_MS, script = 'any', fallback = false } = {}) {
    super();
    this.#file = file;
    this.#fetch = fetch;
    this.#now = now;
    this.#enabled = enabled !== false;
    this.#agent = `WLEDLightShow${version ? `/${String(version).split('+')[0]}` : ''}`;
    this.#timeout = timeoutMs;
    this.#wait = waitMs;
    if (SCRIPTS.includes(script)) this.#script = script;
    this.#fallback = fallback === true;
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

  get fallback() {
    return this.#fallback;
  }

  /** Whether lrcmux is asked when LRCLIB has no timed words. */
  set fallback(on) {
    if (this.#fallback === Boolean(on)) return;
    this.#fallback = Boolean(on);
    this.#songRetryAt = 0;
    if (this.#enabled) this.#show(this.#known());
  }

  get script() {
    return this.#script;
  }

  /** Which letters to show when a song has both: 'any', 'native' or 'roman'. */
  set script(script) {
    if (!SCRIPTS.includes(script) || script === this.#script) return;
    this.#script = script;
    if (this.#enabled) this.#show(this.#known());
  }

  /** Moves this song's words: positive is later. */
  shiftSong(ms) {
    this.#remember(() => ({ shift: clampShift(ms) }));
  }

  /** Follows, or stops following, timing from a version of this song with another length. */
  useUnconfirmed(on) {
    this.#remember((entry) => this.#variant(entry).unconfirmed && { useUnconfirmed: Boolean(on) });
  }

  /** Saves what the listener chose for the playing song, once its words are known. */
  #remember(change) {
    const entry = this.#enabled && this.#wanted && this.#cached(this.#wanted);
    const chosen = entry && ['timed', 'plain'].includes(entry.status) && change(entry);
    if (!chosen) return;
    Object.assign(entry, chosen);
    this.#saveSoon();
    this.#show(entry);
  }

  /** The lyrics of the song given last: { key, status, lines, plain, unconfirmed?, useUnconfirmed? }. */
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
      this.#songRetryAt = 0;
      this.#wanted = wantedSong(song);
      this.#controller?.abort();
      this.#show(this.#enabled ? this.#known() : { status: 'off' });
    } else if (song && this.#wanted && this.#wanted.duration === null && song.duration > 0) {
      this.#wanted = wantedSong(song); // some players tell the length a moment later
    }
    if (!this.#enabled || !this.#wanted || this.#controller || song.playing === false) return;
    const now = this.#now();
    const bothResting = now < this.#blockedUntil && (!this.#fallback || now < this.#muxBlockedUntil);
    if (now - this.#since < this.#wait || now < this.#songRetryAt || bothResting) return;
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

  /** The words in the chosen letters, when the song has them. */
  #variant(answer) {
    const wrong = this.#script !== 'any' && answer.other && answerScript(answer) !== this.#script;
    return wrong ? answer.other : answer;
  }

  /** False when the chosen letters were never looked for. */
  #complete(answer) {
    return this.#script === 'any' || !['timed', 'plain'].includes(answer.status) || answer.searched || answerScript(this.#variant(answer)) === this.#script;
  }

  /** True when lrcmux should still be asked about a saved answer. */
  #owesFallback(entry) {
    if (!this.#fallback || ['timed', 'instrumental'].includes(entry.status) || entry.mux) return false;
    return !entry.muxMissed || this.#now() - entry.at > MUX_RETRY_MS;
  }

  #cached(wanted) {
    const entry = this.#cache.get(this.#id(wanted));
    if (!entry || answerGarbled(entry) || !this.#complete(entry) || this.#owesFallback(entry)) return null;
    return entry.status === 'none' && this.#now() - entry.at > NOTHING_MS ? null : entry;
  }

  #known() {
    if (!this.#wanted) return { status: 'none' };
    return this.#cached(this.#wanted) ?? { status: 'loading' };
  }

  #show(answer) {
    const { status, lines = [], plain = [], unconfirmed } = this.#variant(answer);
    const offer = unconfirmed ? { unconfirmed, useUnconfirmed: Boolean(answer.useUnconfirmed) } : {};
    const shift = ['timed', 'plain'].includes(status) ? { shift: answer.shift ?? 0 } : {};
    this.#current = { key: this.#songKey, status, lines, plain, ...shift, ...offer };
    const shown = JSON.stringify(this.#current);
    if (shown === this.#shown) return;
    this.#shown = shown;
    this.emit('change', this.#current);
  }

  async #ask(wanted) {
    const controller = new AbortController();
    this.#controller = controller;
    let answer;
    try {
      answer = await this.#lookUp(wanted, controller.signal);
      if (answer.status === 'error') this.#songRetryAt = Math.max(this.#blockedUntil, this.#now() + BACKOFF_FIRST_MS);
      else answer = this.#keep(wanted, answer);
    } catch {
      answer = null; // called off because the song changed or lookups were switched off
    } finally {
      this.#controller = null;
    }
    if (answer && !this.#closed && this.#enabled && this.#songKey === wanted.key) this.#show(answer);
  }

  /** LRCLIB first, then lrcmux for what it lacks. Throws only when called off. */
  async #lookUp(wanted, calledOff) {
    const records = [];
    let answer = { status: 'none' };
    let failed = this.#now() < this.#blockedUntil;
    if (!failed) {
      try {
        answer = await this.#limited(calledOff, (signal) => this.#find(wanted, records, signal));
        this.#fails = 0;
      } catch (error) {
        calledOff.throwIfAborted();
        failed = true;
        this.#fails += 1;
        this.#blockedUntil = this.#now() + Math.max(error?.retryAfterMs ?? 0, Math.min(BACKOFF_FIRST_MS * 2 ** (this.#fails - 1), BACKOFF_MAX_MS));
      }
    }
    if (this.#fallback && !['timed', 'instrumental'].includes(answer.status)) answer = await this.#fallBack(wanted, records, answer, calledOff);
    return failed && !['timed', 'plain', 'instrumental'].includes(answer.status) ? { status: 'error' } : answer;
  }

  /** Adds what lrcmux has to LRCLIB's records. Its failure changes nothing that was found. */
  async #fallBack(wanted, records, answer, calledOff) {
    if (this.#now() < this.#muxBlockedUntil) return { ...answer, muxMissed: true };
    try {
      const found = await this.#limited(calledOff, (signal) => askLrcmux(wanted, (url) => this.#get(url, 'lrcmux', signal)));
      const both = found.length ? { ...readRecords([...records, ...found], wanted), searched: answer.searched } : answer;
      return { ...both, mux: true };
    } catch (error) {
      calledOff.throwIfAborted();
      this.#muxBlockedUntil = this.#now() + Math.max(error?.retryAfterMs ?? 0, MUX_BACKOFF_MS);
      return { ...answer, muxMissed: true };
    }
  }

  /** Runs one service's requests with their own time limit, ending early when called off. */
  async #limited(calledOff, ask) {
    const controller = new AbortController();
    const stop = () => controller.abort(calledOff.reason);
    calledOff.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => controller.abort(new Error('timeout')), this.#timeout);
    try {
      return await ask(controller.signal);
    } finally {
      clearTimeout(timer);
      calledOff.removeEventListener('abort', stop);
    }
  }

  /** Asks in steps, each looser, until timed words are found. */
  async #find(wanted, records, signal) {
    const { title, artist, album, duration } = wanted;
    const search = (fields) => () => this.#request('search', { track_name: title, ...fields }, signal);
    const first = artistCandidates(artist)[1];
    const steps = [
      album && duration !== null && (() => this.#request('get', { track_name: title, artist_name: artist, album_name: album, duration }, signal)),
      search({ artist_name: artist }),
      first && search({ artist_name: first }),
      search({}),
    ];
    let answer = { status: 'none' };
    let searched = false;
    for (const [i, step] of steps.entries()) {
      if (!step) continue;
      const found = await step();
      searched ||= i > 0;
      records.push(...(Array.isArray(found) ? found : found ? [found] : []));
      answer = { ...readRecords(records, wanted), searched };
      if (answer.status === 'timed' && this.#complete(answer)) break;
    }
    return answer;
  }

  #request(what, fields, signal) {
    return this.#get(`${BASE}/${what}?${new URLSearchParams(fields)}`, 'LRCLIB', signal);
  }

  // null for "not found"
  async #get(url, service, signal) {
    const response = await this.#fetch(url, { headers: { 'user-agent': this.#agent, accept: 'application/json' }, signal });
    if (response.status === 404) return null;
    if (!response.ok) {
      const error = new Error(`${service} answered ${response.status}`);
      const after = Number(response.headers?.get?.('retry-after'));
      if (after > 0) error.retryAfterMs = Math.min(after * 1000, BACKOFF_MAX_MS);
      throw error;
    }
    const text = await response.text();
    if (text.length > MAX_BODY) throw new Error(`${service} answer too large`);
    return JSON.parse(text);
  }

  #keep(wanted, answer) {
    const id = this.#id(wanted);
    const { shift, useUnconfirmed } = this.#cache.get(id) ?? {}; // the listener's choices outlast a new search
    const entry = { at: this.#now(), ...answer, ...(shift && { shift }), ...(useUnconfirmed && { useUnconfirmed }) };
    this.#cache.delete(id); // so the newest is last
    this.#cache.set(id, entry);
    while (this.#cache.size > MAX_SONGS) this.#cache.delete(this.#cache.keys().next().value);
    this.#saveSoon();
    return entry;
  }

  #saveSoon() {
    if (!this.#file || this.#saveTimer || this.#closed) return;
    this.#saveTimer = setTimeout(() => this.#save(), SAVE_DELAY_MS);
    this.#saveTimer.unref?.();
  }

  #save() {
    this.#saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(this.#file), { recursive: true });
      const temp = `${this.#file}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ version: VERSION, songs: [...this.#cache] }));
      fs.renameSync(temp, this.#file);
    } catch (error) {
      this.emit('problem', `could not save (${error.code ?? 'unknown'})`);
    }
  }

  #load() {
    try {
      if (!this.#file || fs.statSync(this.#file).size > MAX_FILE) return;
      const { version, songs } = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
      for (const [id, entry] of songs.slice(-MAX_SONGS)) {
        const stale = version !== VERSION && entry?.status === 'none';
        if (typeof id === 'string' && !stale && validEntry(entry)) this.#cache.set(id, entry);
      }
    } catch {
      // no file yet, or a damaged one: start empty
    }
  }
}

const clampShift = (ms) => Math.max(-SHIFT_MAX_MS, Math.min(SHIFT_MAX_MS, Math.round(Number(ms) || 0)));

const timedOk = (lines) => Array.isArray(lines) && lines.every((l) => Number.isFinite(l?.at) && typeof l.text === 'string');

function validEntry(entry) {
  if (!entry || !Number.isFinite(entry.at) || ![...FOUND, 'none'].includes(entry.status)) return false;
  if (entry.shift !== undefined && entry.shift !== clampShift(entry.shift)) return false;
  if (entry.unconfirmed !== undefined && !timedOk(entry.unconfirmed)) return false;
  if (entry.other !== undefined && !validEntry({ ...entry.other, at: entry.at, other: undefined })) return false;
  if (entry.status === 'timed') return timedOk(entry.lines);
  if (entry.status === 'plain') return Array.isArray(entry.plain) && entry.plain.every((l) => typeof l === 'string');
  return true;
}
