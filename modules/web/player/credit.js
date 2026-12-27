// Where a looked-up cover came from. An iTunes picture carries Apple's icon in its corner, linked to the song.
import { $, setText } from '../core/dom.js';

const SOURCES = {
  itunes: { site: /^https:\/\/(music|itunes)\.apple\.com\//, mark: true, note: '' },
  coverart: { site: /^https:\/\/musicbrainz\.org\//, mark: false, note: 'Cover: Cover Art Archive' },
};

/** { href, mark, note } for the song's cover, or null when there is nothing to show. */
export function creditFor(song) {
  const { source, link } = song?.cover ?? {};
  const known = SOURCES[source];
  return known && known.site.test(link) ? { href: link, mark: known.mark, note: known.note } : null;
}

export function createCredit() {
  const box = $('art-credit');
  let shown;
  return {
    apply(song) {
      const credit = creditFor(song);
      const key = JSON.stringify(credit);
      if (key === shown) return;
      shown = key;
      const mark = $('art-mark');
      const note = $('credit-note');
      mark.hidden = !credit?.mark;
      box.hidden = !credit?.note;
      document.body.toggleAttribute('data-credit', !box.hidden);
      if (!credit) return;
      mark.href = note.href = credit.href;
      setText(note, credit.note);
    },
  };
}
