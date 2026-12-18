/** 16-bit mono WAV file bytes from float samples. */
export function encodeWav(samples, rate) {
  const bytes = samples.length * 2;
  const out = Buffer.alloc(44 + bytes);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + bytes, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(bytes, 40);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return out;
}

const DEMO_SECTIONS = [['groove', 8], ['build', 4], ['drop', 8], ['breakdown', 4], ['build', 4], ['drop', 4]];

/** Builds the demo track on first use and keeps it. */
export function createDemoWav(makeTrack) {
  let cached = null;
  return () => {
    cached ??= Promise.resolve().then(() => {
      const track = makeTrack({ bpm: 128, rate: 44100, sections: DEMO_SECTIONS });
      return encodeWav(track.samples, track.rate);
    });
    return cached;
  };
}
