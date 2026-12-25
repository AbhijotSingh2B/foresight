// The words beside the artwork (on a phone, in its place). The line being sung glides to the middle.
import { $, make, setText } from '../core/dom.js';
import { loadView } from '../core/markup.js';
import { enter, leave } from '../core/motion.js';
import { heardAt, lineAt, scriptLang, shown, whyNoLyrics } from './follow.js';
import view from './view.js';

const NEAR = 2; // lines shown before and after the current one
const TIP_MS = 3500; // how long the note stays after a tap, where there is no hovering
const TIPS = {
  false: 'Unconfirmed timing: from a version with a different length. Press to use it.',
  true: 'Unconfirmed timing is on. Press to show the words only.',
};

function inItsLanguage(element, text) {
  const lang = scriptLang(text);
  if (lang) element.lang = lang;
  return element;
}

export function mount(ctx) {
  const box = $('lyrics');
  loadView(view, box);
  const track = $('lyric-track');
  const timing = $('lyric-timing');
  const tip = $('lyric-tip');
  let tipTimer = null;
  let lyrics = { key: null, status: 'none', lines: [], plain: [] };
  let songKey = null;
  let words = { status: 'none', lines: [], plain: [] }; // what is drawn
  let rows = []; // one element per line; null for a gap in the singing
  let current = null;
  let delay = null;

  const ready = () => lyrics.key === songKey && ['timed', 'plain'].includes(lyrics.status);

  timing.addEventListener('click', () => {
    ctx.send({ type: 'lyricsTiming', on: !lyrics.useUnconfirmed });
    tip.dataset.show = 'true';
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => delete tip.dataset.show, TIP_MS);
  });

  function offerTiming() {
    const offered = ready() && Boolean(lyrics.unconfirmed);
    timing.hidden = !offered;
    const on = Boolean(lyrics.useUnconfirmed);
    timing.setAttribute('aria-pressed', String(on));
    setText(tip, offered ? TIPS[on] : '');
    box.dataset.offer = String(offered);
  }

  function timedRow({ at, text }) {
    if (!text) return null;
    const row = make('li');
    const button = make('button', 'lyric', text);
    button.type = 'button';
    button.addEventListener('click', () => {
      if (ctx.playback.canSeek) ctx.playback.seekTo(at + (Number(delay?.active) || 0));
    });
    row.append(button);
    return inItsLanguage(row, text);
  }

  function build() {
    words = shown(lyrics);
    const plainRow = (text) => inItsLanguage(make('li', text ? 'lyric' : 'gap', text), text);
    rows = !ready() ? [] : words.status === 'timed' ? words.lines.map(timedRow) : words.plain.map(plainRow);
    offerTiming();
    track.replaceChildren(...rows.filter(Boolean));
    track.style.transform = '';
    box.dataset.kind = words.status;
    box.scrollTop = 0;
    current = null;
    ctx.stage.setLyricsAvailable(rows.some(Boolean));
    follow();
  }

  function follow() {
    if (box.hidden || words.status !== 'timed' || !rows.length) return;
    const position = ctx.playback.position;
    const at = position === null ? -1 : lineAt(words.lines, heardAt(position, delay));
    if (at === current) return;
    current = at;
    // In a gap nothing is lit, and the line before it stays in the middle.
    let middle = Math.max(0, at);
    while (middle > 0 && !rows[middle]) middle--;
    if (!rows[middle]) middle = rows.findIndex(Boolean);
    const shown = rows.filter(Boolean);
    const centre = shown.indexOf(rows[middle]);
    shown.forEach((row, i) => {
      row.dataset.near = String(Math.abs(i - centre) <= NEAR);
      row.classList.toggle('on', row === rows[at]);
    });
    const line = rows[middle];
    track.style.transform = `translateY(${Math.round(box.clientHeight / 2 - line.offsetTop - line.offsetHeight / 2)}px)`;
  }

  /** Lays the lines out again after the box changed size or came back on screen. */
  function recentre() {
    current = null;
    follow();
  }
  new ResizeObserver(recentre).observe(box);

  ctx.lyrics = { why: () => (lyrics.key === songKey ? whyNoLyrics(lyrics.status) : whyNoLyrics('loading')) };

  return {
    message(message) {
      if (message.type !== 'lyrics') return;
      lyrics = message;
      build();
    },
    state(state) {
      delay = state.delay;
      const key = state.song?.key ?? null;
      if (key === songKey) return;
      songKey = key;
      build();
    },
    stage(now, before) {
      if (now.lyrics === before.lyrics) return;
      if (now.lyrics) {
        box.hidden = false;
        recentre();
        enter(box, 'translateY(0.75rem)');
      } else if (now.panel || !ctx.isWide()) box.hidden = true; // its place is needed at once
      else leave(box, 'translateY(0.5rem)');
    },
    tick: follow,
  };
}
