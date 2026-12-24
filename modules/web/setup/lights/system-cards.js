import { $, make, setText } from '../../core/dom.js';
import { BatchSender, SettingSync } from '../../core/sync.js';
import { resetButton, sectionButton, sameValue } from '../../core/resets.js';

export const AUTO_ID = 'auto';

// Normalises what the server sent; anything unusable is dropped so an old or odd server never breaks the page.
export function cardList({ systems, auto } = {}) {
  const list = [];
  const add = (id, entry) => {
    const sliders = (Array.isArray(entry?.sliders) ? entry.sliders : [])
      .filter((s) => s && typeof s.id === 'string' && Number.isFinite(Number(s.min)) && Number.isFinite(Number(s.max)))
      .map((s) => ({ ...s, min: Number(s.min), max: Number(s.max), step: Number(s.step) || 0.01, default: Number(s.default) }));
    if (sliders.length) list.push({ id, name: String(entry.name ?? id), description: entry.description ?? '', kind: entry.kind === 'independent' ? 'independent' : 'dependent', sliders });
  };
  if (auto && typeof auto === 'object') add(AUTO_ID, { ...auto, name: auto.name ?? 'Auto' });
  for (const system of Array.isArray(systems) ? systems : []) if (system?.id && system.id !== AUTO_ID) add(system.id, system);
  return list;
}

export function kindLabel(kind) {
  return kind === 'independent' ? 'Independent' : 'Uses shared settings';
}

export function sliderText(slider, value) {
  const digits = slider.step >= 1 ? 0 : slider.step >= 0.1 ? 1 : 2;
  const range = slider.max - slider.min;
  if (slider.max <= 1 && slider.min >= 0 && range > 0 && range <= 1) return `${Math.round(((value - slider.min) / range) * 100)}%`;
  return Number(value).toFixed(digits);
}

// One card per system (Auto first): its sliders and a reset. Slider values go out as { type: 'slider', system, id, value },
// throttled while dragging and exact on release.
export function createSystemCards({ send, confirm = (m) => (typeof globalThis.confirm === 'function' ? globalThis.confirm(m) : false), root = $('system-cards'), box = $('cards-box') } = {}) {
  const sync = new SettingSync();
  const widgets = new Map();
  let cards = [];
  let values = {};

  const key = (system, id) => `${system}/${id}`;
  const current = (card, slider) => {
    const value = Number(values[card.id]?.[slider.id]);
    return Number.isFinite(value) ? value : slider.default;
  };

  function paint(widget, value) {
    const { slider, input, output } = widget;
    input.value = value;
    const span = slider.max - slider.min;
    input.style.setProperty('--fill', `${span > 0 ? ((value - slider.min) / span) * 100 : 100}%`);
    setText(output, sliderText(slider, value));
    if (widget.reset) widget.reset.disabled = sameValue(value, slider.default);
    const card = cards.find((c) => c.sliders.includes(slider));
    if (card?.resetAll) card.resetAll.disabled = card.sliders.every((s) => sameValue(current(card, s), s.default));
  }

  function resetOne(card, slider) {
    const widget = widgets.get(key(card.id, slider.id));
    values[card.id] = { ...values[card.id], [slider.id]: slider.default };
    sync.edit(key(card.id, slider.id), slider.default);
    paint(widget, slider.default);
    widget.sender.pending = {};
    send({ type: 'slider', system: card.id, id: slider.id, value: slider.default });
  }

  function build(card) {
    const article = make('article', 'card');
    article.setAttribute('aria-labelledby', `card-h-${card.id}`);
    const head = make('div', 'card-head');
    const title = make('h4', 'card-title', card.name);
    title.id = `card-h-${card.id}`;
    head.append(title, make('span', 'card-kind', kindLabel(card.kind)));
    article.append(head);
    if (card.description) article.append(make('p', 'hint', card.description));
    for (const slider of card.sliders) {
      const id = `ss-${card.id}-${slider.id}`;
      const label = make('label', '', slider.label ?? slider.id);
      label.htmlFor = id;
      label.setAttribute('for', id);
      const output = make('output', '', '--');
      output.setAttribute('for', id);
      const input = make('input');
      input.id = id;
      input.type = 'range';
      input.min = slider.min;
      input.max = slider.max;
      input.step = slider.step;
      const row = make('div', 'slider');
      row.append(make('div', 'slider-head'), input);
      row.children[0].append(label, output);
      if (slider.hint) {
        const hint = make('p', 'hint', slider.hint);
        hint.id = `${id}-hint`;
        input.setAttribute('aria-describedby', hint.id);
        row.append(hint);
      }
      const widget = { slider, input, output };
      const own = resetButton(`${card.name} ${slider.label ?? slider.id}`, () => resetOne(card, slider));
      widget.reset = own;
      row.children[0].append(own);
      const sender = new BatchSender(({ value }) => send({ type: 'slider', system: card.id, id: slider.id, value }));
      widget.sender = sender;
      widgets.set(key(card.id, slider.id), widget);
      input.addEventListener('input', () => {
        const value = Number(input.value);
        values[card.id] = { ...values[card.id], [slider.id]: value };
        sync.edit(key(card.id, slider.id), value);
        paint(widget, value);
        sender.push({ value });
      });
      input.addEventListener('change', () => sender.flush());
      article.append(row);
    }
    const reset = sectionButton(card.name, () => {
      if (!confirm(`Reset all settings in "${card.name}" to their defaults?`)) return;
      for (const slider of card.sliders) resetOne(card, slider);
    });
    reset.setAttribute('aria-label', `Reset all in ${card.name}`);
    article.append(reset);
    card.resetAll = reset;
    return article;
  }

  function render() {
    widgets.clear();
    root.replaceChildren(...cards.map(build));
    box.hidden = cards.length === 0;
    for (const card of cards) for (const slider of card.sliders) paint(widgets.get(key(card.id, slider.id)), current(card, slider));
  }

  return {
    // `hello` fields; with neither, or an old server, the section stays hidden.
    setSystems(hello) {
      cards = cardList(hello);
      render();
    },
    // `settings.systemSliders`: { [system]: { [slider]: number } }
    setValues(incoming) {
      if (!incoming || typeof incoming !== 'object') return;
      for (const [system, byId] of Object.entries(incoming)) {
        if (!byId || typeof byId !== 'object') continue;
        for (const [id, raw] of Object.entries(byId)) {
          const value = Number(raw);
          if (!Number.isFinite(value)) continue;
          const accepted = sync.merge({ [key(system, id)]: value });
          if (!(key(system, id) in accepted)) continue;
          values[system] = { ...values[system], [id]: value };
          const widget = widgets.get(key(system, id));
          if (widget) paint(widget, value);
        }
      }
    },
    get count() {
      return cards.length;
    },
  };
}
