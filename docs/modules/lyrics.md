# lyrics

Finds a song's words at LRCLIB (free, no account). Sends title, artist, album and length, nothing else, and only while a page is open and "Find lyrics online" (Setup, Common) is on.

- `new LyricsLookup({ file, fetch, now, enabled, version, timeoutMs, waitMs })`, `song(song)`, `current()` gives `{ key, status, lines: [{ at, text }], plain }`, events `change` and `problem`, `close()`.
- `status`: `timed`, `plain`, `instrumental`, `none`, `loading`, `off`, `error`.
- `lrc.js` reads timed text, `match.js` decides whether a result is the same song.
- Tests: `node --test modules/lyrics/tests/lyrics.test.js`.
