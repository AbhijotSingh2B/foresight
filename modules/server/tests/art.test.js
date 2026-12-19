import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../index.js';
import { FakeAnalyser, FakeNowPlaying, FakeShow, makeLeds } from './fakes.js';

const dir = mkdtempSync(join(tmpdir(), 'show-art-'));
const roots = {};
for (const name of ['web', 'listen', 'show', 'leds']) {
  roots[name] = join(dir, 'modules', name);
  mkdirSync(roots[name], { recursive: true });
}
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
class Player extends FakeNowPlaying {
  artFor(hash) { return hash === 'aaaaaaaaaaaaaaaa' ? { type: 'image/jpeg', bytes: jpeg } : null; }
}
let app;
before(async () => {
  app = createApp({ modules: { Analyser: FakeAnalyser, Show: FakeShow, leds: makeLeds(), NowPlaying: Player }, dataDir: join(dir, 'data'), roots, port: 0, findAddress: async () => '127.0.0.2' });
  await app.start();
});
after(async () => {
  await app.stop();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path, method = 'GET') => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port: app.port, path, method }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  }).on('error', reject).end();
});

test('/art/<hash> serves the current cover with its real type and nosniff', async () => {
  const res = await get('/art/aaaaaaaaaaaaaaaa');
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'image/jpeg');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(res.body, jpeg);
  assert.equal((await get('/art/aaaaaaaaaaaaaaaa', 'HEAD')).body.length, 0);
});

test('/art with an unknown, malformed or traversing hash is a 404', async () => {
  for (const path of ['/art/bbbbbbbbbbbbbbbb', '/art/AAAAAAAAAAAAAAAA', '/art/../app.js', '/art/aaaaaaaaaaaaaaaa/x']) {
    assert.equal((await get(path)).status, 404, path);
  }
});
