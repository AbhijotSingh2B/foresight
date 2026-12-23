// A calm system borrows a louder one for the energetic stretches of a song, then takes the strip back.
// The chosen system stays what the owner (or Auto) picked; only who draws changes.

/** Which systems borrow, and what from: for a drop, and for a new part that comes in loud. */
const BORROWS = { flow: { drop: 'concert', section: 'club' } };

const HOLD = 8; // Seconds at least, a few bars, before handing back.
const LONGEST = 32; // A song that never calms down still gets its own system back.
const REST = 12; // Seconds after handing back before a new part may borrow again. A drop always may.
const DUE_WITHIN = 6; // Borrow this long before a known drop, so the guest draws the run-up.
const LOUD = 0.55;

const loudness = ({ bass = 0, low = 0, mid = 0, high = 0 } = {}) => 0.3 * bass + 0.3 * low + 0.3 * mid + 0.1 * high;

export class EnergyGuest {
  constructor() {
    this.reset();
  }

  reset() {
    this.id = null; // the borrowed system, or null
    this.since = 0;
    this.restUntil = -Infinity;
    this.moment = '';
    this.loud = 0;
    this.due = null;
  }

  /** An event, before the drawing system gets it. */
  hear(chosen, event, t) {
    const from = BORROWS[chosen];
    if (!from) return;
    if (event?.type === 'drop' && event.size !== 'small') this.#borrow(from.drop, t);
    else if (event?.type === 'section' && !this.id && t >= this.restUntil && this.#isLoud()) this.#borrow(from.section, t);
  }

  drop(chosen, t) {
    this.hear(chosen, { type: 'drop' }, t);
  }

  dropDueIn(seconds) {
    this.due = Number.isFinite(seconds) ? seconds : null;
  }

  /** Once a frame: who should draw. */
  pick(chosen, t, music) {
    const from = BORROWS[chosen];
    if (!from) return chosen;
    const moment = music?.moment ?? '';
    const entered = moment !== this.moment;
    this.moment = moment;
    this.loud = loudness(music?.levels);
    const coming = this.due !== null && this.due > 0 && this.due <= DUE_WITHIN;
    if (coming || (entered && moment === 'drop')) this.#borrow(from.drop, t);
    else if (this.id && this.#over(t, coming)) this.#handBack(t);
    return this.id ?? chosen;
  }

  #isLoud() {
    return this.moment !== 'calm' && this.moment !== 'silence' && this.loud >= LOUD;
  }

  #over(t, coming) {
    if (this.moment === 'silence') return true;
    const held = t - this.since;
    if (held >= LONGEST) return true;
    return held >= HOLD && !coming && this.moment !== 'build' && this.moment !== 'drop' && !this.#isLoud();
  }

  #borrow(id, t) {
    if (this.id === id) return;
    // A drop inside a borrowed part moves to the drop's system, and the stretch starts again.
    this.id = id;
    this.since = t;
  }

  #handBack(t) {
    this.id = null;
    this.restUntil = t + REST;
  }
}
