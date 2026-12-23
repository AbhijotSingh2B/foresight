// Microphone sync check: finds the Sync check clicks in the PC microphone's sound and works out how late the
// speaker is. Only click times leave this file; the sound itself is looked at once and never kept.

const ATTACK_S = 0.0005; // envelope follow time: fast enough to time a 2 ms rise
const FLOOR_S = 0.3; // room-noise follow time
const WARM_UP_S = 0.15; // learn the room before listening for clicks
const GAP_S = 0.2; // one click (and its echo) gives one time; clicks are 0.5 s apart
const OVER_FLOOR = 5;
const MIN_LEVEL = 0.004;

/** Streams 128-frame blocks; returns the frame numbers where a click starts. */
export class ClickFinder {
  constructor(sampleRate) {
    this.rate = sampleRate;
    this.attack = 1 - Math.exp(-1 / (ATTACK_S * sampleRate));
    this.follow = 1 - Math.exp(-1 / (FLOOR_S * sampleRate));
    this.env = 0;
    this.floor = 0;
    this.seen = 0;
    this.quietUntil = Math.round(WARM_UP_S * sampleRate);
  }

  push(samples, startFrame) {
    const found = [];
    for (let i = 0; i < samples.length; i++) {
      const frame = startFrame + i;
      this.env += (Math.abs(samples[i]) - this.env) * this.attack;
      this.seen++;
      const threshold = Math.max(this.floor * OVER_FLOOR, MIN_LEVEL);
      if (frame >= this.quietUntil && this.env > threshold) {
        found.push(frame);
        this.quietUntil = frame + Math.round(GAP_S * this.rate);
      } else if (frame >= this.quietUntil || this.seen <= WARM_UP_S * this.rate) {
        // Only room noise moves the floor, never a click or its tail.
        this.floor += (this.env - this.floor) * (this.seen <= WARM_UP_S * this.rate ? 1 / this.seen : this.follow);
      }
    }
    return found;
  }
}

const MIN_HEARD = 8;
const AGREE_S = 0.015; // clicks this close to the middle one count
const MIN_AGREE = 0.6; // share of the heard clicks that must agree
const EARLY_S = 0.05; // a click can seem this early (mic and click timing are not exact)

/**
 * clicks: when each click was played; onsets: when the microphone heard one (same audio clock, seconds).
 * delay: Delayed mode's seconds in force (0 in Live). inputLatency: the microphone's own lag.
 * Gives { ok, ms, heard, spreadMs } or { ok: false, problem: 'quiet' | 'noisy' | 'cable' }.
 * ms is how much later than the delay the sound is heard: the light timing that puts flashes on the clicks.
 */
export function measureLag({ clicks, onsets, delay = 0, inputLatency = 0, periodMs = 500 }) {
  const period = periodMs / 1000;
  const first = clicks[0];
  if (first === undefined) return { ok: false, problem: 'quiet' };
  // A click heard before the delay could have passed went straight to the speaker, not through the cable.
  if (delay >= 0.3 && onsets.filter((t) => t >= first && t < first + delay - EARLY_S).length >= 2) {
    return { ok: false, problem: 'cable' };
  }
  const lags = [];
  for (const t of onsets) {
    let best = null;
    for (const c of clicks) {
      const lag = t - c;
      if (lag >= delay - EARLY_S && lag < delay - EARLY_S + period && (best === null || lag < best)) best = lag;
    }
    if (best !== null) lags.push(best);
  }
  if (lags.length < MIN_HEARD) return { ok: false, problem: 'quiet' };
  const middle = median(lags);
  const agree = lags.filter((lag) => Math.abs(lag - middle) <= AGREE_S);
  if (agree.length < MIN_HEARD || agree.length < lags.length * MIN_AGREE) return { ok: false, problem: 'noisy' };
  const mean = agree.reduce((a, b) => a + b, 0) / agree.length;
  const spread = Math.max(...agree.map((lag) => Math.abs(lag - mean)));
  return { ok: true, ms: Math.round((mean - delay - inputLatency) * 1000), heard: agree.length, spreadMs: Math.round(spread * 1000) };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const signed = (ms) => `${ms > 0 ? '+' : ''}${ms} ms`;

const PROBLEMS = {
  quiet: "Couldn't hear enough clicks. Turn the speaker up or bring the PC closer to it, then try again.",
  noisy: "The clicks didn't line up. Try again with the room quieter.",
  cable: 'The clicks skipped the delay. Send this browser to CABLE Input, like the music, then try again.',
  denied: "The browser didn't allow the microphone. Allow it for this page, then try again.",
  unsupported: "This browser can't use the microphone here.",
};

/** The line shown after a measurement. `set` and `was` are the light timing after and before, in ms. */
export function micResultText(result, { set = 0, was = 0 } = {}) {
  if (!result.ok) return PROBLEMS[result.problem] ?? PROBLEMS.noisy;
  const heard = result.ms >= 0 ? `${result.ms} ms after` : `${-result.ms} ms before`;
  const limit = result.ms > set ? 'its limit, ' : '';
  return `Measured: you hear the sound ${heard} the lights. Light timing set to ${limit}${signed(set)} (was ${signed(was)}).`;
}
