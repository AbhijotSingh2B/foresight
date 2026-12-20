// Draws modules/web/cover-metal.jpg: polished bars seen from near the top, under one soft light (a small ray tracer).
// node modules/web/dev/render-cover.js <size> <samples> <out.bmp> <name.bmp>; then save the BMP as a JPEG.
// name.bmp: the name for the main bar, white on black, a 24-bit BMP. It is finely etched: the edges bend the light,
// and red, green and blue bend by slightly different amounts.
import { readFileSync, writeFileSync } from 'node:fs';

const [size, spp, out] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]];
const name = readFileSync(process.argv[5]);
const [nameW, nameH, nameAt] = [name.readInt32LE(18), name.readInt32LE(22), name.readUInt32LE(10)];
const nameRow = Math.ceil((nameW * 3) / 4) * 4;
const NAME_LENGTH = 3.3; // small on purpose: an engraving, not a title
const NAME_HEIGHT = (NAME_LENGTH * nameH) / nameW;
// How much of a letter covers the point `u` along the bar and `v` around it (both in scene units, from the middle).
function letter(u, v) {
  const x = Math.floor((u / NAME_LENGTH + 0.5) * nameW);
  const y = Math.floor((v / NAME_HEIGHT + 0.5) * nameH); // BMP rows run from the bottom up
  return x < 0 || y < 0 || x >= nameW || y >= nameH ? 0 : name[nameAt + y * nameRow + x * 3] / 255;
}
let state = 12345;
const rand = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = (s) => s * Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(6.2832 * rand());
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const METAL = { w: [0.93, 0.94, 0.97], k: [0.05, 0.05, 0.06], b: [0.035, 0.1, 0.56], r: [0.56, 0.03, 0.055] };
const FLOOR = [0.02, 0.02, 0.025];
const bars = [];
let width = 0;
for (const kind of 'kwkwkwkbkwkrkwkwkwk') {
  const main = bars.length === 9; // the middle bar carries the name
  const r = main ? 0.85 : kind === 'k' ? 0.38 : 0.5;
  bars.push({ x: width + r, y: r + (kind === 'b' || kind === 'r' ? 0.16 : 0), r, color: METAL[kind], main });
  width += 2 * r + 0.03;
}
for (const bar of bars) bar.x -= width / 2;

// Bars run along z, so hitting one is a circle test in x and y.
function hit(o, d) {
  let t = d[1] < -1e-6 ? -o[1] / d[1] : Infinity;
  let bar = null;
  const a = d[0] * d[0] + d[1] * d[1] + 1e-12;
  for (const c of bars) {
    const ox = o[0] - c.x;
    const oy = o[1] - c.y;
    const b = ox * d[0] + oy * d[1];
    const q = b * b - a * (ox * ox + oy * oy - c.r * c.r);
    if (q <= 0) continue;
    const s = (-b - Math.sqrt(q)) / a;
    if (s > 1e-3 && s < t) { t = s; bar = c; }
  }
  return { t, bar };
}

const LIGHT = [-3.6, 6.5, -3.4];
const KEY = norm([-0.5, 0.8, -0.42]);
const RIM = norm([0.75, 0.6, 0.35]);
function studio(d) { // what the metal reflects: a big softbox, a thin light opposite, a faint sky
  const v = 4.6 * Math.exp(-(((1 - dot(d, KEY)) / 0.085) ** 2)) + 1.3 * Math.exp(-(((1 - dot(d, RIM)) / 0.03) ** 2)) + 0.16 * Math.max(0, d[1]) ** 2 + 0.015;
  return [v, v * 0.985, v * 0.96];
}

const TILT = (33 * Math.PI) / 180; // from straight above
const TURN = -0.98; // turned so the bars climb to the right and the name reads upward
const eye = [1.2, 8.6 * Math.cos(TILT), 8.6 * Math.sin(TILT)];
const forward = norm([-eye[0], 0.4 - eye[1], -0.1 - eye[2]]);
const right = norm(cross(forward, [Math.sin(TURN), 0, -Math.cos(TURN)]));
const up = cross(right, forward);

