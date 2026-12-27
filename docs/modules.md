# How the modules fit together

The show is a line of small modules, each doing one job and handing its result to the next. This page is the overview; every module has its own page with the details.

Everything is plain JavaScript (ES modules, Node 22 or newer), with no build step and no TypeScript. Each module is a folder in `modules/` with one public entry, `index.js`. Other modules import only that entry. Tests sit in the module's `tests/*.test.js` and use `node:test`. The only npm dependency is `ws`, used by `server`.

**Browser-safe** modules (`listen`, `show`, `leds`, `layout`, `refine`) also run in iPhone Safari: no Node built-ins, no `Buffer`, no globals that Safari lacks.

| Module | Job | Runs in |
|---|---|---|
| `listen` | Audio samples to levels, beats, tempo and moments | PC + Safari |
| `show` | Musical events to LED colours, strobe, flash limit | PC + Safari |
| `leds` | LED types, DDP packets, ESP32 simulator | PC + Safari |
| `layout` | Segments and placement: the show line on the real LEDs | PC + Safari |
| `wled` | Talk to the real ESP32 | PC |
| `audio` | Capture PC sound | PC |
| `songs` | Now playing and song memory | PC |
| `files` | `LateFile`: saves a file now and then without holding up the 40 fps loop (event log, song memory). A crash loses at most about 30 s; the owner's own choices are saved within 2 s | PC |
| `refine` | Studies a whole song after it plays and makes its song map | PC + Safari |
| `server` | Joins modules, control API, page hosting, PIN | PC |
| `lyrics` | Finds the words of a song at LRCLIB | Node |
| `covers` | A sharper cover from iTunes or the Cover Art Archive | Node |
| `web` | Control page (static files) | Browser |

Data flow: `audio -> listen -> show -> leds -> wled`, with `songs` hinting `show`/`listen`, and `server` joining them.

All times are seconds. "Audio time" is samples received divided by sample rate. Levels are 0 to 1.

## Where each API is

Read only the file for the module you are changing: `docs/modules/<module>.md`.

- [listen](modules/listen.md)
- [show](modules/show.md)
- [leds](modules/leds.md)
- [layout](modules/layout.md)
- [wled](modules/wled.md)
- [audio](modules/audio.md)
- [songs](modules/songs.md)
- [refine](modules/refine.md)
- [server](modules/server.md)
- [airplay](modules/airplay.md)

`server` also holds the page/server messages, light timing and sync check, and the LedFx comparison. Add new notes to the module's own file, never here.
