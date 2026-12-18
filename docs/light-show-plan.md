# Music light show: design and build plan

Status: **approved, being built** as separate modules (see [modules.md](modules.md)). Updated 16 December 2026.

## What it is

A music-reactive light show for WLED. Colour and effects run most of the time. On a drop or heavy hit, the lights cut to black, flash white in time with the music, then fade back into the colours.

**Success:** lights feel locked to the beat, strobes land on the big moments and stay special, and it's easy to run from an iPhone.

## Decisions so far

| Topic | Decision |
|---|---|
| Main use | Live mode with Spotify and YouTube |
| Timing | A switch between **Instant** and **Delayed** |
| iPhone | Must work in Safari, both as a remote and on its own using its mic |
| Phone music through the PC | Supported over Bluetooth |
| LEDs | WS2812B and SK6812, including SK6812 RGBW |
| No strip yet | A simulator that uses both PC and ESP32 calculations |
| Song downloading | Left out: it breaks Spotify's and YouTube's rules, and Delayed mode makes it unnecessary |
| Strobes | Full by default, since nobody at home has epilepsy; Soft and Off stay available for guests |
| Song memory | In version 1 |
| DMX | Later, but designed for now |

## The ways to use it

| Mode | Hears music from | Needs | Drop accuracy |
|---|---|---|---|
| **PC Instant** | Anything playing on the PC | PC | Good; some misses |
| **PC Delayed** | Same, with sound held about 4 seconds | PC, virtual audio driver | Best |
| **Phone through PC** | iPhone playing to the PC over Bluetooth | PC | Same as the PC mode in use |
| **Phone only** | iPhone mic in the room | Small bridge (see below) | Fair; depends on the room |

The iPhone can be the remote in the first three modes.

## How it works

```
PC sound / Bluetooth phone -> Audio helper --\
                                              > Show engine -> Simulator + WLED (DDP)
iPhone mic in Safari ------------------------/       ^
                                             Safari control page
```

**One engine, written once.** The PC and Safari must run the same maths, so the engine is plain JavaScript. It runs in Node on the PC and inside Safari on the phone. This replaces the earlier all-Python design, which would have meant writing and tuning everything twice.

1. **Listen and measure:** bass, mids, highs, loudness and sudden hits, adjusting to quiet and loud songs.
2. **Understand:** tempo, beat position, and the moment: calm, groove, build-up or drop.
3. **Direct:** choose the effect and decide when a strobe is allowed.
4. **Draw:** effects, then strobe, then the flash limit.
5. **Send:** 40 frames a second. Old frames are dropped, never queued.

| Moment | Lights |
|---|---|
| Calm | Slow flowing colour |
| Groove | Pulses on kicks, sparkles on hi-hats, chases in tempo |
| Build-up | Chase speeds up, colours get brighter and whiter |
| Drop | Strobe, then the strongest effect |
| Heavy single hit | One white accent flash |
| Silence | Slow dim glow |

**Strobe:** a short blackout, white flashes on beat divisions for 1 to 2 bars (4 seconds at most), a 400 ms fade back, then at least 8 seconds before the next automatic one. Instant mode blacks out for about 50 ms once it hears the drop. Delayed mode blacks out *before* the drop, so the first flash lands on it.

## Instant and Delayed

Delayed mode needs a virtual audio driver such as VB-CABLE (donationware). Windows plays into the virtual cable, and the app holds the sound, reads ahead, then plays it through your speakers.

- Both settings can use the cable, so switching happens inside the app with a short fade.
- Without the driver, Instant still works by listening to your normal speakers.
- Light cues can be sent slightly early to cancel Wi-Fi lag.
- **Downsides:** pause and skip lag by the delay, YouTube video is out of sync, and music stops if the app closes while Windows still plays into the cable. The app must warn about this and explain how to switch back.

## iPhone

**As a remote.** The page is designed for iPhone Safari first, then widened for PC: big strobe and blackout buttons, Instant/Delayed switch, themes, brightness, sensitivity and preview. It opens over home Wi-Fi with a PIN.

**Playing through the PC.** Windows has a built-in way for apps to receive Bluetooth audio from a phone. It's present on this PC, and the Bluetooth adapter works. Real iPhone playback hasn't been tested, and some Windows 11 users report problems with it.

**On its own, using the mic.** Here is what I found:

