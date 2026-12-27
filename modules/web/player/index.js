// The artwork, title, seek bar and playback buttons.
import { $, setText } from '../core/dom.js';
import { loadView } from '../core/markup.js';
import { songText } from '../core/status.js';
import { createArt } from './art.js';
import { createCredit } from './credit.js';
import { createCoverBackdrop } from './backdrop.js';
import { createTransport } from './transport.js';
import view from './view.js';

export function mount(ctx) {
  loadView(view, $('player'));
  const backdrop = createCoverBackdrop();
  const art = createArt({
    onPixels(pixels, image) {
      backdrop.set(pixels && image);
      backdrop.draw();
    },
  });
  const credit = createCredit();
  const transport = createTransport({ send: (message) => { ctx.onMedia?.(); ctx.send(message); } });
  // Other pieces (the lyrics) follow the song and seek in it through this.
  ctx.playback = transport;

  const cover = $('art');
  const again = $('art-again');
  let hide = null;
  // Without a mouse, a tap on the artwork shows the button for a moment.
  cover.addEventListener('click', () => {
    cover.toggleAttribute('data-show', true);
    clearTimeout(hide);
    hide = setTimeout(() => cover.toggleAttribute('data-show', false), 3000);
  });
  again.addEventListener('click', () => {
    again.toggleAttribute('data-turned');
    ctx.send({ type: 'media', action: 'cover' }); // not through the player: nothing changes in the music
    art.again();
    ctx.toast('Getting the cover again.');
  });

  return {
    state(state) {
      const song = songText(state);
      const title = $('song-title');
      setText(title, song.title);
      title.title = song.title;
      setText($('song-artist'), song.artist);
      $('song-artist').title = [song.artist, song.album].filter(Boolean).join(', ');
      art.apply(state.song);
      credit.apply(state.song);
      transport.apply(state);
    },
    theme: () => backdrop.draw(),
    tick: (now) => transport.tick(now),
  };
}
