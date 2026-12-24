import { load, save } from './store.js';

export const MODES = ['auto', 'full', 'light'];
const SLOW_FRAME_MS = 25;
const ALWAYS_SLOW_MS = 40; // even a screen held at 30 frames a second is quicker than this
const THROTTLED_MS = 200; // the browser has set the page aside (covered window); that says nothing about the device
const SLOW_SHARE = 0.2;
const CHECK_MS = 5000;
const REST_MS = 25_000; // between two good checks: watching costs a little too

/** The device's own steady frame time: 16 ms, or 33 ms when a phone saves battery. */
const steady = (times) => [...times].sort((a, b) => a - b)[Math.floor(times.length / 5)];

/** Judges 5 s checks: true once two in a row had more than a fifth of their frames clearly late. */
export class FrameJudge {
  #bad = 0;

  check(frameTimes) {
    if (!frameTimes.length || steady(frameTimes) > THROTTLED_MS) return false;
    const limit = steady(frameTimes) > ALWAYS_SLOW_MS ? 0 : Math.max(SLOW_FRAME_MS, steady(frameTimes) * 1.5);
    const slow = frameTimes.filter((ms) => ms > limit).length;
    this.#bad = slow / frameTimes.length > SLOW_SHARE ? this.#bad + 1 : 0;
    return this.#bad >= 2;
  }

  get suspicious() {
    return this.#bad > 0;
  }
}

/** Full or Light for this device. Auto starts Full and drops to Light, until a reload, when the page stutters. */
export function createPerformance({ onChange = () => {}, onDropped = () => {}, requestFrame = (fn) => requestAnimationFrame(fn), wait = (fn, ms) => setTimeout(fn, ms), isHidden = () => document.hidden } = {}) {
  let mode = load('performance', 'auto');
  if (!MODES.includes(mode)) mode = 'auto';
  let dropped = false;
  let watching = false;
  const judge = new FrameJudge();

  const isLight = () => mode === 'light' || (mode === 'auto' && dropped);

  function watch() {
    if (watching || mode !== 'auto' || dropped) return;
    watching = true;
    const times = [];
    let first = null;
    let last = null;
    const step = (now) => {
      if (isHidden() || mode !== 'auto') return finish(null);
      first ??= now;
      if (last !== null) times.push(now - last);
      last = now;
      if (now - first >= CHECK_MS) return finish(times);
      requestFrame(step);
    };
    requestFrame(step);
  }

  function finish(times) {
    watching = false;
    if (times && judge.check(times)) {
      dropped = true;
      onChange(true);
      onDropped();
      return;
    }
    wait(watch, times && judge.suspicious ? 0 : REST_MS);
  }

  return {
    get mode() {
      return mode;
    },
    get light() {
      return isLight();
    },
    choose(next) {
      const before = isLight();
      mode = next;
      dropped = false;
      save('performance', next);
      if (isLight() !== before) onChange(isLight());
      watch();
    },
    watch,
  };
}
