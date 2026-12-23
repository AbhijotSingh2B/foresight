// Artwork colours, the artwork loader (with a small DOM stub), the strip size words and the Setup groups' ARIA.
import test from 'node:test';
import assert from 'node:assert/strict';
import { COVER_COLORS, MAX_LUMINANCE, SIZE, artUrl, backdropPixels, blendPixels } from '../js/art-colors.js';
import { stripText } from '../js/strip-size.js';
import { groupAria } from '../js/setup-groups.js';

const linear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = (p, i) => 0.2126 * linear(p[i]) + 0.7152 * linear(p[i + 1]) + 0.0722 * linear(p[i + 2]);
const plain = (r, g, b, a = 255) => new Uint8ClampedArray(SIZE * SIZE * 4).map((_, i) => [r, g, b, a][i % 4]);

test('artUrl takes only this server\'s artwork paths', () => {
  assert.equal(artUrl('/art/0123456789abcdef'), '/art/0123456789abcdef');
  for (const bad of [null, undefined, 5, '', '/art/', '//evil.test/a.png', 'javascript:alert(1)', '/art/../data', '/other/abc']) assert.equal(artUrl(bad), null, String(bad));
});

test('the backdrop is dark enough for text on any artwork, and keeps its hue', () => {
  for (const art of [plain(255, 255, 255), plain(255, 220, 0), plain(0, 255, 255), blendPixels(['#ffffff', '#ffd23f']), ...Object.values(COVER_COLORS).map(blendPixels)]) {
    const out = backdropPixels(art);
    for (let i = 0; i < out.length; i += 4) {
      assert.ok(luminance(out, i) <= MAX_LUMINANCE * 1.06, `luminance ${luminance(out, i)}`);
      assert.equal(out[i + 3], 255);
    }
  }
  const red = backdropPixels(plain(255, 0, 0));
  assert.ok(red[0] > 100 && red[1] === 0 && red[2] === 0);
  assert.deepEqual([...backdropPixels(plain(10, 10, 10)).slice(0, 3)], [10, 10, 10], 'dark artwork is left as it is');
});

test('blendPixels copes with missing and odd colours', () => {
  for (const colors of [undefined, [], ['red', 7], ['#ff0000'], ['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#000000']]) assert.equal(blendPixels(colors).length, SIZE * SIZE * 4);
  assert.deepEqual([...blendPixels(['#ff0000', '#0000ff']).slice(0, 4)], [255, 0, 0, 255]);
});

test('the cover group follows the mood, calm when silent, without flicking between the two', async () => {
  const { coverPicker } = await import('../js/art.js');
  let time = 0;
  const pick = coverPicker(() => time);
  assert.equal(pick('silence'), 'calm');
  assert.equal(pick('groove'), 'lively');
  time = 3000;
  assert.equal(pick('calm'), 'lively', 'held');
  time = 6000;
  assert.equal(pick('drop'), 'lively');
  assert.equal(pick('calm'), 'calm');
  time = 12_000;
  assert.equal(pick('build'), 'lively');
  time = 18_000;
  assert.equal(pick(undefined), 'calm');
});

test('a song keeps its default cover, and every cover has backdrop colours and draws without error', async () => {
  const { COVERS, COVER_SETS, coverFor } = await import('../js/covers.js');
  assert.equal(coverFor('calm', 'Midnight Run|Kite'), coverFor('calm', 'Midnight Run|Kite'));
  const seen = new Set(Array.from({ length: 60 }, (_, i) => coverFor('calm', `song ${i}`)));
  assert.deepEqual([...seen].sort(), [...COVER_SETS.calm].sort(), 'songs spread over the whole calm set');
  assert.ok(COVER_SETS.lively.includes(coverFor('lively', 'x')) && COVER_SETS.calm.includes(coverFor('nonsense', null)));
  let calls = 0;
  const ctx = new Proxy({}, { get: (_, key) => (key === 'createLinearGradient' || key === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => { calls++; }), set: () => true });
  globalThis.Path2D ??= class { moveTo() {} lineTo() {} };
  for (const [id, draw] of Object.entries(COVERS)) {
    calls = 0;
    draw(ctx, 64);
    assert.ok(calls > 10, id);
  }
  for (const id of [...COVER_SETS.calm, ...COVER_SETS.lively]) assert.ok(COVER_COLORS[id], `colours for ${id}`);
});

test('artwork is asked for once per song, also when it is slow or broken', async () => {
  class El {
    constructor() {
      this.on = new Set();
      this.classList = { add: (c) => this.on.add(c), remove: (c) => this.on.delete(c) };
      this.dataset = {};
      this.style = { setProperty() {} };
      this.loads = [];
    }
    set src(v) { this.loads.push(v); }
    getContext() { return null; }
  }
  const els = new Map();
  const before = globalThis.document;
  globalThis.document = { getElementById: (id) => els.get(id) ?? els.set(id, new El()).get(id) };
  try {
    const { createArt } = await import('../js/art.js');
    const art = createArt();
    const [a, b] = [els.get('art-a'), els.get('art-b')];
    const loads = () => a.loads.length + b.loads.length;
    for (let i = 0; i < 5; i++) art.apply({ art: '/art/one' });
    assert.equal(loads(), 1, 'one request while it loads');
    art.setMood('drop'); // a cover change while loading must not mix up the two images
    const first = a.loads.length ? a : b;
    first.onload();
    assert.equal(art.shown, '/art/one');
    assert.ok(first.on.has('on') && !els.get('art-ph').on.has('on'));
    art.apply({ art: '/art/two' });
    const second = first === a ? b : a;
    second.onload();
    assert.ok(second.on.has('on') && !first.on.has('on'), 'one image shows at a time');
    art.apply({ art: '/art/broken' });
    first.onerror();
    for (let i = 0; i < 5; i++) art.apply({ art: '/art/broken' });
    assert.equal(loads(), 3, 'a broken image is not asked for again');
    assert.ok(els.get('art-ph').on.has('on'));
    art.apply(null);
    assert.equal(art.shown, null);
  } finally {
    globalThis.document = before;
  }
});

test('the strip size words say who decides', () => {
  assert.equal(stripText({ perMetre: 144, metres: 5, count: 720, real: false }).total, '720 LEDs');
  const real = stripText({ perMetre: 60, metres: 2, count: 30, real: true });
  assert.equal(real.total, '30 LEDs (real strip)');
  assert.match(real.hint, /120 LEDs/);
  assert.deepEqual([stripText(null).perMetre, stripText({ perMetre: 7, metres: 99 }).metres], [30, 1]);
});

test('Setup groups: all open and only jumping when wide, tabs when narrow', () => {
  assert.deepEqual([groupAria(true, 'sound', false).panel.hidden, groupAria(true, 'sound', false).tab.role], [false, null]);
  assert.deepEqual([groupAria(false, 'sound', false).panel.hidden, groupAria(false, 'sound', true).tab.selected], [true, 'true']);
});
