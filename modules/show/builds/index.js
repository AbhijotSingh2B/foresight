import chase from './chase.js';
import classic from './classic.js';
import converge from './converge.js';
import heat from './heat.js';
import pulse from './pulse.js';
import rise from './rise.js';
import stack from './stack.js';
import { clamp, clamp01, finiteOr } from '../util.js';

// Build-up looks. Each is { id, name, render(out, c, state) } and fills `out` (linear RGB, 3 floats per LED)
// for one frame of a build. `c.p` (0..1) is how far into the build we are and only ever grows; `c.bar` counts
// bars, `c.beatPhase` and `c.dBeat` follow the beat. Motion advances by beats, never by seconds.
// Add a look by adding a file and listing it here.
export const BUILD_LOOKS = [classic, rise, chase, pulse, heat, converge, stack];

const BAR_BEATS = 4;
const BAR_TIME = 10; // bars for the elapsed-time estimate to reach 63%
const CREEP = 0.004; // progress per second that never stops, so a long build never plateaus
const TOP = 0.995;

/**
 * Which look a build gets: from the song and the build's number in it, never the one before.
 * `previous` is an index (or -1). The same song and number always give the same look.
 */
export function pickBuildLook(songKey, number, previous = -1, count = BUILD_LOOKS.length) {
  let h = 2166136261;
  for (const ch of `${songKey ?? ''}#${number}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  let index = h % count;
  if (index === previous) index = (index + 1 + ((h >>> 8) % (count - 1))) % count;
  return index;
}

/**
 * One build-up from first rise to drop. How long it will be is not known live, so progress comes from the
 * bars gone by and the rise the listener measured, whichever says more; with a known drop time it is just
 * the share of the time gone. It never goes back and never stops growing.
 */
export class BuildRun {
  constructor(looks = BUILD_LOOKS) {
    this.looks = looks;
    this.number = 0;
    this.song = undefined;
    this.force = null; // a look index to play every time (for tests and previews)
    this.index = -1;
    this.active = false;
    this.reset();
  }

  reset() {
    this.p = 0;
    this.started = 0;
    this.lastBeat = NaN;
    this.bar = 0;
    this.beats = 0;
    this.state = {};
    this.ctx = { n: 0, p: 0, bar: 0, bars: 0, beat: 0, beatPhase: 0, dBeat: 0, pos: null, dist: null, main: null, accent: null, left: null };
  }

  get look() {
    return this.looks[this.index];
  }

  /** Starts a build (the first frame it is seen). `song` is the song's key, or null. */
  start(t, song, forced = this.force) {
    this.number = song === this.song ? this.number + 1 : 1;
    this.song = song;
    this.index = forced !== null ? forced : pickBuildLook(song, this.number, this.index, this.looks.length);
    this.reset();
    this.started = t;
    this.active = true;
  }

  stop() {
    this.active = false;
  }

  /** Advances one frame; `c` is the system's frame data. Returns the look's context. */
  frame(c, { left = null, main, accent }) {
    const x = this.ctx;
    const dt = clamp(finiteOr(c.dt, 0.025), 0, 0.2);
    const elapsed = Math.max(0, c.t - this.started);
    const dBeat = Number.isFinite(this.lastBeat) ? clamp(c.beat - this.lastBeat, 0, 2) : 0;
    this.lastBeat = c.beat;
    this.beats += dBeat;
    const bars = this.beats / BAR_BEATS;
    let target;
    if (left !== null && Number.isFinite(left) && left >= 0 && elapsed + left > 0.5) {
      target = elapsed / (elapsed + left);
    } else {
      const byBars = 1 - Math.exp(-bars / BAR_TIME);
      target = 0.4 * byBars + 0.6 * clamp01(c.build) * Math.min(1, 0.5 + byBars);
    }
    this.p = Math.min(TOP, Math.max(this.p + CREEP * dt, target));
    x.n = c.n;
    x.p = this.p;
    x.bars = bars;
    x.bar = Math.floor(bars);
    x.beat = c.beat;
    x.beatPhase = c.beatPhase;
    x.dBeat = dBeat;
    x.pos = c.pos;
    x.dist = c.dist;
    x.main = main;
    x.accent = accent;
    x.left = left;
    return x;
  }

  render(out, c, colours) {
    const x = this.frame(c, colours);
    this.look.render(out, x, this.state);
    return x;
  }
}
