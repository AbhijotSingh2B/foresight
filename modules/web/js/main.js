import { $, setText } from './dom.js';
import { LiveSocket } from './socket.js';
import { createPreview } from './preview.js';
import { createPads } from './pads.js';
import { createControls } from './controls.js';
import { createSpeakers } from './speakers.js';
import { createSegments } from './segments.js';
import { createTiming } from './timing.js';
import { createStatusView } from './statusview.js';
import { createTransport } from './transport.js';
import { createVolume } from './volume.js';
import { createEventLog } from './eventlog.js';
import { segmented } from './segmented.js';
import { COMPARE, decodeFrame, VIEW } from './frames.js';
import { wsUrl } from './format.js';
import { ACCENTS, createAccentPicker } from './accent.js';
import { createPages } from './pages.js';
import { createSetupGroups } from './setup-groups.js';
import { createArt } from './art.js';
import { createSetup } from './setup.js';
import { createStripSize } from './strip-size.js';

let connection = 'connecting';
let everLive = false;
let view = VIEW.simulated;
let watching = false;
const SOURCE_NAMES = { [VIEW.planned]: 'Planned', [VIEW.simulated]: 'On the strip', [VIEW.esp32]: 'Real ESP32', [VIEW.ledfx]: 'LedFx', [COMPARE]: 'Compare' };

const socket = new LiveSocket({
  url: wsUrl(location),
  onStatus: handleStatus,
  onJson: handleMessage,
  onBinary: handleBinary,
});
const send = (message) => socket.send(message);
const status = createStatusView({ send });
const segments = createSegments({ send });
const speakers = createSpeakers({ send, isPhone: () => document.body.dataset.phone === 'true' });
const transport = createTransport({ send });
const volume = createVolume({ send });
const art = createArt();
const stripSize = createStripSize({ send });
const paintStripLength = (strip) => {
  preview.setMetres(strip && !strip.real ? strip.metres : null);
  preview.setPerMetre(strip?.perMetre);
};
const eventLog = createEventLog();
const controls = createControls({ send });
const timing = createTiming({ send, resets: controls.resets, isPhone: () => document.body.dataset.phone === 'true' });
const pads = createPads({ send, isOnline: () => connection === 'live', onHold: paintOverride });
const accentPicker = createAccentPicker($('accent-picker'), { onChange: () => controls.resets.refresh() });
controls.resets.add({
  id: 'accent',
  name: 'accent colour',
  host: $('rh-accent'),
  differs: () => accentPicker.current !== ACCENTS[0].value,
  reset: () => accentPicker.choose(ACCENTS[0].value),
});
controls.resets.addSection({ name: 'Accent colour', host: $('sec-accent'), ids: ['accent'] });
const pages = createPages();
const groups = createSetupGroups();
let lastWled = null;
const isPhone = () => document.body.dataset.phone === 'true';
const setup = createSetup({
  send,
  isPhone,
  context: () => ({ count: lastWled?.count, seconds: lastDelay?.seconds }),
  openGroup: () => {
    pages.select('setup');
    groups.select('guide', { jump: true });
  },
});
let lastDelay = null;
let firstRunShown = false;
const preview = createPreview({ canvas: $('preview'), note: $('preview-note'), frame: $('preview-frame') });

const viewSwitch = segmented($('view-switch'), {
  name: 'view',
  label: 'Preview source',
  options: [
    { value: VIEW.planned, label: 'Planned' },
    { value: VIEW.simulated, label: 'On the strip' },
    { value: VIEW.esp32, label: 'Real ESP32' },
    { value: VIEW.ledfx, label: 'LedFx' },
    { value: COMPARE, label: 'Compare' },
  ],
  onChange: (value) => {
    view = Number(value);
    setText($('preview-source'), `Preview: ${SOURCE_NAMES[view]}.`);
    preview.show(view);
    paintPreviewNote();
    syncWatch();
  },
});
viewSwitch.set(view);
setText($('preview-source'), `Preview: ${SOURCE_NAMES[view]}.`);

