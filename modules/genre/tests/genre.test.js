import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { GenreLookup } from '../index.js';
import { escapeLucene, normalizeName, artistCandidates, recordingUrl } from '../musicbrainz.js';

const unhandled = [];
process.on('unhandledRejection', (reason) => unhandled.push(reason));

const AID = '11111111-2222-3333-4444-555555555555';
const SONG = { key: 'k1', title: 'Made Up Tune', artist: 'Zed Quartz', clip: false };

let dir;
let file;
const open = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'genre-'));
  file = path.join(dir, 'data', 'genres.json');
});
afterEach(() => {
  for (const lookup of open.splice(0)) lookup.close();
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(unhandled.splice(0), []);
});

function recording(title, artist, tags) {
  return { title, 'artist-credit': [{ name: artist, artist: { id: AID, name: artist } }], tags };
}
const json = (data, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(data) });

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, options) => {
    calls.push({ url: String(url), options });
    return handler(String(url), options, calls.length);
  };
  fn.calls = calls;
  return fn;
}

function standard(url) {
  if (url.includes('/recording?')) {
    return json({ recordings: [recording('Made Up Tune', 'Zed Quartz', [{ count: 3, name: 'Bhangra' }, { count: 1, name: 'pop' }])] });
  }
  return json({ artists: [{ name: 'Zed Quartz', score: 100, tags: [{ count: 5, name: 'punjabi' }, { count: 2, name: 'folk' }] }] });
}

function make(fetch, extra = {}) {
  const lookup = new GenreLookup({ file, fetch, gapMs: 0, timeoutMs: 200, ...extra });
  open.push(lookup);
  return lookup;
}

async function waitFor(check, ms = 1500) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail('timed out waiting');
}

