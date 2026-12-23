// Runs the real page modules against the fake server with a small DOM stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import { startFakeServer } from '../dev/fake-server.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const realSetTimeout = setTimeout;
const sleep = (ms) => new Promise((resolve) => realSetTimeout(resolve, ms));
const unrefTimer = (make) => (...args) => make(...args).unref();
globalThis.setTimeout = unrefTimer(realSetTimeout);
globalThis.setInterval = unrefTimer(setInterval);

class El {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.classes = new Set();
    this.dataset = {};
    this.textContent = '';
    this.hidden = false;
    this.checked = false;
    this.value = '';
    this.className = '';
    this.style = { props: {}, setProperty(k, v) { this.props[k] = v; } };
    this.classList = {
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      toggle: (c, on) => (on ?? !this.classes.has(c) ? this.classes.add(c) : this.classes.delete(c)),
      contains: (c) => this.classes.has(c),
    };
  }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  dispatch(type, event = {}) {
    for (const fn of this.listeners[type] ?? []) fn({ button: 0, pointerId: 1, detail: 1, preventDefault() {}, ...event });
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k]; }
  removeAttribute(k) { delete this.attributes[k]; }
  toggleAttribute(k, on) { if (on) this.attributes[k] = ''; else delete this.attributes[k]; }
  setPointerCapture() {}
  getBoundingClientRect() { return { width: 375, height: 117 }; }
  getContext() { return ctx; }
}

const drawCalls = { arc: 0, fillRect: 0 };
const ctx = new Proxy({}, {
  get: (target, name) => {
    if (name in target) return target[name];
    if (name === 'createLinearGradient' || name === 'createRadialGradient') return () => ({ addColorStop() {} });
    return (...args) => { if (name in drawCalls) drawCalls[name]++; return args; };
  },
  set: (target, name, value) => { target[name] = value; return true; },
});

