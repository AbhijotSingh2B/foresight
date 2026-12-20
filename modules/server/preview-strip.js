// The strip the preview pretends to have while no ESP32 is connected: LEDs per metre times metres.
// With an ESP32 connected the show always follows the real strip, so this never decides what is sent to it.
export const PER_METRE = [30, 60, 96, 144];
export const METRES = [1, 2, 3, 4, 5];
export const PREVIEW_STRIP_DEFAULT = { perMetre: 30, metres: 1 };

export const validPreviewStrip = (perMetre, metres) => PER_METRE.includes(perMetre) && METRES.includes(metres);

/** A clean { perMetre, metres } from saved data; each field falls back to its default. */
export function cleanPreviewStrip(input) {
  const perMetre = PER_METRE.includes(input?.perMetre) ? input.perMetre : PREVIEW_STRIP_DEFAULT.perMetre;
  const metres = METRES.includes(input?.metres) ? input.metres : PREVIEW_STRIP_DEFAULT.metres;
  return { perMetre, metres };
}

export const previewCount = ({ perMetre, metres }) => perMetre * metres;

/** The supply to assume with no ESP32: `base` is enough for 30 LEDs, and a longer strip gets a bigger one. */
export const previewMilliamps = (count, base) => base * Math.max(1, count / 30);
