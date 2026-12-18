# Concert look plan

Agreed 16 December 2026. Build on 17 December 2026. Measurements from the owner's clips are in `concert-reference.md`.

**Status, 18 December 2026:** steps 1 and 2 are built, in `modules/show/legacy` and `modules/show/concert`. Strobes and ladders are locked to the beat, with patterns in `concert/patterns.js`. Step 3 is open.

## Step 1: save today's show as Legacy (done)

- Do this before any other change to `modules/show`. The project has no git history to go back to.
- Keep the current engine as it is and add a **Legacy** look that selects it, with today's settings: Sunset, brightness 0.6, energy 0.8, strobe Full, strobe power 1, auto strobe on, effect Auto.
- The engine's output is repeatable, so record a fingerprint of it first and add a test that fails if Legacy ever changes.

## Step 2: build first

Big hits:
1. **Ladder:** flashes speed up into the drop, then a hard stop.
2. **Bloom:** the whole strip goes white, then melts into the song's colour in about 0.3 s.
3. **Flame hit:** orange shoots out from the centre and fades in about 0.4 s.

Between hits:

7. **Dim hold:** one low colour that breathes with the bass, so hits look bigger.
8. **Fill-up:** the strip fills from the centre during a build and bursts on the drop.

Rules:
- Never use the same hit twice in a row.
- Save the full white strobe for the song's biggest drop.
- One main colour and one accent per song part, changing only when the part changes.

## Step 3: add after the owner has seen step 2

4. **Split strobe:** the left and right halves flash in turn.
5. **Colour strobe:** flashes in the song's colour, with one white flash at the end.
6. **Blackout hit:** one beat of darkness, then everything at once.
9. **Sweep:** a beam crosses the strip once per bar.
10. **Drum zones:** kicks light the ends and snares light the centre. Meant for dhol-heavy songs.
11. **Embers:** small sparks fade out after a big hit.

## Watch out for

- Everything still goes through the flash limiter. Check the split strobe carefully: the two halves can cancel out in the strip's average brightness, so the limiter may not count those flashes.
- On a first play the song's biggest drop and its parts aren't known yet. Decide what to do then.
- "One colour per song part" needs the song parts idea in `to-fix.md`.
