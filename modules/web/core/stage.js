import { load, save } from './store.js';

/**
 * What is open: at most one pop-up, or the lyrics, or Setup. Beside the player there is room for one thing, so an
 * open pop-up hides the lyrics and closing it brings them back. On a wide page the lyrics are on by default.
 */
export function createStage({ isWide = () => true, onChange = () => {} } = {}) {
  let panel = null;
  let setup = null; // null, or the open Setup group ('' is the list)
  let wideLyrics = load('lyricsOpen', true) !== false;
  let phoneLyrics = false;
  let available = false; // there are lyrics to show

  function view() {
    const wanted = isWide() ? wideLyrics : phoneLyrics;
    const lyrics = wanted && available && !panel;
    return { panel, setup, lyrics, side: panel ? 'panel' : lyrics ? 'lyrics' : 'none' };
  }

  let last = view();
  function update() {
    const next = view();
    if (Object.keys(next).every((key) => next[key] === last[key])) return;
    const before = last;
    last = next;
    onChange(next, before);
  }

  return {
    get now() {
      return last;
    },
    openPanel(id) {
      panel = id;
      update();
    },
    togglePanel(id) {
      panel = panel === id ? null : id;
      update();
    },
    closePanel() {
      panel = null;
      update();
    },
    /** Shows or hides the lyrics; returns false when there are none to show. */
    toggleLyrics() {
      if (!available) return false;
      const showing = view().lyrics;
      panel = null;
      if (isWide()) save('lyricsOpen', (wideLyrics = !showing));
      else phoneLyrics = !showing;
      update();
      return true;
    },
    setLyricsAvailable(on) {
      available = on;
      update();
    },
    openSetup(group = '') {
      panel = null;
      setup = group;
      update();
    },
    closeSetup() {
      setup = null;
      update();
    },
    /** The window changed between phone and PC width. */
    refresh: update,
  };
}
