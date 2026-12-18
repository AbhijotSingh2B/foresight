import { GRID_RATE } from './util.js';

const STEP_CELLS = 24;
const STEP_SECONDS = STEP_CELLS / GRID_RATE;
const SMOOTH_STEPS = 2;
const QUIET_ENTER = 0.3;
const QUIET_EXIT = 0.4;
const HEAVY_ENTER = 0.55;
const HEAVY_EXIT = 0.4;
const MIN_SECTION_SECONDS = 3;
const MIN_BUILD_SECONDS = 2;
const MIN_BUILD_RISE = 0.2;
const MIN_BUILD_FIT = 0.6;

function stepAverages(n, heard, series) {
  const steps = Math.ceil(n / STEP_CELLS);
  const out = series.map(() => new Float32Array(steps));
  const valid = new Uint8Array(steps);
  for (let s = 0; s < steps; s++) {
    const from = s * STEP_CELLS;
    const to = Math.min(n, from + STEP_CELLS);
    let count = 0;
    for (let c = from; c < to; c++) count += heard[c];
    if (count < (to - from) / 2) continue;
    valid[s] = 1;
    series.forEach((values, k) => {
      let sum = 0;
      for (let c = from; c < to; c++) if (heard[c]) sum += values[c];
      out[k][s] = sum / count;
    });
  }
  return { out, valid };
}

function smoothSteps(values, valid) {
  const out = new Float32Array(values.length);
  for (let s = 0; s < values.length; s++) {
    if (!valid[s]) continue;
    let sum = 0;
    let count = 0;
    for (let k = Math.max(0, s - SMOOTH_STEPS); k <= Math.min(values.length - 1, s + SMOOTH_STEPS); k++) {
      if (!valid[k]) continue;
      sum += values[k];
      count++;
    }
    out[s] = sum / count;
  }
  return out;
}

function labelSteps(bass, loud, valid) {
  const labels = new Array(bass.length).fill(null);
  let quiet = false;
  let heavy = false;
  for (let s = 0; s < bass.length; s++) {
    if (!valid[s]) {
      quiet = false;
      heavy = false;
      continue;
    }
    quiet = quiet ? loud[s] < QUIET_EXIT : loud[s] < QUIET_ENTER;
    heavy = heavy ? bass[s] >= HEAVY_EXIT : bass[s] >= HEAVY_ENTER;
    labels[s] = quiet ? 'quiet' : heavy ? 'groove' : 'calm';
  }
  return labels;
}

function segmentsOf(labels) {
  const segments = [];
  for (let s = 0; s < labels.length; s++) {
    if (labels[s] === null) continue;
    const last = segments[segments.length - 1];
    if (last && last.kind === labels[s] && last.to === s) last.to = s + 1;
    else segments.push({ from: s, to: s + 1, kind: labels[s] });
  }
  return segments;
}

function mergeTiny(segments, minSteps) {
  for (;;) {
    let tiny = -1;
    for (let i = 0; i < segments.length; i++) {
      const touches = (segments[i - 1] && segments[i - 1].to === segments[i].from) || (segments[i + 1] && segments[i + 1].from === segments[i].to);
      if (segments[i].to - segments[i].from < minSteps && touches) {
        tiny = i;
        break;
      }
    }
    if (tiny < 0) return segments;
    const previous = segments[tiny - 1] && segments[tiny - 1].to === segments[tiny].from ? segments[tiny - 1] : null;
    const next = segments[tiny + 1] && segments[tiny + 1].from === segments[tiny].to ? segments[tiny + 1] : null;
    const target = !next || (previous && previous.to - previous.from >= next.to - next.from) ? previous : next;
    if (target === previous) target.to = segments[tiny].to;
    else target.from = segments[tiny].from;
    segments.splice(tiny, 1);
    for (let i = 1; i < segments.length; i++) {
      if (segments[i].kind === segments[i - 1].kind && segments[i].from === segments[i - 1].to) {
        segments[i - 1].to = segments[i].to;
        segments.splice(i--, 1);
      }
    }
  }
}

/** Where the last stretch before bass returns climbs steadily in loudness and brightness, it is a build. */
function splitBuilds(segments, energy) {
  const result = [];
  segments.forEach((segment, i) => {
    const next = segments[i + 1];
    const beforeBass = next && next.from === segment.to && next.kind === 'groove';
    if (!beforeBass || segment.kind === 'groove') {
      result.push(segment);
      return;
    }
    let low = segment.from;
    for (let s = segment.from; s < segment.to; s++) if (energy[s] < energy[low]) low = s;
    const length = segment.to - low;
    const rise = energy[segment.to - 1] - energy[low];
    if (length * STEP_SECONDS < MIN_BUILD_SECONDS || rise < MIN_BUILD_RISE || fit(energy, low, segment.to) < MIN_BUILD_FIT) {
      result.push(segment);
      return;
    }
    if (low > segment.from) result.push({ from: segment.from, to: low, kind: segment.kind });
    result.push({ from: low, to: segment.to, kind: 'build' });
  });
  return result;
}

function fit(values, from, to) {
  const n = to - from;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const y = values[from + i];
    sx += i;
    sy += y;
    sxx += i * i;
    syy += y * y;
    sxy += i * y;
  }
  const denominator = Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
  return denominator > 0 ? (n * sxy - sx * sy) / denominator : 0;
}

function nearestBar(time, bars) {
  const index = Math.round((time - bars.first) / bars.length);
  return bars.first + index * bars.length;
}

export function findSections({ n, heard, bass, loud, bright, drops, bars }) {
  const { out, valid } = stepAverages(n, heard, [bass, loud, bright]);
  const [bassSteps, loudSteps, brightSteps] = out.map((values) => smoothSteps(values, valid));
  const energy = bassSteps.map((_, s) => (loudSteps[s] + brightSteps[s]) / 2);
  const minSteps = Math.ceil(Math.max(MIN_SECTION_SECONDS, bars ? 1.5 * bars.length : 0) / STEP_SECONDS);

  let segments = mergeTiny(segmentsOf(labelSteps(bassSteps, loudSteps, valid)), minSteps);
  segments = splitBuilds(segments, energy);

  const sections = segments.map((segment) => ({
    from: segment.from * STEP_SECONDS,
    to: Math.min(n, segment.to * STEP_CELLS) / GRID_RATE,
    kind: segment.kind,
  }));

  for (const drop of drops) {
    const index = sections.findIndex((section) => section.kind === 'groove' && drop.at >= section.from - 1.5 && drop.at < section.to);
    if (index < 0) continue;
    const previous = sections[index - 1];
    if (previous && Math.abs(previous.to - sections[index].from) < 1e-6) previous.to = Math.max(previous.from, drop.at);
    sections[index].from = Math.min(drop.at, sections[index].to);
    sections[index].kind = 'drop';
  }
  if (bars) snapToBars(sections, bars, new Set(drops.map((drop) => drop.at)));
  return sections.filter((section) => section.to - section.from > 0).map((section) => ({
    from: Math.round(section.from * 1000) / 1000,
    to: Math.round(section.to * 1000) / 1000,
    kind: section.kind,
  }));
}

function snapToBars(sections, bars, dropTimes) {
  for (let i = 1; i < sections.length; i++) {
    const left = sections[i - 1];
    const right = sections[i];
    if (Math.abs(left.to - right.from) > 1e-6 || dropTimes.has(right.from)) continue;
    const snapped = nearestBar(right.from, bars);
    const room = Math.min(right.to - right.from, left.to - left.from);
    if (Math.abs(snapped - right.from) < room / 2) {
      left.to = snapped;
      right.from = snapped;
    }
  }
}
