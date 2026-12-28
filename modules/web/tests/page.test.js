// Runs the real page modules against the fake server with a small DOM stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import { El, drawCalls, installDom } from './dom-stub.js';
import { contrastOf } from '../core/cover-colours.js';
import { startFakeServer } from '../dev/fake-server.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const realSetTimeout = setTimeout;
const sleep = (ms) => new Promise((resolve) => realSetTimeout(resolve, ms));
/** Waits for an answer from the server, however busy the PC is. The check after it says what is missing. */
const until = async (ready, limit = 5000) => {
  for (const end = Date.now() + limit; !ready() && Date.now() < end; ) await sleep(20);
};
const unrefTimer = (make) => (...args) => make(...args).unref();
globalThis.setTimeout = unrefTimer(realSetTimeout);
globalThis.setInterval = unrefTimer(setInterval);

test('page against the fake server', async (t) => {
  const server = await startFakeServer({ port: 0, count: 40 });
  t.after(() => server.close()); // or a failed step would leave this test waiting forever
  const sent = [];
  class RecordingSocket extends WebSocket {
    send(data, ...rest) { if (typeof data === 'string') sent.push(JSON.parse(data)); return super.send(data, ...rest); }
  }
  const { elements, listeners, document } = installDom({
    html,
    WebSocket: RecordingSocket,
    location: { protocol: 'http:', host: `127.0.0.1:${server.port}`, hash: '', pathname: '/' },
    requestAnimationFrame: (fn) => setTimeout(() => fn(performance.now()), 5),
    Audio: class extends El { play() { return Promise.reject(new Error('no audio')); } get paused() { return true; } },
  });
  const docListeners = listeners.document;
  const winListeners = listeners.window;

  await import('../main.js');
  await until(() => elements.get('song-title')?.textContent === 'Midnight Run', 15000); // connected, first state shown
  await sleep(700);
  const el = (id) => elements.get(id) ?? assert.fail(`missing #${id}`);
  const choose = (id, index) => {
    const radio = el(id).children[index].children[0];
    radio.checked = true;
    radio.dispatch('change');
  };

  await t.test('shows hello and state', () => {
    assert.equal(el('themes').children.length, 10);
    assert.equal(el('themes').children[0].children[0].value, 'auto', 'Auto comes first');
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
    assert.equal(el('conn-text').textContent, 'LED strip connected');
  });

  await t.test('transport shows the song position, and the buttons and slider send media messages', async () => {
    assert.equal(el('transport').getAttribute('data-idle'), null);
    assert.equal(el('scrub').getAttribute('data-idle'), null);
    assert.match(el('time-now').textContent, /^\d:\d\d$/);
    assert.match(el('time-left').textContent, /^-1:\d\d$/);
    assert.equal(el('seek').max, '90');
    assert.equal(el('media-toggle').getAttribute('aria-label'), 'Pause');
    sent.length = 0;
    el('media-back').dispatch('pointerdown');
    el('media-toggle').dispatch('pointerdown');
    el('media-next').dispatch('pointerdown');
    assert.deepEqual(sent, [{ type: 'media', action: 'back' }, { type: 'media', action: 'toggle' }, { type: 'media', action: 'next' }]);
    const shows = (label) => until(() => el('media-toggle').getAttribute('aria-label') === label);
    await shows('Play');
    assert.equal(el('media-toggle').getAttribute('aria-label'), 'Play');
    assert.equal(el('media-toggle').dataset.playing, 'false');
    el('media-toggle').dispatch('pointerdown');
    await shows('Pause');
    assert.equal(el('media-toggle').getAttribute('aria-label'), 'Pause');
    // After 3 s "back" restarts the song, so on a slow PC "next" ended on the second one. The steps below need the first.
    const first = () => el('song-title').textContent === 'Midnight Run';
    if (!first()) el('media-back').dispatch('pointerdown');
    await until(first);
    assert.ok(first(), 'the first song again');
  });

  await t.test('the cover can be fetched again', () => {
    sent.length = 0;
    el('art-again').dispatch('click');
    assert.deepEqual(sent, [{ type: 'media', action: 'cover' }]);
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

  await t.test('Delayed mode counts down to when a pause is heard', async () => {
    assert.equal(el('wait-note').hidden, true, 'nothing on its way');
    el('media-toggle').dispatch('pointerdown');
    assert.equal(el('wait-note').hidden, false, 'at once, without waiting for the player');
    assert.equal(el('wait-note').textContent, 'Reaches you in 3 s');
    await sleep(700);
    assert.equal(el('wait-note').textContent, 'Reaches you in 2 s', 'the player confirming it does not start the wait again');
    assert.equal(el('wait-line').hidden, false);
    await sleep(1800);
    assert.ok(el('wait-note').hidden && el('wait-line').hidden, 'gone once it is heard');
    el('media-toggle').dispatch('pointerdown');
    await sleep(2500);
  });

  await t.test('delay pill and indicator stay in step with the Setup switch', async () => {
    const radio = (id, index) => el(id).children[index].children[0];
    assert.equal(el('delay-quick').hidden, false);
    assert.equal(radio('delay-pill', 1).checked, true);
    assert.equal(el('delay-ind').hidden, false);
    assert.match(el('delay-ind').textContent, /^(Delayed 2\.3 s|Filling)/);
    sent.length = 0;
    const live = radio('delay-pill', 0);
    live.checked = true;
    live.dispatch('change');
    await sleep(200);
    assert.deepEqual(sent.filter((m) => m.type === 'delay').at(-1), { type: 'delay', on: false, seconds: 2.3 });
    await sleep(300);
    assert.equal(el('delay-ind').hidden, true);
    assert.equal(el('delay-switch').checked, false);
    el('delay-switch').checked = true;
    el('delay-switch').dispatch('change');
    await sleep(300);
    assert.equal(radio('delay-pill', 1).checked, true);
  });

  await t.test('the accent is chosen in Setup, kept, and readable on the card', () => {
    choose('accent-picker', 1);
    const accent = document.documentElement.style.props['--accent'];
    assert.ok(contrastOf(accent, '#ffffff') >= 4.5, accent);
    assert.equal(localStorage.getItem('lightshow.accentChoice'), '"blue"');
    choose('accent-picker', 0);
  });

  await t.test('buttons open one pop-up at a time; Escape and the same button close it', () => {
    assert.equal(el('systems').children.length, 6);
    el('buttons').children.find((b) => b.id === 'open-style').dispatch('click');
    assert.equal(el('pop-name-style').textContent !== undefined, true);
    assert.equal(document.body.dataset.side, 'panel');
    const button = (id) => el('buttons').children.find((b) => b.id === `open-${id}`);
    button('colours').dispatch('click');
    assert.equal(button('style').getAttribute('aria-pressed'), 'false');
    assert.equal(button('colours').getAttribute('aria-pressed'), 'true');
    docListeners.keydown.forEach((fn) => fn({ key: 'Escape', target: document.body, preventDefault() {} }));
    assert.notEqual(document.body.dataset.side, 'panel');
  });

  await t.test('lyrics show for this song, follow it, and a line can be pressed to go there', async () => {
    assert.equal(document.body.dataset.side, 'lyrics');
    await until(() => el('lyric-track').children.length > 10);
    const rows = el('lyric-track').children;
    assert.ok(rows.length > 10);
    sent.length = 0;
    rows[3].children[0].dispatch('click');
    assert.equal(sent.at(-1).action, 'seek');
    await until(() => rows.some((row) => row.classes.has('on')));
    assert.ok(rows.some((row) => row.classes.has('on')), 'one line is lit');
    // Scrolling by hand stops the following and offers the way back.
    const scroller = el('lyric-scroll');
    scroller.dispatch('scroll');
    assert.equal(el('lyric-back').hidden, true, 'the song moved it');
    scroller.scrollTop += 300;
    scroller.dispatch('scroll');
    assert.deepEqual([el('lyric-back').hidden, el('lyrics').dataset.browse], [false, 'true']);
    el('lyric-back').dispatch('click');
    await until(() => el('lyric-back').hidden);
    assert.deepEqual([el('lyric-back').hidden, el('lyrics').dataset.browse], [true, 'false']);
    el('buttons').children.find((b) => b.id === 'open-lyrics').dispatch('click');
    assert.equal(document.body.dataset.side, 'none');
  });

  await t.test('Setup opens over the page and gives it back', () => {
    el('setup-open').dispatch('click');
    assert.equal(el('setup').hidden, false);
    assert.equal(el('app').inert, true);
    el('sgtab-sound').dispatch('click');
    assert.equal(el('sg-sound').hidden, false);
    assert.equal(el('sg-guide').hidden, true);
    el('setup-close').dispatch('click');
    assert.equal(el('app').inert, false);
  });

  await t.test('buttons can be moved and hidden in Setup', () => {
    const names = () => el('buttons').children.map((b) => b.id);
    assert.equal(names()[0], 'open-style');
    el('button-order').children[0].children[3].dispatch('click'); // Down
    assert.equal(names()[1], 'open-style');
    const toggle = el('button-order').children[0].children[4].children[0];
    toggle.checked = false;
    toggle.dispatch('change');
    assert.ok(!names().includes('open-colours'));
  });

  await t.test('Light asks for fewer pictures, and none when the strip is switched off', () => {
    choose('performance', 1); // on a slow PC, Auto may already be in Light
    sent.length = 0;
    choose('performance', 2);
    assert.deepEqual(sent.filter((m) => m.type === 'preview').at(-1), { type: 'preview', views: [2], fps: 10 });
    el('paused-switch').checked = false;
    el('paused-switch').dispatch('change');
    assert.equal(sent.filter((m) => m.type === 'preview').at(-1).fps, 0);
    el('paused-switch').checked = true;
    el('paused-switch').dispatch('change');
    choose('performance', 1);
    assert.equal(sent.filter((m) => m.type === 'preview').at(-1).fps, 30);
  });

  await t.test('volume shows while the app carries the sound, and sends whole percents', () => {
    assert.equal(el('level-volume').hidden, false);
    sent.length = 0;
    el('s-volume').value = '0.426';
    el('s-volume').dispatch('input');
    assert.deepEqual(sent, [{ type: 'volume', level: 43 }]);
    assert.equal(el('o-volume').textContent, '43%');
  });

  await t.test('reset buttons: per setting after a change, and version label', async () => {
    const reset = el('pop-reset-levels').children[0];
    assert.equal(reset.getAttribute('aria-label'), 'Reset all in Levels');
    el('s-energy').value = '0.6';
    el('s-energy').dispatch('input');
    el('s-brightness').value = '0.3';
    el('s-brightness').dispatch('input');
    assert.equal(reset.disabled, false);
    sent.length = 0;
    reset.dispatch('click');
    await sleep(150);
    assert.equal(sent.filter((m) => m.type === 'set').at(-1).settings.brightness, 0.8);
    assert.equal(el('s-brightness').value, 0.8);
    assert.equal(reset.disabled, true);
    assert.equal(el('version-box').hidden, false);
    assert.match(el('version-text').textContent, /^v\d[\d.]*$/, 'without the commit');
  });

  await t.test('system cards and the teach switch follow what hello offers', () => {
    assert.equal(el('cards-box').hidden, false);
    assert.ok(el('system-cards').children.length >= 2);
    assert.equal(el('teach-box').hidden, false);
    sent.length = 0;
    el('teach-switch').checked = true;
    el('teach-switch').dispatch('change');
    assert.deepEqual(sent, [{ type: 'teachSongs', on: true }]);
  });

  await t.test('watch is sent only while the ESP32 view is selected and visible', async () => {
    sent.length = 0;
    const view = el('view-switch').children[2].children[0];
    view.checked = true;
    view.dispatch('change');
    assert.deepEqual(sent, [{ type: 'preview', views: [3], fps: 30 }, { type: 'watch', on: true }]);
    document.hidden = true;
    docListeners.visibilitychange.forEach((fn) => fn());
    assert.deepEqual(sent.at(-1), { type: 'watch', on: false });
  });

  await t.test('returning to the page recreates the socket and resumes watching', async () => {
    sent.length = 0;
    document.hidden = false;
    docListeners.visibilitychange.forEach((fn) => fn());
    await sleep(600);
    assert.deepEqual(sent.filter((m) => m.type === 'watch').at(-1), { type: 'watch', on: true });
    assert.equal('data-offline' in document.body.attributes, false);
  });

  await t.test('server loss shows a message, releases pads, and the page reconnects', async () => {
    el('pad-strobe').dispatch('pointerdown');
    assert.equal(el('pad-strobe').classes.has('active'), true);
    server.close();
    await sleep(300);
    assert.equal('data-offline' in document.body.attributes, true);
    assert.match(el('banner').children[0].children[0].children[0].textContent, /Lost connection/);
    assert.equal(el('banner').children[0].children.length, 1, 'no way to close this one');
    assert.equal(el('notes').hidden, false, 'a lost connection opens the card by itself');
    assert.equal(el('notes-label').textContent, 'Connection lost');
    assert.equal(el('pad-strobe').classes.has('active'), false);
    const again = await startFakeServer({ port: server.port, count: 40, esp: false });
    await sleep(3500);
    assert.equal('data-offline' in document.body.attributes, false);

    // Now the strip is missing: a button says so, and the card opens only when asked.
    assert.equal(el('notes-label').textContent, 'LED strip not found');
    assert.deepEqual([el('notes-open').hidden, el('notes').hidden], [false, true]);
    el('notes-open').dispatch('click');
    assert.equal(el('notes').hidden, false);
    docListeners.keydown.forEach((fn) => fn({ key: 'Escape', target: document.body, preventDefault() {} }));
    assert.equal(el('notes').hidden, true, 'Escape closes it');
    el('notes-open').dispatch('click');
    el('setup-nudge-open').dispatch('click');
    assert.equal(el('notes').hidden, true, 'it does not lie over Setup');
    again.close();
  });
});
