// The still parts of the "Realistic strip" look: a dark wall with a soft vignette, the black PCB with its shadow,
// copper traces, cut pads, bevelled 5050 packages and the glossy 3-pin connector with its wires.
// Drawn once per size or LED count onto an offscreen canvas; the live colours are added every frame by preview.js.
const GOLD = '#c9a24a';
const GOLD_SOFT = 'rgba(201, 162, 74, 0.34)';
const TAU = Math.PI * 2;

export const packageSide = (radius) => Math.max(2, radius * 1.45);
// Above this density the details (bevel, bezel, gradients) are under about 4 px: draw flat shapes, nothing per-LED that is costly.
export const SIMPLE_BELOW = 4;
export const isSimple = (radius) => packageSide(radius) < SIMPLE_BELOW;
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

function vertical(ctx, y0, y1, stops) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  stops.forEach(([at, colour]) => g.addColorStop(at, colour));
  return g;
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

// A dark wall with a very faint vignette: lighter in the middle, darker toward the corners.
function drawWall(ctx, width, height, wall) {
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, width, height);
  const reach = Math.hypot(width, height) / 2;
  const vignette = ctx.createRadialGradient(width / 2, height / 2, reach * 0.15, width / 2, height / 2, reach);
  vignette.addColorStop(0, 'rgba(255,255,255,0.025)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
}

// The only connector: a glossy black 3-pin plug at the left end, gold pins into the strip, and red, green and white
// wires that curve away to the left edge. The housing stays black.
function drawConnector(ctx, { right, y, h, bodyW, wires }) {
  const bodyH = h * 0.98;
  const top = y - bodyH / 2;
  const x = right - bodyW;
  const spacing = h * 0.27;
  const wireW = Math.max(1.2, h * 0.15);
  const colours = [['#e0463d', '#9f1f1a'], ['#3cc46b', '#1c7a3c'], ['#f2f2ec', '#b4b4ac']];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  colours.forEach(([light, dark], i) => {
    const wy = y + (i - 1) * spacing;
    const endY = y + (i - 1) * h * 0.62 + (i - 1) * 0;
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(x + 1, wy);
      ctx.bezierCurveTo(x - bodyW * 1.3, wy, x - x * 0.35, endY + (i - 1) * h * 0.25, 0, endY);
    };
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = wireW + 1.5;
    ctx.save();
    ctx.translate(0, 1.2);
    path();
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = dark;
    ctx.lineWidth = wireW;
    path();
    ctx.stroke();
    ctx.strokeStyle = light;
    ctx.lineWidth = wireW * 0.62;
    path();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = Math.max(0.5, wireW * 0.18);
    ctx.save();
    ctx.translate(0, -wireW * 0.22);
    path();
    ctx.stroke();
    ctx.restore();
  });
  // Housing: black, glossy, with a bright highlight line along the top and a soft shadow under it.
  const radius = Math.min(2.5, bodyH * 0.16);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = '#0d0d0f';
  roundRect(ctx, x, top, bodyW, bodyH, radius);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = vertical(ctx, top, top + bodyH, [[0, '#2a2b30'], [0.35, '#121315'], [1, '#050506']]);
  roundRect(ctx, x, top, bodyW, bodyH, radius);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.32)';
  ctx.fillRect(x + radius, top + 1, bodyW - radius * 2, Math.max(0.6, bodyH * 0.035));
  // Three little wire sockets on the housing.
  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  for (let i = 0; i < 3; i++) ctx.fillRect(x + bodyW * 0.18, y + (i - 1) * spacing - bodyH * 0.05, bodyW * 0.28, bodyH * 0.1);
  // Gold pins where the housing meets the strip.
  ctx.fillStyle = GOLD;
  const pinLen = Math.max(2, wires);
  const pinH = Math.max(1, h * 0.11);
  for (let i = 0; i < 3; i++) ctx.fillRect(right - 0.5, y + (i - 1) * spacing - pinH / 2, pinLen, pinH);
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

// Dense strips: one flat square per LED, no gradient, bevel or rounded corners.
function drawFlatPackage(ctx, x, y, pkg) {
  ctx.fillStyle = '#d6d6cd';
  ctx.fillRect(x - pkg / 2, y - pkg / 2, pkg, pkg);
  ctx.fillStyle = '#34353a';
  ctx.fillRect(x - pkg * 0.2, y - pkg * 0.2, pkg * 0.4, pkg * 0.4);
}

