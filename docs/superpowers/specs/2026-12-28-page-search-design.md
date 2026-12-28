# Page: scrollable lyrics, tidier controls, search

Approved 2026-12-28 from a mockup ("build as drawn, fix the animations of back to song and sizing of search").

**Why:** the lyrics could only be watched, the scroll bars and tick boxes were the browser's own, Setup's hints floated between settings, and a setting could only be found by knowing its group.

## What it does
- **Lyrics:** always a real scroller. Following sets the scroll position, then plays the move as a transform (cheap, one animation). Scrolling by any means (wheel, finger, bar, keys) shows every line and pauses following; 5 s without scrolling, Back to the song, or pressing a line resumes it. A longer way back takes a little longer.
- **Scroll bars:** thin, rounded, no arrows, clear of rounded corners, seen only over the area they scroll. Touch devices and Firefox keep their own thin ones.
- **Tick boxes:** rounded, accent when ticked.
- **Setup:** title above its card, one `.setting` per setting with a line between, hint right under its own setting.
- **Search:** in Setup on PC and phone; Ctrl+K or / from anywhere. Finds settings, pop-ups and the choices in them. Forgives typos and knows similar words. Opens and marks the place; never changes a setting.

## Approaches for search
1. Read the names already on the page, plus a short list of similar words. **Chosen:** new settings are found without being registered.
2. A written list of settings: exact, but goes out of date.
3. A search library: a new dependency for about 40 lines of code.

## Left out
Past songs and the words of lyrics. Pads, which act the moment they are pressed.