describe('lookups', () => {
  test('get returns null at once, then the tags once found', async () => {
    const fetch = fakeFetch(standard);
    const lookup = make(fetch);
    const found = once(lookup, 'found');
    assert.equal(lookup.get(SONG), null);
    const [first] = await found;
    assert.equal(first.key, 'k1');
    await waitFor(() => lookup.get(SONG)?.artist.length > 0);
    assert.deepEqual(lookup.get(SONG), {
      song: [{ name: 'bhangra', count: 3 }, { name: 'pop', count: 1 }],
      artist: [{ name: 'punjabi', count: 5 }, { name: 'folk', count: 2 }],
    });
    assert.equal(fetch.calls.length, 2);
  });

  test('sends only the title and artist, with the app user agent', async () => {
    const fetch = fakeFetch(standard);
    const lookup = make(fetch);
    lookup.get(SONG);
    await waitFor(() => fetch.calls.length === 2);
    const [rec, art] = fetch.calls;
    const recUrl = new URL(rec.url);
    assert.equal(recUrl.origin + recUrl.pathname, 'https://musicbrainz.org/ws/2/recording');
    assert.equal(recUrl.searchParams.get('query'), 'recording:"Made Up Tune" AND artist:"Zed Quartz"');
    assert.deepEqual([...recUrl.searchParams.keys()].sort(), ['fmt', 'limit', 'query']);
    const artUrl = new URL(art.url);
    assert.equal(artUrl.searchParams.get('query'), `arid:${AID}`);
    for (const call of fetch.calls) {
      assert.match(call.options.headers['user-agent'], /^WLEDLightShow\/\d+\.\d+( \( [^()]+ \))?$/);
      assert.deepEqual(Object.keys(call.options).sort(), ['headers', 'signal']);
      assert.equal(call.url.includes('k1'), false);
    }
  });

  test('another song by the same artist needs one request', async () => {
    const fetch = fakeFetch((url) => (url.includes('/recording?')
      ? json({ recordings: [recording('Second Tune', 'Zed Quartz', [{ count: 1, name: 'folk' }])] })
      : standard(url)));
    const lookup = make(fetch);
    lookup.get(SONG);
    await waitFor(() => fetch.calls.length === 2 && lookup.get(SONG));
    await waitFor(() => lookup.get(SONG)?.artist.length > 0);
    const before = fetch.calls.length;
    lookup.get({ key: 'k2', title: 'Second Tune', artist: 'Zed Quartz' });
    await waitFor(() => fetch.calls.length === before + 1);
    await waitFor(() => lookup.get({ title: 'Second Tune', artist: 'Zed Quartz' })?.song.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(fetch.calls.length, before + 1);
    assert.deepEqual(lookup.get({ title: 'Second Tune', artist: 'Zed Quartz' }).artist.map((t) => t.name), ['punjabi', 'folk']);
  });

  test('nothing found is remembered and not asked again', async () => {
    const fetch = fakeFetch((url) => (url.includes('/recording?') ? json({ recordings: [] }) : json({ artists: [] })));
    const lookup = make(fetch);
    lookup.get(SONG);
    await waitFor(() => lookup.get(SONG) !== null);
    assert.deepEqual(lookup.get(SONG), { song: [], artist: [] });
    const count = fetch.calls.length;
    lookup.get(SONG);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(fetch.calls.length, count);
  });

  test('nothing found is asked again after 30 days', async () => {
    let clock = 1_000_000;
    const fetch = fakeFetch((url) => (url.includes('/recording?') ? json({ recordings: [] }) : json({ artists: [] })));
    const lookup = make(fetch, { now: () => clock });
    lookup.get(SONG);
    await waitFor(() => lookup.get(SONG) !== null);
    const count = fetch.calls.length;
    clock += 31 * 24 * 3600_000;
    assert.equal(lookup.get(SONG), null);
    await waitFor(() => fetch.calls.length > count);
  });

  test('a recording by a different artist gives no tags', async () => {
    const fetch = fakeFetch((url) => (url.includes('/recording?')
      ? json({ recordings: [recording('Made Up Tune', 'Someone Else', [{ count: 9, name: 'metal' }])] })
      : json({ artists: [{ name: 'Another Person', score: 100, tags: [{ count: 9, name: 'metal' }] }] })));
    const lookup = make(fetch);
    lookup.get(SONG);
    await waitFor(() => lookup.get(SONG) !== null);
    assert.deepEqual(lookup.get(SONG), { song: [], artist: [] });
  });

  test('accepts accents, case and punctuation in the matching name', async () => {
    const fetch = fakeFetch((url) => (url.includes('/recording?')
      ? json({ recordings: [recording('MADE-UP tune!', 'ZÉD Quartz', [{ count: 2, name: 'house' }])] })
      : json({ artists: [] })));
    const lookup = make(fetch);
    lookup.get(SONG);
    await waitFor(() => lookup.get(SONG)?.song.length > 0);
  });

  test('merges tags over matching recordings and drops unsafe, zero and negative ones', async () => {
    const fetch = fakeFetch((url) => (url.includes('/recording?')
      ? json({
        recordings: [
          recording('Made Up Tune', 'Zed Quartz', [{ count: 2, name: 'House' }, { count: 0, name: 'zero' }, { count: -3, name: 'neg' }, { count: 4, name: '<script>x</script>' }, { count: 'x', name: 'nan' }, { count: 1, name: 5 }]),
          recording('Made Up Tune', 'Zed Quartz', [{ count: 3, name: 'house' }]),
          recording('Other Tune', 'Zed Quartz', [{ count: 50, name: 'metal' }]),
        ],
      })
      : json({ artists: [] })));
    const lookup = make(fetch);
    lookup.get(SONG);
    await waitFor(() => lookup.get(SONG)?.song.length > 0);
    assert.deepEqual(lookup.get(SONG).song, [{ name: 'house', count: 5 }]);
  });

  test('credited artists: tries the whole name, then the first', async () => {
    const urls = [];
    const fetch = fakeFetch((url) => {
      urls.push(new URL(url).searchParams.get('query'));
      if (url.includes('/recording?') && urls.length === 2) {
        return json({ recordings: [recording('Made Up Tune', 'Zed Quartz', [{ count: 2, name: 'house' }])] });
      }
      return json(url.includes('/recording?') ? { recordings: [] } : { artists: [] });
    });
    const lookup = make(fetch);
    lookup.get({ title: 'Made Up Tune', artist: 'Zed Quartz feat. Other Voice' });
    await waitFor(() => lookup.get({ title: 'Made Up Tune', artist: 'Zed Quartz feat. Other Voice' })?.song.length > 0);
    assert.equal(urls[0], 'recording:"Made Up Tune" AND artist:"Zed Quartz feat. Other Voice"');
    assert.equal(urls[1], 'recording:"Made Up Tune" AND artist:"Zed Quartz"');
  });
});

describe('failures', () => {
  for (const [name, handler] of [
    ['503', () => json({ error: 'busy' }, 503)],
    ['broken JSON', () => ({ ok: true, status: 200, text: async () => '{oops' })],
    ['a thrown error', () => { throw new Error('offline'); }],
    ['not an object', () => json(7)],
  ]) {
    test(`${name}: problem reported, nothing cached, lights never wait`, async () => {
      const fetch = fakeFetch(handler);
      const lookup = make(fetch);
      const problem = once(lookup, 'problem');
      assert.equal(lookup.get(SONG), null);
      const [message] = await problem;
      assert.equal(typeof message, 'string');
      assert.equal(lookup.get(SONG), null);
    });
  }

  test('a timeout is a failure and the next try waits longer', async () => {
    let clock = 0;
    const fetch = fakeFetch((url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const lookup = make(fetch, { timeoutMs: 20, now: () => clock });
    const problem = once(lookup, 'problem');
    lookup.get(SONG);
    await problem;
    assert.equal(fetch.calls.length, 1);
    clock += 1000;
    lookup.get({ title: 'Other', artist: 'Zed Quartz' });
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(fetch.calls.length, 1, 'still waiting out the backoff');
  });

  test('a fetch that ignores the abort signal still times out', async () => {
    const fetch = fakeFetch(() => new Promise(() => {}));
    const lookup = make(fetch, { timeoutMs: 20 });
    const [message] = await (async () => { const p = once(lookup, 'problem'); lookup.get(SONG); return p; })();
    assert.match(message, /timeout/);
  });

  test('waits grow with each failure up to one hour', async () => {
    let clock = 0;
    const fetch = fakeFetch(() => json({}, 503));
    const lookup = make(fetch, { now: () => clock });
    const waits = [];
    lookup.on('problem', (message) => waits.push(Number(/after (\d+) s/.exec(message)[1])));
    for (let i = 0; i < 12; i += 1) {
      const before = fetch.calls.length;
      lookup.get({ title: `Tune ${i}`, artist: 'Zed Quartz' });
      await waitFor(() => waits.length === i + 1, 4000).catch(() => {});
      if (waits.length === i + 1) clock += waits[i] * 1000 + 1;
      else break;
      assert.ok(fetch.calls.length > before);
    }
    assert.ok(waits.length >= 3);
    assert.ok(waits[1] > waits[0]);
    assert.ok(Math.max(...waits) <= 3600);
  });
});

describe('switch, queue and shutdown', () => {
  test('switched off sends nothing', async () => {
    const fetch = fakeFetch(standard);
    const lookup = make(fetch, { enabled: false });
    assert.equal(lookup.enabled, false);
    assert.equal(lookup.get(SONG), null);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(fetch.calls.length, 0);
  });

  test('switching off aborts the request and empties the queue; cached answers still come back', async () => {
    const seen = [];
    const fetch = fakeFetch((url, options) => {
      seen.push(options.signal);
      return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { name: 'AbortError' }))));
    });
    const lookup = make(fetch);
    lookup.get({ title: 'Slow One', artist: 'Zed Quartz' });
    await waitFor(() => seen.length === 1);
    lookup.get({ title: 'Queued A', artist: 'Zed Quartz' });
    lookup.get({ title: 'Queued B', artist: 'Zed Quartz' });
    const problems = [];
    lookup.on('problem', (m) => problems.push(m));
    lookup.enabled = false;
    assert.equal(seen[0].aborted, true);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(seen.length, 1, 'queued songs were not sent');
    assert.deepEqual(problems, [], 'a switch-off is not a failure');
  });

  test('cached answers still come back while off', async () => {
    const fetch = fakeFetch(standard);
    const lookup = make(fetch);
    lookup.get(SONG);
    await waitFor(() => lookup.get(SONG)?.artist.length > 0);
    lookup.enabled = false;
    const count = fetch.calls.length;
    assert.equal(lookup.get(SONG).song[0].name, 'bhangra');
    assert.equal(lookup.get({ title: 'New', artist: 'Zed Quartz' })?.artist.length, 2);
    assert.equal(fetch.calls.length, count);
  });

  test('switching back on looks up again when asked', async () => {
    const fetch = fakeFetch(standard);
    const lookup = make(fetch, { enabled: false });
    lookup.get(SONG);
    lookup.enabled = true;
    lookup.get(SONG);
    await waitFor(() => fetch.calls.length === 2);
  });

  test('only the newest few waiting lookups are kept', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const titles = [];
    const fetch = fakeFetch(async (url) => {
      titles.push(new URL(url).searchParams.get('query'));
      await gate;
      return json({ recordings: [], artists: [] });
    });
    const lookup = make(fetch);
    for (let i = 0; i < 8; i += 1) lookup.get({ title: `Tune ${i}`, artist: 'Zed Quartz' });
    await waitFor(() => titles.length === 1);
    release();
    await waitFor(() => titles.filter((q) => q.includes('recording:')).length === 4, 3000);
    const recorded = titles.filter((q) => q.includes('recording:')).map((q) => /Tune (\d)/.exec(q)[1]);
    assert.deepEqual(recorded, ['0', '7', '6', '5']);
  });

  test('close stops, aborts the request, and writes the cache', async () => {
    const fetch = fakeFetch(standard);
    const lookup = make(fetch);
    lookup.get(SONG);
    await waitFor(() => lookup.get(SONG)?.artist.length > 0);
    const hang = fakeFetch((url, options) => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('gone')))));
    const second = make(hang, { file: path.join(dir, 'other.json') });
    second.get(SONG);
    await waitFor(() => hang.calls.length === 1);
    second.close();
    assert.equal(hang.calls[0].options.signal.aborted, true);
    lookup.close();
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(Object.keys(saved.entries).length >= 2);
    assert.equal(fs.existsSync(`${file}.tmp`), false);
    assert.equal(lookup.get({ title: 'After Close', artist: 'New Artist' }), null);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(fetch.calls.length, 2);
  });

  test('get never throws on odd songs', () => {
    const lookup = make(fakeFetch(standard));
    for (const song of [undefined, null, 5, 'x', {}, { title: {}, artist: [] }, { title: 'a', artist: null }, { title: null, artist: 'a' }]) {
      assert.equal(lookup.get(song), null);
    }
  });

  test('clips, songs without an artist and the demo track are never looked up', async () => {
    const fetch = fakeFetch(standard);
    const lookup = make(fetch);
    lookup.get({ title: 'Advert', artist: 'Zed Quartz', clip: true });
    lookup.get({ title: 'No Artist', artist: '' });
    lookup.get({ title: '', artist: '' });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(fetch.calls.length, 0);
  });
});

