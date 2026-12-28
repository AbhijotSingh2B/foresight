/**
 * Search: finds any setting, pop-up or choice, opens its place and marks it. It never changes a setting.
 * The box is at the top of Setup; Ctrl+K or / opens it from anywhere.
 */
import { $, make, setText } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { loadView } from '../../core/markup.js';
import { TEXT_INPUTS } from '../../core/keys.js';
import { motionLevel } from '../../core/motion.js';
import { catalogue } from './catalogue.js';
import { search } from './match.js';

const MARK_MS = 1800;

export const view = `
  <div class="find" id="find" role="search">
    ${icon('search')}
    <input type="search" class="find-box" id="find-box" placeholder="Search" aria-label="Search settings and menus" aria-controls="find-results" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
    <kbd class="find-key">Ctrl K</kbd>
    <button type="button" class="find-clear" id="find-clear" aria-label="Clear the search" hidden>${icon('close')}</button>
  </div>`;
export const results = `
  <div class="find-results" id="find-results" hidden>
    <p class="group-name" id="find-count" role="status"></p>
    <ul class="setup-rows find-list" id="find-list" aria-label="Search results"></ul>
    <p class="find-none" id="find-none" hidden>Try another word, or fewer words.</p>
  </div>`;

/** Is the press meant for a box someone is typing in? */
const typing = (target) => Boolean(target?.isContentEditable || ['TEXTAREA', 'SELECT'].includes(target?.tagName) || (target?.tagName === 'INPUT' && TEXT_INPUTS.has(target.type)));

/** Shows `element` in the middle of what scrolls it, puts the keyboard there and marks it for a moment. */
function mark(element) {
  for (let fold = element.closest('details'); fold; fold = fold.parentElement?.closest('details')) fold.open = true;
  const place = element.closest('.seg, .switch, .slider, .b, summary, .setting, .level, .speaker-row, .lyric-delay-menu') ?? element;
  place.scrollIntoView({ block: 'center', behavior: motionLevel() === 'full' ? 'smooth' : 'auto' });
  const control = place.matches('button, summary') ? place : place.querySelector('input, button, select, summary');
  control?.focus({ preventScroll: true });
  place.classList.add('found');
  setTimeout(() => place.classList.remove('found'), MARK_MS);
}

/** `onChange(searching)` lets Setup swap its groups for the results. `panels` are the pop-ups. */
export function mountSearch({ ctx, groups, panels, onChange }) {
  const box = $('find-box');
  const list = $('find-list');
  let entries = [];
  let searching = false;

  function pick(entry) {
    clear();
    entry.open();
    if (entry.element) mark(entry.element);
  }

  function resultRow(entry) {
    const row = make('li');
    const button = make('button', 'setup-row');
    button.type = 'button';
    const words = make('span', 'setup-row-text');
    words.append(make('b', '', entry.name), make('span', 'dim', entry.place));
    button.append(words);
    loadView(icon('next'), button);
    button.addEventListener('click', () => pick(entry));
    row.append(button);
    return row;
  }

  function paint() {
    const query = box.value.trim();
    if (query && !searching) entries = catalogue({ groups, panels, stage: ctx.stage });
    const found = query ? search(entries, query) : [];
    list.replaceChildren(...found.map(resultRow));
    list.hidden = !found.length;
    $('find-none').hidden = !query || found.length > 0;
    $('find-clear').hidden = !box.value;
    setText($('find-count'), !query ? '' : found.length ? `${found.length} found` : 'Nothing found');
    $('find-results').scrollTop = 0;
    if (searching === Boolean(query)) return;
    searching = Boolean(query);
    $('find-results').hidden = !searching;
    onChange(searching);
  }

  function clear() {
    box.value = '';
    paint();
  }

  const buttons = () => [...list.children].map((row) => row.children[0]);
  function step(event, by) {
    const all = buttons();
    if (!all.length) return;
    event.preventDefault();
    const to = all.indexOf(document.activeElement) + by;
    (all[Math.min(to, all.length - 1)] ?? box).focus();
  }

  box.addEventListener('input', paint);
  $('find-clear').addEventListener('click', () => {
    clear();
    box.focus();
  });
  for (const element of [box, list]) {
    element.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') step(event, 1);
      else if (event.key === 'ArrowUp' && element === list) step(event, -1);
      else if (event.key === 'Enter' && element === box) {
        event.preventDefault(); // or the same press would also work what the result puts the keyboard on
        buttons()[0]?.click();
      }
      else if (event.key === 'Escape' && box.value) {
        event.preventDefault();
        event.stopPropagation(); // the first Escape ends the search, the next closes Setup
        clear();
        box.focus();
      }
    });
  }
  document.addEventListener('keydown', (event) => {
    const shortcut = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k';
    const slash = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !typing(event.target);
    if (!shortcut && !slash) return;
    event.preventDefault();
    if (ctx.stage.now.setup === null || !ctx.isWide()) ctx.stage.openSetup('');
    box.focus();
    box.select();
  });

  return { get searching() { return searching; }, clear };
}
