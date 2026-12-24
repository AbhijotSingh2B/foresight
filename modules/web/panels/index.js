/**
 * The pop-ups and the buttons that open them. To add one: copy _template to a new folder, fill it in, and add it to
 * PANELS. Its button, sheet, motion, focus and closing come from here.
 *
 * A pop-up is { id, name, icon, places, view, mount(ctx) }, with label(state) if its button's words change.
 * `places` says where it has a button: 'pc', 'phone', both or none. mount returns the hooks it wants
 * (hello, state, message, width, ...), as every piece of the page does.
 */
import { $, make } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { loadView } from '../core/markup.js';
import { createSheet } from '../ui/sheet.js';
import { createButtons } from './buttons.js';
import style from './style/index.js';
import colours from './colours/index.js';
import levels from './levels/index.js';
import flashes from './flashes/index.js';
import tempo from './tempo/index.js';
import strip from './strip/index.js';

export const PANELS = [style, colours, levels, flashes, tempo, strip];

function addStyles(id) {
  const link = make('link');
  link.rel = 'stylesheet';
  link.href = `panels/${id}/style.css`;
  document.head.append(link);
}

function addSheet(panel, ctx) {
  const element = make('section', 'pop');
  element.id = `pop-${panel.id}`;
  element.hidden = true;
  element.tabIndex = -1;
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-labelledby', `pop-name-${panel.id}`);
  loadView(`<header class="pop-head" id="pop-head-${panel.id}"><h2 id="pop-name-${panel.id}">${panel.name}</h2><span class="pop-reset" id="pop-reset-${panel.id}"></span><button type="button" class="pop-close" id="pop-close-${panel.id}" aria-label="Close ${panel.name}">${icon('close')}</button></header><div class="pop-body">${panel.view}</div>`, element);
  $('panels').append(element);
  $(`pop-close-${panel.id}`).addEventListener('click', ctx.stage.closePanel);
  return { element, sheet: createSheet({ element, handle: $(`pop-head-${panel.id}`), isWide: ctx.isWide, onClose: ctx.stage.closePanel }) };
}

export function mount(ctx) {
  const sheets = new Map(PANELS.map((panel) => [panel.id, addSheet(panel, ctx)]));
  PANELS.forEach(({ id }) => addStyles(id));
  const buttons = createButtons({ ctx, panels: PANELS });
  let opener = null;

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && ctx.stage.now.panel && ctx.stage.now.setup === null) ctx.stage.closePanel();
  });
  // A press on nothing in particular closes; other controls (playback, pads) keep working beside an open pop-up.
  document.addEventListener('pointerdown', (event) => {
    if (ctx.stage.now.panel && !event.target.closest?.('.pop, button, input, a, select')) ctx.stage.closePanel();
  });

  const host = {
    stage(now, before) {
      if (now.panel === before.panel) return;
      if (before.panel) sheets.get(before.panel).sheet.close();
      if (now.panel) {
        if (!before.panel) opener = document.activeElement;
        const { element, sheet } = sheets.get(now.panel);
        sheet.open();
        element.focus({ preventScroll: true });
      } else if (sheets.get(before.panel).element.contains(document.activeElement)) opener?.focus?.({ preventScroll: true });
    },
  };
  return [host, buttons, ...PANELS.map((panel) => panel.mount(ctx) ?? {})];
}
