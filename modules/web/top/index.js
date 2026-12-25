// The top line: the name, how the strip is doing, Setup, and one line below it when something is wrong.
import { $, make, setText } from '../core/dom.js';
import { createDismissed } from '../core/dismissed.js';
import { loadView } from '../core/markup.js';
import { connectionText, delayIndicator, problems } from '../core/status.js';
import * as view from './view.js';

// What is wrong in bold, then what it means, quieter.
function bannerLine({ level, text }, onDismiss) {
  const [, what, rest] = /^(.+?\.)(?: (.+))?$/.exec(text) ?? [null, text, ''];
  const line = make('p', `banner-line ${level}`);
  const words = make('span', 'banner-text');
  words.append(make('strong', '', what), rest ? ` ${rest}` : '');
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
    if (key === shownBanner) return;
    shownBanner = key;
    banner.replaceChildren(...list.map((problem) => bannerLine(problem, known ? () => dismiss(problem) : null)));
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
