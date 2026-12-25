// The top line: the logo, how the strip is doing, and Setup. When something is wrong a small button says so; it opens a
// card with what it means. Nothing on the page moves for it.
import { $, make, setText } from '../core/dom.js';
import { createDismissed } from '../core/dismissed.js';
import { loadView } from '../core/markup.js';
import { connectionText, delayIndicator, problems } from '../core/status.js';
import * as view from './view.js';

// What is wrong in bold, then what it means, quieter.
function noticeLine({ level, text }, onDismiss) {
  const [, what, rest] = /^(.+?\.)(?: (.+))?$/.exec(text) ?? [null, text, ''];
  const line = make('p', 'notice');
  line.dataset.level = level;
  const words = make('span', 'notice-text');
  words.append(make('strong', '', what));
  if (rest) words.append(make('span', 'dim', rest));
  line.append(words);
  if (onDismiss) {
    const close = make('button', 'dismiss');
    close.type = 'button';
    close.setAttribute('aria-label', `Dismiss: ${what}`);
    close.addEventListener('click', onDismiss);
    line.append(close);
  }
  return line;
}

export function mount(ctx) {
  loadView(view.bar, $('top'));
  loadView(view.notes, $('notes'));
  $('setup-open').addEventListener('click', () => ctx.stage.openSetup());
  const banner = $('banner');
  const dismissed = createDismissed('closedNotices');
  let connection = 'connecting';
  let state = null;
  let shownBanner = '';
  let open = false;
  let urgent = false;
  let found = [];

  /** Shows the button for what is wrong, here or in Setup, and the card when it is open. */
  function paintNotices() {
    const inSetup = !$('setup-nudge').hidden;
    const count = found.length + (inSetup ? 1 : 0);
    if (!count) open = false;
    const button = $('notes-open');
    button.hidden = !count;
    button.dataset.level = urgent ? 'error' : 'warn';
    button.setAttribute('aria-expanded', String(open || urgent));
    setText($('notes-label'), found[0]?.short ?? (inSetup ? 'Check setup' : ''));
    $('notes-count').hidden = count < 2;
    setText($('notes-count'), String(count));
    $('conn-text').hidden = found.some((item) => item.short === $('conn-text').textContent);
    $('notes').hidden = !count || !(open || urgent);
  }

  function toggle(on) {
    if (open === on) return;
    open = on;
    paintNotices();
  }
  $('notes-open').addEventListener('click', () => toggle(!open));
  $('setup-nudge-open').addEventListener('click', () => toggle(false));
  document.addEventListener('pointerdown', (event) => { if (!event.target?.closest?.('#notes, #notes-open')) toggle(false); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') toggle(false); });
  ctx.onSetupNotice = paintNotices;

  function dismiss(problem) {
    dismissed.add(problem);
    paint();
    $('setup-open').focus({ preventScroll: true });
  }

  function paint() {
    const { text, level } = connectionText(connection, state);
    setText($('conn-text'), text);
    $('conn-text').dataset.level = level;
    const delay = ctx.isPhone() ? null : delayIndicator(state?.delay);
    $('delay-ind').hidden = !delay;
    if (delay) {
      setText($('delay-ind'), delay.text);
      $('delay-ind').title = delay.title;
      $('delay-ind').dataset.level = delay.level;
    }
    // Without the server nothing works, so that notice stays; and nothing is known yet about the others.
    const known = connection !== 'connecting' && connection !== 'lost' && state;
    const list = known ? dismissed.open(problems(connection, state)) : problems(connection, state);
    const key = list.map((item) => item.id + item.text).join('|');
    found = list.filter((item) => item.short);
    urgent = connection === 'lost';
    paintNotices();
    if (key === shownBanner) return;
    shownBanner = key;
    banner.replaceChildren(...list.map((problem) => noticeLine(problem, known ? () => dismiss(problem) : null)));
    banner.hidden = list.length === 0;
    banner.setAttribute('role', connection === 'lost' ? 'alert' : 'status');
  }
  paint();

  return {
    online(next) {
      connection = next;
      paint();
    },
    state(next) {
      state = next;
      paint();
    },
  };
}
