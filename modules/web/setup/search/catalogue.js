// What can be found: read from the page itself, so a new setting or choice is found without being listed anywhere.
import { $ } from '../../core/dom.js';

// The parts of the page that carry a name: a switch, slider or field, a heading, a fold, one of several choices, a button.
const NAMED = '.switch-text, .slider-head label, .setting-name, .level > label, .strip-size label, h3, h4, .fold-title, .speaker-name, .seg-face, .b';
// Where the name has more than its words: the words alone.
const WORDS = { 'seg-face': 'b, span:not(.dim, .mini, .theme-circle, .accent-dot)' };
const TITLED = 'section, .fold, .card, .wiz-item';
const AROUND = '.setting, .slider, .fold, section, .card, .level';

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

function nameOf(element) {
  const inner = element.classList.contains('seg-face') ? element.querySelector(WORDS['seg-face']) : null;
  const own = [...(inner ?? element).childNodes].filter((node) => !['SELECT', 'KBD', 'OUTPUT'].includes(node.nodeName));
  return clean(own.map((node) => node.textContent).join(''));
}

/** Not on screen even with its group open: a feature this PC or phone doesn't have now. */
function isAway(element, root) {
  for (let at = element; at && at !== root; at = at.parentElement) if (at.hidden) return true;
  return false;
}

/** The title this name sits under: of its card, fold or section, whichever is nearest and not the name itself. */
function headingOver(element, root) {
  for (let part = element.closest(TITLED); part && part !== root; part = part.parentElement?.closest(TITLED)) {
    const heading = part.querySelector('h3, h4, .fold-title');
    if (heading && heading !== element) return clean(heading.textContent);
  }
  return '';
}

function read(root, place, open) {
  const found = [];
  for (const element of root.querySelectorAll(NAMED)) {
    if (isAway(element, root) || element.disabled) continue;
    const name = nameOf(element);
    if (name.length < 2) continue;
    const around = element.closest(AROUND);
    const under = headingOver(element, root);
    const about = [under, ...[...(around?.querySelectorAll('.hint, .fold-hint') ?? [])].map((hint) => hint.textContent)].join(' ');
    found.push({ name, place: under && ![name, place].includes(under) ? `${place}, ${under}` : place, about: clean(about), choice: element.classList.contains('seg-face'), element, open });
  }
  return found;
}

/** Everything that can be found now. `groups` are Setup's, `panels` the pop-ups. Each entry can `open()` its place. */
export function catalogue({ groups, panels, stage }) {
  const entries = [];
  for (const group of groups) {
    const open = () => stage.openSetup(group.id);
    entries.push({ name: group.name, place: 'Setup', about: group.about, element: null, open });
    entries.push(...read($(`sg-${group.id}`), group.name, open));
  }
  for (const panel of panels) {
    const open = () => {
      stage.closeSetup();
      stage.openPanel(panel.id);
    };
    entries.push({ name: panel.name, place: 'Menu', about: '', element: null, open });
    entries.push(...read($(`pop-${panel.id}`), panel.name, open));
  }
  if (!$('lyric-delay').hidden) {
    const open = () => {
      stage.closeSetup();
      stage.closePanel();
      if (!stage.now.lyrics) stage.toggleLyrics();
      if ($('lyric-delay-menu').hidden) $('lyric-delay').click();
    };
    entries.push({ name: 'Lyrics delay', place: 'Lyrics', about: 'Words earlier or later, for this song or all songs', element: $('lyric-delay-menu'), open });
  }
  const seen = new Set();
  return entries.filter(({ name, place }) => {
    const key = `${place}|${name}`.toLowerCase();
    return !seen.has(key) && seen.add(key);
  });
}
