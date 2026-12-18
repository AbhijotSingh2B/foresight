const TWO_PI = 2 * Math.PI;
const PEAK_TARGET = 0.89;
const VOICE_FADE = 0.03;
const BASS_ROOTS = [55, 55, 65.41, 49];
const CHORDS = [
  [220, 261.63, 329.63],
  [174.61, 220, 261.63],
  [261.63, 329.63, 392],
  [196, 246.94, 293.66],
];

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Generated music for tests and demos: deterministic, with every voice enveloped so it never clicks.
export function makeTrack({ bpm = 128, rate = 48000, sections = [['groove', 8]], seed = 1 } = {}) {
  const beat = 60 / bpm;
  const random = seededRandom(seed);
  const noise = () => random() * 2 - 1;

  const plan = [];
  let cursor = 0;
  for (const [kind, bars] of sections) {
    plan.push({ kind, start: cursor, end: cursor + bars * 4 * beat, beats: Math.round(bars * 4) });
    cursor += bars * 4 * beat;
  }
  const duration = cursor;
  const length = Math.round(duration * rate);
  const mix = new Float64Array(length);

  // Renders `seconds` of a voice from `start`, fading the last VOICE_FADE so a cut tail cannot click.
  function voice(start, seconds, gain, sampleAt) {
    const first = Math.round(start * rate);
    const count = Math.round(seconds * rate);
    const fade = Math.min(count, Math.round(VOICE_FADE * rate));
    for (let n = 0; n < count && first + n < length; n++) {
      const left = count - n;
      const tail = left < fade ? (left / fade) ** 2 : 1;
      mix[first + n] += gain * tail * sampleAt(n / rate);
    }
  }

  function kick(start, gain) {
    let phase = 0;
    voice(start, 0.5, gain, (t) => {
      phase += (TWO_PI * (45 + 110 * Math.exp(-t / 0.03))) / rate;
      return Math.sin(phase) * (1 - Math.exp(-t / 0.0008)) * Math.exp(-t / 0.11);
    });
  }

  function bassNote(start, frequency, seconds, gain) {
    let phase = 0;
    voice(start, seconds, gain, (t) => {
      phase += (TWO_PI * frequency) / rate;
      const envelope = Math.min(1, t / 0.008) * Math.exp(-t / 0.3);
      return (Math.sin(phase) + 0.4 * Math.sin(2 * phase) + 0.15 * Math.sin(3 * phase)) * envelope;
    });
  }

  function hat(start, gain, decay) {
    let previous = 0;
    voice(start, decay * 6, gain, (t) => {
      const raw = noise();
      const bright = raw - previous;
      previous = raw;
      return bright * Math.min(1, t / 0.0006) * Math.exp(-t / decay);
    });
  }

  function snare(start, gain) {
    const highpass = Math.exp((-TWO_PI * 900) / rate);
    let low = 0;
    let previousRaw = 0;
    let filtered = 0;
    let phase = 0;
    voice(start, 0.4, gain, (t) => {
      const raw = noise();
      filtered = highpass * (filtered + raw - previousRaw);
      previousRaw = raw;
      low += 0.5 * (filtered - low);
      phase += (TWO_PI * (170 + 60 * Math.exp(-t / 0.02))) / rate;
      const attack = Math.min(1, t / 0.001);
      return attack * (0.7 * low * Math.exp(-t / 0.08) + 0.35 * Math.sin(phase) * Math.exp(-t / 0.06));
    });
  }

  function stab(start, gain) {
    const notes = CHORDS[0];
    const phases = notes.map(() => 0);
    voice(start, 0.25, gain, (t) => {
      let sum = 0;
      notes.forEach((frequency, i) => {
        phases[i] += (TWO_PI * frequency * 2) / rate;
        sum += Math.sin(phases[i]) + 0.5 * Math.sin(2 * phases[i]) + 0.3 * Math.sin(3 * phases[i]);
      });
      return sum * Math.min(1, t / 0.004) * Math.exp(-t / 0.08);
    });
  }

  function crash(start, gain) {
    let previous = 0;
    voice(start, 2.5, gain, (t) => {
      const raw = noise();
      const bright = raw - 0.6 * previous;
      previous = raw;
      return bright * Math.min(1, t / 0.002) * Math.exp(-t / 0.6);
    });
  }

  function pad(start, seconds, gain, notes) {
    const phases = notes.map(() => 0);
    voice(start, seconds + 0.4, gain, (t) => {
      const envelope = Math.min(1, t / 0.4) ** 2 * Math.min(1, (seconds + 0.4 - t) / 0.4);
      let sum = 0;
      notes.forEach((frequency, i) => {
        phases[i] += (TWO_PI * frequency * (1 + 0.002 * Math.sin(TWO_PI * 5 * t + i))) / rate;
        sum += Math.sin(phases[i]) + 0.5 * Math.sin(2 * phases[i]) + 0.25 * Math.sin(3 * phases[i]);
      });
      return sum * envelope;
    });
  }

  function riser(start, seconds, gain) {
    let low = 0;
    let band = 0;
    voice(start, seconds, gain, (t) => {
      const progress = t / seconds;
      const centre = 500 * Math.pow(12, progress);
      const f = 2 * Math.sin((Math.PI * centre) / rate);
      const input = noise();
      low += f * band;
      const high = input - low - 0.8 * band;
      band += f * high;
      const level = 0.04 + 0.5 * progress ** 1.5;
      return level * (band + 0.3 * high);
    });
  }

  // One deep hit with a long tail, like the impact heard just before a drop.
  function impact(start, gain) {
    let phase = 0;
    voice(start, 1.6, gain, (t) => {
      phase += (TWO_PI * (38 + 40 * Math.exp(-t / 0.12))) / rate;
      return Math.sin(phase) * (1 - Math.exp(-t / 0.004)) * Math.exp(-t / 0.5);
    });
  }

  function grooveBeats(section, power, withBass = true) {
    const { start, beats } = section;
    for (let k = 0; k < beats; k++) {
      const at = start + k * beat;
      const bar = Math.floor(k / 4);
      kick(at, 0.8 * power);
      hat(at + 0.5 * beat, 0.12 * power, 0.018);
      if (k % 4 === 1 || k % 4 === 3) snare(at, 0.4 * power);
      if (withBass) bassNote(at + 0.5 * beat, BASS_ROOTS[bar % 4], 0.6 * beat, 0.35 * power);
    }
  }

  function dropBeats(section) {
    grooveBeats(section, 1.3);
    crash(section.start, 0.35);
    for (let k = 0; k < section.beats; k++) {
      const at = section.start + k * beat;
      hat(at + 0.25 * beat, 0.08, 0.012);
      hat(at + 0.75 * beat, 0.08, 0.012);
      if (k % 4 === 2) stab(at + 0.5 * beat, 0.1);
    }
  }

  function buildSnares(section) {
    const { start, end, beats } = section;
    const total = end - start;
    for (let at = 0; at < total; ) {
      const progress = at / total;
      const step = progress < 0.25 ? 1 : progress < 0.5 ? 0.5 : progress < 0.75 ? 0.25 : 0.125;
      snare(start + at, 0.2 + 0.5 * progress);
      at += step * beat;
    }
    riser(start, total, 0.5);
    pad(start, total, 0.07, CHORDS[0]);
    return beats;
  }

  // Hats, backbeat and pad but no kick or bass.
  function bassOut(section) {
    for (let k = 0; k < section.beats; k++) {
      const at = section.start + k * beat;
      hat(at + 0.5 * beat, 0.12, 0.018);
      if (k % 4 === 1 || k % 4 === 3) snare(at, 0.4);
    }
    pad(section.start, section.end - section.start, 0.1, CHORDS[0]);
  }

  // Snare only, hitting twice as often at each third of the section.
  function snareRoll(section) {
    const total = section.end - section.start;
    for (let at = 0; at < total; ) {
      const progress = at / total;
      snare(section.start + at, 0.3 + 0.3 * progress);
      at += (progress < 1 / 3 ? 0.5 : progress < 2 / 3 ? 0.25 : 0.125) * beat;
    }
  }

  // A fuller part: the groove with a pad, a stab on every beat and busier hats.
  function chorus(section) {
    grooveBeats(section, 1.1);
    pad(section.start, section.end - section.start, 0.1, CHORDS[1]);
    for (let k = 0; k < section.beats; k++) {
      const at = section.start + k * beat;
      hat(at + 0.25 * beat, 0.08, 0.012);
      hat(at + 0.75 * beat, 0.08, 0.012);
      stab(at + 0.5 * beat, 0.08);
    }
  }

  for (const section of plan) {
    if (section.kind === 'groove') grooveBeats(section, 1);
    else if (section.kind === 'drop') dropBeats(section);
    else if (section.kind === 'build') buildSnares(section);
    else if (section.kind === 'impact') {
      impact(section.start, 0.9);
      pad(section.start, section.end - section.start, 0.05, CHORDS[0]);
    } else if (section.kind === 'bassout') bassOut(section);
    else if (section.kind === 'roll') snareRoll(section);
    else if (section.kind === 'chorus') chorus(section);
    else if (section.kind === 'drums') {
      grooveBeats(section, 1, false);
      for (let k = 0; k < section.beats; k++) {
        hat(section.start + (k + 0.25) * beat, 0.08, 0.012);
        hat(section.start + (k + 0.75) * beat, 0.08, 0.012);
      }
      for (let k = 3; k < section.beats; k += 16) crash(section.start + k * beat, 0.3);
    } else if (section.kind === 'verse') grooveBeats(section, 0.45);
    else if (section.kind === 'breakdown') {
      for (let k = 0; k < section.beats; k += 8) {
        const seconds = Math.min(8, section.beats - k) * beat;
        pad(section.start + k * beat, seconds, 0.1, CHORDS[(k / 8) % CHORDS.length]);
      }
    }
  }

  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(mix[i]));
  const scale = peak > 0 ? PEAK_TARGET / peak : 1;
  const samples = new Float32Array(length);
  const edge = Math.min(length >> 1, Math.round(0.02 * rate));
  for (let i = 0; i < length; i++) {
    const fadeIn = i < edge ? i / edge : 1;
    const fadeOut = length - i < edge ? (length - i) / edge : 1;
    samples[i] = mix[i] * scale * fadeIn * fadeOut;
  }
  const dropTimes = plan.filter((s) => s.kind === 'drop').map((s) => s.start);
  const marks = plan.map(({ kind, start, end }) => ({ kind, start, end }));
  return { samples, rate, dropTimes, duration, sections: marks };
}
