// The live strip. Pressing it opens its options (panels/strip), which choose the look and the source through ctx.strip.
import { $ } from '../core/dom.js';
import { COMPARE, VIEW, decodeFrame } from '../core/frames.js';
import { loadView } from '../core/markup.js';
import { load, save } from '../core/store.js';
import { createStripLight } from './light.js';
import { createPreview } from './preview.js';
import view from './view.js';

export const LOOKS = [{ value: 'dots', label: 'Dots' }, { value: 'diffused', label: 'Diffused' }, { value: 'simple', label: 'Simple' }, { value: 'realistic', label: 'Realistic' }, { value: 'compare', label: 'Both' }];
export const DIFFUSERS = [{ value: 'leds', label: 'LEDs per metre' }, { value: 'cob', label: 'Perfect (COB)' }];
export const SOURCES = [{ value: VIEW.simulated, label: 'On the strip' }, { value: VIEW.planned, label: 'Planned' }, { value: VIEW.esp32, label: 'Real ESP32' }, { value: VIEW.ledfx, label: 'LedFx' }, { value: COMPARE, label: 'Compare' }];
const RATE = { full: 30, light: 10, off: 0 };
const known = (list, value) => (list.some((item) => item.value === value) ? value : list[0].value);

export function mount(ctx) {
  loadView(view, $('strip'));
  const frame = $('strip-frame');
  const preview = createPreview({ canvas: $('preview'), note: $('preview-note'), frame });
  const light = createStripLight();
  let look = known(LOOKS, load('stripLook'));
  let diffuser = known(DIFFUSERS, load('stripDiffuser'));
  let source = VIEW.simulated;
  let paused = load('previewOff', false) === true; // only in Light
  let state = null;

  frame.addEventListener('click', () => ctx.stage.togglePanel('strip'));

  const showsEsp = () => source === VIEW.esp32 || source === COMPARE;

  /** Asks the server for just the pictures on screen, at the rate this device can use. */
  function subscribe() {
    if (!ctx.isLive()) return;
    const views = source === COMPARE ? Object.values(VIEW) : [source];
    const rate = document.hidden || (ctx.performance.light && paused) ? RATE.off : ctx.performance.light ? RATE.light : RATE.full;
    ctx.send({ type: 'preview', views, fps: rate });
    ctx.send({ type: 'watch', on: showsEsp() && rate > 0 });
  }

  function paintNote() {
    const wled = state?.wled;
    if (!ctx.isLive()) return preview.note('');
    if (ctx.performance.light && paused) preview.note('The picture of the strip is off on this device.');
    else if (showsEsp() && wled?.connected === false) preview.note('ESP32 not connected');
    else if (showsEsp() && wled?.output === false) preview.note("The ESP32 is showing WLED's own colour. Turn on streaming to see the show.");
    else if (source === VIEW.ledfx && !state?.ledfx?.active) preview.note('LedFx is not sending. Start it and turn an effect on.');
    else preview.note('');
  }

  function paintLook() {
    preview.setLook(look);
    preview.setDiffuser(diffuser);
    frame.dataset.look = look;
  }

  function applySize(strip) {
    preview.setMetres(strip && !strip.real ? strip.metres : null);
    preview.setPerMetre(strip?.perMetre);
  }

  ctx.strip = {
    get look() { return look; },
    get diffuser() { return diffuser; },
    get source() { return source; },
    get paused() { return paused; },
    setLook(value) {
      save('stripLook', (look = known(LOOKS, value)));
      paintLook();
    },
    setDiffuser(value) {
      save('stripDiffuser', (diffuser = known(DIFFUSERS, value)));
      paintLook();
    },
    setSource(value) {
      source = Number(value);
      preview.show(source);
      subscribe();
      paintNote();
    },
    setPaused(value) {
      save('previewOff', (paused = value));
      subscribe();
      paintNote();
    },
  };
  paintLook();

  return {
    online() {
      subscribe();
      paintNote();
    },
    visible: subscribe,
    theme: preview.recolour,
    performance() {
      subscribe();
      paintNote();
    },
    hello: (message) => applySize(message.previewStrip),
    state(next) {
      state = next;
      applySize(next.previewStrip);
      preview.setLedfx(Boolean(next.ledfx?.active));
      paintNote();
    },
    picture(buffer) {
      const decoded = decodeFrame(buffer);
      if (!decoded) return;
      preview.frame(decoded);
      if (source === COMPARE || decoded.view === source) light.frame(decoded);
    },
    stage: ({ panel }) => frame.setAttribute('aria-expanded', String(panel === 'strip')),
  };
}
