/** The line being sung at `seconds`: its index, or -1 before the first one. */
export function lineAt(lines, seconds) {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lines[middle].at <= seconds) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/**
 * Where in the words the listener is: in Delayed mode they hear the song later than the player says, and a lyrics
 * delay (`shiftMs`, positive is later) moves the words on top of that.
 */
export const heardAt = (position, delay, shiftMs = 0) => Math.max(0, position - (Number(delay?.active) || 0) - shiftMs / 1000);

const LONG_GAP_S = 5;

/** The lines with `until` set where nothing is sung for a long time (the intro too), for the filling dots. */
export function withGaps(lines) {
  const out = lines.map((line) => ({ ...line }));
  if (!out.length) return out;
  if (out[0].text) out.unshift({ at: 0, text: '' });
  else out[0].at = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i].text || (i > 0 && !out[i - 1].text)) continue;
    const next = out.slice(i + 1).find((line) => line.text);
    if (next && next.at - out[i].at >= LONG_GAP_S) out[i].until = next.at;
  }
  return out;
}

/** What to draw: the words from the server, or another version's timing when the listener chose it. */
export function shown({ status, lines, plain, unconfirmed, useUnconfirmed }) {
  if (status === 'plain' && unconfirmed && useUnconfirmed) return { status: 'timed', lines: unconfirmed, plain: [] };
  return { status, lines, plain };
}

/** 'pa' for Gurmukhi, 'hi' for Devanagari, '' otherwise. */
export const scriptLang = (text) => (/[\u0A00-\u0A7F]/.test(text) ? 'pa' : /[\u0900-\u0963\u0966-\u097F]/.test(text) ? 'hi' : '');

const REASONS = {
  off: 'Lyrics are switched off in Setup.',
  loading: 'Still looking for the lyrics.',
  none: 'No lyrics found for this song.',
  instrumental: 'This song is instrumental.',
  error: "The lyrics service isn't answering. Trying again soon.",
};
export const whyNoLyrics = (status) => REASONS[status] ?? '';