describe('cache file', () => {
  test('survives a reload without new requests', async () => {
    const lookup = make(fakeFetch(standard));
    lookup.get(SONG);
    await waitFor(() => lookup.get(SONG)?.artist.length > 0);
    lookup.close();
    const fetch = fakeFetch(standard);
    const again = make(fetch);
    assert.equal(again.get(SONG).artist[0].name, 'punjabi');
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(fetch.calls.length, 0);
  });

  test('a broken file is kept aside and a bad entry is skipped', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{broken');
    make(fakeFetch(standard), { now: () => 9 });
    assert.equal(fs.readFileSync(`${file}.corrupt-9`, 'utf8'), '{broken');
    fs.writeFileSync(file, JSON.stringify({ entries: { 'a:good': { at: 1, tags: [{ name: 'house', count: 2 }, { name: '<b>', count: 3 }] }, 'a:bad': { at: 'x' }, other: { at: 1, tags: [] } } }));
    const lookup = make(fakeFetch(standard), { now: () => 2 });
    assert.equal(lookup.get({ title: 'T', artist: 'good' })?.artist.length, 1);
  });

  test('keeps at most 2000 entries', async () => {
    let clock = 0;
    const entries = {};
    for (let i = 0; i < 2500; i += 1) entries[`a:artist${i}`] = { at: i, tags: [] };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ entries }));
    const lookup = make(fakeFetch(standard), { now: () => clock });
    lookup.get(SONG);
    clock = 5000;
    await waitFor(() => lookup.get(SONG)?.artist.length > 0);
    lookup.close();
    assert.ok(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).entries).length <= 2000);
  });
});

