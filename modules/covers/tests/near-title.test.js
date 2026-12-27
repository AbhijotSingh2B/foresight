import test from 'node:test';
import assert from 'node:assert/strict';
import { fromItunes } from '../sources.js';

const wanted = { title: 'Made Up Longer Song', artist: 'First Singer, Second Singer and Third', album: 'The Record', duration: 315 };
const track = { trackName: 'Made Up Longer Sng', artistName: 'First Singer', collectionName: 'The Record', trackTimeMillis: 315_000, artworkUrl100: 'https://is1-ssl.mzstatic.com/a/100x100bb.jpg', trackViewUrl: 'https://music.apple.com/in/album/x/1?i=2' };

test('the full credit finds nothing, so the first singer is searched; a near title on the same album counts', async () => {
  const terms = [];
  const json = async (url) => {
    const term = new URL(url).searchParams.get('term');
    terms.push(term);
    return { results: term === 'Made Up Longer Song First Singer' ? [track] : [] };
  };
  const found = await fromItunes(wanted, { json, picture: async () => Buffer.from([1]) });
  assert.equal(found.link, track.trackViewUrl);
  assert.deepEqual(terms, ['Made Up Longer Song First Singer, Second Singer and Third', 'Made Up Longer Song First Singer']);
});
