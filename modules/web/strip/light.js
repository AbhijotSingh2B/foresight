import { behindText } from '../core/blur.js';
import { make } from '../core/dom.js';

const CELLS = 24;
const ROWS = 24;
const EVERY_MS = 100;
const STRENGTH = 0.5; // a hint of the show, not a second one
/** How strong the light is on each row, from the top down: it rises from the floor and fades out. */
const FADE = Array.from({ length: ROWS }, (_, row) => STRENGTH * ((row + 1) / ROWS) ** 2.6);
// Slow on purpose: the page glows along with the show, but a strobe never flashes the screen.
const RISE_MS = 450;
const FALL_MS = 900;

/** The average colour of each stretch of the strip as { rgb, level }: its hue at full strength, and how lit it is (0 to 1). */
export function stripCells(rgb, count, cells = CELLS) {
  return Array.from({ length: cells }, (_, cell) => {
    const from = Math.floor((cell * count) / cells);
    const to = Math.max(from + 1, Math.floor(((cell + 1) * count) / cells));
    const sum = [0, 0, 0];
    for (let i = from; i < to; i++) for (let c = 0; c < 3; c++) sum[c] += rgb[i * 3 + c];
    const top = Math.max(...sum);
    if (!top) return { rgb: null, level: 0 };
    // A dim strip gives a softer light, never a muddy one.
    return { rgb: sum.map((v) => 255 * (v / top) ** 0.7), level: 0.4 + 0.6 * (top / (to - from) / 255) ** 0.45 };
  });
}

/** The strip's own colours as soft light behind the page: a tiny picture, stretched by the browser. Clear where the strip is dark. */
export function createStripLight({ root = document.documentElement } = {}) {
  const canvas = Object.assign(make('canvas', 'strip-light'), { width: CELLS, height: ROWS });
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  const shown = new Float32Array(CELLS * 4); // red, green, blue, level
  let last = 0;
  return {
    frame({ rgb, count }, now = performance.now()) {
      if (!ctx || !count || now - last < EVERY_MS || root.dataset.background !== 'cover') return;
      const passed = Math.min(200, now - last);
      last = now;
      const rise = 1 - Math.exp(-passed / RISE_MS);
      const fall = 1 - Math.exp(-passed / FALL_MS);
      const dark = root.dataset.theme === 'dark';
      const image = ctx.createImageData(CELLS, ROWS);
      stripCells(rgb, count).forEach((cell, i) => {
        const at = i * 4;
        const colour = cell.rgb && behindText(cell.rgb, dark);
        if (colour) for (let c = 0; c < 3; c++) shown[at + c] += (colour[c] - shown[at + c]) * (shown[at + 3] ? rise : 1);
        shown[at + 3] += (cell.level - shown[at + 3]) * (cell.level > shown[at + 3] ? rise : fall);
        FADE.forEach((share, row) => image.data.set([shown[at], shown[at + 1], shown[at + 2], shown[at + 3] * share * 255], (row * CELLS + i) * 4));
      });
      ctx.putImageData(image, 0, 0);
    },
  };
}
