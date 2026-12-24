# Page v3: the player

Status: waiting for the owner's OK. Nothing is built.
Look to match: the four stills in `2026-12-24-page-v3/` (`mockup.html` there is the throwaway drawing they came from: read exact sizes and colours from it, don't reuse its code).

## Why
The page should feel like a proper music app while a song plays, close to Apple's: large artwork, clear playback controls, smooth motion. Everything else stays out of the way until needed. It must be easy to change later.

## What the owner decided
- Match the stills faithfully, while keeping the code modular and easy to change.
- Artwork and playback controls are the main thing; other controls pop up.
- White and pink is the default. No "AI look": no purple gradients, gradient blobs, neon glow or glass.
- Backgrounds still follow the cover.
- Animated and smooth.
- Lyrics from LRCLIB. Allowed to send: song title, artist, album and length. Nothing else about the owner or the PC.
- A performance mode. A Pi template comes later, as its own piece of work.

This replaces two earlier decisions: "keep the phone layout as it is" and "preview buttons always showing".

## Not in this work
Light systems, the analyser, the flash limiter, WLED settings, the Pi template, new dependencies. The strip's default colour theme stays as it is.

## It has failed if
- the page differs from the stills in ways the owner notices
- a control the page has today can't be found
- the page flashes, or the real lights slow down because of the page
- changing one pop-up means editing the others

## Approaches
1. **Restyle today's page.** Quickest, but `controls.js` (578 lines), `style.css` (628 lines) and one large `index.html` stay tangled, so it stays hard to change.
2. **New page from self-contained pieces, in plain JS, reusing today's working logic** (socket, preview drawing, media controls, setup checks, timing). Picked: it fits the "easy to change" goal and the project's no-build rule.
3. **Move to Preact.** Tidy, but a new dependency, and the pieces are small enough without it.

The owner picked the look and asked for modular; choosing 2 is the builder's call.

## The screen
**PC (from 64 rem wide, checked at 1280 x 900).** Top line: name, strip status, Setup button. Left: artwork 27.5 rem square, title, artist, seek bar, back / play / next. Right: lyrics. Below, full width: the live strip. Bottom row: Style, Colours, Levels, Flashes, tempo, Lyrics; the four pads on the right.
With lyrics off or none found, the player moves to the centre.
Pop-ups open on the lyrics side and never cover the playback controls, strip or pads. The lyrics hide while one is open.

**Phone (375 wide).** Artwork 20 rem, title, artist, seek, controls, strip, pads, then a bar: Style, Colours, Levels, Flashes, Lyrics. Setup is the button at the top right. Pop-ups are sheets from the bottom: the artwork shrinks to the top, and controls and strip stay visible. Lyrics take over the artwork's place. Pads are hidden while lyrics or a sheet is open.

**In between (40 to 64 rem), and short windows.** The phone layout, centred, with the artwork sized to fit the height. The page may scroll; the pads and bar stay reachable.

**One pop-up at a time.** Close by its button, a press outside, Escape or, on the phone, a swipe down. Focus moves in and returns to the button. The keys Space, B, C, D and T work as today.

**Setup** opens over the player: a list with grouped rows on the phone, a side list plus groups on the PC, in the same colours. Same seven groups, same settings; "Lights" is called "Light details".

### Where every current control goes
| Today | v3 |
|---|---|
| Light style, why Auto chose it, Remember for this song | Style |
| Moment, effect, "Song learned", build-up | one status line in Style |
| Colour themes | Colours |
| Brightness, Energy | Levels |
| Strobe Off / Soft / Full, Strobe on drops, the 10-a-second warning, flash text | Flashes |
| BPM, Locked, beat dots, Tap tempo | Tempo (PC button). On the phone, inside Flashes |
| Live / Delayed, stream to the strip, preview look, diffuser, source, strip size, preview notes | Strip: opens by pressing the strip, on PC and phone; also in Setup |
| Pads, "Held, overriding" | pads; a held pad fills with the accent, and the text shows above the pads |
| "That wasn't a drop" | a small button above the pads while it applies |
| "Live only: not saved to song memory" | Setup, by the song memory switch |
| Connection banner, Setup reminder | one line under the top line, only when needed |
| Reset buttons | in each pop-up's header, only when something differs from the default |
| Everything in Setup, version | Setup |

New in Setup: Lyrics on/off, Appearance (follow device / light / dark), Accent (match the cover / pink / blue / green / graphite), Performance, and the button order.

## Colours
- **Default:** page `#fdeaf0`, white cards, accent `#d92662`, ink `#1f1b1d`. Dark: page `#171415`, cards `#262123`, accent `#ff7ba6`.
- **With artwork:** one flat page tint and one accent, worked out from the cover's 32 by 32 copy (extend `art-colors.js`). The tint is light (or near-black in dark). The accent is the cover's strongest usable colour, darkened or lightened until it has at least 4.5:1 contrast on both the card and the page. Covers without real colour get a grey tint and an ink accent.
- **Without artwork:** pink, and a pink cover with a white music note. The six generated covers leave the page (builder's call; they stay in git history).
- Colours fade over about 900 ms on a song change. Only flat colours; shadows only under the artwork and pop-ups. Theme circles show the theme's real colours as solid slices.
- The strip preview keeps today's looks, drawn on the card colour, without the wires and black wall. A new "Dots" look matches the stills and is the default.
- **Text:** Apple's system font on Apple devices, Segoe UI Variable on Windows. Icons are our own drawings.

## Motion
- Pop-ups and sheets spring in (about 350 ms) and leave faster (about 200 ms). A sheet follows the finger.
- Artwork crossfades and scales slightly on a new song; it shrinks and grows between the player, lyrics and sheets as one moving piece.
- The current lyric line glides to the middle. Switches, sliders and selections ease; buttons press in slightly.
- Only the tempo dots follow the beat. The page background never pulses or flashes.
- Only `transform` and `opacity` move (colour fades aside), with the browser's own animation tools. A new press can interrupt any animation.
- With the device's reduced-motion setting: short fades only.

## Lyrics
A new server module, `modules/lyrics`, built like `modules/genre` (own queue, cache, timeout, switch) and reusing its title cleaning. The page never contacts LRCLIB itself.
- **When:** once per new song, after it has played 3 s, so skipping through songs asks nothing. Never for the demo track, clips under 45 s, or songs without an artist.
- **What is sent:** title, artist, album and length, plus `WLEDLightShow/<version>` as the app name. LRCLIB also asks for a project link or email: we have no public link and send no email, so only the name goes.
- **Matching:** the exact lookup (`/api/get`) when album and length are known, otherwise search. Accept a search result only if title and artist match after cleaning and the length is within 3 s; prefer timed lyrics.
- **Keeping:** `data/lyrics.json`, this PC only, at most 500 songs (oldest out). "Nothing found" is asked again after 7 days. Lyrics never go in the event log or console.
- **Limits:** one request at a time, 10 s timeout, wait and back off after errors or a "too many requests" answer.
- **Message:** `{ type: 'lyrics', key, status, lines, plain }` on change and after `hello`. `status` is `off`, `loading`, `timed`, `plain`, `instrumental`, `none` or `error`; `lines` is `[{ at, text }]`. The page ignores a `key` that isn't the current song. Setting: `{ type: 'lyricsLookup', on }`, PC only, on by default.
- **Following the song:** position heard = `state.song.elapsed` minus `state.delay.active`, moved on between states as the seek bar is. Seeking and pausing just work. Pressing a line seeks there when the player allows it.
- **Untimed lyrics:** scroll by hand, no highlighted line. **None, instrumental or error:** the player stays centred and the Lyrics button says why.
- Lyrics are copyrighted: shown for personal use, not copied or shared by the app. Text is always inserted as plain text, never as HTML.

## Performance mode
Per device, saved in the browser: **Auto** (default), **Full**, **Light**.
- **Light:** no motion, colour changes are instant, the preview runs at 10 pictures a second or can be turned off.
- **Auto:** starts Full. If more than a fifth of frames take over 25 ms in two 5 s checks in a row while the page is visible, it switches to Light until the page is reloaded and says so once.
- **Less data for every mode:** the page tells the server which strip views it shows and how fast: `{ type: 'preview', views, fps }` (`fps` 0, 10 or 40). Today both the planned and simulated pictures go to every page, about 80 a second, though usually one is shown. A page that never sends this gets what it gets today.
- The real lights always run at their full rate.
- Goal: no more main-thread time on the PC than today's page (about 3%, `docs/performance-audit.md`). The iPhone has never been measured; measure it with the owner before going live.

## How it is built
```
modules/web/
  index.html          shell with empty places only
  css/                tokens.css (every colour, size, radius, duration), base.css, layout.css
  core/               socket, settings, colours from the cover, motion, performance, open pop-up
  ui/                 shared pieces: sheet, switch, slider, segmented, list row, button
  player/  lyrics/  strip/  pads/
  panels/             style/ colours/ levels/ flashes/ tempo/ strip/ + index.js + _template/
  setup/              one folder per group + index.js
```
Rules that keep it easy to change:
- **One folder per piece** with its own JS and CSS. A piece never reaches into another; it gets state and sends messages through `core`.
- **One shape for every pop-up:** `{ id, name, icon, places, mount(element, context) }`, returning `{ update(state), destroy() }`. Adding one means a folder, copied from `_template`, plus one line in `panels/index.js`. The buttons, sheet, focus and motion come for free.
- **Colours, sizes and durations only in `tokens.css`.** A test fails on a raw colour elsewhere in the page's CSS.
- Sizes in rem, files under about 200 lines, no build step, no new packages.
- Move working logic instead of rewriting it (preview maths, timing, microphone sync, QR, segments, setup checks). Delete old files once nothing uses them.
- `dev/fake-server.js` gains made-up lyrics, covers and the new messages, so every screen can be seen without the show or the internet.
- Button order and hidden buttons: drag in Setup, or up/down buttons for the keyboard; saved per device.

## Checks
- **Look:** screenshots of the real page beside the four stills, at 1280 x 900 and 375 x 812, light and dark, plus 768 wide. Differences are fixed or listed for the owner.
- **Tests:** lyrics matching, timing (with Delayed mode, pause and seek), cache, switch and "nothing extra is sent"; accent contrast over many covers; every current control present; pop-up shape; preview rate per page, with the light loop unaffected; Auto performance switching.
- **By hand:** keyboard only, reduced motion, long titles, Punjabi and other scripts, missing artwork, lost connection.
- `npm test` once at the end, with the red/green check from `CLAUDE.md`.

## Order of work
1. Server: preview rate and `modules/lyrics`.
2. Shell, tokens, shared pieces, cover colours.
3. Player, strip, pads.
4. Pop-ups, then lyrics on the page.
5. Setup in the new look.
6. Motion, performance mode, comparison with the stills, removing the old page.
7. Docs: `CLAUDE.md` (map, and the privacy rule now allows LRCLIB as above), `docs/modules/web.md`, `server.md`, new `lyrics.md`.

All on `feat/page-v3`. The owner sees stills of the real page before it goes live, and it goes live in one step while no music plays, because a restart drops AirPlay.
