# Approachable UI: proposal and prototype

Branch `proto/approachable-ui`. Only `modules/web` changed (plus this note). No server messages changed; every element id the scripts use is kept.

## Problems found, ranked

1. **Use shows everything at once.** About 14 control groups compete: look pills, source pills, a Live/Delayed pill, six system rows with descriptions, themes, levels, strobe, tap tempo, four pads. A new person cannot tell what matters.
2. **Setup is a pile, not tasks.** Effects, presets, strobe steps, LED type, power, genre, phone, log and demo sit in three columns in no order. Finding "where does the sound come from?" means reading everything. There is nowhere to put AirPlay or Light timing.
3. **Preview controls outrank show controls.** Two pill rows (look, source) sit under the strip but are rarely used. The one preview-adjacent choice that matters (Live or Delayed) is hidden among them and has no label.
4. **System list is tall.** Six rows with long descriptions push the pads off screen on desktop and the colours off screen on a phone.
5. **Jargon and mislabels.** "System", "Levels", "Simulated LED type", "Output", "Pads teach song memory", "Look up genres online" (does not say what is sent).
6. **Tap tempo lives with strobe**, but it fixes the BPM shown next to the song.
7. **Phone.** "Reset all" buttons (four on Use) and per-section clutter add scrolling; the play button is the same size as skip.

## Information architecture

**Use** (what you touch while a song plays), top to bottom:
Now playing (title, artist, big play button, seek) and tempo with Tap tempo. Strip preview, with the labelled **Sound: Live / Delayed** pill; look and source pills fold into "Preview options". Then **Light style**, **Colours**, **Brightness and energy**, **Strobe** (Off/Soft/Full, Strobe on drops). **Pads** always at the bottom on phones (sticky, thumb reach). "Reset all" no longer shows on Use.

**Setup** (one group at a time; pills on a phone, a side list on desktop; last group is remembered):
- **Lights**: Quick looks, Effect; folded: Strobe pattern, Tune each light style (per-system slider cards).
- **Sound**: what it hears, Match lights to sound (delayed mode), slot `#slot-light-timing`.
- **Music sources**: slot `#slot-airplay`, demo track (PC only), Song info (genre lookup, says exactly what is sent), Song memory.
- **Device**: send to strip, ESP32 status, power limit, LED type in the preview, phone remote (PC only).
- **Advanced**: page accent colour, event log.
Reset icons per setting and "Reset all" per section are kept, inside Setup.

## Text sketches

Phone, Use (375):
```
Use  Setup                 * connected
Midnight Run
Kite & Lantern . Groove
0:23 ----o------------- 1:30      128 BPM
[|<] (>) [>|]                 [Tap tempo]
[~~~~~~~ strip preview ~~~~~~~~]
Sound  ( Live | Delayed )
Preview: On the strip.   Preview options v
Light style
[Auto][Concert][Legacy]
[Drums][Club][Flow]
Auto chose Drums: bhangra...
Colours   [8 swatches, 4 x 2]
Brightness ====o==  Energy ===o===
Strobe  [Off][Soft][Full]  Strobe on drops (o)
-- sticky --
[Strobe][Blackout][Burst][Drop now]
```
Phone, Setup:
```
Use  Setup                 * connected
[~~~ strip ~~~]
( Lights )( Sound )( Music sources )( Device )( Advanced ) <- scrolls
Device
The LED strip, its power, and the phone remote.
Strip: Send the show to the strip (o)  ESP32 ... 
Power limit ====o      LED type in the preview ...
```
Desktop (1280), Use: title and tempo row; full-width strip with Sound pill left and Preview options right; four columns: Light style (selected row shows its description) | Colours + Brightness and energy | Strobe | Pads (2 x 2).
Desktop, Setup: strip; left list Lights / Sound / Music sources / Device / Advanced; right the chosen group, max 52rem wide, folds for the long parts.

## Prototype notes
- New `js/setup-groups.js` (tab-style group switcher, keyboard arrows, remembered in localStorage). Small edits in `main.js` (start it) and `controls.js` (hide demo on phones; label text).
- Kept the owner's "Mix" look: dark surface, quiet list, big keys, one accent, theme colour keys.
- Not done: the slots are empty hooks; no pill count or copy for AirPlay or Light timing.
- Tests: all 55 web tests pass unchanged (ids were kept). A test for `setup-groups.js` is not added yet.
