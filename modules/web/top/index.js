// The top line: the name, how the strip is doing, Setup, and one line below it when something is wrong.
import { $, make, setText } from '../core/dom.js';
import { loadView } from '../core/markup.js';
import { connectionText, delayIndicator, problems } from '../core/status.js';
import * as view from './view.js';

// What is wrong in bold, then what it means, quieter.
function bannerLine({ level, text }) {
  const [, what, rest] = /^(.+?\.)(?: (.+))?$/.exec(text) ?? [null, text, ''];
  const line = make('p', `banner-line ${level}`);
  line.append(make('strong', '', what), rest ? ` ${rest}` : '');
  return line;
}

export function mount(ctx) {
  loadView(view.bar, $('top'));
  loadView(view.notes, $('notes'));
  $('setup-open').addEventListener('click', () => ctx.stage.openSetup());
  const banner = $('banner');
  let connection = 'connecting';
  let state = null;
  let shownBanner = '';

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
    const list = problems(connection, state);
    const key = list.map((item) => item.id + item.text).join('|');
    if (key === shownBanner) return;
    shownBanner = key;
    banner.replaceChildren(...list.map(bannerLine));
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
