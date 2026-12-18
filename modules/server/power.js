// WLED keeps this much of the limit for the ESP32 itself, and 1 mA per LED is always drawn.
const ESP_MILLIAMPS = 120;
// Stay just under, so WLED's own limiter has nothing left to do.
const MARGIN = 0.97;

export const POWER_LIMIT_RANGE = { min: 200, max: 20_000 };

/** The lower of our limit and the ESP32's own; 0 means no limit for either. */
export function effectiveLimit(ours, device) {
  const limits = [ours, device].filter((v) => Number.isFinite(v) && v > 0);
  return limits.length ? Math.min(...limits) : 0;
}

/** How much to dim a frame that would draw `milliamps` in total, so that it fits `limit`. */
export function dimToFit(milliamps, limit, count) {
  const idle = ESP_MILLIAMPS + count;
  const wanted = milliamps - idle;
  if (!(limit > 0) || wanted <= 0 || milliamps <= limit) return 1;
  return Math.max(0, (limit - idle) * MARGIN) / wanted;
}
