# Developer notes

These are working notes for people changing the code. To set up or use the show, read [the docs](https://abhijotsingh2b.github.io/foresight/guide/).

## Using the show

- [Launcher](launcher.md): start and stop the show from a Desktop icon.
- [Segments and placement](segments.md): more than one strip, or one strip folded round a room.

## Changing the code

Start with [how the modules fit together](modules.md), then read only the one you're working on:

| Module | Read it to change |
|---|---|
| [audio](modules/audio.md) | How the PC's sound is heard and delayed |
| [listen](modules/listen.md) | Beats, tempo, drops and notes |
| [show](modules/show.md) | Light styles, strobe, themes, the flash limiter |
| [songs](modules/songs.md) and [refine](modules/refine.md) | Now playing, and what is remembered |
| [leds](modules/leds.md) and [layout](modules/layout.md) | LED types, and the order they run in |
| [wled](modules/wled.md) | The link to the ESP32 |
| [airplay](modules/airplay.md) | Playing from an iPhone |
| [lyrics](modules/lyrics.md) | Finding and timing the words |
| [covers](modules/covers.md) | Finding a sharper cover picture |
| [server](modules/server.md) and [web](modules/web.md) | The show loop, page messages and the control page |

`docs/dev` has the scripts that draw the pictures in the README.

## What's next

- [Roadmap](roadmap.md): ideas, big and small.
- [Things to fix](to-fix.md): what's broken, or not checked yet.

## Old plans and research

These were written while the show was being designed. They explain why things are the way they are, but the code has moved on since.

- [The first plan](light-show-plan.md)
- [Light styles: design](light-systems-design.md) and [build plan](light-systems-plan.md)
- [Concert: what real stage lights do](concert-reference.md) and [the look built from it](concert-look-plan.md)
- [Making the PC a speaker for iPhone apps](receivers-research.md)
- [An easier control page](ui-redesign-proposal.md)
- [Working notes](pick-up-tomorrow.md)
