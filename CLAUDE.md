# Light show: guide for agents

A music-reactive light show. The PC listens to what's playing (Spotify, YouTube), decides lights 40 times a second, and sends them by DDP (UDP 4048) over Wi-Fi to an ESP32 running WLED 16 (for example 192.168.1.50, 30 LEDs, WS2812B). A plain-JS page on http://127.0.0.1:4100 controls it from the PC or a paired iPhone.

Read this file first, then only the module you're changing. `docs/modules/<module>.md` has that module's API (`server.md` also has the page/server messages); `docs/modules.md` is the short overview. Don't explore the tree with ls/find: the map is below.

## Map
| Folder | What it does |
|---|---|
| `main.js` | Starts everything; loads each module, any may be missing |
| `modules/audio` | Windows sound capture (Python helper `helper.py`, venv `%USERPROFILE%/.venvs/wled-lightshow`), VB-CABLE Delayed mode |
| `modules/listen` | Analyser: bands, tempo, moods, kicks/hits/drops, song parts (`sections.js`), notes (`notes.js`). Browser-safe |
| `modules/show` | Light systems (`systems/<id>/`: concert, legacy, drums, club, flow on `systems/base.js`), shared effects (`effects.js`, `director.js`), strobe, flash limiter (`limiter.js`), themes (incl. Auto: rule tables in `auto-theme.js`), ambient looks for silence (`ambient/`, one file each). Browser-safe |
| `modules/pick` | Auto: picks a system from genre tags and sound |
| `modules/genre` | MusicBrainz genre lookup (title + artist only, with the owner's OK; switch in Setup) |
| `modules/songs` | Now playing (Windows media session), song memory (`data/songs.json`) |
| `modules/lyrics` | Words of the song from LRCLIB (title, artist, album, length), then lrcmux (title, artist) when it has no timed words; switches in Setup |
| `modules/covers` | A sharper cover for the song from iTunes or the Cover Art Archive (title + artist; choice in Setup) |
| `modules/refine` | Studies a whole song after a play |
| `modules/server` | The 40 fps loop (`show-loop.js`), Auto/system choice, Delayed mode lookahead, websocket hub, phone pairing, event log |
| `modules/leds` | LED types, encoding, DDP, simulator. Browser-safe |
| `modules/wled` | Talks to the ESP32 (status, live view) |
| `modules/web` | The page (plain JS ES modules, no build): one folder per piece, pop-ups in `panels/`, Setup in `setup/`, every colour and size in `css/tokens.css`. Fake server: `modules/web/dev/fake-server.js` |

## Commands
- Run: `npm start` (the live show runs with `node --watch main.js` on port 4100; it restarts when files change).
- Tests: `npm test` (whole suite, parallel), `npm run test:quick` (skips tests named "... - slow"). While working, run only the test file you're changing (`node --test modules/<module>/tests/<file>.test.js`). Run "- slow" tests only for the case you're tuning. What to run at the end depends on the size of the change (see "Size the process to the change"). Never re-run the whole suite after each change.
- Work in a git worktree on a branch (`git worktree add ../WLED-<task> -b <branch>`, then link node_modules). Never merge into the live checkout by hand while the show runs: `--watch` restarts on every file write, so a merge with conflicts crashes the live show.
- Don't explore with ls/find/cd loops; the map above and `docs/modules.md` say where things are.
- Save tokens: read only the one `docs/modules/` file you need, grep then read line ranges in files over 300 lines, and print only failures from tests. After merging docs, check no section appears twice (`grep -c '^# ' docs/modules.md` must be 1).
- Page preview without the real show: `.claude/launch.json` entry `page-demo` (port 4190).
- Try a changed server without touching the live one: `SHOW_DATA=<a copy of data/ with output off> node main.js --port 4111 --no-open`.

## Size the process to the change
These override any skill or plugin.
- Small change (one module, clear request): just do it, no brainstorming or written plan. Run only the tests for what you changed. Run `npm test` only if it's needed: the change reaches other modules or shared code, or the specific tests don't cover it.
- Bug: find the cause before fixing, whatever the size.
- Refactor as you go, any size: leave the code you change easy to maintain (no duplication, clear names, small files and functions) with tests still passing. No separate large refactor unless the owner asks.
- Medium or big change (new feature, several modules, flash limiter, show loop): brainstorm and plan first, and run `npm test` once at the end. End with a red/green check: the tests for the change fail without it and pass with it.
- Extra agents and code review: only for risky changes or when the owner asks.

## Rules
- The owner keeps the live show running on port 4100 while you work. Never stop it, bind port 4100, or edit live files while it plays unless your task is to put something live.
- ESP32: never change WLED settings. Manual tests only with GET, live view and dim DDP.
- Sound: never record, store or print audio (feature traces are fine). Never change Windows sound settings, default devices or volume.
  Exception: the PC page's "Measure with microphone" (Light timing) may listen to the PC microphone, only while the owner runs it, and keeps only click times in memory. No microphone sound is stored, sent or printed, and nothing else may use the microphone without asking.
- No new dependencies or downloads without asking. Only `ws` is installed.
- Every flash goes through the limiter: off 3, soft 4, full 10 a second, for the whole strip and each quarter. Tests count flashes with an independent counter.
- Concert and Legacy have fingerprint tests; if a change is meant to alter them, say so and update the fingerprint.
- Personal data stays on this PC (`data/` is not in git). Only song title + artist may go to MusicBrainz, and only through the genre lookup or the Cover Art Archive cover lookup; to Apple (iTunes Search) only through the iTunes cover lookup (owner's OK). Title, artist, album and length may go to LRCLIB, and title and artist to lrcmux (owner's OK), only through the lyrics lookup.
- Page: plain JS, sizes in rem, no emojis, check 1280 wide and 375 (phone).
- Git: work on a branch, commit with a clear message, don't push unless the owner asks. The GitHub repo (`AbhijotSingh2B/foresight`) is public: no personal paths, addresses or names in files or commit messages.

## When a major version is pushed
Update the public side in the same push: README, the pictures in `docs/img`, the website (`docs/index.html`), the visitor docs (`docs/guide/*.html`), and the repo's description and topics. Check what goes online, setup steps and button names against the code. Take screenshots from the fake server with its made-up songs, never from the live show. Then look at the README on GitHub and at https://abhijotsingh2b.github.io/foresight/ (it rebuilds from `docs/` on every push). `docs/*.md` are developer notes, not the visitor docs.

## How to add things (modular)
- A light system: a folder `modules/show/systems/<id>/` with ONE file, `config.js`, default-exporting `{ id, name, description, kind, patterns, sliders: [{ id, label, min, max, step, default, hint }], create(options) }`, plus an `index.js` that re-exports it, listed in `systems/index.js`. Two kinds: `dependent` (a class extending `BaseSystem`, using the shared effects, strobe, limiter and themes: concert, club, drums, flow) and `independent` (its own engine: legacy, and Auto in `modules/pick/config.js`). Copy `systems/_template/config.js`. Easiest of all: a dependent config with no `create` and `look: { effects: [effect ids], strobe: { hits } }` is played by `ConfigSystem`. Sliders arrive as `options.sliders` and `setSliders(values)`; read them with `this.slider(id, fallback)` and make the default give identical output.
- An effect: today in `modules/show/effects.js`. Planned: one file per effect in `modules/show/effects/`, each exporting one entry `{ id, name, fit(music), render(out, ctx) }`, registered in one index. Same plan for strobe shapes. Ambient silence looks already follow it: `modules/show/ambient/<id>.js` exporting `{ id, name, render(out, ctx, state) }`, listed in `ambient/index.js` (dim, 3 to 12%, no flashes). Auto theme rules live only in `modules/show/auto-theme.js`.

## Where things are written down
- `docs/roadmap.md`: every future idea. `docs/to-fix.md`: known problems and reference songs. `docs/pick-up-tomorrow.md`: where work stopped.
- `docs/light-systems-design.md`: the systems and Auto rules.
