import { cleanTitle } from '../genre/clean-title.js';
import { normalizeName } from '../genre/musicbrainz.js';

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

const SEPARATORS = /,|&|;|\/|\+|\bfeat\b\.?|\bft\b\.?|\bfeaturing\b|\bwith\b|\bx\b|\band\b/i;

/** The whole credit and every artist in it, normalized. Players and LRCLIB list different numbers of them. */
export function artistNames(artist) {
  const whole = String(artist ?? '').slice(0, 300);
  return [...new Set([whole, ...whole.split(SEPARATORS)].map(normalizeName).filter(Boolean))];
}

/** True when a record from LRCLIB is this song: the same title and at least one artist in common. */
export function isSameSong(record, wanted) {
  if (!record || typeof record !== 'object') return false;
  const title = cleanTitle({ title: record.trackName, artist: record.artistName })?.title ?? record.trackName;
  if (normalizeName(title) !== normalizeName(wanted.title)) return false;
  const theirs = artistNames(record.artistName);
  return artistNames(wanted.artist).some((name) => theirs.includes(name));
}

/** The same song at the same length, when we know it. */
export function isMatch(record, wanted) {
  if (!isSameSong(record, wanted)) return false;
  return wanted.duration === null || Math.abs(Number(record.duration) - wanted.duration) <= LENGTH_SLACK_S;
}
