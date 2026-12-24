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

/** Where the listener is in the song: in Delayed mode they hear it later than the player says. */
export const heardAt = (position, delay) => Math.max(0, position - (Number(delay?.active) || 0));

const REASONS = {
  off: 'Lyrics are switched off in Setup.',
  loading: 'Still looking for the lyrics.',
  none: 'No lyrics found for this song.',
  instrumental: 'This song is instrumental.',
  error: "The lyrics service isn't answering. Trying again soon.",
};
export const whyNoLyrics = (status) => REASONS[status] ?? '';