test('page against the fake server', async (t) => {
  const server = await startFakeServer({ port: 0, count: 40 });
  const sent = [];
  class RecordingSocket extends WebSocket {
    send(data, ...rest) { if (typeof data === 'string') sent.push(JSON.parse(data)); return super.send(data, ...rest); }
  }
  const elements = new Map();
  for (const [, tag, id] of html.matchAll(/<(\w+)[^>]*\sid="([^"]+)"/g)) elements.set(id, new El(tag));
  elements.get('pc-only').hidden = true;
  for (const id of ['not-drop', 'phone-info', 'strobe-warning', 'pads-note', 'cards-box', 'teach-box', 'version']) elements.get(id).hidden = true;
  const docListeners = {};
  const winListeners = {};
  const document = {
    hidden: false,
    body: new El('body'),
    documentElement: new El('html'),
    getElementById: (id) => elements.get(id) ?? assert.fail(`missing #${id}`),
    createElement: (tag) => new El(tag),
    addEventListener: (type, fn) => (docListeners[type] ??= []).push(fn),
  };
  Object.assign(globalThis, {
    document,
    WebSocket: RecordingSocket,
    location: { protocol: 'http:', host: `127.0.0.1:${server.port}` },
    requestAnimationFrame: (fn) => setTimeout(() => fn(performance.now()), 5),
    matchMedia: () => ({ matches: false }),
    ResizeObserver: class { observe() {} },
    Audio: class extends El { play() { return Promise.reject(new Error('no audio')); } get paused() { return true; } },
  });
  globalThis.window = { devicePixelRatio: 2, addEventListener: (type, fn) => (winListeners[type] ??= []).push(fn) };

  await import('../js/main.js');
  await sleep(700);
  const el = (id) => elements.get(id);

  await t.test('shows hello and state', () => {
    assert.equal(el('themes').children.length, 8);
    assert.equal(el('looks').children.length, 3);
    assert.equal(el('effects').children.length, 5);
    assert.equal(el('pc-only').hidden, false);
    assert.equal(el('bpm').textContent, '128');
    assert.ok(el('song-title').textContent.length > 0);
    assert.match(el('song-learning').textContent, /Remembers 2 drops|Song learned|learning|Studying/);
    assert.equal('data-waiting' in document.body.attributes, false);
    assert.equal('data-offline' in document.body.attributes, false);
    assert.equal(el('s-brightness').value, 0.8);
    assert.equal(el('o-brightness').textContent, '80%');
    assert.ok(document.documentElement.style.props['--accent']);
  });

  await t.test('transport shows the song position, and the buttons and slider send media messages', async () => {
    assert.equal(el('transport').hidden, false);
    assert.equal(el('scrub').hidden, false);
    assert.match(el('time-now').textContent, /^\d:\d\d$/);
    assert.equal(el('time-total').textContent, '1:30');
    assert.equal(el('seek').max, '90');
    assert.equal(el('media-toggle').getAttribute('aria-label'), 'Pause');
    sent.length = 0;
    el('media-back').dispatch('pointerdown');
    el('media-toggle').dispatch('pointerdown');
    el('media-next').dispatch('pointerdown');
    assert.deepEqual(sent, [{ type: 'media', action: 'back' }, { type: 'media', action: 'toggle' }, { type: 'media', action: 'next' }]);
    await sleep(250);
    assert.equal(el('media-toggle').getAttribute('aria-label'), 'Play');
    assert.equal(el('media-toggle').dataset.playing, 'false');
    el('media-toggle').dispatch('pointerdown');
    await sleep(250);
    assert.equal(el('media-toggle').getAttribute('aria-label'), 'Pause');
  });

  await t.test('slider seeks on release only, and arrows nudge 5 s', async () => {
    sent.length = 0;
    el('seek').value = '40';
    el('seek').dispatch('input');
    el('seek').value = '41';
    el('seek').dispatch('input');
    assert.equal(el('time-now').textContent, '0:41');
    assert.deepEqual(sent, []);
    el('seek').dispatch('change');
    assert.deepEqual(sent, [{ type: 'media', action: 'seek', seconds: 41 }]);
    await sleep(250);
    assert.ok(Number(el('seek').value) >= 41 && Number(el('seek').value) < 46);
    sent.length = 0;
    const before = Number(el('seek').value);
    let prevented = false;
    el('seek').dispatch('keydown', { key: 'ArrowRight', preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(sent[0].action, 'seek');
    assert.ok(Math.abs(sent[0].seconds - (before + 5)) < 2.5);
    sent.length = 0;
    el('seek').dispatch('keydown', { key: 'a' });
    assert.deepEqual(sent, []);
  });

  await t.test('draws frames from the selected view', () => {
    assert.ok(drawCalls.arc > 40, 'LEDs drawn');
  });

  await t.test('hold pads send on and off, and release on blur', () => {
    el('pad-strobe').dispatch('pointerdown');
    el('pad-blackout').dispatch('pointerdown');
    el('pad-strobe').dispatch('pointerup');
    el('pad-strobe').dispatch('lostpointercapture');
    winListeners.blur.forEach((fn) => fn());
    const pads = sent.filter((m) => m.type === 'pad').map((m) => `${m.pad}:${m.on}`);
    assert.deepEqual(pads, ['strobe:true', 'blackout:true', 'strobe:false', 'blackout:false']);
  });

  await t.test('tap pads and tap tempo', () => {
    sent.length = 0;
    el('pad-burst').dispatch('pointerdown');
    el('pad-drop').dispatch('pointerdown');
    el('tap-tempo').dispatch('pointerdown');
    assert.deepEqual(sent.map((m) => m.type + (m.pad ? `:${m.pad}` : '')), ['pad:burst', 'pad:drop', 'tap']);
  });

  await t.test('drop event shows the not-a-drop button, which sends notDrop', async () => {
    await sleep(300);
    assert.equal(el('not-drop').hidden, false);
    sent.length = 0;
    el('not-drop').dispatch('click');
    assert.deepEqual(sent, [{ type: 'notDrop' }]);
    assert.equal(el('not-drop').hidden, true);
  });

  await t.test('dragging a slider sends few updates and is not undone by the server', async () => {
    sent.length = 0;
    const input = el('s-energy');
    const startedAt = performance.now();
    for (let i = 0; i <= 100; i++) {
      input.value = String(i / 100);
      input.dispatch('input');
      await sleep(5);
    }
    const seconds = (performance.now() - startedAt) / 1000;
    await sleep(200);
    const updates = sent.filter((m) => m.type === 'set');
    assert.ok(updates.length <= seconds * 15 + 1, `sent ${updates.length} in ${seconds}s`);
    assert.equal(updates.at(-1).settings.energy, 1);
    assert.equal(el('s-energy').value, 1);
    assert.equal(server.settings.energy, 1);
  });

  await t.test('looks, theme and strobe warning', () => {
    sent.length = 0;
    el('looks').children[1].dispatch('click');
    assert.equal(el('strobe-warning').hidden, true);
    el('looks').children[0].dispatch('click');
    assert.equal(el('strobe-warning').hidden, false);
    assert.equal(el('looks').children[0].getAttribute('aria-pressed'), 'true');
  });

  await t.test('led type, output and phone messages', async () => {
    sent.length = 0;
    const radio = (id, index) => el(id).children[index].children[0];
    radio('led-type', 3).checked = true;
    radio('led-type', 3).dispatch('change');
    el('output-switch').checked = false;
    el('output-switch').dispatch('change');
    el('phone-switch').checked = true;
    el('phone-switch').dispatch('change');
    assert.deepEqual(sent, [{ type: 'sim', typeId: 'sk6812rgbw' }, { type: 'output', on: false }, { type: 'phone', on: true }]);
    await sleep(300);
    assert.equal(el('phone-info').hidden, false);
    assert.equal(el('phone-pin-box').hidden, true, 'no PIN is shown by default');
    assert.equal(el('phone-qr-box').hidden, false);
    el('phone-pin-switch').checked = true;
    el('phone-pin-switch').dispatch('change');
    assert.ok(sent.some((m) => m.type === 'phonePin' && m.on === true));
    await sleep(300);
    assert.equal(el('phone-pin-box').hidden, false);
    assert.equal(el('phone-pin').textContent, '4821');
    assert.equal(el('phone-qr-box').hidden, false, 'the QR code to the address stays');
    assert.equal(radio('led-type', 3).checked, true);
  });

  await t.test('delay controls show with state.delay and send the delay message', async () => {
    assert.equal(el('delay-box').hidden, false);
    sent.length = 0;
    el('delay-switch').checked = true;
    el('delay-switch').dispatch('change');
    el('delay-seconds').value = '2.3';
    el('delay-seconds').dispatch('input');
    await sleep(200);
    assert.deepEqual(sent.filter((m) => m.type === 'delay').at(-1), { type: 'delay', on: true, seconds: 2.3 });
    await sleep(300);
    assert.equal(el('o-delay-seconds').textContent, '2.3 s');
  });

  await t.test('delay pill and indicator stay in step with the Setup switch', async () => {
    const radio = (id, index) => el(id).children[index].children[0];
    assert.equal(el('delay-pill').hidden, false);
    assert.equal(radio('delay-pill', 1).checked, true);
    assert.equal(el('delay-ind').hidden, false);
    assert.match(el('delay-ind-text').textContent, /^(Delayed 2\.3 s|Filling)/);
    sent.length = 0;
    const live = radio('delay-pill', 0);
    live.checked = true;
    live.dispatch('change');
    assert.equal(el('delay-switch').checked, false);
    await sleep(200);
    assert.deepEqual(sent.filter((m) => m.type === 'delay').at(-1), { type: 'delay', on: false, seconds: 2.3 });
    await sleep(300);
    assert.equal(el('delay-ind').hidden, true);
    el('delay-switch').checked = true;
    el('delay-switch').dispatch('change');
    assert.equal(radio('delay-pill', 1).checked, true);
  });

  await t.test('accent is set from the picker and saved', () => {
    const radio = el('accent-picker').children[3].children[0];
    radio.checked = true;
    radio.dispatch('change');
    assert.equal(document.documentElement.style.props['--accent'], '#ff8a7a');
    assert.equal(document.documentElement.style.props['--on-accent'], '#0b0c0e');
  });

  await t.test('system choice and the Use / Setup switch', () => {
    assert.equal(el('systems').children.length, 6);
    assert.equal(el('panel-use').hidden, false);
    assert.equal(el('panel-setup').hidden, true);
    el('tab-setup').dispatch('click');
    assert.equal(el('panel-setup').hidden, false);
    assert.equal(el('panel-use').hidden, true);
    assert.equal(document.body.dataset.page, 'setup');
    el('tab-use').dispatch('click');
    assert.equal(el('panel-use').hidden, false);
  });

  await t.test('reset buttons: per setting after a change, and version label', async () => {
    const reset = el('rh-brightness').children[0];
    assert.equal(reset.getAttribute('aria-label'), 'Reset brightness');
    el('s-brightness').value = '0.3';
    el('s-brightness').dispatch('input');
    assert.equal(reset.disabled, false);
    sent.length = 0;
    reset.dispatch('click');
    await sleep(150);
    assert.equal(sent.filter((m) => m.type === 'set').at(-1).settings.brightness, 0.8);
    assert.equal(el('s-brightness').value, 0.8);
    assert.equal(reset.disabled, true);
    globalThis.confirm = () => true;
    el('sec-levels').children.at(-1).dispatch('click');
    assert.equal(el('version').hidden, el('version').textContent === '', 'version shown only when the server sends one');
    if (!el('version').hidden) assert.match(el('version').textContent, /^v\d/);
  });

  // The fake server on this branch is the old one (no sliders); once the new one is merged the same test checks the cards.
  await t.test('system cards and the teach switch follow what hello offers', async () => {
    if (el('cards-box').hidden) return assert.equal(el('pads-note').hidden, true, 'old server: nothing shown');
    assert.ok(el('system-cards').children.length >= 2);
    sent.length = 0;
    el('teach-switch').checked = true;
    el('teach-switch').dispatch('change');
    assert.deepEqual(sent, [{ type: 'teachSongs', on: true }]);
    assert.equal(el('pads-note').hidden, true);
    el('teach-switch').checked = false;
    el('teach-switch').dispatch('change');
    assert.equal(el('pads-note').hidden, false);
  });

  await t.test('watch is sent only while the ESP32 view is selected and visible', async () => {
    sent.length = 0;
    const view = el('view-switch').children[2].children[0];
    view.checked = true;
    view.dispatch('change');
    assert.deepEqual(sent, [{ type: 'watch', on: true }]);
    document.hidden = true;
    docListeners.visibilitychange.forEach((fn) => fn());
    assert.deepEqual(sent.at(-1), { type: 'watch', on: false });
  });

  await t.test('returning to the page recreates the socket and resumes watching', async () => {
    sent.length = 0;
    document.hidden = false;
    docListeners.visibilitychange.forEach((fn) => fn());
    await sleep(600);
    assert.deepEqual(sent.filter((m) => m.type === 'watch'), [{ type: 'watch', on: true }]);
    assert.equal('data-offline' in document.body.attributes, false);
  });

  await t.test('server loss shows a message, releases pads, and the page reconnects', async () => {
    el('pad-strobe').dispatch('pointerdown');
    assert.equal(el('pad-strobe').classes.has('active'), true);
    server.close();
    await sleep(300);
    assert.equal('data-offline' in document.body.attributes, true);
    assert.match(el('banner').children[0].children[0].textContent, /Lost connection/);
    assert.equal(el('pad-strobe').classes.has('active'), false);
    const again = await startFakeServer({ port: server.port, count: 40 });
    await sleep(3500);
    assert.equal('data-offline' in document.body.attributes, false);
    again.close();
  });
});
