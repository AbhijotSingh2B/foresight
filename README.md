<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/banner-dark.svg">
    <img src="docs/img/banner-light.svg" alt="Foresight" width="100%">
  </picture>
</p>

<p align="center"><b>A light show for your room that sees the drop coming.</b></p>

<p align="center">Still in early development: expect rough edges, and expect things to change between versions.</p>

<p align="center">
  <a href="#get-it-running">Get it running</a> ·
  <a href="#the-light-styles">Light styles</a> ·
  <a href="#it-listens-it-doesnt-just-react">How it listens</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="https://abhijotsingh2b.github.io/foresight/">Website</a> ·
  <a href="https://abhijotsingh2b.github.io/foresight/guide/">Docs</a> ·
  <a href="docs/roadmap.md">What's next</a>
</p>

Play a song on your Windows PC and Foresight plays the LED strip along with it. It runs on a PC, a cheap ESP32 with [WLED](https://kno.wled.ge/), and whatever strip you have stuck behind the desk.

Most music lights are a little late, because they have to hear a beat before they can show it. Foresight can hold the sound back for a second or so on its way to your speakers. With music you won't notice the wait, but the lights get a head start, so they land on the beat.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/page-dark.jpg">
    <img src="docs/img/page-light.png" alt="The control page: album cover on the left, lyrics on the right, and the live LED strip, song controls and pads below" width="880">
  </picture>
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

## It listens. It doesn't just react

Simple sound-reactive lights follow the volume: louder means brighter. Foresight takes the song apart about 94 times a second and works out what's happening in it.

<p align="center">
  <img src="docs/img/hearing.svg" alt="What the engine hears in a test track: five bands of sound, separate marks for hats, snares, kicks and notes, the mood changing from calm to build-up, and a line where it heard the drop" width="100%">
</p>

- **Notes, not just drums.** It finds plucked and struck notes, like guitar, piano and sitar, by pitch. In Flow, low notes sparkle on the left and high ones on the right.
- **Each drum by itself.** Kicks, snares and hats are separate events, so each can light its own part of the strip.
- **Build-ups.** It senses the energy rising after about a second, and holds the tension until the drop.
- **Real drops.** A loud moment isn't enough. It looks for contrast with the last 8 seconds, and tells big drops from small ones.
- **The pattern, and what breaks it.** An accent that keeps coming back becomes part of the groove. The odd one out gets the light.
- **The whole song.** Once it has heard a song through, it maps the beats, parts and drops, ready for the next play.

It isn't perfect: fast runs and strummed chords are only partly caught, and a drop can still be missed or misjudged on a first play. [How the listening works](docs/modules/listen.md) has the details.

<sub>The picture is the engine's own output for a computer-made test track. <code>node docs/dev/draw-hearing.mjs</code> draws it again.</sub>

## See it before you wire it

The control page has a built-in visualiser: a live picture of your strip, LED by LED. It works with no strip connected, so you can try any length from 1 to 5 metres and see how it would look, bare or behind a diffuser. With a strip connected, it can also show what the ESP32 says it's displaying, next to what the show planned.

You can also split the strip into [segments](docs/segments.md) to fit the room, keep separate timing for each speaker, and run it all from your phone's browser. The page takes its colours from the album cover and the strip, and shows the lyrics as they're sung when it can find them, Punjabi and Hindi ones included. If the words run early or late, you can shift them for one song or for all.

In Delayed mode, the page counts down to when a pause or skip will reach your speakers, so a change never looks stuck.

<p align="center">
  <img src="docs/img/phone.png" alt="The same controls on a phone" width="280">
</p>

> [!WARNING]
> **This project flashes lights.** Strobe is on Full by default, which is up to 10 flashes a second. Setting it to Off still allows soft white swells, at most 3 a second. One limiter enforces those numbers, but no limit makes flashing light safe for everyone: if someone in the room is photosensitive, don't run the show.

## Get it running

You'll need:

- Windows 10 or 11, with [Node.js](https://nodejs.org/) 22 or newer
- Python 3.12, for the small helper that hears what the PC is playing
- An ESP32 running [WLED](https://kno.wled.ge/) 16, with an addressable strip such as WS2812B

No strip yet? Start anyway. The visualiser is enough to see the show.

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
  <img src="docs/img/setup.png" alt="Setup: a card for each check, with what it found and what to press" width="880">
</p>

Two extras are worth having:

- [VB-CABLE](https://vb-audio.com/Cable/) lets the show delay the sound, which is where the head start comes from.
- [UxPlay](https://github.com/FDH2/UxPlay) lets an iPhone play through the PC over AirPlay.

After the first time, run `launcher\make-shortcuts.ps1` once and start everything from the Foresight icon on your Desktop. While the show runs, a small icon by the clock has the lights, style and volume within reach. [More about the launcher](docs/launcher.md).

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
| `covers` | Finds a sharper cover picture |
| `leds`, `wled`, `layout` | Know the strip, the ESP32 and where it all sits |
| `airplay` | Lets an iPhone play through the PC |
| `lyrics` | Finds the words |
| `server`, `web` | Run the show, and the page that controls it |

## Your music stays yours

Sound is never recorded or saved. Settings and song memory stay in the `data/` folder on your PC.

Three things do go online, and you can turn each one off in Setup:

- **Genre:** the song's title and artist go to [MusicBrainz](https://musicbrainz.org/). Without it, Auto goes by sound alone.
- **Covers:** for a sharper picture, the title and artist go to YouTube Music (the default, unofficially: Google gets them) and, when it has no match, to Apple's iTunes Search; a cover from iTunes carries a small Apple mark linking to the song. **iTunes** alone in Setup leaves Google out. In Setup, **Cover pictures from** can instead use the Cover Art Archive (title and artist to MusicBrainz) or your player's own cover, which sends nothing.
- **Lyrics:** the title, artist, album and length go to [LRCLIB](https://lrclib.net/), and only while the page is open. If LRCLIB has no timed words or is down, the title and artist also go to [lrcmux](https://lrcmux.dev/). This is on by default and has its own switch, **Also try lrcmux for lyrics**.

Phone control is off until you turn it on, and stays on through a restart of the show (not a stop). After that, anyone on your Wi-Fi can open the page unless you set a PIN.

## Work on it

```powershell
npm run test:quick                    # the fast tests
npm test                              # all of them
node modules/web/dev/fake-server.js   # the page with a pretend song, on port 4190
```

Making a new light style is a good first project: copy [`modules/show/systems/_template`](modules/show/systems/_template/config.js) and change the drawing. [How it works](https://abhijotsingh2b.github.io/foresight/guide/how-it-works.html) explains the basics, and the [developer notes](docs/README.md) cover each module.

## Thanks

Foresight leans on [WLED](https://kno.wled.ge/), [PyAudioWPatch](https://github.com/s0d3s/pyaudiowpatch), [VB-CABLE](https://vb-audio.com/Cable/), [UxPlay](https://github.com/FDH2/UxPlay), [MusicBrainz](https://musicbrainz.org/), [LRCLIB](https://lrclib.net/), [lrcmux](https://lrcmux.dev/), Apple's iTunes Search, the [Cover Art Archive](https://coverartarchive.org/) and [ws](https://github.com/websockets/ws). None of them is bundled here.

## License

Foresight belongs to its author, and the code is open for you to read, run and change under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). In short:

- **Hobby, study and other non-commercial projects:** free. If you share it or something built on it, pass on the license and the lines in [NOTICE](NOTICE), which credit Foresight and the projects it works with.
- **Companies and commercial products:** you need a paid license first. [Open an issue](https://github.com/AbhijotSingh2B/foresight/issues) to ask for one.

The license text is what counts; this is only a summary.
