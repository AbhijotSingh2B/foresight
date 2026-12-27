const NOT_DROP_WINDOW_MS = 10_000;
const TEMPO_CONFIDENCE = 0.8;
const TEMPO_EVERY_MS = 10_000;
const EXPECT_DROP_WITHIN_S = 0.5;
const REMEMBERED_STRENGTH = 0.9;
const KNOWN_DROP_WITHIN_S = 1;
const TRUSTED_COVERAGE = 0.9;

/** What song memory knows about the playing song: drops on their way, and the drops and tempo to remember. */
export class SongHints {
  /** `play(event)` plays a remembered drop that is due. */
  constructor({ nowPlaying, memory, heard, guard, now, wall, play }) {
    Object.assign(this, { nowPlaying, memory, heard, guard, now, wall, play });
    this.lastDrop = null;
    this.dropPlayed = false;
    this.tempoNotedAt = new Map();
    this.hint = { nextIn: null, queued: null };
  }

  /** The song position jumped, so what was heard and played near the old spot no longer applies. */
  seeked() {
    this.dropPlayed = false;
    this.lastDrop = null;
  }

  /** Once a whole song has been studied, a drop the study did not find is only an accent. */
  contradictsStudy() {
    const at = this.#position();
    const song = at && this.memory?.get(at.key);
    if (!song?.map || !(song.map.coverage >= TRUSTED_COVERAGE)) return false;
    const known = [...song.map.drops, ...(song.drops ?? []).filter((drop) => drop.manual)];
    return !known.some((drop) => Math.abs(drop.at - at.position) <= KNOWN_DROP_WITHIN_S);
  }

  /** A drop the listener hears now, from the analyser or (manual) from the pad. The analyser is `lag` seconds further into the song. */
  recordDrop(manual) {
    this.guard('songs', () => {
      const now = this.#position();
      const at = now && { key: now.key, position: Math.max(0, now.position - this.heard.lag) };
      if (!at || !this.memory) return;
      this.memory.recordDrop(at.key, at.position, { manual });
      this.lastDrop = { ...at, at: this.wall() };
    });
  }

  /** "Not a drop": takes back the last one, if it was just now and songs are being taught. */
  notDrop(teaching) {
    const last = this.lastDrop;
    this.lastDrop = null;
    if (teaching && last && this.wall() - last.at < NOT_DROP_WINDOW_MS) {
      this.guard('songs', () => this.memory?.removeDropNear(last.key, last.position));
    }
  }

  /** Tells the show and the analyser what is coming. `h` is the time being drawn, plain "now" without Delayed mode. */
  apply(h, { show, analyser }) {
    const { lag } = this.heard;
    const at = this.#position();
    const now = this.#nextDrop(at);
    const heardPosition = at && (lag > 0 ? Math.max(0, at.position - lag) : at.position);
    const next = lag > 0 && at && this.memory ? this.memory.nextDrop(at.key, heardPosition) : now;
    let biggest = next ? this.#isBiggestDrop(at.key, heardPosition + next.in) : undefined;
    const coming = next && this.nowPlaying.current.playing !== false;
    let due = coming ? Math.max(0, next.in) : null;
    // A drop the analyser has heard but the listener has not yet is the head start: the nearer of it and song memory wins.
    const queued = this.heard.queuedDropIn(h);
    if (queued !== null && (due === null || queued < due)) {
      if (!(next && Math.abs(next.in - queued) <= KNOWN_DROP_WITHIN_S)) biggest = undefined;
      due = queued;
    }
    this.hint = { nextIn: next?.in ?? null, queued };
    show.dropDueIn(due, { biggest });
    analyser.expectDrop = Boolean(now) && now.in <= EXPECT_DROP_WITHIN_S;
    analyser.tempo.expectedBpm = (at && this.memory?.get(at.key)?.map?.bpm) || null;
    if (!next || next.in > EXPECT_DROP_WITHIN_S) this.dropPlayed = false;
    else if (next.in <= 0 && !this.dropPlayed && this.nowPlaying.current.playing) {
      this.#playRememberedDrop({ key: at.key, position: heardPosition + next.in }, lag > 0 ? h : analyser.time, biggest);
    }
  }

  /** Seconds to the next drop for the system chooser, or null; `heard` is what the listener hears in Delayed mode. */
  dropIn(heard) {
    if (!heard) return this.#nextDrop(this.#position())?.in ?? null;
    const { nextIn, queued } = this.hint;
    return queued !== null && (nextIn === null || queued < nextIn) ? queued : nextIn;
  }

  /** Remembers a tempo the analyser is sure of, once every 10 s per song. */
  noteTempo({ tempo }) {
    const at = this.#position();
    if (!at || !this.memory || !tempo.locked || tempo.confidence < TEMPO_CONFIDENCE) return;
    const t = this.now();
    if (t - (this.tempoNotedAt.get(at.key) ?? -Infinity) < TEMPO_EVERY_MS) return;
    this.tempoNotedAt.set(at.key, t);
    this.memory.recordTempo(at.key, tempo.bpm);
  }

  #position() {
    const song = this.nowPlaying?.current;
    if (!song) return null;
    const position = this.nowPlaying.positionAt(this.wall());
    return position == null ? null : { key: song.key, position };
  }

  #nextDrop(at) {
    return at && this.memory ? this.memory.nextDrop(at.key, at.position) : null;
  }

  // Known only after a song has been studied in full; undefined before that.
  #isBiggestDrop(key, position) {
    const map = this.memory.get(key)?.map;
    if (!map?.drops?.length || !(map.coverage >= TRUSTED_COVERAGE)) return undefined;
    const biggest = map.drops.reduce((a, b) => (b.strength > a.strength ? b : a));
    return Math.abs(biggest.at - position) <= KNOWN_DROP_WITHIN_S;
  }

  // A remembered drop plays on time even when the live listener misses it.
  #playRememberedDrop(at, time, biggest) {
    this.dropPlayed = true;
    this.lastDrop = { ...at, at: this.wall() };
    this.play({ type: 'drop', time, strength: REMEMBERED_STRENGTH, remembered: true, biggest });
  }
}
