# songs

```js
const n = new NowPlaying();     // EventEmitter 'change'; n.current = { key, title, artist, album, source, art, duration, position, playing, ... } | null
n.positionAt(Date.now())        // seconds, or null if unknown
n.control('toggle' | 'next' | 'back' | 'cover' | 'seek', seconds)  // line sent to the player, or null
```

`current` also has `seekable`, `canNext`, `canPrev` (from the session's playback controls). `control` writes one line to the watcher's stdin (`toggle`, `next`, `prev`, `cover` (reads the cover again, as for a new song), `seek <100 ns ticks>`), which calls `TryTogglePlayPauseAsync`, `TrySkipNextAsync`, `TrySkipPreviousAsync` or `TryChangePlaybackPositionAsync` on the current session and answers with a fresh snapshot at once (no new PowerShell per press). `back` sends `seek 0` when the song is more than 3 s in (and seekable), otherwise `prev`. A seek sets the position at once and ignores stale reports for 1.5 s. `seek` events (`{ position, key, manual }`) fire for our own seeks and for any jump over 2 s in the player's position. The show loop answers a seek by letting a remembered drop play again, and the refiner drops its partial recording (`seeked()`); the event log gets `Seeked to m:ss`.

```js
const m = new SongMemory(file);
m.recordDrop(key, position, { manual }); m.removeDropNear(key, position); m.recordTempo(key, bpm);
m.get(key)                      // { bpm, plays, drops: [{ at, seen, manual }] } | null
m.nextDrop(key, position)       // { in: seconds } | null, including drops up to 0.4 s ago
```

Song data stays on this PC in `data/`.

`m.saveMap(key, map)` stores a song map from `refine`. `m.get(key).map` returns it. When a map exists, `nextDrop` uses the map's drops plus manual drops, minus rejected ones, instead of live-detected drops. A map only replaces an older one if its `coverage` is at least 90% of the old map's.

## Sources and cover art
A song under 45 s, or titled `DEMO_TITLE` (the page's own demo track), has `clip: true`: shown, never remembered or looked up. `song.album` is a string or null, `song.source` is `'pc'` or `'airplay'`, `song.art` is `'/art/<hash>'` or null (in `state` and `hello`). `new NowPlaying({ source, external })`: `external: true` starts no watcher; `feed(info | null)` hands in snapshots (AirPlay), `setArt(Buffer | null)` sets the cover. `artFor(hash)` gives `{ type, bytes }`.
`NowSource({ pc, air })` (`source.js`) has the NowPlaying interface and picks the player: AirPlay while its song plays; the Windows session when AirPlay has no song, or its song is paused while the PC player plays (a paused AirPlay song with nothing else playing stays shown). `change` is emitted when the shown song changes; `seek` only from the shown player; `control` and `positionAt` go to it. The server builds it when AirPlay and `NowSource` exist.
`art.js`: `ArtStore` keeps one image in memory (never on disk): JPEG or PNG by first bytes only, at most 1 MB, address `/art/` plus 16 hex of its SHA-256. `watch.ps1` reads the media session thumbnail when the song changes and again a few times in the next 30 s (`$artChecks`; Chrome changes the title first and the picture later, so the first one can be the last song's), sending only a picture that differs, without waiting (it checks each second whether the open finished, gives up after 8 s, reads at most 1 MB) and sends one extra line `{ art: base64, title, artist }`; `NowPlaying` keeps it only if title and artist still match the current song. The opened stream is a bare COM object in PowerShell (`$stream.Size` is null), so its size and bytes are read through the Windows interfaces. Checked with Chrome playing (2026-12-24).
