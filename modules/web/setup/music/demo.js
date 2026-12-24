import { $, setText } from '../../core/dom.js';

/** The demo track, for trying the lights without any music. It plays through this PC. */
export function createDemo() {
  const demo = new Audio();
  const button = $('demo-button');
  const note = $('demo-note');

  function show(playing, message) {
    setText(button, playing ? 'Stop demo track' : 'Play demo track');
    button.setAttribute('aria-pressed', String(playing));
    setText(note, message);
  }
  button.addEventListener('click', async () => {
    if (!demo.paused) {
      demo.pause();
      return show(false, '');
    }
    demo.src = '/demo.wav';
    // The PC sees this title as the playing song and knows not to remember it.
    if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Foresight demo track' });
    try {
      await demo.play();
      show(true, 'Playing through this PC.');
    } catch {
      show(false, 'The demo track could not be played.');
    }
  });
  demo.addEventListener('ended', () => show(false, ''));
}
