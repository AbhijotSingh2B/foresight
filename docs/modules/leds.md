# leds

```js
LED_TYPES   // { ws2812b, sk6812, sk6812rgbw }: { id, name, channels: 3|4, microsPerLed, wledType }
typeFromWled(number)                      // 22 -> ws2812b, 30 -> sk6812rgbw, unknown RGB -> ws2812b
encode(frame, typeId, { whiteAndRgb }) -> Uint8Array   // linear light to bytes, 3 or 4 per LED
new DdpEncoder().packets(bytes, channels) -> Uint8Array[]   // sequence 1..15, push flag on last packet only
new Simulator(config).receive(packets) -> { rgb: Uint8Array(count*3), white: Uint8Array(count), milliamps, limited: 0..1, fps }
// config: { count, typeId, brightness: 0..255, maxMilliamps, milliampsPerLed }
```

The simulator decodes real DDP bytes and follows WLED 16.0.1's own arithmetic.
