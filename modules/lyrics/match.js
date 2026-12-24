import { cleanTitle } from '../genre/clean-title.js';
import { artistCandidates, normalizeName } from '../genre/musicbrainz.js';

const LENGTH_SLACK_S = 3;

/** What to ask for, or null for a song that should not be looked up. */
export function wantedSong(song) {
  if (!song || typeof song !== 'object' || song.clip || !song.key) return null;
  const cleaned = cleanTitle({ title: song.title, artist: song.artist });
  if (!cleaned || !normalizeName(cleaned.title) || !normalizeName(cleaned.artist)) return null;
  const duration = Number(song.duration) > 0 ? Math.round(Number(song.duration)) : null;
  const album = typeof song.album === 'string' ? song.album.trim().slice(0, 200) : '';
  return { key: song.key, title: cleaned.title, artist: cleaned.artist, album, duration };
}

const names = (artist) => artistCandidates(artist).map(normalizeName).filter(Boolean);

/** True when a record from LRCLIB is this song: same title and artist, and the same length when we know it. */
export function isMatch(record, wanted) {
  if (!record || typeof record !== 'object') return false;
  const title = cleanTitle({ title: record.trackName, artist: record.artistName })?.title ?? record.trackName;
  if (normalizeName(title) !== normalizeName(wanted.title)) return false;
  const theirs = names(record.artistName);
  if (!names(wanted.artist).some((name) => theirs.includes(name))) return false;
  return wanted.duration === null || Math.abs(Number(record.duration) - wanted.duration) <= LENGTH_SLACK_S;
}

/** The best record for the song, timed lyrics first, or null. */
export function pickMatch(results, wanted) {
  const good = (Array.isArray(results) ? results.slice(0, 40) : []).filter((record) => isMatch(record, wanted));
  return good.find((r) => r.syncedLyrics) ?? good.find((r) => r.plainLyrics) ?? good.find((r) => r.instrumental) ?? null;
}
