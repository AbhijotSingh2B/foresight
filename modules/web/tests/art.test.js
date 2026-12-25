// The page's colours from the artwork, the artwork loader (with a small DOM stub) and the strip size words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_CONTRAST, PAGE, SIZE, artUrl, contrastOf, readableAccent } from '../core/cover-colours.js';
import { ACCENTS, DEFAULT_ACCENT } from '../core/theme.js';
import { stripText } from '../panels/strip/strip-size.js';

const plain = (r, g, b, a = 255) => new Uint8ClampedArray(SIZE * SIZE * 4).map((_, i) => [r, g, b, a][i % 4]);

test('artUrl takes only this server\'s artwork paths', () => {
  assert.equal(artUrl('/art/0123456789abcdef'), '/art/0123456789abcdef');
  for (const bad of [null, undefined, 5, '', '/art/', '//evil.test/a.png', 'javascript:alert(1)', '/art/../data', '/other/abc']) assert.equal(artUrl(bad), null, String(bad));
});

/** `top` laid over `under`, as strong as `share`. */
const over = (top, under, share) => `#${[1, 3, 5].map((i) => Math.round(parseInt(top.slice(i, i + 2), 16) * share + parseInt(under.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
test('every accent and the text are readable', () => {
  const readable = (dark, accent, name) => {
    const { base, card } = PAGE[dark ? 'dark' : 'light'];
    const [ink, dim] = dark ? ['#ffffff', '#c9c9ce'] : ['#111112', '#5c5c60'];
    for (const ground of [base, card]) {
      assert.ok(contrastOf(accent, ground) >= MIN_CONTRAST, `${name} ${dark}: ${accent} on ${ground}`);
      assert.ok(contrastOf(ink, over(ink, ground, 0.09)) >= 7, `${name} ${dark}: text on a soft button`);
      assert.ok(contrastOf(dim, ground) >= MIN_CONTRAST, `${name} ${dark}: grey text on ${ground}`);
    }
  };
  for (const dark of [false, true]) {
    readable(dark, DEFAULT_ACCENT[dark ? 'dark' : 'light'], 'pink');
    for (const { h, s, value } of ACCENTS) if (h !== undefined) readable(dark, readableAccent(h, s, dark), value);
  }
  assert.ok(contrastOf(over('#111112', PAGE.light.base, 0.54), PAGE.light.base) >= 3, 'waiting lyrics on the light page');
  assert.equal(ACCENTS[0].value, 'pink', 'the default comes first');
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
    const { createArt } = await import('../player/art.js');
    const art = createArt();
    const [a, b] = [els.get('art-a'), els.get('art-b')];
    const loads = () => a.loads.length + b.loads.length;
    for (let i = 0; i < 5; i++) art.apply({ art: '/art/one' });
    assert.equal(loads(), 1, 'one request while it loads');
    const first = a.loads.length ? a : b;
    first.onload();
    assert.equal(art.shown, '/art/one');
    assert.ok(first.on.has('on') && !els.get('art-note').on.has('on'));
    art.apply({ art: '/art/two' });
    const second = first === a ? b : a;
    second.onload();
    assert.ok(second.on.has('on') && !first.on.has('on'), 'one image shows at a time');
    art.apply({ art: '/art/broken' });
    first.onerror();
    for (let i = 0; i < 5; i++) art.apply({ art: '/art/broken' });
    assert.equal(loads(), 3, 'a broken image is not asked for again');
    art.again();
    assert.equal(loads(), 4, 'unless someone asks');
    first.onerror();
    assert.ok(els.get('art-note').on.has('on'));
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