function trace(o, d) {
  const sum = [0, 0, 0];
  let w = [1, 1, 1];
  for (let bounce = 0; bounce < 4; bounce++) {
    const { t, bar } = hit(o, d);
    if (t === Infinity) {
      const e = studio(d);
      for (let c = 0; c < 3; c++) sum[c] += w[c] * e[c];
      break;
    }
    const h = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    const flat = bar ? [(h[0] - bar.x) / bar.r, (h[1] - bar.y) / bar.r, 0] : [0, 1, 0];
    let color = bar ? bar.color : FLOOR;
    const bend = [0, 0];
    if (bar?.main) {
      const u = -h[2] - 0.1;
      const v = (0.08 - Math.atan2(flat[0], flat[1])) * bar.r;
      color = color.map((value, c) => value * (1 - 0.62 * letter(u + (c - 1) * 0.014, v + (c - 1) * 0.009)));
      const e = 0.01;
      bend[0] = letter(u + e, v) - letter(u - e, v);
      bend[1] = letter(u, v + e) - letter(u, v - e);
    }
    const n = norm([flat[0] + gauss(0.022) + bend[1] * 0.16, flat[1], flat[2] + gauss(0.008) + bend[0] * 0.16]);
    for (let c = 0; c < 3; c++) h[c] += flat[c] * 2e-3;
    const toLight = [0, 1, 2].map((c) => LIGHT[c] + gauss(1.1) - h[c]);
    const far = Math.hypot(...toLight);
    const l = toLight.map((v) => v / far);
    const facing = Math.max(0, dot(n, l));
    const lit = facing > 0 && hit(h, l).t > far ? facing : 0;
    const pool = Math.exp(-((h[0] + 0.7) ** 2 + (h[2] + 0.5) ** 2) / 9.5);
    const half = norm([l[0] - d[0], l[1] - d[1], l[2] - d[2]]);
    const spec = Math.max(0, dot(n, half)) ** 55;
    const edge = (1 - Math.min(1, Math.max(0, -dot(n, d)))) ** 5 * 0.6;
    const next = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const f = color[c] + (1 - color[c]) * edge;
      sum[c] += w[c] * lit * pool * (color[c] * 0.5 + f * spec * 5);
      next[c] = w[c] * f * (0.3 + 0.7 * pool);
    }
    w = next;
    const k = 2 * dot(d, n);
    d = norm([d[0] - k * n[0], d[1] - k * n[1], d[2] - k * n[2]]);
    o = h;
  }
  return sum;
}

const row = Math.ceil((size * 3) / 4) * 4;
const file = Buffer.alloc(54 + row * size);
file.write('BM');
file.writeUInt32LE(file.length, 2);
file.writeUInt32LE(54, 10);
file.writeUInt32LE(40, 14);
file.writeInt32LE(size, 18);
file.writeInt32LE(size, 22);
file.writeUInt16LE(1, 26);
file.writeUInt16LE(24, 28);
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const total = [0, 0, 0];
    for (let s = 0; s < spp; s++) {
      const px = (((x + rand()) / size) * 2 - 1) * 0.46;
      const py = (((y + rand()) / size) * 2 - 1) * 0.46;
      const v = trace(eye, norm([0, 1, 2].map((c) => forward[c] + px * right[c] - py * up[c])));
      for (let c = 0; c < 3; c++) total[c] += Math.min(v[c], 12); // no stray bright dots
    }
    for (let c = 0; c < 3; c++) {
      const v = (total[c] / spp) * 1.15;
      const tone = Math.min(1, (v * (1 + v / 9)) / (1 + v)) ** (1 / 2.2);
      file[54 + (size - 1 - y) * row + x * 3 + (2 - c)] = Math.round(255 * Math.max(0, (tone - 0.03) / 0.97));
    }
  }
}
writeFileSync(out, file);
