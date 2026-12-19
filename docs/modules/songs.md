# songs

```js
const n = new NowPlaying();     // EventEmitter 'change'; n.current = { key, title, artist, duration, position, playing } | null
n.positionAt(Date.now())        // seconds, or null if unknown
n.control('toggle' | 'next' | 'back' | 'seek', seconds)  // line sent to the player, or null
```

`current` also has `seekable`, `canNext`, `canPrev` (from the session's playback controls). `control` writes one line to the watcher's stdin (`toggle`, `next`, `prev`, `seek <100 ns ticks>`), which calls `TryTogglePlayPauseAsync`, `TrySkipNextAsync`, `TrySkipPreviousAsync` or `TryChangePlaybackPositionAsync` on the current session and answers with a fresh snapshot at once (no new PowerShell per press). `back` sends `seek 0` when the song is more than 3 s in (and seekable), otherwise `prev`. A seek sets the position at once and ignores stale reports for 1.5 s. `seek` events (`{ position, key, manual }`) fire for our own seeks and for any jump over 2 s in the player's position. The show loop answers a seek by letting a remembered drop play again, and the refiner drops its partial recording (`seeked()`); the event log gets `Seeked to m:ss`.

```js
const m = new SongMemory(file);
m.recordDrop(key, position, { manual }); m.removeDropNear(key, position); m.recordTempo(key, bpm);
m.get(key)                      // { bpm, plays, drops: [{ at, seen, manual }] } | null
m.nextDrop(key, position)       // { in: seconds } | null, including drops up to 0.4 s ago
```

Song data stays on this PC in `data/`.

`m.saveMap(key, map)` stores a song map from `refine`. `m.get(key).map` returns it. When a map exists, `nextDrop` uses the map's drops plus manual drops, minus rejected ones, instead of live-detected drops. A map only replaces an older one if its `coverage` is at least 90% of the old map's.
