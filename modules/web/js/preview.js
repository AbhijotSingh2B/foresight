import { paintStrips, diodeRadius } from './strip-art.js';
import { COMPARE, joinFrames, layoutStacked, toDisplay, VIEW } from './frames.js';

const MAX_PIXEL_RATIO = 2;
const IDLE_COUNT = 30;
const UNLIT = '#17181c';
const WALL = '#0a0b0d';

function makeCanvas() {
  return document.createElement('canvas');
}

function sizeCanvas(canvas, width, height) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}

// Glow is three blurred copies made by repeated downscaling: no filters, no per-LED gradients.
export class StripView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.wall = makeCanvas();
    this.art = makeCanvas();
    this.look = 'realistic';
    this.line = makeCanvas();
    this.lineData = null;
    this.bloom = [makeCanvas(), makeCanvas(), makeCanvas()];
    this.width = 0;
    this.height = 0;
    this.ratio = 1;
    this.layout = null;
    this.layoutKey = '';
    this.desk = true;
    this.frame = null;
  }

  resize(cssWidth, cssHeight, ratio) {
    this.ratio = Math.min(ratio || 1, MAX_PIXEL_RATIO);
    this.width = cssWidth;
    this.height = cssHeight;
    sizeCanvas(this.canvas, cssWidth * this.ratio, cssHeight * this.ratio);
    sizeCanvas(this.wall, cssWidth * this.ratio, cssHeight * this.ratio);
    sizeCanvas(this.art, cssWidth * this.ratio, cssHeight * this.ratio);
    this.bloom.forEach((layer, i) => sizeCanvas(layer, (cssWidth * this.ratio) / 4 ** (i + 1), (cssHeight * this.ratio) / 4 ** (i + 1)));
    this.layout = null;
    this.paintWall();
  }

  setLook(look) {
    this.look = ['simple', 'diffused'].includes(look) ? look : 'realistic';
    this.layout = null;
  }

  // Realistic look leaves room at both ends for the connectors, and draws the still parts once per layout.
  makeLayout(counts) {
    if (this.look !== 'realistic') return layoutStacked(counts, this.width, this.height);
    const conn = Math.min(90, Math.max(22, this.width * 0.09));
    const layout = layoutStacked(counts, this.width - conn * 2, this.height);
    for (let i = 0; i < layout.xs.length; i++) layout.xs[i] += conn;
    const ctx = this.art.getContext('2d');
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    paintStrips(ctx, { width: this.width, height: this.height, xs: layout.xs, ys: layout.ys, radius: layout.radius, counts, wall: WALL });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return layout;
  }

  paintWall() {
    const { width, height } = this.wall;
    const ctx = this.wall.getContext('2d');
    ctx.fillStyle = WALL;
    ctx.fillRect(0, 0, width, height);
  }

  // `rgb` is null for the idle strip shown before any frame arrives.
  draw(rgb, counts) {
    if (!this.width) return;
    if (this.look === 'diffused') return this.drawDiffused(rgb, counts);
    const key = counts.join();
    if (!this.layout || this.layoutKey !== key) {
      this.layout = this.makeLayout(counts);
      this.layoutKey = key;
    }
    const count = this.layout.xs.length;
    const { xs, ys, radius } = this.layout;
    const scale = this.ratio;
    const ctx = this.ctx;
    const [near, mid, far] = this.bloom;

    const nearCtx = near.getContext('2d');
    nearCtx.globalCompositeOperation = 'source-over';
    nearCtx.fillStyle = '#000';
    nearCtx.fillRect(0, 0, near.width, near.height);
    nearCtx.globalCompositeOperation = 'lighter';
    const haze = Math.max(1, (radius * 2.2 * scale) / 4);
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const r = rgb ? rgb[o] : 0;
      const g = rgb ? rgb[o + 1] : 0;
      const b = rgb ? rgb[o + 2] : 0;
      if (r + g + b < 12) continue;
      nearCtx.fillStyle = `rgb(${r},${g},${b})`;
      nearCtx.fillRect((xs[i] * scale) / 4 - haze / 2, (ys[i] * scale) / 4 - haze / 2, haze, haze);
    }
    for (const [from, to] of [[near, mid], [mid, far]]) {
      const toCtx = to.getContext('2d');
      toCtx.imageSmoothingEnabled = true;
      toCtx.imageSmoothingQuality = 'high';
      toCtx.drawImage(from, 0, 0, to.width, to.height);
    }

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.look === 'realistic' ? this.art : this.wall, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.globalAlpha = 0.85;
    ctx.drawImage(far, 0, 0, w, h);
    ctx.globalAlpha = 0.7;
    ctx.drawImage(mid, 0, 0, w, h);
    ctx.globalAlpha = 0.8;
    ctx.drawImage(near, 0, 0, w, h);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    if (this.look === 'realistic') return this.drawDiodes(rgb, count, scale);
    const dot = radius * scale;
    const round = dot >= 3;
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const r = rgb ? rgb[o] : 0;
      const g = rgb ? rgb[o + 1] : 0;
      const b = rgb ? rgb[o + 2] : 0;
      const x = xs[i] * scale;
      const y = ys[i] * scale;
      ctx.fillStyle = r + g + b < 12 ? UNLIT : `rgb(${r},${g},${b})`;
      if (round) {
        ctx.beginPath();
        ctx.arc(x, y, dot, 0, 6.2832);
        ctx.fill();
        const lift = Math.max(r, g, b) / 255;
        if (lift > 0.35) {
          ctx.fillStyle = `rgba(255,255,255,${(lift * 0.45).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(x, y, dot * 0.5, 0, 6.2832);
          ctx.fill();
        }
      } else {
        ctx.fillRect(x - dot, y - dot, dot * 2, dot * 2);
      }
    }
  }
}

// Diffused look: one pixel per LED on a 1-pixel-tall canvas, stretched across the width with smoothing on,
// so the strip reads as a smooth gradient, as if behind a perfect diffuser. One drawImage per strip per frame.
StripView.prototype.drawDiffused = function drawDiffused(rgb, counts) {
  const ctx = this.ctx;
  const w = this.canvas.width;
  const h = this.canvas.height;
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.fillStyle = WALL;
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const band = h / counts.length;
  let offset = 0;
  counts.forEach((count, row) => {
    if (this.line.width !== count) {
      this.line.width = count;
      this.line.height = 1;
      this.lineData = null;
    }
    const lineCtx = this.line.getContext('2d');
    this.lineData ??= lineCtx.createImageData(count, 1);
    const data = this.lineData.data;
    for (let i = 0; i < count; i++) {
      const o = (offset + i) * 3;
      data[i * 4] = rgb ? rgb[o] : 0;
      data[i * 4 + 1] = rgb ? rgb[o + 1] : 0;
      data[i * 4 + 2] = rgb ? rgb[o + 2] : 0;
      data[i * 4 + 3] = 255;
    }
    lineCtx.putImageData(this.lineData, 0, 0);
    ctx.drawImage(this.line, 0, row * band + band * 0.1, w, band * 0.8);
    offset += count;
  });
};

// Rewritten below the class so the simple look stays untouched.
StripView.prototype.drawDiodes = function drawDiodes(rgb, count, scale) {
  const { xs, ys, radius } = this.layout;
  const ctx = this.ctx;
  const dot = diodeRadius(radius) * scale;
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    const r = rgb ? rgb[o] : 0;
    const g = rgb ? rgb[o + 1] : 0;
    const b = rgb ? rgb[o + 2] : 0;
    if (r + g + b < 12) continue;
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    ctx.arc(xs[i] * scale, ys[i] * scale, dot, 0, 6.2832);
    ctx.fill();
    const lift = Math.max(r, g, b) / 255;
    if (lift > 0.4) {
      ctx.fillStyle = `rgba(255,255,255,${(lift * 0.5).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(xs[i] * scale, ys[i] * scale, dot * 0.5, 0, 6.2832);
      ctx.fill();
    }
  }
};

// Draws only when a frame arrives (or the size changes), at most once per animation frame.
export function createPreview({ canvas, note, frame: frameBox }) {
  const strip = new StripView(canvas);
  const latest = new Map();
  let view = VIEW.simulated;
  let scheduled = false;
  let noteText = '';
  let ledfx = false;

  function render() {
    scheduled = false;
    const shown = view === COMPARE ? Object.values(VIEW).filter((id) => id !== VIEW.ledfx || ledfx) : [view];
    const frames = shown.map((id) => latest.get(id));
    if (frames.every((frame) => !frame)) return strip.draw(null, shown.map(() => IDLE_COUNT));
    const { counts, rgb } = joinFrames(frames);
    strip.draw(rgb, counts);
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(render);
  }

  function measure() {
    const box = frameBox.getBoundingClientRect();
    if (!box.width || !box.height) return;
    strip.resize(box.width, box.height, window.devicePixelRatio);
    schedule();
  }

  new ResizeObserver(measure).observe(frameBox);
  measure();

  return {
    frame(next) {
      if (view !== COMPARE && next.view !== view) return;
      latest.set(next.view, { count: next.count, rgb: toDisplay(next.rgb) });
      schedule();
    },
    setLook(look) {
      strip.setLook(look);
      schedule();
    },
    show(next) {
      view = next;
      strip.desk = view !== COMPARE;
      strip.paintWall();
      latest.clear();
      frameBox.classList.toggle('compare', view === COMPARE);
      schedule();
    },
    // The LedFx strip joins Compare only while LedFx is sending.
    setLedfx(active) {
      if (active === ledfx) return;
      ledfx = active;
      if (!active) latest.delete(VIEW.ledfx);
      frameBox.classList.toggle('with-ledfx', active);
      schedule();
    },
    note(text) {
      if (text === noteText) return;
      noteText = text;
      note.textContent = text;
      note.hidden = !text;
    },
  };
}
