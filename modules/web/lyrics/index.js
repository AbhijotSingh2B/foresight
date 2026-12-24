// The words beside the artwork (on a phone, in its place). The line being sung glides to the middle.
import { $, make } from '../core/dom.js';
import { loadView } from '../core/markup.js';
import { enter, leave } from '../core/motion.js';
import { heardAt, lineAt, whyNoLyrics } from './follow.js';
import view from './view.js';

const NEAR = 2; // lines shown before and after the current one

export function mount(ctx) {
  const box = $('lyrics');
  loadView(view, box);
  const track = $('lyric-track');
  let lyrics = { key: null, status: 'none', lines: [], plain: [] };
  let songKey = null;
  let rows = []; // one element per line; null for a gap in the singing
  let current = null;
  let delay = null;

  const ready = () => lyrics.key === songKey && ['timed', 'plain'].includes(lyrics.status);

  function timedRow({ at, text }) {
    if (!text) return null;
    const row = make('li');
    const button = make('button', 'lyric', text);
    button.type = 'button';
    button.addEventListener('click', () => {
      if (ctx.playback.canSeek) ctx.playback.seekTo(at + (Number(delay?.active) || 0));
    });
    row.append(button);
    return row;
  }

  function build() {
    const timed = lyrics.status === 'timed';
    rows = !ready() ? [] : timed ? lyrics.lines.map(timedRow) : lyrics.plain.map((text) => make('li', text ? 'lyric' : 'gap', text));
    track.replaceChildren(...rows.filter(Boolean));
    track.style.transform = '';
    box.dataset.kind = lyrics.status;
    box.scrollTop = 0;
    current = null;
    ctx.stage.setLyricsAvailable(rows.some(Boolean));
    follow();
  }

  function follow() {
    if (box.hidden || lyrics.status !== 'timed' || !rows.length) return;
    const position = ctx.playback.position;
    const at = position === null ? -1 : lineAt(lyrics.lines, heardAt(position, delay));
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
