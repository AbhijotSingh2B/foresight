export const FPS = 40;

export function fakeMusic({ bpm = 128, moment = 'groove', build = 0, levels } = {}) {
  const period = 60 / bpm;
  return {
    levels: { bass: 0.6, low: 0.5, mid: 0.4, high: 0.3, air: 0.2, ...levels },
    moment,
    build,
    tempo: { bpm, period, confidence: 1, locked: true, beatAt: (t) => t / period },
  };
}

export function rgbMean(rgb) {
  let sum = 0;
  for (let i = 0; i < rgb.length; i++) sum += rgb[i];
  return sum / rgb.length;
}

export function seededRandom(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Independent flash counter: zig-zag over the series of means with a 0.1
// threshold, then count each up-swing that follows a down-swing and starts
// below 0.8. Returns the time of the first sample where each rise reaches 0.1.
export function flashTimes(times, means) {
  const found = [];
  let direction = 0;
  let low = 0;
  let high = 0;
  for (let i = 1; i < means.length; i++) {
    const v = means[i];
    if (direction === 0) {
      if (v < means[low]) low = i;
      if (v > means[high]) high = i;
      if (v - means[low] >= 0.1) {
        direction = 1;
        high = i;
      } else if (means[high] - v >= 0.1) {
        direction = -1;
        low = i;
      }
    } else if (direction === 1) {
      if (v > means[high]) high = i;
      else if (means[high] - v >= 0.1) {
        direction = -1;
        low = i;
      }
    } else if (v < means[low]) {
      low = i;
    } else if (v - means[low] >= 0.1) {
      direction = 1;
      high = i;
      if (means[low] < 0.8) found.push(times[i]);
    }
  }
  return found;
}

export function worstWindow(flashes, limitAt) {
  let worst = 0;
  for (let i = 0; i < flashes.length; i++) {
    let count = 0;
    for (let j = 0; j <= i; j++) if (flashes[i] - flashes[j] < 1) count++;
    worst = Math.max(worst, count - limitAt(flashes[i]));
  }
  return worst;
}
