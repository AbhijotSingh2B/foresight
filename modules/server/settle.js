// Calls `fn` once a value has stopped changing for `waitMs`, one wait per key, so a dragged slider
// gives one event log line (its final value) instead of one per step.
export function settled(fn, { waitMs = 1000, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const timers = new Map();
  return (key, ...args) => {
    if (timers.has(key)) clearTimer(timers.get(key));
    const timer = setTimer(() => {
      timers.delete(key);
      fn(...args);
    }, waitMs);
    timer?.unref?.();
    timers.set(key, timer);
  };
}
