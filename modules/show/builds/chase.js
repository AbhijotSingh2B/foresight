import { colourAt, put, ring } from './look.js';

// Speeding chase: packets run along the strip. More of them and faster every bar line (4, 2, 1, 1/2 beats
// per lap); the position is the beat clock, so the motion always lands on the beat.
export default {
  id: 'chase',
  name: 'Speeding chase',
  render(out, c, s) {
    if (s.phase === undefined) Object.assign(s, { phase: 0, bar: -1, count: 1, lap: 4 });
    if (c.bar !== s.bar) {
      s.bar = c.bar;
      s.count = 1 + Math.floor(c.p * 5.99);
      s.lap = 4 / 2 ** Math.floor(c.p * 3.99);
    }
    s.phase = (s.phase + c.dBeat / s.lap) % 1;
    const col = colourAt(c, 0.2 + 0.6 * c.p, 0.25 * c.p * c.p);
    const floor = 0.12 + 0.2 * c.p;
    const peak = 0.5 + 0.45 * c.p;
    const width = 0.07 + 0.03 * (1 - c.p);
    for (let i = 0; i < c.n; i++) {
      let g = 0;
      for (let j = 0; j < s.count; j++) g = Math.max(g, Math.exp(-Math.pow(ring(c.pos[i], s.phase + j / s.count) / width, 2)));
      put(out, i, floor + (peak - floor) * g, col);
    }
  },
};
