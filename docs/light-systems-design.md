# Light systems design

Written 18 December 2026. Status: approved 18 December 2026, with genre lookup on. A new control page was added to the job the same day. Build plan: `light-systems-plan.md`.

## Why

Different songs suit different lights. The owner likes Concert's slow flashes on some songs and Legacy on others, and wants more systems, plus one that chooses by itself.

## Goals

- Several light systems, each its own module, picked with a **System** switch.
- **Looks** are renamed **Presets**. Presets set theme, brightness, energy and strobe, and never change the system.
- **Auto** picks a system from genre and sound, and can change it between song parts.

Not goals now: new themes, auto theme, saving the owner's own presets, Auto in the future iPhone-only mode (it will use Concert; phones used as remotes get Auto), a permanent "never use Auto" lock.

This would be a failure if: Concert or Legacy looks different from today, any system can flash past the limit, or Auto keeps swapping systems in a way that looks random.

## Decided by the owner

- One shared base with a small module per system.
- Genre comes from the individual song and the artist, combined with what the app hears.
- Auto may change system by song part.
- Picking a system by hand turns Auto off for that song only. A **Remember for this song** button makes that pick permanent for the song.
- Subagents build the pieces in parallel, modular.

## Approaches considered

1. **Shared base, small modules (chosen).** Beat, pads, drops, strobe patterns and flash limit are written once.
2. Fully separate systems. Every fix is made five times.
3. One system with more sliders. Quick, but everything feels alike.

## The page

```
SYSTEM    [Auto] [Concert] [Legacy] [Drums] [Club] [Flow]
          Auto: Drums, because bhangra with strong drums
PRESETS   Warm  Party  Chill  Festival  Movie
```

After picking Club by hand:

```
SYSTEM    [Auto] [Concert] [Legacy] [Drums] [Club*] [Flow]
          Auto is off for this song.   [Remember for this song]
```

When a song has a remembered pick, the line reads "Remembered for this song" with a **Forget** button. Picking Auto, or the next song starting, turns Auto back on. Forget also returns to Auto at once. With no known song title, a manual pick stays until Auto is pressed or a titled song starts, and Remember is hidden. Works at 375 px and on iPhone Safari. Phones can use all of it.

**Warm** has the settings the Concert and Legacy looks shared (Sunset, brightness 0.6, energy 0.8, strobe Full, power 1, auto strobe on). Those two looks go away because they're systems now. The other presets are today's looks without `style`.

## The systems

All share theme, brightness, energy, strobe settings and pads. Strobe, Blackout, Burst and Drop now must work in every system. Strobe patterns work in every system except Legacy, which keeps its own strobe; the page says so. The shared base plays the patterns.

- **Concert:** unchanged.
- **Legacy:** unchanged.
- **Drums:** for dhol, bhangra and hip-hop. Dim colour between hits. Kicks light the ends and move inward, snares light the centre, hi-hats make small sparks, held sub-bass swells the whole strip. A drop makes both zones hit together, then runs at higher brightness. White strobe only on the biggest drop.
- **Club:** for house and EDM. A beam crosses once per bar, changing direction each bar. In drops, the halves flash in turn, and colour strobes end with one white flash. One dark beat before a known drop, then everything at once. Never the same hit twice in a row.
- **Flow:** for slow and romantic songs. Two theme colours drift into each other over about 8 bars. Loudness swells the light, vocals warm the centre. Drops are a slow bloom. No automatic strobes; pads still work.

Each system must still work when a listening signal is missing, such as vocals or sub-bass. An agent is adding those to `listen` in a separate copy, and may leave some out as unreliable. Systems and Auto treat every new signal as optional.

## Auto

Evidence, strongest first:
1. A remembered pick for the song. Always wins.
2. Song genre.
3. Artist genre.
4. Sound: BPM, kick and snare pattern, energy, vocals, how big the build-ups are.

