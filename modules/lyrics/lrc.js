// Reads LRC text ("[01:23.45] a line") into timed lines. Pure, no I/O.
const MAX_LINES = 600;
const MAX_TEXT = 300;
const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const LEADING_STAMPS = /^(?:\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+/;
const WORD_STAMP = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

const tidy = (text) => text.replace(WORD_STAMP, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);

/** Lines as [{ at, text }] in seconds, in order. An empty text is a gap in the singing. */
export function parseLrc(text) {
  if (typeof text !== 'string') return [];
  const shift = Number(/\[offset:\s*([+-]?\d{1,6})\s*\]/i.exec(text)?.[1] ?? 0) / 1000;
  const lines = [];
  for (const raw of text.split(/\r?\n/)) {
    const stamps = LEADING_STAMPS.exec(raw)?.[0];
    if (!stamps) continue;
    const words = tidy(raw.slice(stamps.length));
    for (const [, min, sec, part = '0'] of stamps.matchAll(STAMP)) {
      // A positive offset means the words come sooner.
      const at = Number(min) * 60 + Number(sec) + Number(`0.${part}`) - shift;
      lines.push({ at: Math.max(0, Math.round(at * 1000) / 1000), text: words });
    }
  }
  return lines.sort((a, b) => a.at - b.at).slice(0, MAX_LINES);
}

/** Untimed lyrics as lines; blank lines stay, as the gaps between verses. */
export function plainLines(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  return text.trim().split(/\r?\n/).slice(0, MAX_LINES).map(tidy);
}