- WLED accepts DDP over a web socket, which Safari can use. Tested: 160 frames sent with no backlog, and WLED reported 37 frames a second.
- Safari only allows the mic on a secure (HTTPS) page, and secure pages are blocked from opening WLED's insecure connection. WLED has no secure option that I found.

So Safari can do all the listening and maths, but needs a small secure **bridge** to pass frames to WLED:

| Bridge | For | Against |
|---|---|---|
| **Second ESP32 (recommended)** | Cheap, always on, no PC, no app store. Serves the page and forwards the lights | We write its firmware; one-time certificate setup on the iPhone; speed needs a trial |
| PC | Nothing to buy; used first for development | PC must be on |
| Small iPhone app | No bridge at all | Free Apple signing lasts 7 days; a paid account costs yearly |

A mic wired to the ESP32 would also work without a phone, but it would run WLED's own effects and not our show.

**Limits of mic mode:** it hears voices and room noise, phone mics pick up deep bass poorly, Safari must stay open on screen, and there's no Delayed option. Playing music on the same iPhone while its mic is on may change the sound, so that needs testing.

## LED simulator

It shows three views, so problems are easy to place:

1. **Planned:** the colours the engine drew.
2. **Expected on the strip:** the same frame put through WLED 16.0.1's own published maths for brightness, power limit and LED type, using settings read from your ESP32.
3. **Reported by the ESP32:** live pixels read back from WLED. Tested: correct colours came back about 12 times a second.

It also shows estimated current, power dimming, frame rate and connection state. The third view updates too slowly to judge strobes and doesn't include power dimming, so the second view is the one to trust for those. No simulator can prove wiring, real brightness or diffuser look.

## LED support

| | WS2812B | SK6812 RGB | SK6812 RGBW |
|---|---|---|---|
| Colours | Red, green, blue | Red, green, blue | Plus a white LED |
| Data per LED | 24 bits, about 30 µs | 24 bits, about 30 µs | 32 bits, about 40 µs |
| DDP colour type | `0x0B` | `0x0B` | `0x1B` |
| Strobe white | Mixed from RGB | Mixed from RGB | White LED, plus RGB if power allows |

The app reads the LED type from WLED and follows it. "SK6812" is sold in both forms, so check the listing for **RGBW** if you want the white LED. I recommend SK6812 RGBW for cleaner white strobes, or WS2812B if cost matters most.

**Power:** by WLED's formula, 30 LEDs at full white need about 1.7 A, but your limit is 850 mA, so strobes would be dimmed. Raise it only to match a suitable 5 V supply.

## Strobe safety

Flashes between 3 and 30 a second are the most likely to trigger seizures, and Epilepsy Society leaflets give 4 a second as the maximum for public strobes.

- **Off:** white swells, no flashes
- **Soft:** up to 4 a second, for guests
- **Full (default):** up to 10 a second

The limit is the last step before output, so nothing can bypass it. It also covers the on-screen simulator. Warn guests before using strobes.

## Things to add

Recommended for version 1:
- **Live pads on the phone:** hold-to-strobe, blackout, colour burst, "drop now"
- **Tap tempo,** to correct the beat when it guesses wrong
- **Energy slider,** from chill to festival
- **Saved looks,** such as Party, Chill and Movie

Good later additions:
- **Album-art colours** for the current song
- **Several WLED devices** as left, right and back lights
- **Prepared mode** for your own music files, with editable cues; Gemini styling optional
- **DMX lights**

## Song memory

The app learns each song as you play it: tempo and where the drops land. On later plays it expects those drops, so it can go dark just before them, even in Instant mode.

- **On the PC, no Shazam needed.** Windows can tell apps the playing song's title, artist and position, including for Spotify and browsers that support it. Accuracy still has to be checked with real songs.
- **It studies the whole song afterwards.** While a song plays, the app keeps measurements only, never the audio. When it ends, a refiner looks at the full song at once to place the beat, sections, build-ups and drops, then saves that as a song map. This beats live guessing because it can compare every moment with the rest of the song. It needs at least 60% of the song; more plays fill in gaps.
- **You can teach it:** the "Drop now" pad saves a drop, and "That wasn't a drop" removes one.
- **Private:** song data stays on your PC.

**Recognising songs by ear** (useful for phone-only mode, later):

| Service | Finding |
|---|---|
| AudD | 300 free requests, then paid |
| ACRCloud | 14-day trial, then paid |
| AudioTag | Reported as up to 3 hours a month free for non-commercial use; not confirmed |
| Shazam | Apple's official kit is for apps; use from a web page wasn't confirmed |

