import { make } from '../core/dom.js';

const CELLS = 24;
const SETTLE_MS = 700; // slow on purpose: the page glows along with the show, but a strobe never flashes the screen

/** The strip's own colours as soft light behind the page: a tiny picture, stretched by the browser. */
export function createStripLight() {
  const canvas = make('canvas', 'strip-light');
  canvas.width = CELLS;
  canvas.height = 1;
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  const light = new Float32Array(CELLS * 3);
  let last = 0;
  return {
    frame({ rgb, count }, now = performance.now()) {
      if (!ctx || !count) return;
      const step = 1 - Math.exp(-Math.min(200, now - last) / SETTLE_MS);
      last = now;
      const image = ctx.createImageData(CELLS, 1);
      for (let cell = 0; cell < CELLS; cell++) {
        const from = Math.floor((cell * count) / CELLS);
        const to = Math.max(from + 1, Math.floor(((cell + 1) * count) / CELLS));
        const sum = [0, 0, 0];
        for (let i = from; i < to; i++) for (let c = 0; c < 3; c++) sum[c] += rgb[i * 3 + c];
        const top = Math.max(...sum);
        // The LEDs' hue, clear rather than muddy: a dim strip gives a softer light, never a brown one.
        const strength = top ? 0.45 + 0.55 * (top / (to - from) / 255) ** 0.45 : 0;
        for (let c = 0; c < 3; c++) {
          const target = top ? 255 * strength * (sum[c] / top) ** 0.7 : 0;
          light[cell * 3 + c] += (target - light[cell * 3 + c]) * step;
          image.data[cell * 4 + c] = light[cell * 3 + c];
        }
        image.data[cell * 4 + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
    },
  };
}
