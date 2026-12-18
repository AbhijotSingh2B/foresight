// The still parts of the "Realistic strip" look: black PCB, copper traces, cut pads, 5050 packages and the two connectors.
// Drawn once per size or LED count onto an offscreen canvas; the live colours are added every frame by preview.js.
const PCB = '#0c0c0e';
const PCB_EDGE = '#24262b';
const COPPER = 'rgba(190, 120, 52, 0.28)';
const GOLD = '#c9a24a';
const WHITE = '#ececE6';
const PACKAGE = '#f1f1ea';

export const packageSide = (radius) => Math.max(2, radius * 1.2);
export const diodeRadius = (radius) => Math.max(0.8, packageSide(radius) * 0.3);

function roundRect(ctx, x, y, w, h, r) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

// Groups the LEDs of one strip into rows (the layout snakes: even rows run left to right).
function rowsOf(xs, ys, from, to) {
  const rows = [];
  for (let i = from; i < to; i++) {
    const last = rows.at(-1);
    if (last && Math.abs(ys[i] - ys[last.from]) < 0.5) last.to = i + 1;
    else rows.push({ from: i, to: i + 1 });
  }
  return rows;
}

// The only connector: a 3-pin plug at the left end, its red, green and white wires running off the left edge.
function drawConnector(ctx, { x, y, h, bodyW, wireTo }) {
  const bodyH = h * 0.95;
  const top = y - bodyH / 2;
  const colours = ['#d6342c', '#2fb35a', '#e8e8e2'];
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1, h * 0.14);
  colours.forEach((colour, i) => {
    const wy = y + (i - 1) * h * 0.28;
    ctx.strokeStyle = colour;
    ctx.beginPath();
    ctx.moveTo(x - bodyW, wy);
    ctx.lineTo(wireTo, wy);
    ctx.stroke();
  });
  // Black plastic housing with a faint highlight edge, so it still reads against the dark wall.
  ctx.fillStyle = '#16171a';
  roundRect(ctx, x - bodyW, top, bodyW, bodyH, Math.min(2, bodyH * 0.15));
  ctx.fill();
  ctx.strokeStyle = '#3b3d43';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  for (let i = 0; i < 3; i++) ctx.fillRect(x - bodyW * 0.45, y + (i - 1) * h * 0.28 - bodyH * 0.07, bodyW * 0.3, bodyH * 0.14);
}

// Where the strip ends: three half copper pads and the cut line, nothing plugged in.
function drawCutEnd(ctx, { edge, y, h, pitch, dir }) {
  const pw = Math.max(1.5, pitch * 0.14);
  const ph = Math.max(0.8, h * 0.14);
  ctx.fillStyle = GOLD;
  for (let k = -1; k <= 1; k++) ctx.fillRect(dir > 0 ? edge - pw : edge, y + k * h * 0.27 - ph / 2, pw, ph);
  ctx.fillStyle = 'rgba(0,0,0,0.8)';
  ctx.fillRect(dir > 0 ? edge - 0.5 : edge - 0.25, y - h * 0.46, 0.75, h * 0.92);
}

// `scene`: { width, height, xs, ys, radius, counts } in CSS pixels; the context is already scaled for the pixel ratio.
export function paintStrips(ctx, { width, height, xs, ys, radius, counts, wall = '#0a0b0d' }) {
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, width, height);
  const pkg = packageSide(radius);
  const stripH = pkg * 2;
  let offset = 0;
  for (const count of counts) {
    const rows = rowsOf(xs, ys, offset, offset + count);
    const pitch = count > 1 ? Math.abs(xs[offset + 1] - xs[offset]) || pkg * 3 : pkg * 3;
    const cut = count <= 60 ? 1 : 3;
    rows.forEach((row, r) => {
      const y = ys[row.from];
      let minX = Infinity;
      let maxX = -Infinity;
      for (let i = row.from; i < row.to; i++) {
        minX = Math.min(minX, xs[i]);
        maxX = Math.max(maxX, xs[i]);
      }
      const left = minX - pitch / 2;
      const right = maxX + pitch / 2;
      ctx.fillStyle = PCB;
      roundRect(ctx, left, y - stripH / 2, right - left, stripH, Math.min(3, stripH * 0.2));
      ctx.fill();
      ctx.strokeStyle = PCB_EDGE;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = COPPER;
      ctx.fillRect(left + 1, y - stripH * 0.4, right - left - 2, Math.max(0.5, stripH * 0.04));
      ctx.fillRect(left + 1, y + stripH * 0.36, right - left - 2, Math.max(0.5, stripH * 0.04));
      for (let i = row.from; i < row.to; i++) {
        const edge = xs[i] + pitch / 2;
        if ((i - offset) % cut === cut - 1 && i + 1 < row.to) {
          ctx.fillStyle = GOLD;
          const pw = Math.max(0.8, pitch * 0.07);
          const ph = Math.max(0.8, stripH * 0.14);
          for (let k = -1; k <= 1; k++) ctx.fillRect(edge - pw, y + k * stripH * 0.27 - ph / 2, pw * 2, ph);
          ctx.fillStyle = 'rgba(0,0,0,0.7)';
          ctx.fillRect(edge - 0.25, y - stripH * 0.46, 0.5, stripH * 0.92);
        }
        ctx.fillStyle = PACKAGE;
        roundRect(ctx, xs[i] - pkg / 2, y - pkg / 2, pkg, pkg, Math.min(1.5, pkg * 0.12));
        ctx.fill();
        ctx.fillStyle = '#c8c8c0';
        ctx.beginPath();
        ctx.arc(xs[i], y, diodeRadius(radius) * 1.35, 0, 6.2832);
        ctx.fill();
        ctx.fillStyle = '#26262a';
        ctx.beginPath();
        ctx.arc(xs[i], y, diodeRadius(radius), 0, 6.2832);
        ctx.fill();
      }
      const bodyW = Math.min(stripH * 1.6, Math.max(4, left * 0.6));
      if (r === 0) drawConnector(ctx, { x: left - 1, y, h: stripH, bodyW, wireTo: 0 });
      if (r === rows.length - 1) {
        const endsRight = r % 2 === 0;
        drawCutEnd(ctx, { edge: endsRight ? right : left, y, h: stripH, pitch, dir: endsRight ? 1 : -1 });
      }
    });
    offset += count;
  }
}
