import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ArtStore, MAX_ART_BYTES, sniffImage } from '../art.js';

const jpeg = (n = 20) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7)]);
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20, 3)]);

test('images are told by their first bytes only', () => {
  assert.equal(sniffImage(jpeg()), 'image/jpeg');
  assert.equal(sniffImage(png()), 'image/png');
  assert.equal(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(sniffImage(Buffer.from('GIF89a......')), null);
  assert.equal(sniffImage(Buffer.alloc(3)), null);
  assert.equal(sniffImage(null), null);
});

test('keeps only the current image and serves it by hash', () => {
  const store = new ArtStore();
  const a = store.set(jpeg(20));
  assert.match(a, /^\/art\/[0-9a-f]{16}$/);
  assert.deepEqual(store.get(a.slice(5)).bytes, jpeg(20));
  assert.equal(store.set(jpeg(20)), a);
  const b = store.set(png());
  assert.notEqual(a, b);
  assert.equal(store.get(a.slice(5)), null);
  assert.equal(store.get(b.slice(5)).type, 'image/png');
});

test('a bad, huge or non-image buffer clears the store and gives null', () => {
  const store = new ArtStore();
  store.set(jpeg());
  assert.equal(store.set(Buffer.from('not an image at all')), null);
  assert.equal(store.path, null);
  assert.equal(store.set(Buffer.concat([jpeg(), Buffer.alloc(MAX_ART_BYTES)])), null);
  assert.equal(store.set('a string'), null);
});
