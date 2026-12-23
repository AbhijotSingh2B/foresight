export const GRID_RATE = 94;

/**
 * Puts the value that sorting would put at index k there, with nothing larger before it.
 * Linear time: a full sort of a whole song's cells takes too long for one study step. No NaNs.
 */
function select(list, k) {
  let low = 0;
  let high = list.length - 1;
  while (low < high) {
    const pivot = list[(low + high) >> 1];
    let i = low;
    let j = high;
    while (i <= j) {
      while (list[i] < pivot) i++;
      while (list[j] > pivot) j--;
      if (i > j) break;
      const swap = list[i];
      list[i++] = list[j];
      list[j--] = swap;
    }
    if (k <= j) high = j;
    else if (k >= i) low = i;
    else break;
  }
  return list[k];
}

export function median(values) {
  if (values.length === 0) return 0;
  const list = new Float64Array(values);
  const mid = list.length >> 1;
  const upper = select(list, mid);
  if (list.length % 2) return upper;
  let lower = list[0];
  for (let i = 1; i < mid; i++) if (list[i] > lower) lower = list[i];
  return (lower + upper) / 2;
}

export function percentile(values, fraction) {
  if (values.length === 0) return 0;
  return select(new Float64Array(values), Math.min(values.length - 1, Math.floor(fraction * values.length)));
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
