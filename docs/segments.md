# Segments and placement

One straight strip? You can skip this page. Segments are for everything else: a second strip, a strip folded round a TV, runs on different walls, or LEDs you want left dark.

On the PC, open the page, go to Setup, Light details, and open "Segments and placement". The phone page doesn't have it.

## What a segment is

A segment is a run of real LEDs: the first LED, how many, and whether it runs backwards. LED numbers start at 0, the one next to the ESP32 on a strip wired in the usual way.

Give it a name and a placement if you like (for example "Behind TV" or "Left wall"). They're only labels, so you can tell the rows apart.

## Read from the ESP32

"Read from the ESP32" fills the table from what the ESP32 already knows: its own WLED segments, or, if WLED has one segment over the whole strip, its LED outputs (for example two strips on two pins). It only reads; nothing on the ESP32 changes. WLED's segments can overlap and ours cannot, so any that overlap an earlier one are skipped and the page says which. WLED doesn't know where each part is in the room, so set the order and placement yourself afterwards.

## Order matters

The rows, top to bottom, are the order the show runs through the room. If the top row is the left wall, the next is behind the TV and the last is the right wall, a chase or a wave runs from the left wall, across the TV, to the right wall, even if the wires go the other way round. Use Up and Down to change the order and "Runs backwards" to flip one run.

LEDs in no row stay dark. The line under the table says how many.

## Rules

- At most 16 segments.
- A segment cannot go past the last LED, and two segments cannot share an LED. The page tells you which one is wrong, and sends nothing until it's fixed.
- "Use one plain strip" clears all segments and goes back to one straight strip.

## Flashing

The flash limit covers the whole strip and each segment on its own. One segment can't flash faster than the limit, even if the others stay calm.

## The ESP32

No WLED setting is touched. The show only sends a colour for each LED, as it always did. If you add a second strip, WLED must already count its LEDs in its own LED settings; set that once in WLED's page.

## Coming later

You can't yet spread segments over more than one ESP32, give each one its own look or strobe rule, or place them in 2D.
