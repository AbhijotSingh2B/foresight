const REPEAT_AFTER_MS = 5000;

/** `guard(name, fn)` runs fn; when it throws, the show carries on and the log gets one line per name every 5 s. */
export function makeGuard({ now, log }) {
  const errorAt = new Map();
  return (name, fn) => {
    try {
      return fn();
    } catch (err) {
      const t = now();
      if (t - (errorAt.get(name) ?? -Infinity) > REPEAT_AFTER_MS) {
        errorAt.set(name, t);
        log(`${name}: ${err.message}`);
      }
      return undefined;
    }
  };
}