// Small build label in the corner; nothing when the server does not send one.
// Shows "v2.1.1432"; clicking copies the whole version, with the commit, for a bug report.
function paintVersion(version) {
  const text = typeof version === 'string' ? version.trim().slice(0, 40) : '';
  const button = $('version');
  button.dataset.full = text ? `v${text}` : '';
  setText(button, text ? `v${text.split('+')[0]}` : '');
  button.hidden = !text;
}

$('version').addEventListener('click', async () => {
  const button = $('version');
  const full = button.dataset.full;
  if (!full) return;
  let copied = false;
  try {
    await navigator.clipboard.writeText(full);
    copied = true;
  } catch {
    // no clipboard on a plain http address: fall back to a hidden text box
    const box = document.createElement('textarea');
    box.value = full;
    box.setAttribute('readonly', '');
    box.style.cssText = 'position:fixed;opacity:0';
    document.body.append(box);
    box.select();
    try { copied = document.execCommand('copy'); } catch { /* blocked */ }
    box.remove();
  }
  setText(button, copied ? 'Copied' : 'Could not copy');
  setTimeout(() => setText(button, `v${full.slice(1).split('+')[0]}`), 1500);
});

const LOOK_KEY = 'lightshow.previewLook';
function savedLook() {
  try {
    const saved = localStorage.getItem(LOOK_KEY);
    return ['simple', 'diffused', 'compare'].includes(saved) ? saved : 'realistic';
  } catch {
    return 'realistic';
  }
}
const lookOptions = [{ value: 'diffused', label: 'Diffused' }, { value: 'simple', label: 'Simple' }, { value: 'realistic', label: 'Realistic' }, { value: 'compare', label: 'Compare' }];
// The look switch sits under the preview; `lookSwitch.set` keeps every copy in step.
const lookSwitches = [];
const lookSwitch = { set: (value) => lookSwitches.forEach((sw) => sw.set(value)) };
for (const [id, name] of [['look-switch-use', 'previewLookUse']]) {
  lookSwitches.push(segmented($(id), {
    name,
    label: 'Preview look',
    options: lookOptions,
    onChange: (value) => {
      lookSwitch.set(value);
      preview.setLook(value);
      showDiffuser(value);
      try {
        localStorage.setItem(LOOK_KEY, value);
      } catch {
        // Blocked store: the choice lasts until the page closes.
      }
    },
  }));
}
// How the Diffused look spreads the light; shown only for the looks that use it.
const DIFFUSER_KEY = 'lightshow.previewDiffuser';
const showDiffuser = (look) => { $('diffuser-row').hidden = look !== 'diffused' && look !== 'compare'; };
const diffuserSwitch = segmented($('diffuser-switch'), {
  name: 'previewDiffuser',
  label: 'Diffuser',
  options: [{ value: 'leds', label: 'LEDs per metre' }, { value: 'cob', label: 'COB / perfect' }],
  onChange: (value) => {
    preview.setDiffuser(value);
    try {
      localStorage.setItem(DIFFUSER_KEY, value);
    } catch {
      // Blocked store: the choice lasts until the page closes.
    }
  },
});
let firstDiffuser = 'leds';
try {
  if (localStorage.getItem(DIFFUSER_KEY) === 'cob') firstDiffuser = 'cob';
} catch {
  // Blocked store: start with the default.
}
diffuserSwitch.set(firstDiffuser);
preview.setDiffuser(firstDiffuser);

const firstLook = savedLook();
showDiffuser(firstLook);
lookSwitch.set(firstLook);
preview.setLook(firstLook);

const HOLD_NAMES = { strobe: 'Strobe', blackout: 'Blackout' };
// A held pad overrides the show; say so on screen and to screen readers.
function paintOverride(held = []) {
  const names = held.map((pad) => HOLD_NAMES[pad]).filter(Boolean);
  const text = names.length ? `${names.join(' and ')} held. Overriding ${controls.systemLabel()}` : '';
  setText($('override'), text);
  $('override').hidden = !text;
  setText($('override-live'), text);
  $('preview-frame').classList.toggle('held', names.length > 0);
}

const showsEsp = () => view === VIEW.esp32 || view === COMPARE;

