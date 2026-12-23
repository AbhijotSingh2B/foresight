# wled

```js
const d = new WledDevice({ host, mac });  // EventEmitter
await d.connect()      // tries host, then scans the local /24 for the MAC or any WLED; emits 'status'
d.status               // { connected, host, name, version, count, typeId, brightness, maxMilliamps, milliampsPerLed, live, override, fps, signal, milliamps }
await d.releaseOverride()  // POST {lor:0} to /json/state: ends WLED's live override so DDP is heard again; false when offline or refused
d.send(packets)        // UDP 4048, never queues, never throws
d.watchPixels(fn) / d.stopWatching()      // live pixels from WLED's web socket: fn(Uint8Array rgb)
await d.close()
```

Never changes any WLED setting.
