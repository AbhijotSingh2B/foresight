import { $, make, setText } from '../../core/dom.js';

export const MAX_SEGMENTS = 16;
export const PLACES = ['Behind TV', 'Left wall', 'Right wall', 'Back wall', 'Ceiling', 'Floor', 'Corner', 'Desk', 'Shelf'];

const whole = (v) => Number.isInteger(v);

/** What is wrong with a list of segments for a strip of `ledCount` LEDs, in plain words, or '' when it is fine. */
export function segmentProblem(list, ledCount) {
  if (list.length > MAX_SEGMENTS) return `At most ${MAX_SEGMENTS} segments.`;
  const used = new Array(Math.max(0, ledCount)).fill(0);
  for (let i = 0; i < list.length; i++) {
    const { start, length } = list[i];
    const label = `Segment ${i + 1}`;
    if (!whole(start) || !whole(length) || start < 0 || length < 1) return `${label}: start and length must be whole numbers, length at least 1.`;
    if (start + length > ledCount) return `${label} goes past the last LED (the strip has ${ledCount}).`;
    for (let led = start; led < start + length; led++) {
      if (used[led]) return `${label} shares LED ${led} with segment ${used[led]}.`;
      used[led] = i + 1;
    }
  }
  return '';
}

/** A new segment after the last one: it starts where the highest LED in use ends, or takes the rest of the strip. */
export function withAdded(list, ledCount) {
  const next = list.reduce((end, s) => Math.max(end, s.start + s.length), 0);
  const start = next < ledCount ? next : 0;
  return [...list, { name: '', place: '', start, length: Math.max(1, Math.min(ledCount - start, 10)), reverse: false }];
}

export function withMoved(list, index, by) {
  const to = index + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** The line under the table: how long the show line is and how many LEDs stay dark. */
export function segmentSummary(info) {
  if (!info) return '';
  if (!info.list.length) return `One plain strip of ${info.ledCount} LEDs.`;
  const dark = info.ledCount - info.showCount;
  return `The show draws ${info.showCount} LEDs in this order${dark > 0 ? `; ${dark} of the strip's ${info.ledCount} LEDs stay dark` : ''}.`;
}

/** The words after Read from the ESP32: what it did, what it skipped, or why it failed. */
export function readNote(read) {
  if (!read) return '';
  if (read.busy) return 'Reading the ESP32...';
  if (read.error) return `Could not read the ESP32: ${read.error}.`;
  if (!read.at) return '';
  const what = { segments: "Filled from the ESP32's own segments.", outputs: "Filled from the ESP32's LED outputs.", none: 'The ESP32 has no split-up strip, so this is one plain strip.' }[read.source] ?? '';
  const skipped = read.skipped?.length ? ` Skipped ${read.skipped.length}: ${read.skipped.slice(0, 3).join('; ')}${read.skipped.length > 3 ? '; ...' : ''}.` : '';
  return `${what}${skipped} Set the order and placement yourself.`;
}

/**
 * The "Segments" card in Setup, Lights. PC only. Each row is a run of real LEDs; the rows, top to bottom, are the order
 * the show runs through the room. The list is sent when it is valid; a wrong list shows why and sends nothing.
 */
export function createSegments({ send }) {
  const box = $('segments-box');
  const rows = $('segments-rows');
  const problem = $('segments-problem');
  const summary = $('segments-summary');
  const readButton = $('segments-read');
  const readLine = $('segments-read-note');
  let list = [];
  let info = null;
  let editedAt = 0;
  let timer = null;

  function ledCount() {
    return info?.ledCount ?? 0;
  }

  function commit(next) {
    list = next;
    editedAt = Date.now();
    paintRows();
    const wrong = segmentProblem(list, ledCount());
    setText(problem, wrong);
    problem.hidden = !wrong;
    clearTimeout(timer);
    if (!wrong) timer = setTimeout(() => send({ type: 'segments', list }), 200);
  }

  function field(label, type, value, change, extra = {}) {
    const wrap = make('label', 'seg-field');
    wrap.append(make('span', 'hint', label));
    const input = make('input');
    input.type = type;
    for (const [name, attr] of Object.entries(extra)) input.setAttribute(name, attr);
    if (type === 'checkbox') input.checked = value;
    else input.value = value;
    input.addEventListener('change', () => change(type === 'checkbox' ? input.checked : type === 'number' ? Number(input.value) : input.value));
    wrap.append(input);
    return wrap;
  }

  function paintRows() {
    rows.replaceChildren();
    list.forEach((s, i) => {
      const row = make('li', 'seg-row');
      row.setAttribute('aria-label', `Segment ${i + 1}`);
      const set = (patch) => commit(list.map((item, k) => (k === i ? { ...item, ...patch } : item)));
      row.append(
        field('Name', 'text', s.name, (v) => set({ name: v.trim().slice(0, 24) }), { maxlength: 24 }),
        field('Placement', 'text', s.place, (v) => set({ place: v.trim().slice(0, 24) }), { maxlength: 24, list: 'segments-places' }),
        field('First LED', 'number', s.start, (v) => set({ start: v }), { min: 0, step: 1 }),
        field('LEDs', 'number', s.length, (v) => set({ length: v }), { min: 1, step: 1 }),
        field('Runs backwards', 'checkbox', s.reverse, (v) => set({ reverse: v })),
      );
      const tools = make('div', 'btn-row');
      for (const [text, label, act, off] of [['Up', 'Move up', () => commit(withMoved(list, i, -1)), i === 0], ['Down', 'Move down', () => commit(withMoved(list, i, 1)), i === list.length - 1], ['Remove', 'Remove segment', () => commit(list.filter((_, k) => k !== i)), false]]) {
        const b = make('button', 'b chip', text);
        b.type = 'button';
        b.setAttribute('aria-label', `${label} ${i + 1}`);
        b.disabled = off;
        b.addEventListener('click', act);
        tools.append(b);
      }
      row.append(tools);
      rows.append(row);
    });
    $('segments-add').disabled = list.length >= MAX_SEGMENTS || !ledCount();
    $('segments-clear').disabled = list.length === 0;
    if (info) setText(summary, segmentSummary({ ...info, list }));
  }

  $('segments-add').addEventListener('click', () => commit(withAdded(list, ledCount())));
  $('segments-clear').addEventListener('click', () => commit([]));
  readButton.addEventListener('click', () => {
    clearTimeout(timer);
    editedAt = 0;
    send({ type: 'segmentsRead' });
  });
  const datalist = $('segments-places');
  for (const place of PLACES) datalist.append(Object.assign(make('option'), { value: place }));

  return {
    /** The server's `state.segments`: { list, ledCount, showCount, fits }. Not applied while the owner is editing. */
    apply(next) {
      if (!next) return;
      info = next;
      const editing = Date.now() - editedAt < 1500 || rows.contains(document.activeElement);
      if (!editing && JSON.stringify(next.list) !== JSON.stringify(list)) {
        list = next.list.map((s) => ({ ...s }));
        paintRows();
      } else if (!rows.childElementCount && list.length === 0) {
        paintRows();
      }
      setText(summary, segmentSummary({ ...next, list }));
      setText(readLine, readNote(next.read));
      readButton.disabled = Boolean(next.read?.busy);
      box.hidden = false;
    },
  };
}
