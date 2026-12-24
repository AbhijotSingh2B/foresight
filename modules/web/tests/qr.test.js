import assert from 'node:assert/strict';
import { test } from 'node:test';
import { __internals, encodeQr } from '../core/qr.js';

test('Reed-Solomon: the well known HELLO WORLD example (version 1-M) gives its published check bytes', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(__internals.remainder(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('format bits for level M match the published table', () => {
  const table = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
  table.forEach((bits, mask) => assert.equal(__internals.formatBits(mask).toString(2).padStart(15, '0'), bits, `mask ${mask}`));
});

// An independent reader written from the specification: reads the format bits, undoes the mask, walks the same
// column pairs, rebuilds the blocks, and checks every block's Reed-Solomon remainder before reading the text back.
const BLOCKS = { 1: [16, 10, 1], 2: [28, 16, 1], 3: [44, 26, 1], 4: [32, 18, 2], 5: [43, 24, 2], 6: [27, 16, 4] };
const ALIGN = { 2: 18, 3: 22, 4: 26, 5: 30, 6: 34 };

function decode(m) {
  const size = m.length;
  const version = (size - 17) / 4;
  const at = (r, c) => m[r][c];
  let format = 0;
  for (let i = 0; i < 15; i++) {
    const [r, c] = i < 6 ? [i, 8] : i < 8 ? [i + 1, 8] : i === 8 ? [8, 7] : [8, 14 - i];
    format |= at(r, c) << i;
  }
  let mask = -1;
  for (let k = 0; k < 8; k++) if (__internals.formatBits(k) === format) mask = k;
  assert.ok(mask >= 0, 'the format bits are a valid level M format');
  const isFunction = (r, c) => {
    if ((r < 9 && c < 9) || (r < 9 && c >= size - 8) || (r >= size - 8 && c < 9)) return true;
    if (r === 6 || c === 6) return true;
    const a = ALIGN[version];
    return Boolean(a) && Math.abs(r - a) <= 2 && Math.abs(c - a) <= 2;
  };
  const maskFn = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0, (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0][mask];
  const bits = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let n = 0; n < size; n++) {
      const r = upward ? size - 1 - n : n;
      for (const c of [right, right - 1]) if (!isFunction(r, c)) bits.push(at(r, c) ^ (maskFn(r, c) ? 1 : 0));
    }
    upward = !upward;
  }
  const words = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  const [dataPer, eccPer, blocks] = BLOCKS[version];
  const data = Array.from({ length: blocks }, () => []);
  const ecc = Array.from({ length: blocks }, () => []);
  let w = 0;
  for (let i = 0; i < dataPer; i++) for (let b = 0; b < blocks; b++) data[b].push(words[w++]);
  for (let i = 0; i < eccPer; i++) for (let b = 0; b < blocks; b++) ecc[b].push(words[w++]);
  for (let b = 0; b < blocks; b++) assert.deepEqual(__internals.remainder(data[b], eccPer), ecc[b], `block ${b} check bytes`);
  const stream = data.flat().map((x) => x.toString(2).padStart(8, '0')).join('');
  assert.equal(stream.slice(0, 4), '0100', 'byte mode');
  const length = parseInt(stream.slice(4, 12), 2);
  const out = [];
  for (let i = 0; i < length; i++) out.push(parseInt(stream.slice(12 + i * 8, 20 + i * 8), 2));
  return new TextDecoder().decode(new Uint8Array(out));
}

test('codes read back to the same text for every size, including the phone link', () => {
  const texts = ['hi', 'http://192.168.1.20:4101', 'http://192.168.1.20:4101/?k=0123456789abcdef0123456789abcdef', 'x'.repeat(14), 'y'.repeat(26), 'z'.repeat(44), 'w'.repeat(84), 'v'.repeat(106), 'é€ text'];
  for (const text of texts) {
    const m = encodeQr(text);
    assert.ok(m, text);
    assert.equal(decode(m), text);
  }
});

test('structure: finder patterns, timing, the dark module, and too much text is refused', () => {
  const m = encodeQr('http://192.168.1.20:4101/?k=0123456789abcdef0123456789abcdef');
  const n = m.length;
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      assert.equal(m[r0 + r][c0 + c], ring === 2 ? 0 : 1, `finder ${r0},${c0} at ${r},${c}`);
    }
  }
  for (let i = 8; i < n - 8; i++) assert.equal(m[6][i], i % 2 === 0 ? 1 : 0);
  assert.equal(m[n - 8][8], 1);
  assert.equal(encodeQr('a'.repeat(107)), null);
});
