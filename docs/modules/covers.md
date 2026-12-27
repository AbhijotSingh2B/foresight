# covers

A sharper cover for the playing song, from the source chosen in Setup (Cover pictures from): `youtube` (default: YouTube Music, then iTunes when it has no match or is resting), `itunesonly`, `coverart` or `player` (nothing is sent).

- `new CoverLookup({ dir, source, version, musicbrainz })`: `song(song)` as often as you like (asks after 3 s, once per song), `current()` = `{ key, source, art: '/art/<hash>', link }` or null, `artFor(hash)`, `again()`, `source` setter, events `change` and `problem`.
- `sources.js`: iTunes Search (title and artist; 1200 px); YouTube Music's own web search (unofficial: no account, cookies or key; redirects are not followed; refused (401, 403, 429) rests it an hour); MusicBrainz recording search then the Cover Art Archive by release group. When iTunes' song search has no match, the first credited artist's own songs (200 at most) are matched the same way. A result must agree on title, artist and length (3 s); the player's album decides between releases.
- `store.js`: saved in `data/covers/`, keyed by source, at most 200 MB; misses are remembered for 7 days.
- MusicBrainz is asked through the genre lookup's `turn()`, so both keep to one rate limit.
- The server puts the cover into `state.song.art` with `state.song.cover = { source, link }`. The page (`web/player/credit.js`) shows a small Apple logo in the bottom right corner of an iTunes cover, linked to the song, a note under a Cover Art Archive one and nothing for YouTube. The logo (`web/badges/apple-logo.png`) is Apple's trademark, used at the owner's choice; Apple's guidelines do not allow it as a link mark, so ask before publishing it.
