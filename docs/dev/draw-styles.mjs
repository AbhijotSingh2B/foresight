// Draws docs/img/styles.svg: one made-up song, played by every light style through the real show engine.
// Each picture reads left to right in time; each row is one LED on the strip.
// node docs/dev/draw-styles.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { Show } from '../../modules/show/index.js';

const [LEDS, FPS, BPM, SECONDS] = [30, 40, 120, 32];
const STYLES = [
  ['concert', 'Concert', 'sunset'], ['club', 'Club', 'neon'], ['drums', 'Drums', 'candy'], ['flow', 'Flow', 'ocean'], ['legacy', 'Legacy', 'aurora'],
];
const PARTS = [[0, 'calm', 'Intro'], [6, 'groove', 'Groove'], [14, 'build', 'Build-up'], [20, 'drop', 'Drop'], [28, 'calm', 'Outro']];
const LEVELS = { calm: [0.2, 0.45, 0.2], groove: [0.6, 0.45, 0.45], build: [0.4, 0.6, 0.7], drop: [0.9, 0.55, 0.65] };

// The engine makes some choices at random; a fixed seed gives the same picture every time.
let seed = 7;
Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

function play(system, theme) {
  const show = new Show({ count: LEDS, settings: { system, theme, brightness: 1, energy: 0.7, strobeMode: 'soft' } });
  const period = 60 / BPM;
  const columns = [];
  for (let f = 0; f < SECONDS * FPS; f++) {
    const t = f / FPS;
    const [start, moment] = PARTS.findLast(([at]) => at <= t);
    const half = Math.round((t / period) * 2 * 1000) / 1000;
    if (t === start && f) show.event(moment === 'drop' ? { type: 'drop', time: t, strength: 1 } : { type: 'section', time: t, strength: 0.6 });
    if (moment !== 'calm' && half % 1 === 0) {
      if (half % 2 === 0) show.event({ type: half % 4 === 2 ? 'snare' : 'kick', time: t, strength: 0.8 });
      else show.event({ type: 'hat', time: t, strength: 0.6 });
    }
    const [bass, mid, high] = LEVELS[moment];
    const pump = 1 - 0.35 * ((t / period) % 1);
    show.dropDueIn(t < 20 && t >= 14 ? 20 - t : null, { biggest: true });
    const { rgb } = show.render(t, {
      levels: { bass: bass * pump, low: bass * 0.8, mid, high, air: high * 0.5 }, moment, build: moment === 'build' ? (t - 14) / 6 : 0,
      tempo: { bpm: BPM, period, confidence: 1, locked: true, beatAt: (at) => at / period },
    });
    columns.push(Float32Array.from(rgb));
  }
  return columns;
}

function png(width, height, rgb) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// Two frames to a column, so short flashes stay visible. Linear light to sRGB, close to how the strip looks.
function picture(columns) {
  const width = columns.length / 2;
  const rgb = Buffer.alloc(width * LEDS * 3);
  for (let x = 0; x < width; x++) for (let i = 0; i < LEDS * 3; i++) {
    const v = (columns[x * 2][i] + columns[x * 2 + 1][i]) / 2;
    rgb[Math.floor(i / 3) * width * 3 + x * 3 + (i % 3)] = Math.round(255 * Math.min(1, v) ** (1 / 2.2));
  }
  return png(width, LEDS, rgb).toString('base64');
}

const [W, LEFT, STRIP, ROW, TOP] = [1200, 150, 1010, 116, 64];
const xAt = (t) => LEFT + (t / SECONDS) * STRIP;
const labels = PARTS.map(([at, , name]) => `<text x="${xAt(at) + 2}" y="40" class="part">${name}</text>`).join('');
const rows = STYLES.map(([id, name, theme], k) => {
  const y = TOP + k * ROW;
  return `<text x="${LEFT - 24}" y="${y + 52}" class="name" text-anchor="end">${name}</text>
<image x="${LEFT}" y="${y}" width="${STRIP}" height="92" preserveAspectRatio="none" image-rendering="pixelated" href="data:image/png;base64,${picture(play(id, theme))}"/>`;
}).join('\n');
const height = TOP + STYLES.length * ROW + 12;
writeFileSync(new URL('../img/styles.svg', import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" role="img" aria-label="One song played by the five light styles">
<style>text{font-family:"Segoe UI",system-ui,-apple-system,Roboto,sans-serif}.part{fill:#b3aab0;font-size:17px}.name{fill:#fff;font-size:21px;font-weight:600}</style>
<rect width="${W}" height="${height}" rx="18" fill="#0a0a0b"/>
${labels}
${rows}
</svg>
`);