function paintPreviewNote() {
  if (connection !== 'live') return preview.note('');
  if (showsEsp() && status.espConnected === false) preview.note('ESP32 not connected');
  else if (showsEsp() && status.espSending === false) preview.note("The ESP32 is showing WLED's own colour. Turn on Send to ESP32 to see the show.");
  else if (view === VIEW.ledfx && !status.ledfxActive) preview.note('LedFx is not sending. Start it and turn an effect on.');
  else preview.note('');
}

function syncWatch() {
  const want = showsEsp() && !document.hidden && socket.open;
  if (want === watching) return;
  if (send({ type: 'watch', on: want })) watching = want;
}

function setConnection(next) {
  connection = next;
  status.setConnection(next);
  if (next !== 'live') {
    pads.releaseAll();
    pads.hideNotDrop();
    watching = false;
  }
  paintPreviewNote();
}

function handleStatus(next) {
  if (next === 'open') return syncWatch();
  watching = false;
  setConnection(everLive ? 'lost' : 'connecting');
}

function handleMessage(message) {
  if (connection !== 'live') {
    everLive = true;
    setConnection('live');
    syncWatch();
  }
  switch (message.type) {
    case 'hello':
      document.body.dataset.phone = message.isPhone ? 'true' : 'false';
      controls.applyHello(message);
      speakers.apply(message.speakers);
      if (!message.isPhone) segments.apply(message.segments);
      setup.apply(message.setup);
      if (!message.isPhone && message.setup && message.setup.first && !firstRunShown) {
        firstRunShown = true;
        let chosen = null;
        try { chosen = localStorage.getItem('lightshow.page'); } catch { /* blocked store */ }
        if (!chosen) {
          pages.select('setup', { remember: false });
          groups.select('guide');
        }
      }
      stripSize.apply(message.previewStrip);
      paintStripLength(message.previewStrip);
      timing.applyHello(message);
      paintVersion(message.version);
      eventLog.reset(message.log);
      break;
    case 'settings':
      controls.applySettings(message.settings ?? {});
      break;
    case 'setup':
      setup.apply(message.setup);
      break;
    case 'state':
      lastWled = message.wled;
      lastDelay = message.delay;
      status.apply(message);
      transport.apply(message);
      volume.apply(message.volume);
      art.apply(message.song);
      art.setMood(message.moment);
      stripSize.apply(message.previewStrip);
      paintStripLength(message.previewStrip);
      preview.setLedfx(status.ledfxActive);
      controls.applyState(message);
      speakers.apply(message.speakers);
      if (document.body.dataset.phone !== 'true') segments.apply(message.segments);
      timing.applyState(message);
      paintPreviewNote();
      break;
    case 'pong':
      timing.applyPong(message);
      break;
    case 'sliders':
      controls.applySliders(message.systemSliders);
      break;
    case 'log':
      eventLog.add(message.line);
      break;
    case 'event':
      if (message.event?.type === 'drop') pads.dropHappened();
      break;
  }
}

function handleBinary(buffer) {
  if (document.hidden) return;
  const frame = decodeFrame(buffer);
  if (frame) preview.frame(frame);
}

const demo = new Audio();
const demoButton = $('demo-button');
const demoNote = $('demo-note');
function demoStopped(message = '') {
  demoButton.textContent = 'Play demo track';
  demoButton.setAttribute('aria-pressed', 'false');
  demoNote.textContent = message;
}
demoButton.addEventListener('click', async () => {
  if (!demo.paused) {
    demo.pause();
    return demoStopped();
  }
  demo.src = '/demo.wav';
  // The PC sees this title as the playing song and knows not to remember it.
  if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Foresight demo track' });
  try {
    await demo.play();
    demoButton.textContent = 'Stop demo track';
    demoButton.setAttribute('aria-pressed', 'true');
    demoNote.textContent = 'Playing through this PC.';
  } catch {
    demoStopped('The demo track could not be played.');
  }
});
demo.addEventListener('ended', () => demoStopped());

document.addEventListener('visibilitychange', () => {
  pads.releaseAll();
  if (document.hidden) syncWatch();
  else socket.recreate();
});
window.addEventListener('pageshow', () => socket.recreate());
window.addEventListener('pagehide', () => pads.releaseAll());

function beatLoop(now) {
  status.beat(now);
  transport.tick(now);
  requestAnimationFrame(beatLoop);
}
requestAnimationFrame(beatLoop);

socket.start();
