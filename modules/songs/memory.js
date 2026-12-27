import fs from 'node:fs';
import { LateFile, SAVE_SOON_MS } from '../files/late-file.js';

const MAX_SONGS = 2000;
const MERGE_SECONDS = 0.75;
const REJECT_BLOCK_SECONDS = 1;
const REJECT_REMOVE_SECONDS = 3;
const LOOKBACK_SECONDS = 0.4;
const MIN_SEEN_FOR_AUTO = 2;
const MAX_REJECTS = 20;
const MAP_REPLACE_RATIO = 0.9;
const SYSTEM_ID = /^[a-z][a-z0-9-]{0,31}$/;

export class SongMemory {
  #file;
  #now;
  #songs = new Map();
  #texts = new Map(); // each song as saved, so that a save only has to write out the songs that changed
  #saved;

  constructor(file, { now = Date.now } = {}) {
    this.#file = file;
    this.#now = now;
    this.#saved = new LateFile(file, () => this.#text());
    this.#load();
  }

  recordDrop(key, position, { manual = false } = {}) {
    if (!isPosition(position)) return;
    const existing = this.#songs.get(key);
    if (!manual && existing?.rejected.some((at) => Math.abs(at - position) <= REJECT_BLOCK_SECONDS)) return;

    const song = this.#touch(key);
    const near = nearest(song.drops, position, MERGE_SECONDS);
    if (!near) {
      song.drops.push({ at: position, seen: 1, manual });
    } else if (manual) {
      Object.assign(near, { at: position, seen: near.seen + 1, manual: true });
    } else if (!near.manual) {
      near.at = (near.at * near.seen + position) / (near.seen + 1);
      near.seen += 1;
    }
    this.#changed(manual);
  }

  removeDropNear(key, position) {
    if (!isPosition(position)) return;
    const song = this.#touch(key);
    song.drops = song.drops.filter((drop) => Math.abs(drop.at - position) > REJECT_REMOVE_SECONDS);
    song.rejected = [...song.rejected, position].slice(-MAX_REJECTS);
    this.#changed(true);
  }

  saveMap(key, map) {
    if (!isObject(map) || !Array.isArray(map.drops) || !Number.isFinite(map.coverage)) return;
    const song = this.#touch(key);
    if (song.map && map.coverage < MAP_REPLACE_RATIO * song.map.coverage) return;
    song.map = map;
    this.#changed();
  }

  setSystem(key, id) {
    if (id === null || id === undefined) {
      const song = this.#songs.get(key);
      if (!song || !song.system) return;
      song.system = null;
      this.#texts.delete(key);
      this.#changed(true);
      return;
    }
    if (!isSystemId(id)) return;
    this.#touch(key).system = id;
    this.#changed(true);
  }

  recordTempo(key, bpm) {
    if (!Number.isFinite(bpm) || bpm <= 0) return;
    this.#touch(key).bpm = bpm;
    this.#changed();
  }

  addPlay(key) {
    this.#touch(key).plays += 1;
    this.#changed();
  }

  get(key) {
    const song = this.#songs.get(key);
    if (!song) return null;
    return {
      bpm: song.bpm,
      plays: song.plays,
      map: song.map,
      system: isSystemId(song.system) ? song.system : null,
      drops: song.drops.map(({ at, seen, manual }) => ({ at, seen, manual })),
    };
  }

  nextDrop(key, position) {
    const song = this.#songs.get(key);
    if (!song || !isPosition(position)) return null;
    let best = null;
    for (const at of upcomingDrops(song)) {
      const delta = at - position;
      if (delta < -LOOKBACK_SECONDS) continue;
      if (best === null || delta < best) best = delta;
    }
    return best === null ? null : { in: best };
  }

  flush() {
    this.#saved.flush();
  }

  #load() {
    let text;
    try {
      text = fs.readFileSync(this.#file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    const songs = parseSongs(text);
    if (songs) {
      this.#songs = songs;
      return;
    }
    fs.renameSync(this.#file, `${this.#file}.corrupt-${this.#now()}`);
  }

  #text() {
    for (const [key, song] of this.#songs) {
      if (!this.#texts.has(key)) this.#texts.set(key, `${JSON.stringify(key)}:${JSON.stringify(song)}`);
    }
    return `{"songs":{${[...this.#songs.keys()].map((key) => this.#texts.get(key)).join(',')}}}`;
  }

  #touch(key) {
    const song = this.#songs.get(key) ?? { bpm: null, plays: 0, drops: [], rejected: [], map: null, lastUsed: 0 };
    song.lastUsed = this.#now();
    this.#songs.set(key, song);
    this.#texts.delete(key);
    this.#evict(key);
    return song;
  }

  #evict(keep) {
    const excess = this.#songs.size - MAX_SONGS;
    if (excess <= 0) return;
    // Songs with a remembered system go last, so trimming only drops them when nothing else is left.
    const oldest = [...this.#songs]
      .filter(([key]) => key !== keep)
      .sort((a, b) => Boolean(a[1].system) - Boolean(b[1].system) || a[1].lastUsed - b[1].lastUsed)
      .slice(0, excess);
    for (const [key] of oldest) {
      this.#songs.delete(key);
      this.#texts.delete(key);
    }
  }

  /** What the owner chose is saved soon; what the show learnt by itself can wait. */
  #changed(chosen = false) {
    if (chosen) this.#saved.changed(SAVE_SOON_MS);
    else this.#saved.changed();
  }
}

// With a song map, nextDrop uses the map's drops (not near a rejection) and manual drops;
// a manual drop within 0.75 s of a map drop yields to the map's more exact position.
// Without one, it uses live drops that are manual or seen at least twice.
function upcomingDrops(song) {
  if (!song.map) {
    return song.drops
      .filter((drop) => drop.manual || drop.seen >= MIN_SEEN_FOR_AUTO)
      .map((drop) => drop.at);
  }
  const mapAt = song.map.drops
    .map((drop) => drop.at)
    .filter((at) => Number.isFinite(at))
    .filter((at) => !song.rejected.some((r) => Math.abs(r - at) <= REJECT_BLOCK_SECONDS));
  const manualAt = song.drops
    .filter((drop) => drop.manual)
    .filter((drop) => !song.map.drops.some((m) => Math.abs(m.at - drop.at) <= MERGE_SECONDS))
    .map((drop) => drop.at);
  return [...mapAt, ...manualAt];
}

function isPosition(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function nearest(drops, position, withinSeconds) {
  let best = null;
  for (const drop of drops) {
    const distance = Math.abs(drop.at - position);
    if (distance <= withinSeconds && (best === null || distance < Math.abs(best.at - position))) best = drop;
  }
  return best;
}

function parseSongs(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(data) || !isObject(data.songs)) return null;
  const songs = new Map();
  for (const [key, song] of Object.entries(data.songs)) {
    if (!isValidSong(song)) return null;
    songs.set(key, song);
  }
  return songs;
}

function isValidSong(song) {
  return isObject(song)
    && Number.isInteger(song.plays)
    && Number.isFinite(song.lastUsed)
    && Array.isArray(song.drops)
    && Array.isArray(song.rejected)
    && (song.map === null || isObject(song.map));
}

function isSystemId(value) {
  return typeof value === 'string' && SYSTEM_ID.test(value);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
