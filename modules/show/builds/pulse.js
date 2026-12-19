import { colourAt, put } from './look.js';

// Tightening pulse: the whole strip breathes on a beat division that doubles every few bars (every 2 beats,
// every beat, twice a beat), while the floor and the peak climb.
const RATES = [0.5, 1, 2];
export default {
  id: 'pulse',
  name: 'Tightening pulse',
  render(out, c, s) {
    if (s.phase === undefined) Object.assign(s, { phase: 0, bar: -1, rate: RATES[0] });
    if (c.bar !== s.bar) {
      s.bar = c.bar;
      s.rate = RATES[Math.min(RATES.length - 1, Math.floor(c.p * 3.2))];
    }
    s.phase = (s.phase + c.dBeat * s.rate) % 1;
        const col = colourAt(c, 0.1 + 0.7 * c.p, 0.2 * c.p * c.p);
    const floor = 0.12 + 0.42 * c.p;
    const peak = floor + 0.26 + 0.18 * c.p;
    const lag = 0.4 * (1 - 0.5 * c.p); // each pulse ripples out from the centre
    for (let i = 0; i < c.n; i++) {
      const ph = (s.phase - lag * c.dist[i] + 1) % 1;
      put(out, i, floor + (peak - floor) * Math.exp(-3.2 * ph), col);
    }
  },
};
