import { smoothstep } from '../util.js';
import { colourAt, put } from './look.js';

// Converging from both ends: two fronts close on the centre as the build goes on. Each beat a bright packet
// runs from the ends to the fronts.
export default {
  id: 'converge',
  name: 'Both ends in',
  render(out, c) {
    const front = c.p * 0.5 + 0.01;
    const col = colourAt(c, 0.2 + 0.6 * c.p, 0.2 * c.p * c.p);
    const spark = colourAt(c, 1, 0.5);
    const lit = 0.38 + 0.4 * c.p;
    const packet = c.beatPhase * front;
    for (let i = 0; i < c.n; i++) {
      const x = c.pos[i];
      const e = Math.min(x, 1 - x);
      const inside = 1 - smoothstep(front - 0.04, front + 0.02, e);
      put(out, i, 0.14 + (lit - 0.14) * inside + 0.1 * c.p * (1 - c.dist[i]), col);
      const g = Math.exp(-Math.pow((e - packet) / 0.04, 2)) * (1 - c.beatPhase) * (0.3 + 0.7 * c.p) * (e <= front + 0.01 ? 1 : 0);
      if (g > 0.02) {
        const k = i * 3;
        for (let ch = 0; ch < 3; ch++) out[k + ch] = Math.min(1, out[k + ch] * (1 - g) + spark[ch] * g);
      }
    }
  },
};
