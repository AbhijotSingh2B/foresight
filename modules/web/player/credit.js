// Under a looked-up cover: where it came from. An Apple picture carries Apple's badge, linked to the song.
import { $, setText } from '../core/dom.js';

const SOURCES = {
  itunes: { site: /^https:\/\/(music|itunes)\.apple\.com\//, badge: true, note: 'Cover: iTunes lookup' },
  coverart: { site: /^https:\/\/musicbrainz\.org\//, badge: false, note: 'Cover: Cover Art Archive' },
};

/** { href, badge, note } for the song's cover, or null for the player's own. */
export function creditFor(song) {
  const { source, link } = song?.cover ?? {};
  const known = SOURCES[source];
  return known && known.site.test(link) ? { href: link, badge: known.badge, note: known.note } : null;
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
      box.hidden = !credit;
      document.body.toggleAttribute('data-credit', Boolean(credit));
      if (!credit) return;
      for (const link of box.querySelectorAll('a')) link.href = credit.href;
      $('credit-badge').hidden = !credit.badge;
      setText($('credit-note'), credit.note);
    },
  };
}
