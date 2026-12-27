import { DELAY_DEFAULT, DELAY_RANGE, History, LagEase, NOTHING_YET } from '../lookahead.js';

const MAX_PENDING_EVENTS = 256;
const FIRST_STEP_S = 0.025;

export const validSeconds = (v) => typeof v === 'number' && Number.isFinite(v) && v >= DELAY_RANGE.min && v <= DELAY_RANGE.max;

/**
 * Delayed mode: the show is drawn for what the listener hears, `lag` seconds behind the analyser.
 * Keeps the delay in force, the events and music still on their way to the listener, and what is heard now (`now`).
 */
export class Heard {
  /** `deliver(event, time, early)` gets each waiting event when it is heard; `changed(info)` when the delay goes on or off, or its problem changes. */
  constructor({ store, guard, deliver, changed }) {
    Object.assign(this, { store, guard, deliver, changed });
    const saved = store.data.delay;
    this.info = { on: saved?.on === true, seconds: validSeconds(saved?.seconds) ? saved.seconds : DELAY_DEFAULT, ready: false, input: '', output: '', problem: '' };
    this.now = null; // { time, view }: what the listener hears this frame; null when there is no lag
    this.ease = new LagEase();
    this.history = new History();
    this.pending = [];
    this.lastT = NaN;
    this.lastH = -Infinity;
    this.reported = 'false|';
  }

  get lag() {
    return this.ease.lag;
  }

  /** Seconds the listener is behind the analyser: the chosen delay once the helper says it works, else 0. */
  get wanted() {
    const { on, ready, seconds } = this.info;
    return on && ready && validSeconds(seconds) ? seconds : 0;
  }

  /** Light timing in ms and the mode in force. */
  get timing() {
    const { live = 0, delayed = 0 } = this.store.data.timing ?? {};
    return { live, delayed, mode: this.wanted > 0 ? 'delayed' : 'live' };
  }

  /** The lag the show is drawn at: the delay plus the timing offset (a later light is drawn for an earlier sound). */
  get lagTarget() {
    const { mode, live, delayed } = this.timing;
    const offsetMs = mode === 'delayed' ? delayed : Math.max(0, live);
    return Math.max(0, this.wanted + offsetMs / 1000);
  }

  /** Whether events have to wait before they are heard. */
  get delaying() {
    return this.lag > 0 || this.wanted > 0 || this.pending.length > 0;
  }

  /** What the capture says about its delay. */
  update(info) {
    if (!info || typeof info !== 'object') return;
    const next = { ...this.info };
    if (typeof info.on === 'boolean') next.on = info.on;
    if (validSeconds(info.seconds)) next.seconds = info.seconds;
    next.ready = info.ready === true;
    next.input = typeof info.input === 'string' ? info.input : '';
    next.output = typeof info.output === 'string' ? info.output : '';
    next.problem = typeof info.problem === 'string' ? info.problem : info.problem ? String(info.problem) : '';
    this.info = next;
    this.report();
  }

  /** Reports once when Delayed mode goes on or off, or its problem changes. */
  report() {
    const { on, seconds, problem } = this.info;
    const key = `${on}|${problem}`;
    if (key === this.reported) return;
    this.reported = key;
    this.changed({ on, seconds, problem });
  }

  /** Holds an event until the listener hears it, at `at`. */
  wait(event, at, early) {
    if (this.pending.length >= MAX_PENDING_EVENTS) this.pending.shift();
    this.pending.push({ event, at, early });
  }

  /** Seconds from `h` to the nearest drop on its way to the listener, or null. */
  queuedDropIn(h) {
    let soonest = null;
    for (const { event, at } of this.pending) if (event.type === 'drop' && (soonest === null || at - h < soonest)) soonest = Math.max(0, at - h);
    return soonest;
  }

  /** Moves the lag towards the delay in force and works out what the listener hears this frame; null when there is no lag. */
  step(t, analyser) {
    const dt = Number.isFinite(this.lastT) ? t - this.lastT : FIRST_STEP_S;
    this.lastT = t;
    this.ease.target = this.lagTarget;
    if (this.wanted > 0 || this.ease.target > 0 || this.lag > 0) {
      this.guard('delay', () => this.history.record(t, analyser, analyser.tempo.beatAt(analyser.time)));
      this.ease.step(dt);
    }
    if (this.lag <= 0) {
      // Back to plain "now": anything still waiting is due.
      this.#deliverDue(Infinity);
      this.history.clear();
      this.now = null;
      this.lastH = -Infinity;
      return null;
    }
    const time = Math.max(t - this.lag, this.lastH);
    this.lastH = time;
    this.#deliverDue(time);
    this.now = { time, view: this.history.at(time) ?? NOTHING_YET };
    return this.now;
  }

  // Delivers every waiting event whose heard time has come (all of them when `heardTime` is Infinity).
  #deliverDue(heardTime) {
    let n = 0;
    while (n < this.pending.length && this.pending[n].at <= heardTime) n++;
    for (const { event, at, early } of this.pending.splice(0, n)) this.deliver(event, at, early);
  }
}
