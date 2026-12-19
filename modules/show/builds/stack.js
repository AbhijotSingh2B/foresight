import { colourAt, put } from './look.js';

// Stacking blocks: the strip is eight blocks from the centre out. One more lights up on each bar line, and
// the newest one kicks on the beat.
const BLOCKS = 8;
export default {
  id: 'stack',
  name: 'Stacking blocks',
  render(out, c, s) {
    if (s.bar !== c.bar) {
      s.bar = c.bar;
      s.lit = Math.max(s.lit ?? 1, Math.min(BLOCKS, Math.ceil(c.p * BLOCKS + 0.2)));
    }
    const col = colourAt(c, 0.15 + 0.7 * c.p, 0.25 * c.p * c.p);
    const kick = Math.pow(1 - c.beatPhase, 2.5);
    const lit = 0.34 + 0.34 * c.p;
    for (let i = 0; i < c.n; i++) {
      const block = Math.min(BLOCKS - 1, Math.floor(c.dist[i] * BLOCKS));
      const on = block < s.lit;
      const newest = block === s.lit - 1;
      put(out, i, on ? lit + (newest ? 0.1 + 0.3 * kick : 0.06 * kick) : 0.1, col);
    }
  },
};
