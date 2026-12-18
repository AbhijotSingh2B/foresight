import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { WebSocket } from 'ws';
import { startFakeServer } from '../dev/fake-server.js';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const sources = readdirSync(new URL('js/', root)).map((name) => [name, readFileSync(new URL(`js/${name}`, root), 'utf8')]);

test('page is CSP-clean: no inline script, style or handlers', () => {
  assert.equal(/<script(?![^>]*\ssrc=)/i.test(html), false);
  assert.equal(/<style/i.test(html), false);
  assert.equal(/\sstyle\s*=/i.test(html), false);
  assert.equal(/\son[a-z]+\s*=/i.test(html), false);
  assert.equal(/https?:\/\//.test(html + sources.map(([, text]) => text).join('')), false, 'no external URLs');
});

test('untrusted text never goes through innerHTML', () => {
  for (const [name, text] of sources) assert.equal(/innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(/.test(text), false, name);
});

test('every id the scripts look up exists in index.html', () => {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const [name, text] of sources) {
    for (const [, id] of text.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.has(id), `${name}: #${id}`);
  }
  for (const key of ['brightness', 'energy', 'strobePower']) assert.ok(ids.has(`s-${key}`) && ids.has(`o-${key}`), key);
  for (const pad of ['strobe', 'blackout', 'burst', 'drop']) assert.ok(ids.has(`pad-${pad}`));
});

test('fake server follows the contract and strobes at most 4 times a second', async () => {
  const server = await startFakeServer({ port: 0, count: 20 });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/live`);
  const json = [];
  const planned = [];
  ws.on('message', (data, isBinary) => {
    if (!isBinary) return json.push(JSON.parse(data.toString()));
    if (data[0] === 1) planned.push({ at: performance.now(), white: data[1] === 255 && data[2] === 255 && data[3] === 255 });
  });
  await new Promise((resolve) => ws.once('open', resolve));
  ws.send(JSON.stringify({ type: 'set', settings: { strobeMode: 'full', brightness: 1, strobePower: 1 } }));
  ws.send(JSON.stringify({ type: 'pad', pad: 'drop', on: true }));
  // Wait until the drop pad has produced enough strobes to judge their rate (and the page's first messages have all come), not a fixed time.
  const flashStarts = () => planned.filter((frame, i) => frame.white && !planned[i - 1]?.white).length;
  for (const start = performance.now(); (flashStarts() < 6 || !json.some((m) => m.type === 'state')) && performance.now() - start < 8000;) await new Promise((resolve) => setTimeout(resolve, 20));
  const hello = json.find((m) => m.type === 'hello');
  for (const key of ['settings', 'themes', 'presets', 'effects', 'phone', 'isPhone']) assert.ok(key in hello, key);
  const state = json.find((m) => m.type === 'state');
  for (const key of ['bpm', 'beat', 'moment', 'levels', 'song', 'wled', 'sim', 'audio', 'phone', 'refining']) assert.ok(key in state, key);
  assert.ok('mapped' in state.song && 'known' in state.song && 'drops' in state.song);
  assert.ok(json.some((m) => m.type === 'event' && m.event.type === 'drop'));
  assert.ok(json.some((m) => m.type === 'settings'));
  const starts = planned.filter((frame, i) => frame.white && !planned[i - 1]?.white).map((frame) => frame.at);
  assert.ok(starts.length >= 3, `flashes ${starts.length}`);
  for (let i = 4; i < starts.length; i++) assert.ok(starts[i] - starts[i - 4] >= 900, `5 flashes in ${starts[i] - starts[i - 4]} ms`);
  ws.close();
  server.close();
});
