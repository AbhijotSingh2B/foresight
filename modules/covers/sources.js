// The two online places a cover can come from. Each takes the wanted song and returns { image, link } or null.
import { isMatch } from '../lyrics/match.js';
import { escapeLucene, normalizeName } from '../genre/musicbrainz.js';

const album = (name) => normalizeName(String(name ?? '').replace(/\s*-\s*(single|ep)$/i, ''));
const ofAlbum = (wanted, name) => Boolean(wanted.album) && album(name) === album(wanted.album);
const APPLE_PICTURE = /^https:\/\/[a-z0-9-]+\.mzstatic\.com\//i;
const APPLE_PAGE = /^https:\/\/(music|itunes)\.apple\.com\//i;

export async function fromItunes(wanted, { json, picture }) {
  const query = new URLSearchParams({ term: `${wanted.title} ${wanted.artist}`, country: 'IN', media: 'music', entity: 'song', limit: '10' });
  const found = await json(`https://itunes.apple.com/search?${query}`);
  const matches = (Array.isArray(found.results) ? found.results : []).filter((r) => isMatch({ trackName: r.trackName, artistName: r.artistName, duration: r.trackTimeMillis / 1000 }, wanted)
    && APPLE_PICTURE.test(r.artworkUrl100) && APPLE_PAGE.test(r.trackViewUrl));
  const best = matches.find((r) => ofAlbum(wanted, r.collectionName)) ?? matches[0];
  if (!best) return null;
  const image = await picture(best.artworkUrl100.replace('100x100bb', '1200x1200bb'));
  return image && { image, link: best.trackViewUrl };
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
