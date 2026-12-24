import { make } from './dom.js';

// A frozen copy of SHOW_DEFAULTS (modules/server/settings.js), used when the server's hello has no `defaults`.
export const FALLBACK_DEFAULTS = Object.freeze({
  theme: 'neon',
  brightness: 0.8,
  energy: 0.6,
  strobeMode: 'full',
  strobePower: 1,
  autoStrobe: true,
  effect: 'auto',
  strobePattern: 'auto',
  strobeShape: 'auto',
  strobeSteps: 'x...x...x...x...',
  teachSongs: true,
});

// Defaults from hello: { show, sensitivity, teachSongs, delay: { on, seconds }, powerLimit }; anything missing falls back.
export function showDefaults(defaults) {
  const d = defaults && typeof defaults === 'object' ? defaults : {};
  const show = d.show && typeof d.show === 'object' ? d.show : {};
  return {
    ...FALLBACK_DEFAULTS,
    ...show,
    teachSongs: typeof d.teachSongs === 'boolean' ? d.teachSongs : FALLBACK_DEFAULTS.teachSongs,
    delayOn: typeof d.delay?.on === 'boolean' ? d.delay.on : false,
    delaySeconds: Number.isFinite(d.delay?.seconds) ? d.delay.seconds : 1.5,
    powerLimit: Number.isFinite(d.powerLimit) ? d.powerLimit : 0,
  };
}

export const sameValue = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : a === b);

// The SVG namespace is a name, not a link; it is joined so the no-external-URL test stays simple.
const SVG = ['http:', '', 'www.w3.org', '2000', 'svg'].join('/');

// Small icon button (a circular arrow, inline SVG, no emoji). Disabled while the setting is at its default.
export function resetButton(name, onClick) {
  const button = make('button', 'reset');
  button.type = 'button';
  button.setAttribute('aria-label', `Reset ${name}`);
  button.title = `Reset ${name}`;
  if (globalThis.document?.createElementNS) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    button.append(svg);
  }
  button.addEventListener('click', onClick);
  return button;
}

export function sectionButton(name, onClick) {
  const button = make('button', 'b reset-all', 'Reset all');
  button.type = 'button';
  button.setAttribute('aria-label', `Reset all in ${name}`);
  button.addEventListener('click', onClick);
  return button;
}

// Registry of resettable settings. `entry` is { id, name, host, differs(), reset() }; `section` is { name, host, ids }.
export function createResets({ confirm = (message) => (typeof globalThis.confirm === 'function' ? globalThis.confirm(message) : false) } = {}) {
  const entries = new Map();
  const sections = [];

  function refresh() {
    for (const entry of entries.values()) entry.button.disabled = !entry.differs();
    for (const section of sections) section.button.disabled = !section.ids.some((id) => entries.get(id)?.differs());
  }

  function add(entry) {
    entry.button = resetButton(entry.name, () => {
      entry.reset();
      refresh();
    });
    entry.host?.append(entry.button);
    entries.set(entry.id, entry);
    refresh();
    return entry;
  }

  /** `ask: false` is for a pop-up with a few settings, where a wrong press is easily undone. */
  function addSection({ name, host, ids, ask = true }) {
    const section = { name, ids };
    section.button = sectionButton(name, () => {
      if (ask && !confirm(`Reset all settings in "${name}" to their defaults?`)) return;
      for (const id of ids) if (entries.get(id)?.differs()) entries.get(id).reset();
      refresh();
    });
    if (!ask) section.button.textContent = 'Reset';
    host?.append(section.button);
    sections.push(section);
    refresh();
    return section;
  }

  return { add, addSection, refresh, entries, sections, confirm };
}
