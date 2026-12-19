import { colourAt, put } from './look.js';

// Colour sweep that heats up: a colour wave rolls along the strip, quicker and tighter with progress, and the
// colour climbs from the main colour through the accent toward a warm white.
export default {
  id: 'heat',
  name: 'Heating sweep',
  render(out, c, s) {
    if (s.phase === undefined) s.phase = 0;
    s.phase = (s.phase + c.dBeat * (0.125 + 0.5 * c.p)) % 1;
    const waves = 1 + 3 * c.p;
    const base = 0.28 + 0.34 * c.p;
    const depth = 0.1 + 0.22 * c.p;
    for (let i = 0; i < c.n; i++) {
      const w = 0.5 + 0.5 * Math.sin(2 * Math.PI * (c.pos[i] * waves - s.phase));
      const heat = Math.min(1, c.p * (0.75 + 0.5 * w));
      const col = colourAt(c, Math.min(1, heat * 1.6), Math.max(0, heat - 0.55) * 1.1);
      put(out, i, base + depth * (w - 0.5) * 2 + 0.1 * c.p * Math.pow(1 - c.beatPhase, 3), col);
    }
  },
};
