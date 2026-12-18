const GENRE_EVERY_S = 5;

/** Decides which light system runs: a pick for this song, a remembered one, or Auto. */
export class AutoSystem {
  constructor({ picker = null, genres = null, memory = null, ids = [] }) {
    Object.assign(this, { picker, genres, memory, ids });
    this.manual = null;
    this.key = null;
    this.auto = { system: 'concert', reason: 'not sure yet' };
    this.genreAt = -Infinity;
  }

  choose(id) {
    if (id !== 'auto' && !this.ids.includes(id)) return;
    this.manual = id === 'auto' ? null : id;
    if (id === 'auto' && this.remembered) this.memory.setSystem(this.key, null);
  }

  remember(on) {
    if (!this.key || !this.memory) return;
    if (on && this.manual) this.memory.setSystem(this.key, this.manual);
    else if (!on) {
      this.memory.setSystem(this.key, null);
      this.manual = null;
    }
  }

  get remembered() {
    const id = this.key && this.memory?.get(this.key)?.system;
    return this.ids.includes(id) ? id : null;
  }

  hear(event) {
    this.picker?.hear(event);
  }

  /** Called once a frame; returns the system to show. */
  update(song, music) {
    const key = song?.title ? song.key : null;
    if (key !== this.key) {
      if (key) {
        this.manual = null;
        this.picker?.newSong();
      }
      this.key = key;
      this.genreAt = -Infinity;
    }
    if (key && this.genres && music.time - this.genreAt >= GENRE_EVERY_S) {
      this.genreAt = music.time;
      const found = this.genres.get(song);
      if (found) this.picker?.setGenres(found);
    }
    if (this.picker) {
      this.auto = this.picker.update(music);
      if (this.auto.kind) this.pickNote = `Auto ${this.auto.kind} -> ${this.auto.system} (${this.auto.reason}): ${this.picker.explain()}`;
    }
    return this.state().active;
  }

  state() {
    const { manual, remembered } = this;
    const ready = this.ids.includes(this.auto.system);
    const active = manual ?? remembered ?? (ready ? this.auto.system : 'concert');
    const by = manual && manual !== remembered ? 'you' : remembered ? 'remembered' : 'auto';
    return { choice: by === 'auto' ? 'auto' : active, active, by, reason: ready ? this.auto.reason : `${this.auto.system} would fit, but isn't finished yet`, remembered, canRemember: Boolean(this.key && this.memory) };
  }
}
