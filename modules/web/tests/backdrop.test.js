import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMIT, fitBehindText, luminance, soften } from '../core/blur.js';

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
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

for (const [name, colourAt] of Object.entries(COVERS)) {
  test(`text can be read on a ${name} cover, dark and light`, () => {
    for (const dark of [true, false]) {
      const data = paint(colourAt);
      soften(data, SIZE, 4);
      fitBehindText(data, dark);
      for (let i = 0; i < data.length; i += 4) {
        const l = luminance(data[i], data[i + 1], data[i + 2]);
        if (dark) assert.ok(l <= LIMIT.dark + 0.005 && contrast(1, l) >= 4.5, `${l}`);
        else assert.ok(l >= LIMIT.light - 0.005 && contrast(0.012, l) >= 4.5, `${l}`);
      }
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
