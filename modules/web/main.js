// Starts the page: makes the shared parts (core/), puts every piece in its place and passes each server message to all.
import { $ } from './core/dom.js';
import { LiveSocket } from './core/socket.js';
import { wsUrl } from './core/format.js';
import { createSettings } from './core/settings.js';
import { createStage } from './core/stage.js';
import { createTheme } from './core/theme.js';
import { createPerformance } from './core/performance.js';
import { flip, setLight } from './core/motion.js';
import { toast } from './ui/toast.js';
import * as top from './top/index.js';
import * as player from './player/index.js';
import * as lyrics from './lyrics/index.js';
import * as strip from './strip/index.js';
import * as waiting from './waiting/index.js';
import * as pads from './pads/index.js';
import * as panels from './panels/index.js';
import * as setup from './setup/index.js';

const TICK_MS = { full: 50, light: 125 };
const wide = matchMedia('(min-width: 64rem)');
let connection = 'connecting';
let everLive = false;
let pieces = [];
const each = (hook, ...args) => { for (const piece of pieces) piece[hook]?.(...args); };

const socket = new LiveSocket({ url: wsUrl(location), onStatus, onJson, onBinary: (buffer) => { if (!document.hidden) each('picture', buffer); } });
const send = (message) => socket.send(message);
const performanceMode = createPerformance({
  onChange: applyPerformance,
  onDropped: () => toast('This device is struggling, so the page switched to Light. The lights are not affected.'),
});

/** What every piece gets when it is mounted. */
const ctx = {
  send,
  toast,
  settings: createSettings({ send }),
  theme: createTheme({ meta: $('theme-color'), onChange: () => each('theme') }),
  performance: performanceMode,
  stage: createStage({ isWide: () => wide.matches, onChange: onStage }),
  isWide: () => wide.matches,
  isPhone: () => document.body.dataset.phone === 'true',
  isLive: () => connection === 'live',
  hash: { set: (value) => globalThis.history?.replaceState?.(null, '', value ? `#${value}` : location.pathname) },
};

// The parts that move when the artwork grows, shrinks or steps aside.
const MOVING = [['art', true], ['meta'], ['scrub'], ['transport'], ['strip-frame'], ['pad-row']];

function onStage(now, before) {
  flip(MOVING.map(([id, scale]) => ({ element: $(id), scale })), () => {
    document.body.dataset.side = now.side;
    each('stage', now, before);
  });
}

function applyPerformance() {
  setLight(performanceMode.light);
  document.documentElement.toggleAttribute('data-light', performanceMode.light);
  startTicking();
  each('performance', performanceMode.light);
}

let ticker = null;
function startTicking() {
  clearInterval(ticker);
  ticker = setInterval(() => { if (!document.hidden) each('tick', performance.now()); }, performanceMode.light ? TICK_MS.light : TICK_MS.full);
}

function setConnection(next) {
  if (connection === next) return;
  connection = next;
  document.body.toggleAttribute('data-offline', next !== 'live');
  each('online', next);
}

function onStatus(next) {
  if (next === 'open') return;
  setConnection(everLive ? 'lost' : 'connecting');
}

function onJson(message) {
  everLive = true;
  setConnection('live');
  if (message.type === 'hello') {
    document.body.dataset.phone = String(Boolean(message.isPhone));
    ctx.settings.setDefaults(message.defaults);
    each('hello', message);
    ctx.settings.apply(message.settings);
  } else if (message.type === 'state') {
    document.body.removeAttribute('data-waiting');
    each('state', message);
    ctx.settings.resets.refresh();
  } else if (message.type === 'settings') {
    ctx.settings.apply(message.settings);
    each('message', message);
  } else each('message', message);
}

pieces = [top, player, lyrics, strip, waiting, pads, panels, setup].flatMap((piece) => piece.mount(ctx));
wide.addEventListener?.('change', () => {
  each('width', wide.matches);
  ctx.stage.refresh();
});
document.addEventListener('visibilitychange', () => {
  each('visible', !document.hidden);
  if (!document.hidden) socket.recreate();
});
window.addEventListener('pageshow', (event) => { if (event.persisted) socket.recreate(); });

applyPerformance();
performanceMode.watch();
socket.start();
