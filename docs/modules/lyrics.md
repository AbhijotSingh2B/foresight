# lyrics

Finds a song's words at LRCLIB (free, no account), sending title, artist, album and length. With `fallback` on (Setup, Common), a song without timed words there is also asked about at lrcmux (`lrcmux.js`), sending title and artist only. Nothing else is sent, and only while a page is open and "Find lyrics online" (Setup, Common) is on.

- Searches in steps until it has timed words: exact, all artists, first artist, title alone. A result needs the same title and one artist in common.
- `new LyricsLookup({ file, fetch, now, enabled, script, fallback, version, timeoutMs, waitMs })`; `script` (`any`, `native`, `roman`) picks the letters when both exist. `useUnconfirmed(on)` follows timing from another length, per song.
- It has `song(song)`, `current()` gives `{ key, status, lines: [{ at, text }], plain }`, events `change` and `problem`, `close()`.
- `status`: `timed`, `plain`, `instrumental`, `none`, `loading`, `off`, `error`.
- `shiftSong(ms)` saves this song's delay; `current().shift` gives it.
- `unconfirmed` is that other timing, sent beside plain words.
- `lrc.js` reads timed text, `match.js` decides whether a result is the same song, `answer.js` picks what to show, `script.js` tells the letters and spots garbled text (passed over).
- Tests: `node --test modules/lyrics/tests/lyrics.test.js`.
