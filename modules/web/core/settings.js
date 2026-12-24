import { BatchSender, SettingSync } from './sync.js';
import { createResets, sameValue, showDefaults } from './resets.js';

/**
 * The show's settings, shared by every pop-up and Setup group. A piece binds a painter to a setting and calls edit()
 * when the owner changes it. Other pieces hear about it through onChange.
 */
export function createSettings({ send }) {
  const sync = new SettingSync();
  const sender = new BatchSender((settings) => send({ type: 'set', settings }));
  const resets = createResets();
  const values = {};
  const painters = new Map();
  const listeners = new Set();
  let defaults = showDefaults();

  function changed() {
    for (const listener of listeners) listener(values);
    resets.refresh();
  }

  function paint(key) {
    for (const painter of painters.get(key) ?? []) painter(values[key]);
  }

  /** The owner changed it with its own control, which already shows the new value. */
  function edit(key, value) {
    values[key] = value;
    sync.edit(key, value);
    sender.push({ [key]: value });
    changed();
  }

  /** Changed from somewhere else (a quick look, a reset): its control is repainted too. */
  function set(key, value) {
    values[key] = value;
    paint(key);
    edit(key, value);
  }

  function apply(incoming) {
    const { systemSliders, ...plain } = incoming ?? {};
    const accepted = sync.merge(plain);
    Object.assign(values, accepted);
    for (const key of Object.keys(accepted)) paint(key);
    changed();
  }

  return {
    values,
    sync,
    resets,
    edit,
    set,
    apply,
    get defaults() {
      return defaults;
    },
    setDefaults(incoming) {
      defaults = showDefaults(incoming);
    },
    bind(key, painter) {
      painters.set(key, [...(painters.get(key) ?? []), painter]);
    },
    onChange(listener) {
      listeners.add(listener);
    },
    /** Registers a setting that can go back to its default; `host` is where its own reset icon goes, if it has one. */
    resettable(key, name, host = null) {
      resets.add({
        id: key,
        name,
        host,
        differs: () => values[key] !== undefined && !sameValue(values[key], defaults[key]),
        reset: () => set(key, defaults[key]),
      });
    },
  };
}