Rules:
- Genres and sound each add points to systems; the highest wins. Sound can overrule a genre that doesn't fit, such as a slow acoustic song by a dance artist.
- Song tags outweigh artist tags (an artist tag counts 0.4 of a song tag, or 0.8 when the song has no tags). A tag with a small share of its list's votes, such as "hip hop 2" of 57, counts for little. R&B, soul, nu soul, jazz and ambient lean Flow; "electronic" alone is weak.
- Sound pushes towards Drums or Club only when the hits are clearly strong (and, for Club, the tempo is not slow). A soft groove leans Flow, not Legacy or Drums.
- The reason line is short and names what decided it: "R&B and a soft groove", "bhangra and strong drums".
- Language or country tags ("punjabi", "indian") don't count. Bhangra, hip hop, house and similar do.
- Starting map: bhangra, hip hop, trap, drum-led folk to Drums. House, techno, trance, EDM, dubstep, drum and bass to Club. Acoustic, ballad, ambient, classical, soul to Flow. Rock and big build-up songs to Concert. Pop, disco, funk to Legacy. Bollywood and film music go by sound.
- A song starts on Concert until there is enough evidence. The first decision waits for at least 8 s of sound, and is applied at the next bar.
- After that Auto changes only at a part change, at most once every 20 s, and never during a strobe, a build-up or the 8 s before a known drop.
- A part change is a lasting change of mood heard live, or a section change once `listen` reports them. A studied song's map sections are used when it has one.
- The song keeps one main system. Calm parts of 8 s or more may move to Flow, returning when the next groove, build-up or drop starts. The return is allowed even inside the 20 s.
- If the evidence is close, Auto stays where it is.
- Changes crossfade over about 0.5 s of base light. The flash limiter runs on the final blended frame.
- The event log gets one plain line per choice, with the reason.

## Genre lookup

- Service: MusicBrainz. Free, no key or account, about one request a second. Tested 18 December 2026: artist genres for 8 of 9 artists (the ninth request failed), song genres for 5 of 9 songs. "Naag", "Excuses" and "Bass Rani" had no song genre, so artist and sound matter.
- Sends only the artist and song title. No account, email, device or PC details. The user agent is a generic app name.
- One lookup per new song and per new artist, saved in `data/genres.json`. "Nothing found" is retried after 30 days. Failures are retried later with growing waits and never hold up the lights.
- Advert-length clips and the demo track are never looked up.
- Song titles from YouTube are tidied first ("Official Video", "- Topic" and so on).
- Song tags can be noisy, so tags with few votes count less.
- A **Genre lookup** switch on the PC page turns it off. Auto then works by sound only. Once the owner approves this design it ships switched on. Until then, and in automated tests, nothing is sent.
- Checked and not used: Apple's search (genres too broad, "Pop" and "Dance"), Deezer (returned empty results here), Spotify (developers report missing genres). Last.fm has song tags too, but needs an account and key; it could be added later.

## Flash safety

- The whole-strip flash limit stays the last step for every system, with one limiter shared by all.
- New: quarters of the strip are limited too, for Drums, Club and Flow, because halves flashing in turn leave the average brightness steady and the current limiter would miss them. Concert and Legacy keep today's behaviour exactly.
- Same limits as now, for the whole strip and for each quarter: Off 3, Soft 4, Full 10 flashes a second. A quarter's flash is counted the same way as the whole strip's, using that quarter's average brightness.
- Switching systems, by hand or by Auto, can't reset or dodge the limit. Tests must cover random switching.

## Pieces

| Piece | Job |
|---|---|
| `modules/show/systems/base.js` | Shared base |
| `modules/show/systems/<id>/` | One folder per system; a registry lists id, name, description and whether it uses strobe patterns |
| `modules/pick` | Browser-safe. Evidence in, system and reason out. No network, no files |
| `modules/genre` | PC only. MusicBrainz lookup and its cache |
| `modules/songs` | Also stores the remembered system per song |
| `modules/server` | Joins them, turns Auto into a real system before `Show` sees it, holds "Auto off for this song" |
| `modules/web` | System switch, Presets, Remember and Forget, Genre lookup switch |

Settings: `style` goes away. The app always starts on Auto. The existing page message `looks` becomes `presets`, with no need to support old pages.

## Build order

1. Fingerprint Concert's output, then the base, registry and quarter limiter. Concert and Legacy fingerprints must match.
2. In parallel, each in its own folder: Drums, Club, Flow, `pick`, `genre`, and the page.
3. Join them in the server, merge the live recognition work, then test with real songs.

The live show runs from the project folder and reloads on changes, so everything is built in a copy and merged once tests pass.

## Done when

- All tests pass, including unchanged fingerprints and the flash-limit tests for every system and random switching.
- Each system looks clearly different on the same song in the simulator.
- Auto picks sensibly for a set of known songs, with its choices and reasons listed for the owner. The set: the nine well-known songs from the genre test as made-up evidence, plus songs the owner plays.
- The page works at desktop size and 375 px with no console errors.

## Left to the builder

Exact curves, timings, point weights, file layout inside each module, and test structure.
