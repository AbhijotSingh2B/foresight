// The online places a cover can come from. Each takes the wanted song and returns { image, link } or null.
import { isMatch } from '../lyrics/match.js';
import { escapeLucene, normalizeName } from '../genre/musicbrainz.js';

const album = (name) => normalizeName(String(name ?? '').replace(/\s*-\s*(single|ep)$/i, ''));
const ofAlbum = (wanted, name) => Boolean(wanted.album) && album(name) === album(wanted.album);
const APPLE_PICTURE = /^https:\/\/[a-z0-9-]+\.mzstatic\.com\//i;
const APPLE_PAGE = /^https:\/\/(music|itunes)\.apple\.com\//i;

const APPLE = 'https://itunes.apple.com';
const COUNTRY = 'IN';

const results = async (json, path, params) => {
  const found = await json(`${APPLE}/${path}?${new URLSearchParams(params)}`);
  return Array.isArray(found.results) ? found.results : [];
};

const appleMatches = (songs, wanted) => songs.filter((r) => r.trackName && isMatch({ trackName: r.trackName, artistName: r.artistName, albumName: r.collectionName, duration: r.trackTimeMillis / 1000 }, wanted)
  && APPLE_PICTURE.test(r.artworkUrl100) && APPLE_PAGE.test(r.trackViewUrl));

const firstArtist = (artist) => artist.split(/,|&/)[0].trim();

/** The first credited artist's own songs: Apple's song search misses some that are there. */
async function artistSongs(artist, json) {
  const name = firstArtist(artist);
  const artists = await results(json, 'search', { term: name, country: COUNTRY, media: 'music', entity: 'musicArtist', limit: '10' });
  const id = artists.find((a) => normalizeName(a.artistName ?? '') === normalizeName(name))?.artistId;
  return Number.isInteger(id) ? results(json, 'lookup', { id: String(id), country: COUNTRY, entity: 'song', limit: '200' }) : [];
}

export async function fromItunes(wanted, { json, picture }) {
  const search = async (artist) => appleMatches(await results(json, 'search', { term: `${wanted.title} ${artist}`, country: COUNTRY, media: 'music', entity: 'song', limit: '10' }), wanted);
  let matches = await search(wanted.artist);
  const first = firstArtist(wanted.artist);
  if (!matches.length && first !== wanted.artist) matches = await search(first); // a long credit can find nothing
  if (!matches.length) matches = appleMatches(await artistSongs(wanted.artist, json), wanted);
  const best = matches.find((r) => ofAlbum(wanted, r.collectionName)) ?? matches[0];
  if (!best) return null;
  const image = await picture(best.artworkUrl100.replace('100x100bb', '1200x1200bb'));
  return image && { image, link: best.trackViewUrl };
}

// YouTube Music's own search, as its web page asks it: no account, cookies or key. Unofficial, so it may stop.
const YOUTUBE_SEARCH = 'https://music.youtube.com/youtubei/v1/search?prettyPrint=false';
const YOUTUBE_CLIENT = { clientName: 'WEB_REMIX', clientVersion: '1.20250101.01.00', hl: 'en' };
const SONGS_ONLY = 'EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D';
const SONG_PICTURE = /^https:\/\/(yt3|lh3)\.googleusercontent\.com\/[^=]+=w\d+-h\d+/;
const VIDEO_ID = /^[\w-]{11}$/;

const seconds = (text) => (/^\d+(:\d\d)+$/.test(text) ? text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) : NaN);

function* rows(node) {
  if (!node || typeof node !== 'object') return;
  if (node.musicResponsiveListItemRenderer) yield node.musicResponsiveListItemRenderer;
  else for (const child of Object.values(node)) yield* rows(child);
}

/** A search row as { trackName, artistName, albumName, duration, id, picture }. Its second line is "Artist • Album • 3:22". */
function youtubeSong(row) {
  const [trackName, line = ''] = (row.flexColumns ?? []).map((c) => c.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((r) => r.text).join(''));
  const parts = line.split(' • ');
  return {
    trackName, artistName: parts[0], albumName: parts.length > 2 ? parts[1] : '', duration: seconds(parts.at(-1)),
    id: row.playlistItemData?.videoId, picture: row.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.[0]?.url,
  };
}

export async function fromYoutube(wanted, { post, picture }) {
  const found = await post(YOUTUBE_SEARCH, { context: { client: YOUTUBE_CLIENT }, query: `${wanted.title} ${wanted.artist}`, params: SONGS_ONLY });
  const matches = [...rows(found)].map(youtubeSong).filter((s) => isMatch(s, wanted) && VIDEO_ID.test(s.id) && SONG_PICTURE.test(s.picture));
  const best = matches.find((s) => ofAlbum(wanted, s.albumName)) ?? matches[0];
  if (!best) return null;
  const image = await picture(best.picture.replace(/=w\d+-h\d+/, '=w1200-h1200'));
  return image && { image, link: `https://music.youtube.com/watch?v=${best.id}` };
}

const GROUP = /^[0-9a-f-]{36}$/i;
const MAX_GROUPS = 3;

export async function fromCoverArt(wanted, { musicbrainz, picture }) {
  const query = `recording:"${escapeLucene(wanted.title)}" AND artist:"${escapeLucene(wanted.artist.split(/,|&/)[0].trim())}"`;
  const found = await musicbrainz(`https://musicbrainz.org/ws/2/recording?${new URLSearchParams({ query, fmt: 'json', limit: '15' })}`);
  const releases = (Array.isArray(found.recordings) ? found.recordings : [])
    .filter((r) => isMatch({ trackName: r.title, artistName: (r['artist-credit'] ?? []).map((c) => c.name).join(', '), duration: r.length / 1000 }, wanted))
    .flatMap((r) => r.releases ?? []);
  // The player's album first, then official releases that are not compilations.
  const rank = (r) => (ofAlbum(wanted, r.title) ? 0 : r.status === 'Official' && !r['release-group']?.['secondary-types']?.length ? 1 : 2);
  const groups = [...new Set(releases.sort((a, b) => rank(a) - rank(b)).map((r) => r['release-group']?.id).filter((id) => GROUP.test(id)))];
  for (const id of groups.slice(0, MAX_GROUPS)) {
    const image = await picture(`https://coverartarchive.org/release-group/${id}/front-1200`);
    if (image) return { image, link: `https://musicbrainz.org/release-group/${id}` };
  }
  return null;
}
