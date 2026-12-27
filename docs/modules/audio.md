# audio

```js
const c = new AudioCapture();   // EventEmitter: 'format' { rate, device }, 'samples' Float32Array, 'error' { message }, 'status', 'delay'
c.start(); c.stop();
c.setDelay({ on: true, seconds: 1.5 });   // seconds clamped to 0.5..3; takes effect at once, also across helper restarts
c.on('delay', ({ on, seconds, ready, input, output, problem }) => {});
```

Runs `helper.py` (PyAudioWPatch, WASAPI). Sends real-time zeros while the PC is silent and follows a change of default speakers. The engine rate can change at any `format`. `samples` are never delayed.

`helper.py` only starts it. Its parts are in `helper_parts/`: `wire` (what goes to the show), `samples`, `delay_line`, `windows_sound` (questions to Windows, read-only), `devices`, `settings` (and commands), `streams` (capture and speakers), `session` (which source is heard, the clock, reports). Send with `wire.send_json(...)`, so the checks can listen in.

CPU: about 10% of one core with music on (27 Dec 2026). The Python steps add up to about 3%, so there is little left to save.

**Modes, chosen by the helper.**
- No cable: loopback of the default speakers, exactly as before; `problem` is "VB-CABLE isn't installed".
- VB-CABLE installed: the cable's sound ("CABLE Output") is always played on to the real speakers (the default output, or if that is a cable the first non-cable output; set `LIGHTSHOW_OUTPUT` to part of a name to choose), so nothing is ever lost. Both the cable and the speakers' loopback stay open, and the samples come from:
  - delay off: the speakers' loopback, exactly as without the cable (it hears the cable's sound too). A user playing straight to the speakers is never deaf.
  - delay on: the cable, which is ahead of the speakers. If the speakers still have sound max(3 s, delay + 1 s) after the cable's last (so not just the end of the delayed sound after a pause), the loopback is used and `problem` is "Nothing is playing into CABLE Input, so lights aren't ahead of the music". As soon as the cable has sound it is used again. Switching opens nothing, keeps the sample clock running, and sends no `format` unless the rate differs.
- A change of default speakers is noticed within 2 s, even while music plays (read from the Windows device API, which changes nothing); both streams are then reopened.

**`delay` event.** Emitted on every change (and only then). `on`/`seconds` are what was asked for; `ready` is true only when the cable is found and playback to the speakers is running (delay on or off); `input`/`output` are the device names; `problem` is a short sentence or ''. Problems you can see: "VB-CABLE isn't installed"; "Couldn't play the cable's sound to the speakers (...); using the speakers' own sound" (playback failed, helper fell back to loopback);the "lights aren't ahead" sentence above; "The audio helper stopped; restarting it" / "The audio helper is not running" (from the Node side).

**How the delay is timed.** The helper keeps the cable's frames in a first-in-first-out line; the delay is the frames waiting divided by the rate. With the delay off the target is 80 ms: the speakers ask for 30 ms of sound after anything from 15 to 47 ms, and the old 40 ms ran dry on a busy PC. When the show listens to the cable with the delay off, its samples wait the extra 40 ms too (`hold_back` in `session.py`), so the lights keep their place against the sound. The cable and the speakers run on separate clocks, so every 10 ms playback callback compares a smoothed fill (about 1 s time constant) with the target and, if it is more than 3 ms off, drops or repeats one frame. That corrects up to 2000 ppm, ten times real drift. A change of seconds skips ahead (shorter) or goes quiet while the line refills (longer). Held sound is only in memory; nothing is stored or printed. Commands go to the helper as JSON lines on stdin: `{"type":"delay","on":true,"seconds":1.5}`.

**Measured.** A simulated hour with the two clocks 400 ppm apart in each direction and 2 ms callback jitter keeps the delay within about 5 ms (limit 20 ms); `tests/helper.test.js` runs five simulated minutes of this.

**Limits.** The speakers must run at the cable's sample rate (both 48000 Hz by default); otherwise the helper falls back to loopback and says so. With delay on, the loopback also hears the delayed playback, so the fallback waits for the cable to be silent longer than the delay.

**Speakers (several at once).** `setSpeakers([{ name, delayMs }])` (up to 4, unique, never a cable, `delayMs` 0 to 500) sends `{"type":"speakers","list":[...]}` to the helper (resent on every helper start). Empty means the Windows default, exactly as before. With the cable, the helper plays one stream per chosen speaker, each with its own `DelayLine` (so its own clock-drift correction) at target = base delay + `delayMs`; the alignment slider changes the targets live, no reopen. A chosen speaker that is off or unplugged is skipped (state `missing`) and joins again when it returns (the helper reads the list of active outputs from Windows every 2 s, read-only, and reopens only when a chosen one came or went or the choice changed); one that cannot run at the cable's rate or channel count shows `error` with the reason; if none can play, the default plays (`usingDefault`). Any speaker choice also makes the show listen to the cable (like Delayed mode), falling back to the loopback when the cable is silent and the speakers are not. Without VB-CABLE the choice is not applied (state `waiting`). Event `outputs`: `{ devices: [{ name, default }], cableId, cable, usingDefault, speakers: [{ name, delayMs, state: playing|missing|error|waiting, detail }] }`; `cableId` is the Windows endpoint id of "CABLE Input", used to point UxPlay at it. The lights follow the cable's sound (the earliest speaker); a speaker with extra `delayMs` plays after the lights.

**Volume.** What the speakers get is the cable's sound times two volumes: the show's own (`{"type":"volume","level":0..100}`, squared) and Windows' volume and mute of CABLE Input, which is what the volume keys move when the cable is the Windows default. The cable ignores that volume (at 50%, Windows' -10.5 dB, its sound did not drop with it), so `VolumeReader` reads it 20 times a second (about 0.7% of a core; read-only, nothing is ever set) and `Output.play` applies it after the delay line: heard at once in Delayed mode, in a 30 ms ramp so it can't click. While it can't be read the last volume stays, so a muted show never suddenly plays; it is full only if no reading was ever made. The lights hear the cable, so they don't change; with either volume down the show listens to the cable even without Delayed mode or chosen speakers, because the speakers' own sound is quieter then. CABLE Output's recording level is different: it does weaken what the show and the speakers get, so keep it at 100.

**Muted cable.** A muted CABLE Output gives the helper pure silence. While the cable has been silent for 3 s (and the show listens to it), the helper asks Windows every 5 s whether it is muted (read-only, about 20 ms a time) and reports it as the delay `problem`, which the guide shows as "Unmute CABLE Output". After unmuting, the Audio helper may need a stop and start.

`stop()` and giving up also emit `outputs` with `cable: false` and empty lists, so AirPlay leaves the cable.
