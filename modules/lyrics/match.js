import { cleanTitle } from '../genre/clean-title.js';
import { normalizeName } from '../genre/musicbrainz.js';

const LENGTH_SLACK_S = 3;
// Romanised names are spelled more than one way ("Nachhatar", "Nachattar"): in a name of some length, this many letters may differ.
const NEAR_EDITS = 2;
const NEAR_LENGTH = 10;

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

/** How many letters must be added, dropped or changed to turn one into the other. */
function edits(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

const near = (a, b) => Math.min(a.length, b.length) >= NEAR_LENGTH && Math.abs(a.length - b.length) <= NEAR_EDITS && edits(a, b) <= NEAR_EDITS;

const sameLength = (record, wanted) => Math.abs(Number(record.duration) - wanted.duration) <= LENGTH_SLACK_S;

/**
 * True when a record is this song: the same title and at least one artist in common. With the length known and
 * agreeing, one of the two may be spelled a little differently; a title only when the album is the same too.
 */
export function isSameSong(record, wanted) {
  if (!record || typeof record !== 'object') return false;
  const title = normalizeName(cleanTitle({ title: record.trackName, artist: record.artistName })?.title ?? record.trackName);
  const ours = normalizeName(wanted.title);
  const theirs = artistNames(record.artistName);
  const names = artistNames(wanted.artist);
  const sharedArtist = names.some((name) => theirs.includes(name));
  if (title === ours && sharedArtist) return true;
  if (!wanted.duration || !sameLength(record, wanted)) return false;
  if (title === ours) return names.some((name) => theirs.some((other) => near(name, other)));
  const album = normalizeName(String(record.albumName ?? ''));
  return sharedArtist && album !== '' && album === normalizeName(String(wanted.album ?? '')) && near(title, ours);
}

/** The same song at the same length, when we know it. */
export function isMatch(record, wanted) {
  if (!isSameSong(record, wanted)) return false;
  return wanted.duration === null || sameLength(record, wanted);
}
