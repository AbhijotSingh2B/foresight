import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMIT, behindText, fitBehindText, soften } from '../core/blur.js';
import { contrast, hexToRgb, luminance } from '../core/color.js';
import { createStripLight, stripCells } from '../strip/light.js';

const SIZE = 48;
const paint = (colourAt) => {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255);
  for (let i = 0; i < SIZE * SIZE; i++) data.set(colourAt(i % SIZE, Math.floor(i / SIZE)), i * 4);
  return data;
};
const COVERS = {
  white: () => [255, 255, 255],
  black: () => [0, 0, 0],
  yellow: () => [255, 230, 0],
  stripes: (x) => (x % 16 < 8 ? [255, 255, 255] : [0, 0, 0]),
  halves: (x) => (x < 24 ? [255, 0, 80] : [0, 220, 255]),
};
// The colours of loose text on a cover: ink, --dim and --warn (css/tokens.css).
const TEXT = { dark: ['#ffffff', '#e3dbde', '#ffc06b'], light: ['#1f1b1d', '#4a4346', '#8a5200'] };
const assertReadable = (rgb, dark) => {
  const ground = luminance(rgb);
  for (const text of TEXT[dark ? 'dark' : 'light']) assert.ok(contrast(ground, luminance(hexToRgb(text))) >= 4.5, `${text} on ${rgb}`);
};

for (const [name, colourAt] of Object.entries(COVERS)) {
  test(`text can be read on a ${name} cover, dark and light`, () => {
    for (const dark of [true, false]) {
      const data = paint(colourAt);
      soften(data, SIZE, 4);
      fitBehindText(data, dark);
      for (let i = 0; i < data.length; i += 4) assertReadable(data.slice(i, i + 3), dark);
    }
  });
}

test('softening removes hard edges and keeps the overall colour', () => {
  const data = paint(COVERS.stripes);
  soften(data, SIZE, 4);
  const row = Array.from({ length: SIZE - 1 }, (_, x) => Math.abs(data[(x + 1) * 4] - data[x * 4]));
  assert.ok(Math.max(...row) < 40);
  const mean = data.filter((_, i) => i % 4 === 0).reduce((a, b) => a + b, 0) / (SIZE * SIZE);
  assert.ok(Math.abs(mean - 127) < 20, String(mean));
});

test('text can be read on the light of the strip, whatever its colour', () => {
  for (let i = 0; i < 216; i++) {
    const rgb = [(i % 6) * 51, (Math.floor(i / 6) % 6) * 51, Math.floor(i / 36) * 51];
    for (const dark of [true, false]) assertReadable(behindText(rgb, dark), dark);
  }
  assert.ok(LIMIT.dark < LIMIT.light);
});

test('each stretch of the strip gives its own colour, and a dark one gives none', () => {
  const rgb = new Uint8Array(30 * 3);
  for (let i = 0; i < 10; i++) rgb.set([200, 0, 0], i * 3);
  for (let i = 20; i < 30; i++) rgb.set([0, 0, 40], i * 3);
  const [red, none, blue] = stripCells(rgb, 30, 3);
  assert.deepEqual([red.rgb, none.level, blue.rgb], [[255, 0, 0], 0, [0, 0, 255]]);
  assert.ok(red.level > blue.level && blue.level > 0.3);
});

test('a strobe on the strip never flashes the page', () => {
  const levels = [];
  const ctx = { createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: (image) => levels.push(image.data.at(-1) / 255) };
  const before = globalThis.document;
  globalThis.document = { body: { prepend() {} }, createElement: () => ({ setAttribute() {}, getContext: () => ctx }) };
  try {
    const light = createStripLight({ root: { dataset: { theme: 'dark', background: 'cover' } } });
    // Ten flashes a second, the limiter's highest, half on and half off, for 6 s.
    for (let ms = 1000; ms < 7000; ms += 25) light.frame({ rgb: new Uint8Array(90).fill(ms % 100 < 50 ? 255 : 0), count: 30 }, ms);
    const settled = levels.slice(-30);
    assert.ok(Math.max(...settled) - Math.min(...settled) < 0.15, `swings ${Math.max(...settled) - Math.min(...settled)}`);
  } finally {
    globalThis.document = before;
  }
});
