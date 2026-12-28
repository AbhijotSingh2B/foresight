# Launcher: start the show without a terminal

- `Light show.bat` (repo root): runs `node main.js --no-open` in a console titled "Light show" (no `--watch`), and opens http://127.0.0.1:4100 in the default browser once the page answers (`launcher/open-when-ready.ps1`, waits up to 60 s). It needs Node.js on the PATH. `LIGHT_SHOW_PORT` (default 4100) and `SHOW_DATA` pick another port and data folder, for testing.
- `Stop light show.bat` runs `launcher/stop.ps1`: it finds the process LISTENING on the port, checks that it is a `node` running `main.js`, and ends it with its children (audio helper, AirPlay receiver) using `taskkill /T`. Anything else on that port, and every other node or python process, is left alone. It leaves a marker in `%TEMP%` so the "Light show" window closes quietly. The last half second of settings may not be saved when it is stopped this way; use Ctrl+C in the console for a clean exit.
- `launcher\make-shortcuts.ps1` makes the Desktop shortcut "Foresight" (see below) with `launcher/light-show.ico` (drawn in the repo, nothing downloaded). Run it only when you want them: `powershell -ExecutionPolicy Bypass -File launcher\make-shortcuts.ps1`. `-Folder <dir>` puts them elsewhere (use a throwaway folder to test). **Start at Windows login is off by default**: add `-StartAtLogin` to also put the same (minimised) shortcut in the Startup folder, and `-RemoveStartAtLogin` to remove it. With it on, the show starts every time you sign in.
- The first-run checklist has an optional "Start the show next time" card that points here.
- Not done on purpose: a packaged .exe. That comes once a version is stable; no packaging tool is added now.

The checklist's "Make shortcuts" button sends `setupShortcuts` (PC page only); the server runs `launcher/make-shortcuts.ps1` for the Desktop (never start at login), reports the result in `setup.shortcuts` and marks the launcher card answered.

## Foresight (the Desktop icon)
`Foresight.bat` opens `launcher/controller.py`: one small tkinter window that **starts the show if it is not running** (`--no-autostart` to only watch), has Start / Stop / Restart / Open page for the show itself (it runs `Light show.bat` and `launcher/stop.ps1`), and below that a list (standard library only, the audio helper's Python from `%USERPROFILE%\.venvs\wled-lightshow`, or `LIGHTSHOW_PYTHON`) listing each connected service with a status word, a detail line and Start / Stop / Restart. Services: AirPlay receiver, audio helper (restart after Windows restarts its audio), ESP32 stream (Stop = stop streaming DDP, Restart = Reconnect DDP), phone remote, genre lookup (no restart), sharper covers (names the source chosen in Setup; Stop = the player's own covers, Start = the last online source; no restart). It talks to the show over `/live` (no Origin header, accepted from this PC only) and stays open when the show is stopped or restarting, saying so and reconnecting. `python launcher\controller.py --once --port N` prints the list as JSON (used by the test). `make-shortcuts.ps1` now makes ONE Desktop shortcut, "Foresight" (and, with `-StartAtLogin`, the same one in Startup); `Light show.bat` and `Stop light show.bat` stay in the repo for Foresight to use. A packaged .exe is still later.
- Foresight writes problems and open/close lines to %TEMP%\light-show-controller.log (pythonw has no console).
- Foresight starts the show with no console window (output in %TEMP%\light-show.log) and detached, so closing Foresight leaves it running; use Light show.bat to see the console. The Desktop shortcut targets pythonw.exe directly (no cmd window). Dark theme, dark title bar on Windows 10/11.

**Refresh** (top right, `launcher/refresh_view.py`) checks everything again now: it connects to the show anew (running or not, version, what is playing, services), looks for other shows, and runs the "What the show needs" check. It says "Checking..." while it works and "Checked 14:02:10" after. It only looks: it never starts, stops or restarts anything. After an update, close Foresight and open it again to get its new version; Refresh does not do that.

Foresight starts the show by itself only when it found none since it was opened. A show that was running and got stopped (here, on the page or from the tray icon) stays stopped.

Phone control that was on comes back after a **restart** (Foresight, the tray, or `python launcher\controller.py --restart --port N`, which is what a chat or script should use). The restart leaves a note in the temp folder that the new show reads once; it is ignored after 2 minutes. After a stop and a later start, phone control is off. With a PIN required, phones type the new PIN after a restart.

