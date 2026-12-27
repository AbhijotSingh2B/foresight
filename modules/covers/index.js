// A sharper cover for the playing song, from the one source chosen in Setup. Only title and artist are sent.
import { EventEmitter } from 'node:events';
import { wantedSong } from '../lyrics/match.js';
import { sniffImage } from '../songs/art.js';
import { fromCoverArt, fromItunes } from './sources.js';
import { CoverStore } from './store.js';

export const COVER_SOURCES = ['itunes', 'coverart', 'player'];
const WAIT_MS = 3000; // a song plays this long before we ask
const TIMEOUT_MS = 20_000;
const REST_MS = 60_000;
const REST_MAX_MS = 3600_000;
const MAX_IMAGE = 1_500_000;
const MAX_BODY = 1_000_000;
const MAX_BYTES = 200_000_000; // the saved folder
const FIND = { itunes: fromItunes, coverart: fromCoverArt };

export class CoverLookup extends EventEmitter {
  #store;
  #fetch;
  #now;
  #agent;
  #musicbrainz;
  #source = 'itunes';
  #wanted = null;
  #key = null;
  #since = 0;
  #asking = false;
  #restUntil = {};
  #fails = 0;
  #closed = false;

  /** `musicbrainz` is the genre lookup: its turn() keeps both under one rate limit. */
  constructor({ dir, fetch = globalThis.fetch, now = Date.now, source = 'itunes', version = '', musicbrainz = null, maxBytes = MAX_BYTES } = {}) {
    super();
    this.#fetch = fetch;
    this.#now = now;
    this.#musicbrainz = musicbrainz;
    this.#agent = `WLEDLightShow${version ? `/${String(version).split('+')[0]}` : ''}`;
    this.#store = new CoverStore({ dir, now, maxBytes });
    if (COVER_SOURCES.includes(source)) this.#source = source;
  }

  get source() {
    return this.#source;
  }

  set source(source) {
    if (!COVER_SOURCES.includes(source) || source === this.#source) return;
    this.#source = source;
    this.emit('change');
  }

  /** { key, source, art: '/art/<hash>', link } for the playing song, or null: keep the player's cover. */
  current() {
    const entry = this.#wanted && this.#source !== 'player' ? this.#store.get(this.#id(this.#wanted)) : null;
    return entry?.hash ? { key: this.#key, source: this.#source, art: `/art/${entry.hash}`, link: entry.link } : null;
  }

  artFor(hash) {
    return this.#store.image(hash);
  }

  /** Call with the playing song as often as you like. */
  song(song) {
    const key = song?.key ?? null;
    if (key !== this.#key) {
      this.#key = key;
      this.#since = this.#now();
      this.#wanted = wantedSong(song);
    } else if (this.#wanted && this.#wanted.duration === null && song.duration > 0) {
      this.#wanted = wantedSong(song);
    }
    const source = this.#source;
    if (this.#closed || this.#asking || !this.#wanted?.duration || source === 'player' || song.playing === false) return;
    if (this.#now() - this.#since < WAIT_MS || this.#now() < (this.#restUntil[source] ?? 0)) return;
    if (!this.#store.get(this.#id(this.#wanted))) this.#ask(this.#wanted, source);
  }

  /** Forgets the playing song's cover, so it is asked again. */
  again() {
    if (this.#wanted && this.#source !== 'player') this.#store.forget(this.#id(this.#wanted));
  }

  close() {
    this.#closed = true;
  }

  #id({ artist, title, duration }, source = this.#source) {
    return `${source}|${artist}|${title}|${duration}`.toLowerCase();
  }

  async #ask(wanted, source) {
    this.#asking = true;
    try {
      const found = await FIND[source](wanted, {
        json: (url) => this.#json(url),
        picture: (url) => this.#picture(url),
        musicbrainz: async (url) => {
          if (!(await this.#musicbrainz?.turn())) throw new Error('MusicBrainz is resting');
          return this.#json(url);
        },
      });
      if (this.#closed) return;
      this.#store.put(this.#id(wanted, source), found);
      this.#fails = 0;
      this.emit('change');
    } catch (error) {
      this.#fails += 1;
      this.#restUntil[source] = this.#now() + Math.max(error.retryAfterMs ?? 0, Math.min(REST_MS * 2 ** (this.#fails - 1), REST_MAX_MS));
      this.emit('problem', error.message);
    } finally {
      this.#asking = false;
    }
  }

  async #get(url) {
    const response = await this.#fetch(url, { headers: { 'user-agent': this.#agent }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok || response.status === 404) return response;
    const error = new Error(`${new URL(url).hostname} answered ${response.status}`);
    const after = Number(response.headers?.get?.('retry-after'));
    if (after > 0) error.retryAfterMs = Math.min(after * 1000, REST_MAX_MS);
    throw error;
  }

  async #json(url) {
    const text = await (await this.#get(url)).text();
    if (text.length > MAX_BODY) throw new Error('answer too large');
    return JSON.parse(text);
  }

  /** A JPEG or PNG of a sensible size, or null. */
  async #picture(url) {
    const response = await this.#get(url);
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.length <= MAX_IMAGE && sniffImage(bytes) ? bytes : null;
  }
}
