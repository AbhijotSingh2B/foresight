import { $, make, setText } from '../../core/dom.js';

export const PER_METRE = [30, 60, 96, 144];
export const METRES = [1, 2, 3, 4, 5];

/** The words under the strip dropdowns: the total, and whether the real strip is in charge. */
export function stripText(strip) {
  const perMetre = PER_METRE.includes(strip?.perMetre) ? strip.perMetre : 30;
  const metres = METRES.includes(strip?.metres) ? strip.metres : 1;
  const chosen = perMetre * metres;
  const real = strip?.real === true;
  const count = Number.isInteger(strip?.count) && strip.count > 0 ? strip.count : chosen;
  return {
    perMetre,
    metres,
    total: real ? `${count} LEDs (real strip)` : `${chosen} LEDs`,
    hint: real
      ? `The ESP32 is connected, so the preview follows the real strip (${count} LEDs). Your choice (${chosen} LEDs) is kept for when it is not.`
      : 'No ESP32 connected: the preview draws the strip you choose here.',
  };
}

export function createStripSize({ send }) {
  const perMetre = $('strip-per-metre');
  const metres = $('strip-metres');
  for (const value of PER_METRE) perMetre.append(Object.assign(make('option', '', String(value)), { value: String(value) }));
  for (const value of METRES) metres.append(Object.assign(make('option', '', `${value} m`), { value: String(value) }));
  let current = { perMetre: 30, metres: 1 };
  let lastReal = false;
  let lastCount = 30;

  const choose = () => {
    const next = { perMetre: Number(perMetre.value), metres: Number(metres.value) };
    if (!PER_METRE.includes(next.perMetre) || !METRES.includes(next.metres)) return;
    current = next;
    paint({ ...next, count: lastReal ? lastCount : next.perMetre * next.metres, real: lastReal });
    send({ type: 'previewStrip', ...next });
  };
  perMetre.addEventListener('change', choose);
  metres.addEventListener('change', choose);

  function paint(strip) {
    const text = stripText(strip);
    perMetre.value = String(text.perMetre);
    metres.value = String(text.metres);
    setText($('strip-total'), text.total);
    setText($('strip-hint'), text.hint);
  }

  return {
    /** From hello or state. A local choice shows at once; the server confirms it with the next state. */
    apply(strip) {
      if (!strip) return;
      lastReal = strip.real === true;
      lastCount = strip.count;
      paint(strip);
      current = { perMetre: strip.perMetre, metres: strip.metres };
    },
    get current() {
      return current;
    },
    get real() {
      return lastReal;
    },
    get count() {
      return lastCount;
    },
  };
}
