// A slow, moody R&B groove for tests: soft kick, backbeat, 8th hats, a repeated accent and lone drum hits.
const TWO_PI = 2 * Math.PI;

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * options: bpm, rate, seconds, accentEvery (bars, 0 = none; a loud snare+tom+crash fill on the last eighth of that bar),
 * accentFrom (bar), lone: [{ at: seconds, kind: 'tom'|'crash'|'both', gain }], seed.
 * Returns { samples, rate, bar, accents: [times], lone: [times] }.
 */
export function makeGroove({ bpm = 102, rate = 48000, seconds = 100, accentEvery = 2, accentFrom = 2, accentGain = 1, sparse = false, lone = [], hats = 8, seed = 3, kickSteps = null, snareBeats = [1, 3], hatSteps = null, bassSteps = null } = {}) {
  const beat = 60 / bpm;
  const bar = 4 * beat;
  const random = seeded(seed);
  const noise = () => random() * 2 - 1;
  const length = Math.round(seconds * rate);
  const mix = new Float64Array(length);

  function voice(start, duration, gain, at) {
    const first = Math.round(start * rate);
    const count = Math.round(duration * rate);
    const fade = Math.round(0.02 * rate);
    for (let n = 0; n < count && first + n < length; n++) {
      const left = count - n;
      mix[first + n] += gain * (left < fade ? (left / fade) ** 2 : 1) * at(n / rate);
    }
  }
  const kick = (t0, g) => {
    let phase = 0;
    voice(t0, 0.5, g, (t) => {
      phase += (TWO_PI * (48 + 90 * Math.exp(-t / 0.03))) / rate;
      return Math.sin(phase) * (1 - Math.exp(-t / 0.001)) * Math.exp(-t / 0.14);
    });
  };
  const bass = (t0, f, g) => {
    let phase = 0;
    voice(t0, 0.9, g, (t) => {
      phase += (TWO_PI * f) / rate;
      return (Math.sin(phase) + 0.3 * Math.sin(2 * phase)) * Math.min(1, t / 0.01) * Math.exp(-t / 0.4);
    });
  };
  const snare = (t0, g) => {
    let low = 0;
    let prev = 0;
    let phase = 0;
    voice(t0, 0.35, g, (t) => {
      const raw = noise();
      low += 0.5 * (raw - prev - low);
      prev = raw;
      phase += (TWO_PI * (180 + 40 * Math.exp(-t / 0.02))) / rate;
      return Math.min(1, t / 0.001) * (0.7 * low * Math.exp(-t / 0.07) + 0.35 * Math.sin(phase) * Math.exp(-t / 0.06));
    });
  };
  const hat = (t0, g) => {
    let prev = 0;
    voice(t0, 0.08, g, (t) => {
      const raw = noise();
      const v = raw - prev;
      prev = raw;
      return v * Math.min(1, t / 0.0006) * Math.exp(-t / 0.015);
    });
  };
  const tom = (t0, g) => {
    let phase = 0;
    voice(t0, 0.5, g, (t) => {
      phase += (TWO_PI * (110 + 70 * Math.exp(-t / 0.05))) / rate;
      return (Math.sin(phase) + 0.35 * Math.sin(2.3 * phase)) * Math.min(1, t / 0.002) * Math.exp(-t / 0.16) + 0.25 * noise() * Math.exp(-t / 0.01);
    });
  };
  const crash = (t0, g) => {
    let prev = 0;
    voice(t0, 1.6, g, (t) => {
      const raw = noise();
      const v = raw - 0.6 * prev;
      prev = raw;
      return v * Math.min(1, t / 0.002) * Math.exp(-t / 0.5);
    });
  };
  const pad = (t0, seconds_, g, freqs) => {
    const phases = freqs.map(() => 0);
    voice(t0, seconds_, g, (t) => {
      let sum = 0;
      freqs.forEach((f, i) => {
        phases[i] += (TWO_PI * f) / rate;
        sum += Math.sin(phases[i]) + 0.4 * Math.sin(2 * phases[i]);
      });
      return sum * Math.min(1, t / 0.3);
    });
  };

  const bars = Math.floor(seconds / bar);
  const accents = [];
  const roots = [55, 55, 65.41, 49];
  for (let b = 0; b < bars; b++) {
    const t0 = b * bar;
    if (kickSteps) for (const k of kickSteps) kick(t0 + k * beat, 0.6);
    else {
      kick(t0, 0.55);
      if (!sparse) kick(t0 + 2.5 * beat, 0.4);
    }
    const root = roots[Math.floor(b / 2) % 4];
    if (bassSteps) for (const k of bassSteps) bass(t0 + k * beat, root, 0.3);
    else {
      bass(t0 + 0.02, root, 0.3);
      if (!sparse) bass(t0 + 2 * beat, root, 0.22);
    }
    for (const sb of snareBeats) snare(t0 + sb * beat, 0.22);
    if (hatSteps) for (const k of hatSteps) hat(t0 + k * beat, 0.08);
    else {
      const per = hats / 4;
      for (let k = 0; k < 4 * per; k++) hat(t0 + (k / per) * beat, k % per ? 0.04 : 0.08);
    }
    if (b % 2 === 0) pad(t0, 2 * bar, 0.05, [220, 277.18, 329.63]);
    if (accentEvery > 0 && b >= accentFrom && (b - accentFrom) % accentEvery === accentEvery - 1) {
      const at = t0 + 3.5 * beat;
      snare(at, 0.7 * accentGain);
      tom(at, 0.5 * accentGain);
      crash(at, 0.22 * accentGain);
      accents.push(at);
    }
  }
  const loneTimes = [];
  for (const { at, kind = 'both', gain = 1 } of lone) {
    if (kind !== 'crash') tom(at, 0.9 * gain);
    if (kind !== 'tom') crash(at, 0.3 * gain);
    loneTimes.push(at);
  }
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(mix[i]));
  const scale = 0.8 / Math.max(peak, 1);
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) samples[i] = mix[i] * scale;
  return { samples, rate, bar, beat, accents, lone: loneTimes };
}
