// The row of buttons that opens the pop-ups, plus Lyrics. Their order and which ones show are kept per device.
import { $, make, setText } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { loadView } from '../core/markup.js';
import { load, save } from '../core/store.js';

const LYRICS = { id: 'lyrics', name: 'Lyrics', icon: 'lyrics', places: ['pc', 'phone'] };

/** The saved order with anything new at the end and anything unknown left out. */
export function orderOf(saved, ids) {
  const known = (Array.isArray(saved) ? saved : []).filter((id, i, all) => ids.includes(id) && all.indexOf(id) === i);
  return [...known, ...ids.filter((id) => !known.includes(id))];
}

export function moved(order, id, to) {
  const rest = order.filter((other) => other !== id);
  rest.splice(Math.min(rest.length, Math.max(0, to)), 0, id);
  return rest;
}

export function createButtons({ ctx, panels }) {
  const all = [...panels.filter((panel) => panel.places.length), LYRICS];
  const ids = all.map(({ id }) => id);
  let order = orderOf(load('buttonOrder'), ids);
  let hidden = orderOf(load('buttonsHidden'), ids).filter((id) => (load('buttonsHidden') ?? []).includes?.(id));
  const row = $('buttons');
  const made = new Map();
  const listeners = new Set();

  for (const panel of all) {
    const button = make('button');
    button.type = 'button';
    button.id = `open-${panel.id}`;
    loadView(icon(panel.icon), button);
    const label = make('span', '', panel.name);
    button.append(label);
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      if (panel !== LYRICS) ctx.stage.togglePanel(panel.id);
      else if (!ctx.stage.toggleLyrics()) ctx.toast(ctx.lyrics.why());
    });
    made.set(panel.id, { button, label, panel });
  }

  function arrange() {
    const place = ctx.isWide() ? 'pc' : 'phone';
    row.replaceChildren(...order.map((id) => made.get(id)).filter(({ panel }) => panel.places.includes(place) && !hidden.includes(panel.id)).map(({ button }) => button));
    for (const listener of listeners) listener();
  }

  ctx.buttons = {
    list: () => order.map((id) => ({ id, name: made.get(id).panel.name, shown: !hidden.includes(id) })),
    move(id, to) {
      save('buttonOrder', (order = moved(order, id, to)));
      arrange();
    },
    show(id, on) {
      save('buttonsHidden', (hidden = on ? hidden.filter((other) => other !== id) : [...hidden, id]));
      arrange();
    },
    onChange: (listener) => listeners.add(listener),
  };
  arrange();

  return {
    width: arrange,
    stage(now) {
      for (const [id, { button }] of made) button.setAttribute('aria-pressed', String(id === 'lyrics' ? now.lyrics : now.panel === id));
    },
    state(state) {
      for (const { panel, label } of made.values()) if (panel.label) setText(label, panel.label(state));
    },
  };
}
