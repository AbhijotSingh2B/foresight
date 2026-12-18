const BASE = 'https://musicbrainz.org/ws/2';
const MAX_TITLE = 120;
const MAX_ARTIST = 80;
const MAX_RECORDINGS = 25;
const MAX_CREDITS = 8;
const MAX_TAGS_READ = 50;
const MAX_TAGS_KEPT = 20;
const MAX_COUNT = 1000;
const MIN_ARTIST_SCORE = 80;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_TAG = /^[\p{L}\p{N}][\p{L}\p{N} '&+.\-/]{0,38}$/u;
const SPLIT = /\s*(?:\bfeat\b\.?|\bft\b\.?|\bfeaturing\b|\bwith\b|\bx\b|&|,|;|\/|\band\b|\+)\s*/i;

/** Lucene needs these escaped, and we put the result inside quotes. */
export function escapeLucene(text) {
  return String(text).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/(&&|\|\||[+\-!(){}[\]^"~*?:\\/&|])/g, '\\$1');
}

export function normalizeName(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** The whole name first, then the first credited artist. */
export function artistCandidates(artist) {
  const whole = String(artist ?? '').trim().slice(0, MAX_ARTIST);
  const out = whole ? [whole] : [];
  const first = whole.split(SPLIT)[0]?.trim();
  if (first && normalizeName(first) !== normalizeName(whole)) out.push(first);
  return out;
}

export function recordingUrl(title, artist) {
  const t = escapeLucene(String(title).slice(0, MAX_TITLE));
  const a = escapeLucene(String(artist).slice(0, MAX_ARTIST));
  return `${BASE}/recording?${query(`recording:"${t}" AND artist:"${a}"`)}`;
}

export function artistUrl({ id, name }) {
  const field = typeof id === 'string' && UUID.test(id) ? `arid:${id}` : `artist:"${escapeLucene(String(name).slice(0, MAX_ARTIST))}"`;
  return `${BASE}/artist?${query(field)}`;
}

function query(text) {
  return `query=${encodeURIComponent(text)}&limit=${text.startsWith('arid') || text.startsWith('artist') ? 1 : 10}&fmt=json`;
}

/** Tags from recordings that match on title and artist: { tags, artist: { id, name } | null }. */
export function readRecordings(data, title, candidates) {
  const wantTitle = normalizeName(title);
  const wantArtists = new Set(candidates.map(normalizeName));
  const recordings = Array.isArray(data?.recordings) ? data.recordings.slice(0, MAX_RECORDINGS) : [];
  const sets = [];
  let artist = null;
  for (const recording of recordings) {
    if (!recording || typeof recording !== 'object' || normalizeName(recording.title) !== wantTitle) continue;
    const credit = matchCredit(recording['artist-credit'], wantArtists);
    if (!credit) continue;
    artist ??= credit.artist;
    sets.push(readTags(recording.tags));
  }
  return { tags: mergeTags(sets), artist, matched: sets.length };
}

function matchCredit(credits, wantArtists) {
  if (!Array.isArray(credits)) return null;
  const list = credits.slice(0, MAX_CREDITS).filter((c) => c && typeof c === 'object');
  const joined = normalizeName(list.map((c) => `${nameOf(c)}${typeof c.joinphrase === 'string' ? c.joinphrase : ''}`).join(''));
  const hit = list.find((c) => wantArtists.has(normalizeName(c.artist?.name ?? c.name)));
  if (!hit && !wantArtists.has(joined)) return null;
  const who = hit ?? list[0];
  return { artist: { id: typeof who.artist?.id === 'string' ? who.artist.id : null, name: nameOf(who) } };
}

function nameOf(credit) {
  const name = credit.artist?.name ?? credit.name;
  return typeof name === 'string' ? name.slice(0, 100) : '';
}

/** One artist, only if its name is a near-exact match. */
export function readArtist(data, names, { byId }) {
  const wanted = new Set(names.map(normalizeName));
  const list = Array.isArray(data?.artists) ? data.artists.slice(0, 5) : [];
  for (const artist of list) {
    if (!artist || typeof artist !== 'object' || !wanted.has(normalizeName(artist.name))) continue;
    const score = Number(artist.score);
    if (!byId && Number.isFinite(score) && score < MIN_ARTIST_SCORE) continue;
    return { name: String(artist.name).slice(0, 100), tags: mergeTags([readTags(artist.tags)]) };
  }
  return null;
}

export function readTags(tags) {
  if (!Array.isArray(tags)) return [];
  const out = [];
  for (const tag of tags.slice(0, MAX_TAGS_READ)) {
    const clean = safeTag(tag);
    if (clean) out.push(clean);
  }
  return out;
}

export function safeTag(tag) {
  if (!tag || typeof tag.name !== 'string' || tag.name.length > 60) return null;
  const name = tag.name.toLowerCase().replace(/\s+/g, ' ').trim();
  const count = Math.floor(Number(tag.count));
  if (!SAFE_TAG.test(name) || !Number.isFinite(count) || count <= 0) return null;
  return { name, count: Math.min(count, MAX_COUNT) };
}

export function mergeTags(sets) {
  const sums = new Map();
  for (const tags of sets) for (const { name, count } of tags) sums.set(name, (sums.get(name) ?? 0) + count);
  return [...sums]
    .map(([name, count]) => ({ name, count: Math.min(count, MAX_COUNT) }))
    .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1))
    .slice(0, MAX_TAGS_KEPT);
}