Foresight asks before Stop show and Restart show (they cut the lights and the phone's AirPlay). A pressed show button says "Working...", every show button is locked, and the status line says what is happening ("Stopping the show...", "Starting the show...") until the show answers; the window then reads "The show is stopped. Press Start show." after a stop you asked for. It also shows what is playing, and clearer hover and pressed colours.

The window scrolls: mouse wheel (it glides), the bar on the right, or the arrow and page keys. The bar only shows when it is needed.

If the show ends in its first 20 seconds, the window says why, using the show's own error from %TEMP%\light-show.log.

### The icon in the system tray
While the show runs there is a Foresight icon by the clock, however the show was started. Left click opens a panel above it (below); right click has the song, Open quick controls (the same panel), Open page, Lights on, Style, Volume (when the show can control it), Delayed mode, Open Foresight, Restart and Stop (both ask first). Windows may put a new icon behind the ^ arrow; drag it out once to keep it in view.
- `main.js` opens it through `modules/server/tray.js`; the icon is `launcher/tray.py`, a program of its own (standard library only, about 12 MB, no CPU while idle). If it fails, the show carries on. No Python, no icon.
- It has no living parent process, so stopping the show does not end it. It leaves 10 s after the show has gone; after a restart the new show's start hands over to the icon that is there (one per port).
- It connects to `/live?as=tray` only while its menu opens. That does not count as an open page, so it looks up no lyrics.
- Restart and Stop run `controller.py --restart` / `--stop` (no window).
- The panel (`launcher/panel.py`) has the song, Lights, the volume slider (only when the show can control it), the styles, Delayed mode, Open page, Foresight, Restart and Stop. It is a program of its own that ends when it closes: about 18 MB while open, nothing after. It opens about a second after the click, nearly all of it starting Python and tkinter; if the show is slow to answer, it opens without waiting for it. It closes on Esc, a click elsewhere, or another click on the icon. Tab, Space, Enter and the arrow keys work. It sits beside the taskbar on any edge, on the icon's screen, at that screen's scaling. If it cannot open, the page opens instead.
- Its controls are in `panel_controls.py`, their smooth shapes in `shapes.py`, colours in `theme.py`. Open page, Foresight, Restart and Stop are messages to the icon (`WM_PANEL`), which does them as from its own menu and asks first.
- After an update, the next show start or restart also renews the icon: the new one compares its code with the one that is there (`code_stamp`) and takes its place if they differ. To renew it without touching the show: `pythonw launcher\tray.py --port 4100 --pid <the show's process id>`.
- A show with `SHOW_DATA` set (a test copy) gets no icon unless started with `--tray`; `--no-tray` turns it off.

### What the show needs (dependencies)
`launcher/deps.py` checks Node.js (version from `engines` in package.json), the npm packages (versions from package-lock.json), Python 3.12, PyAudioWPatch (pinned in `launcher/requirements.txt`) and, as optional extras, VB-CABLE and UxPlay. Foresight shows the result as a card: "All set", or a list with Install buttons.
- Checking downloads nothing. An install only runs after a button and a yes. Node.js and Python come through winget (or their download page when winget is missing), npm packages through `npm install`, and PyAudioWPatch through pip into `%USERPROFILE%\.venvs\wled-lightshow`, never into another Python. VB-CABLE and UxPlay only get a link.
- npm packages, and any package at another version, are not touched while the show runs.
- Starting the show does not wait for the check; it only looks whether Node.js and the npm packages are there.
- `Foresight.bat` offers to install Python when there is none, because Foresight itself needs it. A shortcut made on a PC without Python points at `Foresight.bat`.
- Without the window: `python launcher\deps.py` (list), `--json`, `--install` (asks before each one).
- To move to a newer PyAudioWPatch, change `launcher/requirements.txt`; Foresight then offers the new version.

### Troubleshoot (ESP32 stream)
`launcher/esp32_check.py` asks the ESP32 for its status (GET only), names what it finds (no answer, weak Wi-Fi, strip off, live lights ignored in WLED, show not sending), and presses the show's own Restart for the stream when no lights are arriving. It never changes WLED settings.

### Files
`controller.py` (window and show control), `tray.py` (tray icon), `live_socket.py` (web socket to the show), `deps.py` and `deps_view.py`, `esp32_check.py`, `services_view.py`, `scroll_view.py`, `widgets.py` (cards, dots, badges, button styles), `theme.py` (colours), `logo.py`. Tests: `modules/server/tests/launcher.test.js`, `tray.test.js` and `launcher-deps.test.js`.
