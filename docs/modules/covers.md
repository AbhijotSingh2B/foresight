# covers

A sharper cover for the playing song, from the one source chosen in Setup (Cover pictures from): `itunes` (default), `coverart` or `player` (nothing is sent).

- `new CoverLookup({ dir, source, version, musicbrainz })`: `song(song)` as often as you like (asks after 3 s, once per song), `current()` = `{ key, source, art: '/art/<hash>', link }` or null, `artFor(hash)`, `again()`, `source` setter, events `change` and `problem`.
- `sources.js`: iTunes Search (title and artist; 1200 px) and MusicBrainz recording search then the Cover Art Archive by release group. When iTunes' song search has no match, the first credited artist's own songs (200 at most) are matched the same way. A result must agree on title, artist and length (3 s); the player's album decides between releases.
- `store.js`: saved in `data/covers/`, keyed by source, at most 200 MB; misses are remembered for 7 days.
- MusicBrainz is asked through the genre lookup's `turn()`, so both keep to one rate limit.
- The server puts the cover into `state.song.art` with `state.song.cover = { source, link }`; the page (`web/player/credit.js`) shows where it came from. An iTunes cover always carries Apple's "Listen on Apple Music" badge at 30 px or more, linked to the song: Apple's terms require it. The badge file is Apple's and must not be redrawn.