describe('musicbrainz helpers', () => {
  test('escapes Lucene characters and quotes', () => {
    assert.equal(escapeLucene('a "b" (c) AND d: e/f \\ g+h-i!j~k*l?'), 'a \\"b\\" \\(c\\) AND d\\: e\\/f \\\\ g\\+h\\-i\\!j\\~k\\*l\\?');
    assert.equal(escapeLucene('a && b || c & d'), 'a \\&& b \\|| c \\& d');
  });

  test('a hostile title cannot break out of the query', () => {
    const url = new URL(recordingUrl('x" OR artist:"y', 'a'));
    assert.equal(url.searchParams.get('query'), 'recording:"x\\" OR artist\\:\\"y" AND artist:"a"');
  });

  test('caps the length of names sent', () => {
    const url = new URL(recordingUrl('t'.repeat(1000), 'a'.repeat(1000)));
    assert.ok(url.searchParams.get('query').length < 300);
  });

  test('normalizes accents, case and punctuation', () => {
    assert.equal(normalizeName('Beyoncé'), normalizeName('BEYONCE!'));
    assert.equal(normalizeName('Simon & Garfunkel'), normalizeName('Simon and Garfunkel'));
  });

  test('credited artists split into whole then first', () => {
    assert.deepEqual(artistCandidates('A & B'), ['A & B', 'A']);
    assert.deepEqual(artistCandidates('A, B'), ['A, B', 'A']);
    assert.deepEqual(artistCandidates('A feat. B'), ['A feat. B', 'A']);
    assert.deepEqual(artistCandidates('Solo'), ['Solo']);
  });
});
