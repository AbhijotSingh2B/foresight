# web

The control page: plain JS ES modules, no build. `index.html` holds only the places; `main.js` starts the shared parts, mounts every piece and passes each server message to all of them.

| Folder | What is in it |
|---|---|
| `css/` | `tokens.css` (every colour, size, duration), `base.css` (buttons, switches, sliders), `layout.css` (where pieces sit), `backdrop.css` (what lies behind the page) |
| `core/` | Shared logic: socket, settings, theme, stage (what is open), motion, performance, icons, store |
| `ui/` | Shared controls: segmented choice, sheet, slider, switch, toast |
| `top/` `player/` `lyrics/` `strip/` `pads/` | One piece each. `lyrics/`: `follow.js` (which line, gaps), `dots.js`, `delay.js` (the delay menu) |
| `waiting/` | In Delayed mode, counts down to when a pause, skip or jump is heard and lit |
| `panels/` | The pop-ups, one folder each, and the button row |
| `setup/` | Setup, one folder per group |

## A piece
`view.js` (fixed HTML), `index.js` (logic), `style.css` (look). `mount(ctx)` returns any of these hooks: `hello(m)`, `state(s)`, `message(m)`, `picture(buffer)`, `tick(now)`, `online(status)`, `stage(now, before)`, `width()`, `visible(on)`, `theme()`, `performance(light)`.
`ctx`: `send`, `toast`, `settings`, `theme`, `performance`, `stage`, `playback`, `lyrics`, `strip`, `buttons`, `isWide()`, `isPhone()`, `isLive()`.

## Change things
- Colours, sizes, speeds: `css/tokens.css` only (a test refuses raw colours elsewhere).
- Add a pop-up: copy `panels/_template`, add it to `PANELS` in `panels/index.js`. Button, sheet, motion, focus and closing come with it.
- Add a Setup group: a folder in `setup/`, listed in `GROUPS` in `setup/index.js`.
- A setting: `ctx.settings.bind(key, paint)`, `.edit(key, value)`, `.resettable(key, name, host)`.
- Server text goes in with `setText`, never as HTML.
- Notices at the top can be closed (`core/dismissed.js`): one stays closed on that device until its problem is over or says something new.

## Rules built in
- Cover colours (`core/cover-colours.js`): hue from a 32 by 32 copy of the artwork; accent and grey text keep 4.5:1 contrast on every cover (tested). No artwork: white and pink.
- Background (Setup, Page): **Cover and strip** or **Pink**. Cover and strip is a softened, slowly drifting copy of the cover (`player/backdrop.js`, drawn once per song at 48 by 48) under the strip's colours rising from below (`strip/light.js`, 24 cells, about 16 times a second, smoothed so a strobe never flashes the page, clear where the strip is dark). `core/blur.js` makes both dark or pale enough for text (`LIMIT`, tested). Pink is the plain pink page, or black with pink from below. Both only move on the compositor; still in Light and with reduced motion.
- The main page never scrolls: the artwork's row takes what the rest leaves over (`css/layout.css`).
- Motion goes through `core/motion.js`: transform and opacity only.
- Performance (`core/performance.js`), per device: Full (strip 40 times a second), Light (10, no animations), Auto (drops to Light after two bad 5 s checks in a row). A hidden page asks for no pictures.
- Strip looks: Dots draws on the card (in the dark dim LEDs are lifted a little; Realistic is exact); the older looks add light and keep a dark background.
- Lyrics position is the player's position minus `state.delay.active`.

## Try and test
- `PORT=4191 LEDS=30 node modules/web/dev/fake-server.js` (`PHONE=1`, `SONG=n`, `ESP=off`, `FIRST=1`): made-up songs and lyrics.
- `node --test modules/web/tests/page.test.js` runs the real page against it with `tests/dom-stub.js`.
