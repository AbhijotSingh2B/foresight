<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/banner-dark.svg">
    <img src="docs/img/banner-light.svg" alt="Foresight" width="100%">
  </picture>
</p>

<p align="center"><b>A light show for your room that sees the drop coming.</b></p>

<p align="center">
  <a href="#get-it-running">Get it running</a> ·
  <a href="#the-light-styles">Light styles</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="docs/roadmap.md">What's next</a>
</p>

Play a song on your Windows PC and Foresight plays the LED strip along with it. It runs on a PC, a cheap ESP32 with [WLED](https://kno.wled.ge/), and whatever strip you have stuck behind the desk.

Most music lights are a little late, because they have to hear a beat before they can show it. Foresight can hold the sound back for a second or so on its way to your speakers. With music you won't notice the wait, but the lights get a head start, so they land on the beat.

<p align="center">
  <img src="docs/img/use-desktop.png" alt="The control page: the song that's playing, a live picture of the LED strip, light styles, colours and strobe" width="880">
</p>

## The light styles

Here is one made-up song, played five ways. Time runs left to right, and each picture is the whole strip from end to end.

<p align="center">
  <img src="docs/img/styles.svg" alt="Five horizontal pictures of the same song: Concert holds one colour with white hits, Club sweeps a beam, Drums lights the ends and centre, Flow sparkles softly, Legacy is busy with chasing colours" width="100%">
</p>

| Style | What it does | Try it with |
|---|---|---|
| **Concert** | Holds one colour low and saves itself for the big hits | Rock, anything with a long build-up |
| **Club** | Sweeps a beam across once a bar, then flashes in halves on the drop | House, EDM |
| **Drums** | Kicks light the ends, snares light the centre | Dhol, bhangra, hip-hop |
| **Flow** | Small sparkles on a slow wash; notes land low on the left, high on the right | Slow and romantic songs |
| **Legacy** | The first version of the show, busy and proud of it | Pop, disco, funk |

Can't decide? **Auto** picks a style from the genre and the sound, and can switch when the song does.

<sub>The picture comes from the real light engine, not a mock-up. <code>node docs/dev/draw-styles.mjs</code> draws it again.</sub>

## What else it does

- **Listens to anything your PC plays.** Spotify, YouTube, or your iPhone over AirPlay.
- **Remembers songs.** After a play it knows where the drops are, and it's ready for them next time.
- **Works from your phone.** Scan a QR code and the controls open in the browser. There's no app to install.
- **Fits your room.** Split the strip into [segments](docs/segments.md), so a wave can run from the left wall, behind the TV, to the right wall.
- **Lines up with your speakers.** Bluetooth is slower than a cable, so each speaker can keep its own timing.
- **Goes quiet when the music does.** In silence the strip settles into a dim glow.

> [!WARNING]
> **This project flashes lights.** Strobe is on Full by default, which is up to 10 flashes a second. Setting it to Off still allows soft white swells, at most 3 a second. One limiter enforces those numbers, but no limit makes flashing light safe for everyone: if someone in the room is photosensitive, don't run the show.

## Get it running

You'll need:

- Windows 10 or 11, with [Node.js](https://nodejs.org/) 22 or newer
- Python 3.12, for the small helper that hears what the PC is playing
- An ESP32 running [WLED](https://kno.wled.ge/) 16, with an addressable strip such as WS2812B

No strip yet? Start anyway. The page draws one for you.

The easy way: open `Foresight.bat`. It checks for everything the show needs, installs what is missing after asking you, and starts the show. By hand:

**1. Set up the audio helper**

```powershell
py -3.12 -m venv "$env:USERPROFILE\.venvs\wled-lightshow"
& "$env:USERPROFILE\.venvs\wled-lightshow\Scripts\pip" install PyAudioWPatch
```

**2. Start the show** from this folder

```powershell
npm install
npm start
```

**3. Open <http://127.0.0.1:4100>** and follow the **Start here** cards. They find the ESP32 on your network, read the number of LEDs, and tell you what to press if something isn't right.

<p align="center">
  <img src="docs/img/setup-desktop.png" alt="Setup: a card for each check, with what's wrong and the button that fixes it" width="880">
</p>

Two extras are worth having:

- [VB-CABLE](https://vb-audio.com/Cable/) lets the show delay the sound, which is where the head start comes from.
- [UxPlay](https://github.com/FDH2/UxPlay) lets an iPhone play through the PC over AirPlay.

After the first time, run `launcher\make-shortcuts.ps1` once and start everything from the Foresight icon on your Desktop. [More about the launcher](docs/launcher.md).

## How it works

```mermaid
flowchart LR
  A["What the PC plays"] --> B["Listen<br/>beats, tempo, drops"]
  B --> C["Show<br/>style, colours, strobe"]
  C --> D["Flash limiter"]
  D -->|Wi-Fi| E["ESP32 and strip"]
  D --> F["Preview on PC and phone"]
```

This happens 40 times a second. The lights go out as DDP, a simple network format that WLED understands.

The code is plain JavaScript with no build step and one npm package, [`ws`](https://github.com/websockets/ws). Each job has its own folder in `modules/`:

| Folder | Job |
|---|---|
| `audio` | Hears the PC, and delays the sound when you ask it to |
| `listen` | Finds beats, tempo, build-ups, drops and notes |
| `show` | Draws the light styles and limits the flashes |
| `pick`, `genre` | Choose a style for Auto |
| `songs`, `refine` | Know what's playing, and study it afterwards |
| `leds`, `wled`, `layout` | Know the strip, the ESP32 and where it all sits |
| `airplay` | Lets an iPhone play through the PC |
| `server`, `web` | Run the show, and the page that controls it |

## Your music stays yours

Sound is never recorded or saved. Settings and song memory stay in the `data/` folder on your PC.

One thing does go online: the title and artist of a song, sent to [MusicBrainz](https://musicbrainz.org/) to look up its genre. You can switch that off in Setup, and Auto will go by sound alone.

Phone control is off until you turn it on. After that, anyone on your Wi-Fi can open the page unless you set a PIN.

## Work on it

```powershell
npm run test:quick                    # the fast tests
npm test                              # all of them
node modules/web/dev/fake-server.js   # the page with a pretend song, on port 4190
```

Making a new light style is a good first project: copy [`modules/show/systems/_template`](modules/show/systems/_template/config.js) and change the drawing. The [docs](docs/README.md) cover the rest.

## Thanks

Foresight leans on [WLED](https://kno.wled.ge/), [PyAudioWPatch](https://github.com/s0d3s/pyaudiowpatch), [VB-CABLE](https://vb-audio.com/Cable/), [UxPlay](https://github.com/FDH2/UxPlay), [MusicBrainz](https://musicbrainz.org/) and [ws](https://github.com/websockets/ws). None of them is bundled here.
