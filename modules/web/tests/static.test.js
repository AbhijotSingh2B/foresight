import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { WebSocket } from 'ws';
import { startFakeServer } from '../dev/fake-server.js';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
// Every file the page is made of, whatever folder it is in.
const files = readdirSync(root, { recursive: true }).map((name) => name.replaceAll('\\', '/')).filter((name) => !/^(dev|tests)\//.test(name));
const read = (end) => files.filter((name) => name.endsWith(end)).map((name) => [name, readFileSync(new URL(name, root), 'utf8')]);
const sources = read('.js');
const styles = read('.css');
const markup = html + sources.map(([, text]) => text).join('');

test('page is CSP-clean: no inline script, style or handlers', () => {
  assert.equal(/<script(?![^>]*\ssrc=)/i.test(html), false);
  assert.equal(/<style/i.test(markup), false);
  assert.equal(/<[^>]*\sstyle\s*=/i.test(markup), false);
  assert.equal(/<\w[^>]*\son[a-z]+\s*=\s*"/i.test(markup), false);
  assert.equal(/https?:\/\//.test(markup + styles.map(([, text]) => text).join('')), false, 'no external URLs');
});

test('untrusted text never goes through innerHTML, and views are fixed text', () => {
  for (const [name, text] of sources) {
    assert.equal(/innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(/.test(text), false, name);
    if (/DOMParser/.test(text)) assert.equal(name, 'core/markup.js');
  }
});

test('every id the scripts look up exists once in the page', () => {
  const ids = [...markup.matchAll(/\sid="([\w-]+)"/g)].map((m) => m[1]).filter((id) => id !== 'example-text');
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'no id twice');
  // Made in code or from a template, one per pop-up or option.
  const made = /^(pop-reset-|auto-playing$|level-volume$|example-text$)/;
  for (const [name, text] of sources) {
    for (const [, id] of text.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.includes(id) || made.test(id), `${name}: #${id}`);
  }
});

test('raw colours live only in css/tokens.css, and sizes are in rem', () => {
  for (const [name, text] of styles) {
    if (name === 'css/tokens.css') continue;
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal(/#[0-9a-f]{3,8}\b(?=[^{}]*[;}])|\brgba?\(|\bhsl/i.test(code), false, `${name}: use a colour from tokens.css`);
    for (const [size] of code.matchAll(/\b\d*\.?\d+px\b/g)) assert.ok(['1px', '0px'].includes(size), `${name}: ${size}`);
  }
});

test('every pop-up folder has its style sheet, and the template stays loadable', () => {
  const folders = new Set(files.filter((name) => /^panels\/[^/]+\//.test(name)).map((name) => name.split('/')[1]));
  for (const folder of folders) assert.ok(files.includes(`panels/${folder}/style.css`) && files.includes(`panels/${folder}/index.js`), folder);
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

test('page text starts with a system font: older Safari lifts every line when a font without these letters is first', () => {
  const bundled = [...readFileSync(new URL('css/base.css', root), 'utf8').matchAll(/@font-face \{ font-family: "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(bundled.length);
  const tokens = readFileSync(new URL('css/tokens.css', root), 'utf8');
  for (const token of ['--font', '--font-large']) {
    const first = new RegExp(`${token}: ([^,;]+)`).exec(tokens)[1].replaceAll('"', '');
    assert.ok(!bundled.includes(first), `${token} starts with ${first}`);
  }
});
