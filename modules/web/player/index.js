// The artwork, title, seek bar and playback buttons.
import { $, setText } from '../core/dom.js';
import { loadView } from '../core/markup.js';
import { songText } from '../core/status.js';
import { createArt } from './art.js';
import { createTransport } from './transport.js';
import view from './view.js';

export function mount(ctx) {
  loadView(view, $('player'));
  const art = createArt({ onPixels: (pixels) => ctx.theme.setCover(pixels) });
  const transport = createTransport({ send: (message) => { ctx.onMedia?.(); ctx.send(message); } });
  // Other pieces (the lyrics) follow the song and seek in it through this.
  ctx.playback = transport;

  return {
    state(state) {
      const song = songText(state);
      const title = $('song-title');
      setText(title, song.title);
      title.title = song.title;
      setText($('song-artist'), song.artist);
      $('song-artist').title = [song.artist, song.album].filter(Boolean).join(', ');
      art.apply(state.song);
      transport.apply(state);
    },
    tick: (now) => transport.tick(now),
  };
}
