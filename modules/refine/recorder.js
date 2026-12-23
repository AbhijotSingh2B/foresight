import { GRID_RATE, median } from './util.js';

export const FIELDS = ['loud', 'bass', 'low', 'mid', 'high', 'air', 'onset', 'kick'];
const IMPULSE = FIELDS.map((name) => name === 'onset' || name === 'kick');
const WIDTH = FIELDS.length;

const MAX_CELLS = 20 * 60 * GRID_RATE;
const RUN_FRAME_LIMIT = Math.ceil(MAX_CELLS * 1.2);
const JUMP_SECONDS = 0.75;
const JUMP_HOLD_SECONDS = 0.5;
const JUMP_AGREEMENT_SECONDS = 0.6;
const TAIL_TRIM_SECONDS = 0.2;
const REFERENCE_FRAMES = 256;
const MAX_FILLED_CELLS = 3;

/** Frames of one continuous stretch of playback, all sharing one offset between audio time and song position. */
class Run {
  constructor(id) {
    this.id = id;
    this.size = 0;
    this.times = new Float64Array(512);
    this.offsets = new Float64Array(512);
    this.values = new Float32Array(512 * WIDTH);
  }

  push(frame, offset) {
    const i = this.#reserve();
    this.times[i] = frame.time;
    this.offsets[i] = offset;
    for (let f = 0; f < WIDTH; f++) this.values[i * WIDTH + f] = frame[FIELDS[f]] || 0;
  }

  append(other) {
    for (let j = 0; j < other.size; j++) {
      const i = this.#reserve();
      this.times[i] = other.times[j];
      this.offsets[i] = other.offsets[j];
      this.values.set(other.values.subarray(j * WIDTH, (j + 1) * WIDTH), i * WIDTH);
    }
  }

  dropFrom(time) {
    while (this.size > 0 && this.times[this.size - 1] >= time) this.size--;
  }

  offset() {
    return median(this.offsets.subarray(0, this.size));
  }

  recentOffset() {
    return median(this.offsets.subarray(Math.max(0, this.size - REFERENCE_FRAMES), this.size));
  }

  #reserve() {
    if (this.size === this.times.length) {
      const bigger = (source) => {
        const copy = new source.constructor(source.length * 2);
        copy.set(source);
        return copy;
      };
      this.times = bigger(this.times);
      this.offsets = bigger(this.offsets);
      this.values = bigger(this.values);
    }
    return this.size++;
  }
}

/** Per-cell measurements on a fixed grid; runOf is 0 where nothing was heard. */
class Grid {
  constructor(cells) {
    this.cells = cells;
    this.used = 0;
    this.fields = FIELDS.map(() => new Float32Array(cells));
    this.runOf = new Uint32Array(cells);
  }

  clone() {
    const copy = new Grid(this.cells);
    copy.used = this.used;
    this.fields.forEach((values, f) => copy.fields[f].set(values));
    copy.runOf.set(this.runOf);
    return copy;
  }

  write(run, offset) {
    let previous = -1;
    for (let i = 0; i < run.size; i++) {
      const cell = Math.round((run.times[i] + offset) * GRID_RATE);
      if (cell < 0 || cell >= MAX_CELLS) {
        previous = -1;
        continue;
      }
      this.#ensure(cell);
      const base = i * WIDTH;
      // The frame rate is a hair below the grid rate, so a cell is now and then skipped.
      if (previous >= 0 && cell - previous > 1 && cell - previous <= MAX_FILLED_CELLS + 1) {
        for (let c = previous + 1; c < cell; c++) this.#put(c, run, base, true);
      }
      this.#put(cell, run, base, false);
      previous = cell;
    }
  }

  #put(cell, run, base, filler) {
    const sameRun = this.runOf[cell] === run.id;
    for (let f = 0; f < WIDTH; f++) {
      const value = filler && IMPULSE[f] ? 0 : run.values[base + f];
      this.fields[f][cell] = sameRun ? Math.max(this.fields[f][cell], value) : value;
    }
    this.runOf[cell] = run.id;
    if (cell >= this.used) this.used = cell + 1;
  }

  #ensure(cell) {
    if (cell < this.cells) return;
    const cells = Math.min(MAX_CELLS, Math.max(cell + 1, this.cells * 2));
    const grown = new Grid(cells);
    grown.used = this.used;
    this.fields.forEach((values, f) => grown.fields[f].set(values));
    grown.runOf.set(this.runOf);
    this.cells = cells;
    this.fields = grown.fields;
    this.runOf = grown.runOf;
  }
}

export class SongRecorder {
  #grid = new Grid(GRID_RATE * 300);
  #active = null;
  #candidate = null;
  #nextId = 1;
  #reference = 0;

  add(frame, position) {
    if (position == null || !Number.isFinite(position) || !Number.isFinite(frame.time)) return;
    const offset = position - frame.time;
    const active = this.#active;
    if (!active) {
      this.#active = new Run(this.#nextId++);
      this.#active.push(frame, offset);
      this.#reference = offset;
      return;
    }
    if (active.size > RUN_FRAME_LIMIT) return;
    if (Math.abs(offset - this.#reference) <= JUMP_SECONDS) {
      if (this.#candidate) {
        active.append(this.#candidate);
        this.#candidate = null;
      }
      active.push(frame, offset);
      if (active.size <= 16 || active.size % 16 === 0) this.#reference = active.recentOffset();
      return;
    }
    this.#considerJump(frame, offset);
  }

  /** Share of the song heard; pass a snapshot() you already have to save building another. */
  coverage(duration, grid = this.#view()) {
    if (!(duration > 0)) return 0;
    const limit = Math.min(grid.used, Math.floor(duration * GRID_RATE));
    let heard = 0;
    for (let c = 0; c < limit; c++) if (grid.runOf[c] > 0) heard++;
    return Math.min(1, heard / (duration * GRID_RATE));
  }

  clear() {
    this.#grid = new Grid(GRID_RATE * 300);
    this.#active = null;
    this.#candidate = null;
    this.#nextId = 1;
  }

  /** The grid with the run in progress applied; read-only for refineSong. */
  snapshot() {
    return this.#view();
  }

  #view() {
    if (!this.#active || this.#active.size === 0) return this.#grid;
    const view = this.#grid.clone();
    view.write(this.#active, this.#active.offset());
    return view;
  }

  #considerJump(frame, offset) {
    let candidate = this.#candidate;
    if (candidate && Math.abs(offset - candidate.offset()) > JUMP_AGREEMENT_SECONDS) candidate = null;
    if (!candidate) candidate = this.#candidate = new Run(0);
    candidate.push(frame, offset);
    if (frame.time - candidate.times[0] < JUMP_HOLD_SECONDS) return;
    // Frames just before a seek may still carry the old position, so the old run loses its tail.
    this.#active.dropFrom(candidate.times[0] - TAIL_TRIM_SECONDS);
    this.#grid.write(this.#active, this.#active.offset());
    candidate.id = this.#nextId++;
    this.#active = candidate;
    this.#candidate = null;
    this.#reference = candidate.offset();
  }
}