These would send short sound clips to another company, so recognition would be off until you turn it on.

**Other song info:** LRCLIB answered a test with timed lyrics, free and without an account, which can hint at verses and choruses. Spotify's own beat and section data is closed to new apps.

## Technology

| Part | Choice |
|---|---|
| Show engine, server, tests | JavaScript on Node 24, already installed |
| PC audio helper | Python 3.12 with PyAudioWPatch 0.2.12.9 |
| Phone listening | Safari's Web Audio with voice processing turned off |
| WLED | DDP over the network from the PC; through the bridge from the phone |
| DMX later | Art-Net or sACN, sent by a separate output module |

Effects draw to "lights" without knowing what they are. Each output (DDP, Art-Net, sACN) does its own translation, so DMX won't need a rewrite.

## Build phases

| # | Build | Done when |
|---|---|---|
| 1 | Engine, PC sound and simulator | Test tracks at 90, 128 and 174 BPM read within 2 BPM; survives silence and a switch to headphones |
| 2 | Effects, strobe and flash limit | Strobes within 150 ms of a known drop, never on a steady track, and the limit holds for every button |
| 3 | Live to the ESP32 | 30 minutes without a fault; recovers from unplugging; WLED returns to normal on exit |
| 4 | iPhone remote in Safari | Every control works on your iPhone, with PIN |
| 5 | Delayed mode | Blackout comes before a known drop; an hour of playback without clicks or drifting out of sync |
| 6 | Phone mic mode, PC as bridge | iPhone follows a song from room speakers |
| 7 | Second ESP32 as bridge | Phone-only show runs with the PC off |
| 8 | Phone music through the PC | iPhone plays through the PC in Instant and Delayed |
| 9 | Real LEDs and tuning | You're happy with it on at least 10 of your songs |
| 10 | DMX | Agreed separately |

Phase 9 can move earlier as soon as you have a strip.

## Main risks

| Risk | Plan |
|---|---|
| Wrong drops in Instant or mic mode | Sensitivity slider, cooldown, tap tempo, manual pads |
| Second ESP32 too slow for secure connections | Small trial at the start of phase 7, before building the rest |
| Sound and lights drift apart in Delayed | Constant small correction, plus a long test |
| Bluetooth from iPhone unreliable | Quick trial first; the phone can still be remote and mic |
| Wi-Fi or router settings block phone to ESP32 | Connection check on the control page |

## What you may need to get

- LED strip and a suitable 5 V supply (phase 9)
- A second ESP32 (phase 7)
- VB-CABLE, a free download (phase 5)

## Sources

- WLED: [DDP](https://kno.wled.ge/interfaces/ddp/), [web socket](https://kno.wled.ge/interfaces/websocket/), [settings](https://kno.wled.ge/features/settings/), [E1.31 and Art-Net](https://kno.wled.ge/interfaces/e1.31-dmx/), [16.0.1 power code](https://github.com/wled/WLED/blob/v16.0.1/wled00/bus_manager.cpp), [16.0.1 DDP code](https://github.com/wled/WLED/blob/v16.0.1/wled00/e131.cpp)
- Safari: [mic needs HTTPS (WebKit)](https://webkit.org/blog/7763/a-closer-look-into-webrtc), [insecure socket blocked from HTTPS page (WebKit bug)](https://bugs.webkit.org/show_bug.cgi?id=279249)
- Audio: [PyAudioWPatch](https://github.com/s0d3s/pyaudiowpatch), [VB-CABLE](https://vb-audio.com/Cable/), [Windows Bluetooth audio from a phone](https://learn.microsoft.com/windows/apps/develop/media-playback/enable-remote-audio-playback)
- LEDs: [SK6812 RGBW datasheet](https://www.digikey.co.uk/htmldatasheets/production/1857559/0/0/1/sk6812rgbw-specification.html), [WS2812B and SK6812 protocol](https://applied-ee.github.io/embedded/docs/led-systems/addressable-led-architectures/ws2812b-and-sk6812/)
- [DDP specification (saved copy)](https://docs.rs/crate/ddp-rs/latest/source/DDPSPEC.md)
- [Epilepsy Society: photosensitive epilepsy](https://epilepsysociety.org.uk/sites/default/files/2025-04/PhotosensitiveepilepsyApril2025.pdf)
