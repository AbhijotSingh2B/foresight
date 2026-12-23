# Segments and placement

For anyone with more than a single straight strip: a second strip, a strip folded round a TV, runs on different walls, or LEDs you want left dark.

Open the page, go to Setup, Lights, and open "Segments and placement". It is only on the PC page.

## What a segment is

A segment is a run of real LEDs: the first LED, how many, and whether it runs backwards. LED numbers start at 0, the one next to the ESP32 on a strip wired in the usual way.

Give it a name and a placement if you like (for example "Behind TV" or "Left wall"). They are only labels so you can tell the rows apart.

## Read from the ESP32

"Read from the ESP32" fills the table from what the ESP32 already knows: its own WLED segments, or, if WLED has one segment over the whole strip, its LED outputs (for example two strips on two pins). It only reads, it never writes to the ESP32. WLED's segments can overlap and ours cannot, so any that overlap an earlier one are skipped and the page says which. WLED does not know where each part is in the room, so set the order and placement yourself afterwards.

## Order matters

The rows, top to bottom, are the order the show runs through the room. If the top row is the left wall, the next is behind the TV and the last is the right wall, a chase or a wave runs from the left wall, across the TV, to the right wall, even if the wires go the other way round. Use Up and Down to change the order and "Runs backwards" to flip one run.

LEDs in no row stay dark. The line under the table says how many.

## Rules

- At most 16 segments.
- A segment cannot go past the last LED, and two segments cannot share an LED. The page tells you which one is wrong and does not send anything until it is fixed.
- "Use one plain strip" clears all segments and goes back to one straight strip.

## Flashing

The flash limit still holds. The strobe limit is kept for the whole strip and for each segment on its own, so one segment cannot flash more than the limit even if the others stay calm.

## The ESP32

Nothing is changed on the ESP32 and no WLED setting is touched. The app only sends colours for each LED, as before. If you add a second strip, WLED must already count its LEDs in its own LED settings; set that once in WLED's page.

## Coming later

Segments across more than one ESP32, a different look or strobe rule for each segment, and 2D positions are not in this version.
