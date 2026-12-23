// Turns what WLED reports about its own segments and LED outputs into our segments (read only).
//
// WLED's /json/state lists its segments (`start`, `stop`, `rev`, name `n`; the LEDs are start up to, not including, stop)
// and /json/cfg lists its LED outputs (`hw.led.ins`: `start`, `len`, `rev`). WLED's segments may overlap and ours may not,
// so overlapping ones are skipped and said so. WLED's default is one segment over the whole strip, which says nothing,
// so then the outputs are used if there is more than one.

const MAX_SEGMENTS = 16;

const whole = (v) => Number.isInteger(v);

function fromRuns(runs, ledCount, what) {
  const list = [];
  const skipped = [];
  const used = new Uint8Array(ledCount);
  for (const run of [...runs].sort((a, b) => a.start - b.start)) {
    const start = run.start;
    const length = Math.min(run.length, ledCount - start);
    if (!whole(start) || !whole(length) || start < 0 || length < 1 || start >= ledCount) continue;
    if (list.length >= MAX_SEGMENTS) {
      skipped.push(`${what} at LED ${start}: more than ${MAX_SEGMENTS} segments`);
      continue;
    }
    let free = true;
    for (let i = start; i < start + length; i++) if (used[i]) free = false;
    if (!free) {
      skipped.push(`${what} at LED ${start}: overlaps one already taken`);
      continue;
    }
    used.fill(1, start, start + length);
    list.push({ name: typeof run.name === 'string' ? run.name.trim().slice(0, 24) : '', place: '', start, length, reverse: run.reverse === true });
  }
  return { list, skipped };
}

const coversWhole = (list, ledCount) => list.length === 1 && list[0].start === 0 && list[0].length === ledCount;

/**
 * `state` is WLED's /json/state, `cfg` is /json/cfg (either may be missing), `ledCount` the strip's LED count.
 * Returns `{ list, source, skipped }`: `source` is 'segments', 'outputs' or 'none' (WLED has nothing split up, so the
 * plain strip is right and `list` is empty).
 */
export function segmentsFromWled(state, cfg, ledCount) {
  const segs = (Array.isArray(state?.seg) ? state.seg : []).filter((s) => whole(s?.start) && whole(s?.stop) && s.stop > s.start);
  const mine = fromRuns(segs.map((s) => ({ start: s.start, length: s.stop - s.start, reverse: s.rev === true, name: s.n })), ledCount, 'Segment');
  if (mine.list.length && !coversWhole(mine.list, ledCount)) return { list: mine.list, source: 'segments', skipped: mine.skipped };
  const ins = Array.isArray(cfg?.hw?.led?.ins) ? cfg.hw.led.ins : [];
  const outputs = fromRuns(ins.filter((o) => whole(o?.start) && whole(o?.len)).map((o) => ({ start: o.start, length: o.len, reverse: o.rev === true, name: '' })), ledCount, 'Output');
  if (outputs.list.length > 1) return { list: outputs.list, source: 'outputs', skipped: outputs.skipped };
  return { list: [], source: 'none', skipped: [] };
}
