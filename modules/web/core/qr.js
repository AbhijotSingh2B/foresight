// A small QR code encoder: byte mode, error correction level M, versions 1 to 6 (up to 106 bytes). No dependencies.
// `encodeQr(text)` returns an array of rows of 0/1 (1 = dark) without the quiet zone, or null when the text is too long.

// Per version: [data codewords per block, error-correction codewords per block, blocks, alignment centre or 0]
const VERSIONS = [null, [16, 10, 1, 0], [28, 16, 1, 18], [44, 26, 1, 22], [32, 18, 2, 26], [43, 24, 2, 30], [27, 16, 4, 34]];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

/** Reed-Solomon remainder of `data` for `count` error-correction codewords. */
function remainder(data, count) {
  let poly = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array(poly.length + 1).fill(0);
    poly.forEach((c, j) => {
      next[j] ^= c;
      next[j + 1] ^= mul(c, EXP[i]);
    });
    poly = next;
  }
  const out = new Array(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ out.shift();
    out.push(0);
    poly.slice(1).forEach((c, j) => {
      out[j] ^= mul(c, factor);
    });
  }
  return out;
}

function codewords(bytes, version) {
  const [dataPer, eccPer, blocks] = VERSIONS[version];
  const capacity = dataPer * blocks;
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);
  const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * dataPer, (i + 1) * dataPer));
  const ecc = parts.map((p) => remainder(p, eccPer));
  const out = [];
  for (let i = 0; i < dataPer; i++) for (const p of parts) out.push(p[i]);
  for (let i = 0; i < eccPer; i++) for (const e of ecc) out.push(e[i]);
  return out;
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** The 15 format bits for level M and a mask: 5 data bits, 10 BCH bits, then the fixed XOR. */
function formatBits(mask) {
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  return ((data << 10) | rem) ^ 0x5412;
}

function layout(version, words) {
  const size = 17 + version * 4;
  const dark = Array.from({ length: size }, () => new Array(size).fill(0));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (r, c, v) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    dark[r][c] = v ? 1 : 0;
    fixed[r][c] = true;
  };
  const finder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(r0 + r, c0 + c, ring !== 4 && !(r < 0 || c < 0 || r > 6 || c > 6) && (ring !== 2));
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const centre = VERSIONS[version][3];
  if (centre) {
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(centre + r, centre + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  set(size - 8, 8, true); // the always-dark module
  for (let i = 0; i < 9; i++) {
    if (!fixed[8][i]) set(8, i, false);
    if (!fixed[i][8]) set(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    set(8, size - 1 - i, false);
    set(size - 1 - i, 8, false);
  }
  set(size - 8, 8, true);
  // Data bits, two columns at a time from the right, snaking up and down; column 6 is skipped.
  const bits = [];
  for (const w of words) for (let i = 7; i >= 0; i--) bits.push((w >> i) & 1);
  const cells = [];
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let n = 0; n < size; n++) {
      const r = up ? size - 1 - n : n;
      for (const c of [col, col - 1]) if (!fixed[r][c]) cells.push([r, c]);
    }
    up = !up;
  }
  return { size, dark, fixed, cells, bits };
}

function penalty(m) {
  const n = m.length;
  let score = 0;
  const lines = [...m, ...m[0].map((_, c) => m.map((row) => row[c]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    const text = line.join('');
    for (const pattern of ['10111010000', '00001011101']) {
      for (let i = text.indexOf(pattern); i !== -1; i = text.indexOf(pattern, i + 1)) score += 40;
    }
  }
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) {
    if (m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) score += 3;
  }
  const total = m.flat().reduce((a, b) => a + b, 0);
  score += Math.floor(Math.abs((total * 100) / (n * n) - 50) / 5) * 10;
  return score;
}

export function encodeQr(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  const version = [1, 2, 3, 4, 5, 6].find((v) => bytes.length <= VERSIONS[v][0] * VERSIONS[v][2] - 2);
  if (!version) return null;
  const { size, dark, fixed, cells, bits } = layout(version, codewords(bytes, version));
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const m = dark.map((row) => row.slice());
    cells.forEach(([r, c], i) => {
      const bit = i < bits.length ? bits[i] : 0;
      m[r][c] = bit ^ (MASKS[mask](r, c) ? 1 : 0);
    });
    const f = formatBits(mask);
    for (let i = 0; i < 15; i++) {
      const bit = (f >> i) & 1;
      // first copy around the top-left finder, second copy split between the other two
      const [r1, c1] = i < 6 ? [i, 8] : i < 8 ? [i + 1, 8] : i === 8 ? [8, 7] : [8, 14 - i];
      m[r1][c1] = bit;
      const [r2, c2] = i < 8 ? [8, size - 1 - i] : [size - 15 + i, 8];
      m[r2][c2] = bit;
    }
    const score = penalty(m);
    if (!best || score < best.score) best = { score, m };
  }
  return best.m;
}

/** Draws the code on a canvas, with the quiet zone (4 modules) the scanners need. Dark on white, whatever the page theme. */
export function drawQr(canvas, text, pixels = 4) {
  const m = encodeQr(text);
  const ctx = canvas.getContext('2d');
  if (!m) {
    canvas.width = canvas.height = 1;
    return false;
  }
  const total = m.length + 8;
  canvas.width = canvas.height = total * pixels;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  m.forEach((row, r) => row.forEach((v, c) => v && ctx.fillRect((c + 4) * pixels, (r + 4) * pixels, pixels, pixels)));
  return true;
}
export const __internals = { remainder, formatBits };
