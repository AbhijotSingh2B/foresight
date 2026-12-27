// The second source, asked when LRCLIB has no timed words. Only the title and artist are sent. Pure apart from `get`.
import { artistCandidates } from '../genre/musicbrainz.js';
import { isSameSong } from './match.js';

const URL_BASE = 'https://api.lrcmux.dev/get';
const MAX_LINES = 600;

const stamp = (ms) => `[${String(Math.floor(ms / 60_000)).padStart(2, '0')}:${((ms % 60_000) / 1000).toFixed(2).padStart(5, '0')}]`;

/** An answer from lrcmux as a record shaped like LRCLIB's, so both are matched and read the same way. */
function toRecord(body) {
  const lines = Array.isArray(body?.lines) ? body.lines.slice(0, MAX_LINES).filter((l) => typeof l?.text === 'string') : [];
  if (!lines.length) return null;
  const timed = lines.some((line) => line.start > 0);
  return {
    trackName: body.track?.title,
    artistName: body.track?.artist,
    duration: body.track?.duration,
    syncedLyrics: timed ? lines.map((l) => `${stamp(Math.max(0, Number(l.start) || 0))} ${l.text}`).join('\n') : null,
    plainLyrics: lines.map((l) => l.text).join('\n'),
  };
}

/** Records for this song, or none. `get(url)` gives the parsed answer, or null for "not found". */
export async function askLrcmux({ title, artist, ...wanted }, get) {
  for (const name of artistCandidates(artist)) {
    const record = toRecord(await get(`${URL_BASE}?${new URLSearchParams({ artist: name, title, level: 'line' })}`));
    if (record && isSameSong(record, { ...wanted, title, artist })) return [record];
  }
  return [];
}
