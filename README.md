<p align="center">
  <img src="docs/foresight-logo.png" alt="Foresight" width="150">
</p>

<h1 align="center">Light show</h1>

<p align="center">
  A music-reactive LED light show for Windows. It listens to what your PC is playing, knows what is coming, and drives a WLED strip over Wi-Fi, 40 times a second.
</p>

<p align="center">
  <img src="docs/img/use-desktop.png" alt="The Use page: now playing, a live picture of the LED strip, light styles, colours and strobe" width="880">
</p>

## What it does

- **Listens to the PC.** Whatever Spotify, YouTube or a phone over AirPlay plays, it hears: bass, mids, highs, tempo, beats, build-ups and drops.
- **Lights ahead of the sound.** In *Delayed mode* the sound is held back a second or so on its way to your speakers, so the show already knows a drop is coming and the lights fire on the beat instead of after it. A sync check and per-speaker timing presets line the lights up with Bluetooth and wired speakers.
- **Five light styles, and Auto.** Concert, Legacy, Drums, Club and Flow, each with its own sliders. Auto picks one from the song's genre and the sound itself.
- **Learns your songs.** It remembers where a song's drops are and studies a whole song after it plays.
- **Safe by design.** Every flash goes through one limiter (3, 4 or 10 a second depending on the strobe setting, for the whole strip, each quarter and each segment), and a power limit keeps the strip inside its supply.
- **Segments and placement.** Split the strip into parts, say which way each runs and where it sits in the room (behind the TV, left wall), or read them from the ESP32. See [docs/segments.md](docs/segments.md).
- **A page you can use from a phone.** The control page runs on the PC; switch on phone control and scan a QR code to open it on a phone on the same Wi-Fi.
- **Easy to set up.** A guided checklist finds the ESP32 on your network, reads the LED count from WLED, spots the Windows microphone-privacy setting that silences the capture, and says what is wrong and what to press.
- **Foresight, a small desktop window** that starts the show, stops it, restarts it and controls each connected service (AirPlay receiver, audio helper, ESP32 stream, phone remote, genre lookup).

<p align="center">
  <img src="docs/img/setup-desktop.png" alt="The guided setup: one card per check, with what is wrong and the button that fixes it" width="880">
</p>

## What you need

| | |
|---|---|
| PC | Windows 10 or 11, Node.js 22 or newer |
| Lights | An ESP32 running [WLED](https://kno.wled.ge/) 16 with an addressable strip (WS2812B and similar). The show sends it DDP on UDP port 4048. |
| Audio helper | Python 3.12 with [PyAudioWPatch](https://github.com/s0d3s/pyaudiowpatch) (`pip install PyAudioWPatch`, in a virtual environment at `%USERPROFILE%\.venvs\wled-lightshow` or named by `LIGHTSHOW_PYTHON`) |
| Optional | [VB-CABLE](https://vb-audio.com/Cable/) for Delayed mode; [UxPlay](https://github.com/FDH2/UxPlay) for AirPlay from an iPhone |

The only npm dependency is `ws`. Nothing is built or bundled.

## Run it

```powershell
npm install
npm start
```

Then open <http://127.0.0.1:4100>. The page starts on **Setup, Start here**; follow the cards.

For everyday use, double-click `Light show.bat` (a console you can watch), or run `launcher\make-shortcuts.ps1` once to put a **Foresight** icon on the Desktop. Foresight starts the show for you and gives you Start, Stop and Restart for it and every service. The shortcut script does not start anything at login unless you add `-StartAtLogin`. Details: [docs/launcher.md](docs/launcher.md).

## How it works

```mermaid
flowchart LR
  A[PC sound<br/>Spotify, YouTube, AirPlay] --> B[Audio helper<br/>Python, WASAPI]
  B --> C[Listen<br/>bands, tempo, drops]
  C --> D[Show<br/>light styles, strobe,<br/>flash limiter]
  D --> E[DDP over Wi-Fi]
  E --> F[ESP32 + WLED<br/>LED strip]
  D --> G[Page preview<br/>PC and phone]
```

Each part is a folder in `modules/` with one entry file and its own tests; any of them may be missing and the rest still run. [docs/modules.md](docs/modules.md) is the overview and `docs/modules/<name>.md` has each API.

| Folder | Job |
|---|---|
| `modules/audio` | Windows sound capture, VB-CABLE Delayed mode |
| `modules/listen` | Analyser: bands, tempo, moods, kicks, hits, drops, song parts, notes |
| `modules/show` | Light systems, shared effects, strobe, flash limiter, themes, ambient looks |
| `modules/pick` | Auto: picks a system from genre tags and sound |
| `modules/songs`, `modules/refine` | Now playing, song memory, whole-song study |
| `modules/server` | The 40 fps loop, Delayed mode lookahead, web socket hub, setup checklist, services |
| `modules/leds`, `modules/wled` | LED types, DDP, simulator; the ESP32 link |
| `modules/web` | The page: plain JavaScript modules, no build step |

## Privacy

- Audio is never recorded, stored or printed. Only numbers about it (levels, tempo) are kept in memory.
- Your settings, song memory and event log stay in `data/` on your PC. It is not in git.
- The only thing that can leave the PC is a song's **title and artist**, sent to [MusicBrainz](https://musicbrainz.org/) to look up its genre. It is on by default and is a switch in Setup (the setup checklist asks you about it); turn it off and Auto picks a style from the sound alone.
- Phone control is off until you switch it on. While it is on, any device on your home Wi-Fi can open the page; add a PIN in Setup, Common if you want one.

## Develop

```powershell
npm test                                   # the whole suite
node --test modules/server/tests/setup.test.js   # one file
node modules/web/dev/fake-server.js        # the page with pretend data on http://127.0.0.1:4190
```

Tests count flashes with an independent counter, and the Concert and Legacy looks have fingerprint tests. The agent and contributor notes are in [CLAUDE.md](CLAUDE.md); ideas and known problems are in [docs/roadmap.md](docs/roadmap.md) and [docs/to-fix.md](docs/to-fix.md).

## Credits

Built on [WLED](https://kno.wled.ge/), [PyAudioWPatch](https://github.com/s0d3s/pyaudiowpatch), [VB-CABLE](https://vb-audio.com/Cable/) (VB-Audio), [UxPlay](https://github.com/FDH2/UxPlay), [MusicBrainz](https://musicbrainz.org/) and [ws](https://github.com/websockets/ws). None of them is included in this repository.