function drawPackage(ctx, x, y, pkg, window) {
  const radius = Math.min(1.8, pkg * 0.14);
  ctx.fillStyle = vertical(ctx, y - pkg / 2, y + pkg / 2, [[0, '#fbfbf5'], [0.5, '#ececE4'], [1, '#c4c4ba']]);
  roundRect(ctx, x - pkg / 2, y - pkg / 2, pkg, pkg, radius);
  ctx.fill();
  if (pkg >= 5) {
    // Bevel: lighter top edge, darker bottom edge.
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillRect(x - pkg / 2 + radius, y - pkg / 2, pkg - radius * 2, 0.8);
    ctx.fillStyle = 'rgba(60,60,50,0.45)';
    ctx.fillRect(x - pkg / 2 + radius, y + pkg / 2 - 0.8, pkg - radius * 2, 0.8);
  }
  // Off diode: a grey bezel around a dark window.
  ctx.fillStyle = '#a9a9a0';
  ctx.beginPath();
  ctx.arc(x, y, window * 1.3, 0, TAU);
  ctx.fill();
  ctx.fillStyle = vertical(ctx, y - window, y + window, [[0, '#4a4b52'], [1, '#26262b']]);
  ctx.beginPath();
  ctx.arc(x, y, window, 0, TAU);
  ctx.fill();
}

// `scene`: { width, height, xs, ys, radius, counts } in CSS pixels; the context is already scaled for the pixel ratio.
export function paintStrips(ctx, { width, height, xs, ys, radius, board = null, counts, wall = '#0a0b0d' }) {
  drawWall(ctx, width, height, wall);
  const pkg = packageSide(radius);
  const stripH = packageSide(board ?? radius) * 1.95;
  const window = diodeRadius(radius);
  const flat = isSimple(radius);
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
      const top = y - stripH / 2;
      const corner = Math.min(3, stripH * 0.2);
      // The strip's shadow on the wall, then the PCB with a faint top highlight.
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = Math.max(4, stripH * 0.5);
      ctx.shadowOffsetY = Math.max(1.5, stripH * 0.14);
      ctx.fillStyle = '#0a0a0c';
      roundRect(ctx, left, top, right - left, stripH, corner);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = vertical(ctx, top, top + stripH, [[0, '#1b1c21'], [0.3, '#0e0e11'], [1, '#08080a']]);
      roundRect(ctx, left, top, right - left, stripH, corner);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.09)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.13)';
      ctx.fillRect(left + corner, top + 0.5, right - left - corner * 2, 0.8);
      // Copper traces along both edges.
      ctx.fillStyle = GOLD_SOFT;
      const trace = Math.max(0.5, stripH * 0.045);
      ctx.fillRect(left + 1.5, y - stripH * 0.4, right - left - 3, trace);
      ctx.fillRect(left + 1.5, y + stripH * 0.36, right - left - 3, trace);
      for (let i = row.from; i < row.to; i++) {
        const edge = xs[i] + pitch / 2;
        if (!flat && (i - offset) % cut === cut - 1 && i + 1 < row.to) {
          ctx.fillStyle = GOLD_SOFT;
          const pw = Math.max(0.8, pitch * 0.06);
          const ph = Math.max(0.8, stripH * 0.13);
          for (let k = -1; k <= 1; k++) ctx.fillRect(edge - pw, y + k * stripH * 0.27 - ph / 2, pw * 2, ph);
          ctx.fillStyle = 'rgba(0,0,0,0.7)';
          ctx.fillRect(edge - 0.25, y - stripH * 0.46, 0.5, stripH * 0.92);
        }
        if (flat) drawFlatPackage(ctx, xs[i], y, pkg);
        else drawPackage(ctx, xs[i], y, pkg, window);
      }
      if (r === 0) {
        const bodyW = Math.min(stripH * 1.5, Math.max(6, left * 0.6));
        drawConnector(ctx, { right: left + 0.5, y, h: stripH, bodyW, wires: Math.max(2, pitch * 0.14) });
      }
      if (r === rows.length - 1) {
        const endsRight = r % 2 === 0;
        drawCutEnd(ctx, { edge: endsRight ? right : left, y, h: stripH, pitch, dir: endsRight ? 1 : -1 });
      }
    });
    offset += count;
  }
}
