export const GRID_RATE = 94;

export function median(values) {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function percentile(values, fraction) {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
}

export function prefixSums(values) {
  const sums = new Float64Array(values.length + 1);
  for (let i = 0; i < values.length; i++) sums[i + 1] = sums[i] + values[i];
  return sums;
}

export function clamp(value, low, high) {
  return value < low ? low : value > high ? high : value;
}

/** Moving average over heard cells only; unheard cells come out as 0. */
export function maskedMean(values, heard, half) {
  const n = values.length;
  const masked = new Float64Array(n);
  for (let i = 0; i < n; i++) masked[i] = heard[i] ? values[i] : 0;
  const sums = prefixSums(masked);
  const counts = prefixSums(heard);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!heard[i]) continue;
    const from = Math.max(0, i - half);
    const to = Math.min(n, i + half + 1);
    out[i] = (sums[to] - sums[from]) / (counts[to] - counts[from]);
  }
  return out;
}

export function boxBlur(values, half) {
  if (half === 0) return values;
  const sums = prefixSums(values);
  const n = values.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const from = Math.max(0, i - half);
    const to = Math.min(n, i + half + 1);
    out[i] = (sums[to] - sums[from]) / (to - from);
  }
  return out;
}
