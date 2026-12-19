import { smoothstep } from '../util.js';
import { colourAt, put } from './look.js';

// Rising fill: the strip fills from one end, the edge climbing with progress and kicking on the beat.
export default {
  id: 'rise',
  name: 'Rising fill',
  render(out, c) {
    const kick = Math.pow(1 - c.beatPhase, 3);
    const edge = c.p * 1.06 + 0.025 * kick * c.p;
    const col = colourAt(c, 0.15 + 0.6 * c.p, 0.3 * c.p * c.p);
    const rim = colourAt(c, 1, 0.4);
    const lit = 0.36 + 0.4 * c.p + (0.04 + 0.2 * c.p) * kick;
    for (let i = 0; i < c.n; i++) {
      const x = c.pos[i];
      const inside = 1 - smoothstep(edge - 0.06, edge + 0.02, x);
      const dim = 0.16 + 0.06 * c.p;
      put(out, i, dim + (lit - dim) * inside, col);
      const near = Math.exp(-Math.pow((x - edge) / 0.05, 2)) * Math.min(1, c.p * 6);
      if (near > 0.02) {
        const k = i * 3;
        for (let ch = 0; ch < 3; ch++) out[k + ch] = Math.min(1, out[k + ch] * (1 - near * 0.7) + rim[ch] * near * 0.7 * (0.5 + 0.5 * kick));
      }
    }
  },
};
