// How many times an event has already repeated at one regular spacing before time `t`.
// `items` are earlier events { t, size, level? } (size: how sharp, level: how loud the music was); a spacing d counts when events of a similar size and level sit at t-d, t-2d, t-3d, ... (each within a tolerance).
// With a known bar length the spacing must be 1, 2 or 4 bars (a kick on every beat is not an accent); without one, at least 2 s.
// Returns the longest such run, 0..max.
const MAX_SPACING = 20;
const UNKNOWN_MIN_SPACING = 2;
const BAR_MULTIPLES = [1, 2, 4];
const BAR_TOLERANCE = 0.08;
const SIZE_RATIO = 2;

export function repeatRun(items, t, size, max = 3, bar = 0, level = size) {
  const like = (a, b) => a <= SIZE_RATIO * b && b <= SIZE_RATIO * a;
  const similar = (item) => like(item.size, size) && like(item.level ?? item.size, level);
  let best = 0;
  for (const a of items) {
    const d = t - a.t;
    if (d > MAX_SPACING || !similar(a)) continue;
    if (bar > 0) {
      if (!BAR_MULTIPLES.some((m) => Math.abs(d / (m * bar) - 1) <= BAR_TOLERANCE)) continue;
    } else if (d < UNKNOWN_MIN_SPACING) continue;
    const tol = Math.max(0.1, 0.04 * d);
    let run = 1;
    while (run < max && items.some((x) => Math.abs(x.t - (t - (run + 1) * d)) <= tol && similar(x))) run++;
    if (run > best) {
      best = run;
      if (best >= max) break;
    }
  }
  return best;
}
