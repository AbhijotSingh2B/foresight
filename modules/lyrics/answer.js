// Turns LRCLIB records into what to show for one song. Pure.
import { parseLrc, plainLines } from './lrc.js';
import { isMatch, isSameSong } from './match.js';
import { isGarbled, scriptOf } from './script.js';

const MAX_RECORDS = 60;

const timedLines = (record) => {
  const lines = parseLrc(record.syncedLyrics);
  return lines.some((line) => line.text) ? lines : null;
};

const wordLines = (record) => {
  const plain = plainLines(record.plainLyrics);
  return plain.length ? plain : (timedLines(record)?.map((line) => line.text) ?? []);
};

const recordScript = (record) => scriptOf((timedLines(record)?.map((line) => line.text) ?? wordLines(record)).join(' '));

/** The letters a result is in: 'native' or 'roman'. */
/** True for a saved answer whose words are garbled, from before such records were passed over. */
export const answerGarbled = ({ lines, plain, unconfirmed }) => isGarbled([...(lines ?? unconfirmed ?? []).map((line) => line.text), ...(plain ?? [])].join(' '));
export const answerScript = ({ lines, plain }) => scriptOf((lines?.map((line) => line.text) ?? plain ?? []).join(' '));

/**
 * { status, lines | plain, unconfirmed?, other? }. `unconfirmed` is timing from a version with another length;
 * `other` is the same song's words in the other letters.
 */
export function readRecords(records, wanted) {
  const songs = (Array.isArray(records) ? records.slice(0, MAX_RECORDS) : []).filter((record) => isSameSong(record, wanted) && !isGarbled(`${record.syncedLyrics ?? ''}\n${record.plainLyrics ?? ''}`));
  const main = choose(songs, wanted);
  if (!main) return { status: 'none' };
  if (main.status === 'instrumental') return main;
  const script = answerScript(main);
  const other = choose(songs.filter((r) => recordScript(r) !== script), wanted);
  return other && other.status !== 'instrumental' ? { ...main, other } : main;
}

function choose(songs, wanted) {
  const fits = songs.filter((record) => isMatch(record, wanted));
  const sure = wanted.duration === null ? [] : fits; // without a length no timing can be trusted
  const timed = sure.find(timedLines);
  if (timed) return { status: 'timed', lines: timedLines(timed) };

  const own = fits.find((r) => plainLines(r.plainLyrics).length) ?? fits.find(timedLines);
  if (!own && fits.some((r) => r.instrumental)) return { status: 'instrumental' };
  const away = (r) => Math.abs(Number(r.duration) - (wanted.duration ?? r.duration)) || 0;
  const rest = songs.filter((r) => !sure.includes(r)).sort((a, b) => away(a) - away(b));
  const source = own ?? rest.find((r) => wordLines(r).length);
  if (!source) return songs.some((r) => r.instrumental) ? { status: 'instrumental' } : null;
  const unconfirmed = rest.find(timedLines);
  return { status: 'plain', plain: wordLines(source), ...(unconfirmed && { unconfirmed: timedLines(unconfirmed) }) };
}
