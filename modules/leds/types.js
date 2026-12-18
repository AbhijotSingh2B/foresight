export const LED_TYPES = {
  ws2812b: { id: 'ws2812b', name: 'WS2812B', channels: 3, microsPerLed: 30, wledType: 22 },
  sk6812: { id: 'sk6812', name: 'SK6812 RGB', channels: 3, microsPerLed: 30, wledType: 22 },
  sk6812rgbw: { id: 'sk6812rgbw', name: 'SK6812 RGBW', channels: 4, microsPerLed: 40, wledType: 30 },
};

// UCS8904, TM1814 and the virtual DDP RGBW bus also carry a white channel.
const RGBW_WLED_TYPES = new Set([29, 30, 31, 88]);

export function typeFromWled(number) {
  return RGBW_WLED_TYPES.has(number) ? LED_TYPES.sk6812rgbw : LED_TYPES.ws2812b;
}
