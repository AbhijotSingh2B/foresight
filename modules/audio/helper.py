"""Streams audio to stdout as mono float32, and can play it back to the speakers late.

Without VB-CABLE: captures the default speakers' loopback, as always.
With VB-CABLE the cable's sound is always played on to the real speakers (late when the delay is on,
with a small fixed delay when off, so sound is never lost), and:
  delay off: the samples are the speakers' loopback, exactly as without the cable (it hears the cable's
             sound too, since that plays on the speakers);
  delay on:  the samples are "CABLE Output", ahead of what is heard. If the cable has been silent for a
             while but the speakers are not, the speakers' loopback is used until the cable has sound.

Wire format out: 1 byte type, 4 byte little-endian length, payload.
Type 1 is JSON (format, status, error, delay); type 2 is float32 little-endian samples.
Commands in (stdin): one JSON object per line, {"type": "delay", "on": bool, "seconds": number}.
Audio is never stored or printed; it only lives in the delay line's memory.
"""
import array
import json
import msvcrt
import os
import queue
import struct
import sys
import threading
import time

EXIT_MISSING_PACKAGE = 3
CHUNK_SECONDS = 0.01
QUEUE_LIMIT = 200
SILENCE_BEFORE_RECHECK = 2.5
RETRY_EVERY = 3.0
# Normal callback jitter must not produce zeros: wait this long before filling a gap.
JITTER_GRACE = 0.06
SILENT_GRANULARITY = 0.01
STALL_LIMIT = 1.0
NO_CABLE = "VB-CABLE isn't installed"
CABLE_CAPTURE_NAME = 'CABLE Output'
CABLE_MARK = 'CABLE'
CABLE_RECHECK = 10.0
CABLE_SILENT_AFTER = 3.0   # delay on: this long without sound on the cable, and sound on the speakers -> use the speakers
LOOP_AUDIBLE_WITHIN = 0.5
DEFAULT_CHECK_EVERY = 2.0
NOT_AHEAD = "Nothing is playing into CABLE Input, so lights aren't ahead of the music"
PASSTHROUGH_SECONDS = 0.04
MIN_SECONDS, MAX_SECONDS = 0.5, 3.0
# Drift control (see DelayLine): act on a smoothed fill, one frame at a time.
TOLERANCE_SECONDS = 0.003
JUMP_SECONDS = 0.05
SMOOTHING = 0.01
# A line that is this far (or less) under its target keeps playing and catches up (a short hiccup in capture);
# further under it waits and refills (the delay was raised, or capture stopped for a while).
KEEP_PLAYING_SECONDS = 0.25
FAST_ERROR_SECONDS = 0.02   # further off than this: correct up to FAST_FRAMES per callback instead of 1
FAST_FRAMES = 8
OUTPUT_CHUNK_SECONDS = 0.03   # the speakers' buffer: bigger than the capture's, since the sound is late anyway
HEALTH_EVERY = 10.0
PA_INPUT_OVERFLOW, PA_OUTPUT_UNDERFLOW = 2, 4

stop = threading.Event()
out = sys.stdout.buffer


def send(kind, payload):
    out.write(struct.pack('<BI', kind, len(payload)) + payload)
    out.flush()


def send_json(**fields):
    send(1, json.dumps(fields).encode('utf-8'))


class Settings:
    """What the show asked for. Changed from the stdin thread, read by the main loop."""

    def __init__(self):
        self.lock = threading.Lock()
        self.on = False
        self.seconds = 1.0
        self.listeners = []

    def target(self):
        with self.lock:
            return self.seconds if self.on else PASSTHROUGH_SECONDS

    def apply(self, on, seconds):
        try:
            seconds = float(seconds)
        except (TypeError, ValueError):
            seconds = self.seconds
        if seconds != seconds:  # NaN
            seconds = self.seconds
        seconds = min(MAX_SECONDS, max(MIN_SECONDS, seconds))
        with self.lock:
            self.on = bool(on)
            self.seconds = seconds
            target = self.seconds if self.on else PASSTHROUGH_SECONDS
        for listener in list(self.listeners):
            listener(target)


def handle_command(line, settings):
    try:
        command = json.loads(line)
    except ValueError:
        return
    if isinstance(command, dict) and command.get('type') == 'delay':
        settings.apply(command.get('on'), command.get('seconds'))


def watch_parent(settings=None):
    try:
        for line in iter(sys.stdin.buffer.readline, b''):
            if settings is not None:
                handle_command(line, settings)
    except (OSError, ValueError):
        pass
    stop.set()


def to_mono(raw, channels):
    samples = array.array('f')
    samples.frombytes(raw)
    if channels == 1:
        return samples
    if channels == 2:
        return array.array('f', [(left + right) * 0.5 for left, right in zip(samples[0::2], samples[1::2])])
    columns = [samples[i::channels] for i in range(channels)]
    return array.array('f', [sum(frame) / channels for frame in zip(*columns)])


def reshape(chunk, have, want, fb):
    """`want` frames from `have` frames by repeating or dropping single frames, spread evenly along the chunk."""
    n = abs(want - have)
    if n == 0 or have < 2 * n:
        return chunk[:want * fb] + (chunk[-fb:] * (want - have) if want > have and chunk else b'')
    parts = []
    start = 0
    for i in range(n):
        end = (i + 1) * have // n
        segment = chunk[start * fb:end * fb]
        parts.append(segment + segment[-fb:] if want > have else segment[:-fb])
        start = end
    return b''.join(parts)


class DelayLine:
    """A first-in-first-out of audio frames that plays out `target` seconds behind what came in.

    How the delay is timed: the delay is the number of frames waiting in the line, divided by the rate.
    Capture and playback run on different clocks (cable vs speakers), so the line slowly fills or
    empties. Each playback callback compares a smoothed fill with the target and drops or repeats one
    frame (about 20 microseconds of sound) when it is more than TOLERANCE_SECONDS off. That caps the
    correction at 1 frame per 10 ms callback (2000 ppm), far more than real clock drift (under 200 ppm),
    so the delay cannot wander. A big change (the user changes the delay) skips ahead or re-fills.
    """

    def __init__(self, rate, frame_bytes, target_seconds=PASSTHROUGH_SECONDS):
        self.rate = rate
        self.frame_bytes = frame_bytes
        self.lock = threading.Lock()
        self.buffer = bytearray()
        self.target = int(target_seconds * rate)
        self.capacity = int((MAX_SECONDS + 1.0) * rate) * frame_bytes
        self.tolerance = max(1, int(TOLERANCE_SECONDS * rate))
        self.jump = max(2, int(JUMP_SECONDS * rate))
        self.keep = max(self.jump, int(KEEP_PLAYING_SECONDS * rate))
        self.fast = max(1, int(FAST_ERROR_SECONDS * rate))
        self.primed = False
        self.smooth = 0.0
        self.written = 0   # frames ever written
        self.seen = 0
        self.dropped = 0   # frames dropped or skipped to hold the delay
        self.repeated = 0
        self.underruns = 0
        self.skipped = 0   # frames thrown away in one go (the delay was lowered, or capture ran far ahead)
        self.refills = 0   # times output paused to refill the line

    def set_target(self, seconds):
        with self.lock:
            self.target = int(seconds * self.rate)

    def write(self, data):
        with self.lock:
            self.buffer += data
            self.written += len(data) // self.frame_bytes
            extra = len(self.buffer) - self.capacity
            if extra > 0:
                del self.buffer[:extra]
                self.dropped += extra // self.frame_bytes

    def fill(self):
        with self.lock:
            return len(self.buffer) // self.frame_bytes

    def head_index(self):
        """Index of the next frame to be played, counted from the first frame ever written."""
        with self.lock:
            return self.written - len(self.buffer) // self.frame_bytes

    def read(self, frames):
        fb = self.frame_bytes
        with self.lock:
            fill = len(self.buffer) // fb
            if not self.primed:
                if fill < max(self.target, frames):
                    return bytes(frames * fb)
                self.primed = True
                self.smooth = float(fill)
            fresh = self.written != self.seen
            self.seen = self.written
            if fill < frames:
                self.underruns += 1
                if self.target - fill <= self.keep:
                    # Capture hiccuped: play what there is, silence for the rest, and carry on. Pausing to
                    # refill would turn a few missing milliseconds into a longer break.
                    chunk = bytes(self.buffer) + bytes((frames - fill) * fb)
                    self.buffer.clear()
                    self.smooth = 0.0
                    return chunk
                self.primed = False
                self.refills += 1
                self.buffer.clear()
                return bytes(frames * fb)
            if fill - self.target > self.jump:
                skip = fill - self.target
                del self.buffer[:skip * fb]
                self.dropped += skip
                self.skipped += skip
                fill = self.target
                self.smooth = float(fill)
            elif self.target - fill > self.keep and fresh:
                # The delay was raised, or capture stopped for a good while and came back: wait until the
                # line has refilled. (With no new input the line just plays out what it has.)
                self.primed = False
                self.refills += 1
                return bytes(frames * fb)
            raw_error = fill - self.target
            if abs(raw_error) > self.fast:
                # Well off (a hiccup took some of the delay): catch up quickly, a few frames per callback,
                # spread along the chunk, rather than pausing the sound.
                self.smooth = float(fill)
                n = FAST_FRAMES if raw_error < 0 else min(FAST_FRAMES, max(0, fill - frames))
                take = frames + n if raw_error > 0 else frames - n
            else:
                self.smooth += SMOOTHING * (fill - self.smooth)
                error = self.smooth - self.target
                take = frames
                if error > self.tolerance and fill > frames:
                    take = frames + 1
                    self.smooth -= 1
                elif error < -self.tolerance:
                    take = frames - 1
                    self.smooth += 1
            chunk = bytes(self.buffer[:take * fb])
            del self.buffer[:take * fb]
            if take > frames:
                self.dropped += take - frames
            elif take < frames:
                self.repeated += frames - take
            return reshape(chunk, take, frames, fb) if take != frames else chunk


class CableMissing(Exception):
    pass


def is_cable(name):
    return CABLE_MARK in name.upper()


def wasapi_devices(pa, pyaudio):
    host = pa.get_host_api_info_by_type(pyaudio.paWASAPI)
    devices = []
    for index in range(pa.get_device_count()):
        info = pa.get_device_info_by_index(index)
        if info['hostApi'] == host['index'] and not info.get('isLoopbackDevice'):
            devices.append(info)
    return host, devices


def find_cable_capture(devices):
    for info in devices:
        if info['maxInputChannels'] > 0 and CABLE_CAPTURE_NAME in info['name']:
            return info
    return None


def find_speakers(host, devices, preferred=''):
    """The default output, unless that is the cable itself (then the first real output). Never a cable."""
    outputs = [d for d in devices if d['maxOutputChannels'] > 0 and not is_cable(d['name'])]
    if preferred:
        for info in outputs:
            if preferred.lower() in info['name'].lower():
                return info
    for info in outputs:
        if info['index'] == host['defaultOutputDevice']:
            return info
    return outputs[0] if outputs else None


def default_render_id():
    """Id of Windows' default speakers, or '' if it cannot be read. Read-only; changes nothing."""
    try:
        import ctypes
        from ctypes import wintypes
        ole = ctypes.OleDLL('ole32')
        ole.CoInitializeEx(None, 0)

        class GUID(ctypes.Structure):
            _fields_ = [('a', ctypes.c_uint32), ('b', ctypes.c_uint16), ('c', ctypes.c_uint16), ('d', ctypes.c_ubyte * 8)]

        def guid(text):
            import uuid
            u = uuid.UUID(text)
            g = GUID()
            g.a, g.b, g.c = u.time_low, u.time_mid, u.time_hi_version
            for i, byte in enumerate(u.bytes[8:]):
                g.d[i] = byte
            return g

        enumerator = ctypes.c_void_p()
        ole.CoCreateInstance(ctypes.byref(guid('BCDE0395-E52F-467C-8E3D-C4579291692E')), None, 1,
                             ctypes.byref(guid('A95664D2-9614-4F35-A746-DE8DB63617E6')), ctypes.byref(enumerator))

        def method(obj, index, *argtypes):
            vtable = ctypes.cast(ctypes.cast(obj, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
            return ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *argtypes)(vtable[index])

        device = ctypes.c_void_p()
        method(enumerator, 4, ctypes.c_int, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p))(enumerator, 0, 0, ctypes.byref(device))
        text = ctypes.c_wchar_p()
        method(device, 5, ctypes.POINTER(ctypes.c_wchar_p))(device, ctypes.byref(text))
        value = text.value or ''
        ole.CoTaskMemFree(ctypes.cast(text, ctypes.c_void_p))
        method(device, 2)(device)
        method(enumerator, 2)(enumerator)
        return value
    except Exception:
        return ''


class Loopback:
    def __init__(self, pyaudio):
        self.pyaudio = pyaudio
        self.pa = None
        self.stream = None
        self.channels = 0
        self.rate = 0
        self.device = ''
        self.output = ''
        self.chunks = queue.Queue(QUEUE_LIMIT)
        self.overflows = 0     # capture callbacks PortAudio flagged as overflowed (sound lost before us)
        self.underflows = 0    # playback callbacks flagged as underflowed (the speakers ran dry)

    def feed(self, data):
        pass

    def callback(self, data, frames, time_info, status):
        if status & PA_INPUT_OVERFLOW:
            self.overflows += 1
        self.feed(data)
        try:
            self.chunks.put_nowait(data)
        except queue.Full:
            try:
                self.chunks.get_nowait()
            except queue.Empty:
                pass
            try:
                self.chunks.put_nowait(data)
            except queue.Full:
                pass
        return (None, self.pyaudio.paContinue)

    # PortAudio caches its device list, so only a fresh PyAudio sees a new default device.
    def open(self):
        self.close()
        pa = self.pyaudio.PyAudio()
        try:
            info = pa.get_default_wasapi_loopback()
            rate = int(info['defaultSampleRate'])
            channels = int(info['maxInputChannels'])
            self.stream = pa.open(
                format=self.pyaudio.paFloat32,
                channels=channels,
                rate=rate,
                input=True,
                input_device_index=info['index'],
                frames_per_buffer=int(rate * CHUNK_SECONDS),
                stream_callback=self.callback,
            )
        except BaseException:
            pa.terminate()
            raise
        self.pa = pa
        self.rate = rate
        self.channels = channels
        self.device = info['name']

    def is_active(self):
        try:
            return self.stream is not None and self.stream.is_active()
        except OSError:
            return False

    def close(self):
        stream, pa = self.stream, self.pa
        self.stream = self.pa = None
        try:
            if stream is not None:
                stream.close()
        except OSError:
            pass
        try:
            if pa is not None:
                pa.terminate()
        except OSError:
            pass
        while True:
            try:
                self.chunks.get_nowait()
            except queue.Empty:
                break


class Cable(Loopback):
    """Captures CABLE Output; plays the same sound to the real speakers through a DelayLine."""

    def __init__(self, pyaudio, settings):
        super().__init__(pyaudio)
        self.settings = settings
        self.line = None
        self.out_stream = None

    def feed(self, data):
        line = self.line
        if line is not None:
            line.write(data)

    def play(self, in_data, frames, time_info, status):
        if status & PA_OUTPUT_UNDERFLOW:
            self.underflows += 1
        line = self.line
        data = line.read(frames) if line is not None else bytes(frames * self.channels * 4)
        return (data, self.pyaudio.paContinue)

    def open(self):
        self.close()
        pa = self.pyaudio.PyAudio()
        try:
            host, devices = wasapi_devices(pa, self.pyaudio)
            cable = find_cable_capture(devices)
            if cable is None:
                raise CableMissing()
            speakers = find_speakers(host, devices, os.environ.get('LIGHTSHOW_OUTPUT', ''))
            if speakers is None:
                raise RuntimeError('no speakers other than the cable were found')
            rate = int(cable['defaultSampleRate'])
            channels = int(cable['maxInputChannels'])
            if channels > int(speakers['maxOutputChannels']):
                raise RuntimeError(f"the speakers have fewer channels than the cable ({channels})")
            try:
                pa.is_format_supported(
                    rate, output_device=speakers['index'], output_channels=channels, output_format=self.pyaudio.paFloat32)
            except ValueError:
                raise RuntimeError(f"the speakers can't run at the cable's {rate} Hz; set both to the same rate in Windows sound settings")
            self.line = DelayLine(rate, channels * 4, self.settings.target())
            self.settings.listeners.append(self.line_target)
            frames = int(rate * CHUNK_SECONDS)
            out_frames = int(rate * OUTPUT_CHUNK_SECONDS)
            self.out_stream = pa.open(
                format=self.pyaudio.paFloat32, channels=channels, rate=rate, output=True,
                output_device_index=speakers['index'], frames_per_buffer=out_frames, stream_callback=self.play)
            self.stream = pa.open(
                format=self.pyaudio.paFloat32, channels=channels, rate=rate, input=True,
                input_device_index=cable['index'], frames_per_buffer=frames, stream_callback=self.callback)
        except BaseException:
            self.close()
            pa.terminate()
            raise
        self.pa = pa
        self.rate = rate
        self.channels = channels
        self.device = cable['name']
        self.output = speakers['name']

    def line_target(self, seconds):
        line = self.line
        if line is not None:
            line.set_target(seconds)

    def is_active(self):
        try:
            return (self.stream is not None and self.stream.is_active()
                    and self.out_stream is not None and self.out_stream.is_active())
        except OSError:
            return False

    def close(self):
        if self.line_target in self.settings.listeners:
            self.settings.listeners.remove(self.line_target)
        out_stream = self.out_stream
        self.out_stream = None
        try:
            if out_stream is not None:
                out_stream.close()
        except OSError:
            pass
        super().close()  # closes the capture stream, and PortAudio
        self.line = None


class Session:
    """Owns the two sources and decides which one the show hears.

    loop: the speakers' loopback (today's capture). cable: CABLE Output with playback to the speakers.
    With no cable only loop exists. With the cable both run, so switching never opens a device.
    """

    def __init__(self, make_cable, make_loopback, settings, default_id=default_render_id):
        self.make_cable = make_cable
        self.make_loopback = make_loopback
        self.settings = settings
        self.default_id = default_id
        self.cable = None
        self.loop = None
        self.active = None
        self.fallback = False
        self.problem = ''
        self.reported = None
        self.announced = None
        self.clock_start = 0.0
        self.sent = 0
        self.last_data = 0.0
        self.audible = {'cable': 0.0, 'loop': 0.0}
        self.last_audible = time.monotonic()
        self.next_retry = 0.0
        self.next_default_check = 0.0
        self.opened_default = ''
        self.failed = False
        self.reported_silent = False
        self.last_error = None
        self.health_at = 0.0
        self.health_seen = (0, 0, 0, 0)

    def source(self):
        return self.cable if self.active == 'cable' else self.loop if self.active == 'loop' else None

    def reset_clock(self, now):
        self.clock_start = now
        self.sent = 0

    def emit_samples(self, samples):
        send(2, samples.tobytes())
        self.sent += len(samples)

    def report(self):
        """Tell node what the delay is doing; only when something changed."""
        cable = self.cable
        shown = cable or self.loop
        problem = self.problem or (NOT_AHEAD if self.fallback and self.settings.on else '')
        state = (cable is not None, shown.device if shown else '', cable.output if cable else '', problem)
        if state != self.reported:
            self.reported = state
            send_json(type='delay', ready=state[0], input=state[1], output=state[2], problem=state[3])

    def report_health(self, now):
        """Every HEALTH_EVERY seconds, tell node about any gaps in the played sound since the last report."""
        if now < self.health_at:
            return
        self.health_at = now + HEALTH_EVERY
        cable = self.cable
        line = cable.line if cable else None
        if line is None:
            return
        total = (line.underruns, line.skipped, cable.underflows, cable.overflows)
        before = self.health_seen
        self.health_seen = total
        delta = [max(0, a - b) for a, b in zip(total, before)]
        if any(delta):
            send_json(type='glitches', seconds=HEALTH_EVERY, underruns=delta[0], dropped=delta[1],
                      deviceUnderflows=delta[2], inputOverflows=delta[3])

    # -- opening
    def close_all(self):
        for source in (self.cable, self.loop):
            if source is not None:
                source.close()
        self.cable = self.loop = None

    def open_all(self):
        self.close_all()
        self.problem = ''
        self.opened_default = self.default_id()
        try:
            cable = self.make_cable(self.settings)
            cable.open()
            self.cable = cable
        except CableMissing:
            self.problem = NO_CABLE
        except Exception as error:
            self.problem = f"Couldn't play the cable's sound to the speakers ({error}); using the speakers' own sound"
        loop_error = None
        try:
            loop = self.make_loopback()
            loop.open()
            self.loop = loop
        except Exception as error:
            loop_error = error
        if self.cable is None and self.loop is None:
            raise loop_error

    def reopen(self, now):
        self.next_retry = now + RETRY_EVERY
        before = self.announced
        try:
            self.open_all()
        except Exception as error:
            self.failed = True
            self.active = None
            message = f'Cannot open the speakers for capture: {error}'
            if message != self.last_error:
                self.last_error = message
                send_json(type='error', message=message)
            self.report()
            return
        self.failed = False
        self.last_error = None
        now = time.monotonic()  # opening can take a while; the clock must not start before it
        self.last_audible = self.audible['cable'] = self.audible['loop'] = now
        self.fallback = False
        self.active = None
        self.announced = None  # so choosing the first source does not announce a format twice
        self.choose(now)
        self.announced = before
        source = self.source()
        identity = (source.device, source.rate)
        if identity != before:
            if before is None or before[1] != source.rate:
                self.reset_clock(now)
            self.announced = identity
            send_json(type='format', rate=source.rate, device=source.device)
        send_json(type='status', state='capturing')
        self.report()

    # -- choosing what the show hears
    def choose(self, now):
        want, fallback = self.active, self.fallback
        if self.cable is None:
            want, fallback = 'loop', False
        elif self.loop is None:
            want, fallback = 'cable', False
        elif not self.settings.on:
            want, fallback = 'loop', False
        else:
            limit = max(CABLE_SILENT_AFTER, self.settings.seconds + 0.5)
            cable_heard = now - self.audible['cable'] < 0.1
            if fallback:
                if cable_heard:
                    want, fallback = 'cable', False
            elif now - self.audible['cable'] >= limit and now - self.audible['loop'] < LOOP_AUDIBLE_WITHIN:
                want, fallback = 'loop', True
            else:
                want = 'cable'
        self.fallback = fallback
        if want == self.active:
            return
        self.active = want
        source = self.source()
        if self.announced is not None and source.rate != self.announced[1]:
            self.reset_clock(now)
            self.announced = (source.device, source.rate)
            send_json(type='format', rate=source.rate, device=source.device)

    # -- data
    def drain(self, now):
        got = False
        for name, source in (('cable', self.cable), ('loop', self.loop)):
            if source is None:
                continue
            for _ in range(50):
                try:
                    raw = source.chunks.get_nowait()
                except queue.Empty:
                    break
                got = True
                if any(raw):
                    self.audible[name] = now
                    if name == self.active:
                        self.last_audible = now
                        if self.reported_silent:
                            self.reported_silent = False
                            send_json(type='status', state='audible')
                self.choose(now)
                if name == self.active:
                    self.emit_samples(to_mono(raw, source.channels))
                    self.last_data = now
        return got

    def fill_silence(self, now):
        source = self.source()
        rate = source.rate if source else 0
        if not rate:
            return
        wait = JITTER_GRACE if now - self.last_data < 0.1 else SILENT_GRANULARITY
        missing = (now - self.clock_start) * rate - self.sent
        if missing < wait * rate:
            return
        count = int(min(missing, STALL_LIMIT * rate))
        if missing > count:
            self.clock_start += (missing - count) / rate
        self.emit_samples(array.array('f', bytes(4 * count)))

    def check_recovery(self, now):
        if self.failed:
            due = now >= self.next_retry
        elif any(s is not None and not s.is_active() for s in (self.cable, self.loop)):
            self.failed = True
            self.next_retry = now
            return
        else:
            due = False
            silent = now - self.last_audible >= SILENCE_BEFORE_RECHECK
            if silent and not self.reported_silent:
                self.reported_silent = True
                send_json(type='status', state='silent')
            if self.cable is None or self.loop is None:
                # One side is missing: look again in silence (a new cable or speakers), as before.
                due = silent and now >= self.next_retry
            if now >= self.next_default_check:
                self.next_default_check = now + DEFAULT_CHECK_EVERY
                current = self.default_id()
                due = due or (current != '' and self.opened_default != '' and current != self.opened_default)
        if due:
            self.reopen(now)

    def run(self):
        self.reopen(time.monotonic())
        while not stop.is_set():
            now = time.monotonic()
            got = self.drain(now) if not self.failed else False
            self.choose(now) if self.active else None
            self.fill_silence(time.monotonic())
            self.check_recovery(time.monotonic())
            self.report()
            self.report_health(time.monotonic())
            if not got:
                time.sleep(0.004)


def main():
    msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    try:
        import pyaudiowpatch as pyaudio
    except ImportError:
        send_json(type='error', message='PyAudioWPatch is not installed. Run: pip install PyAudioWPatch')
        return EXIT_MISSING_PACKAGE
    settings = Settings()
    threading.Thread(target=watch_parent, args=(settings,), daemon=True).start()
    session = Session(
        lambda s: Cable(pyaudio, s), lambda: Loopback(pyaudio), settings)
    try:
        session.run()
    except OSError:
        pass
    finally:
        if session.source is not None:
            session.source.close()
    return 0


if __name__ == '__main__':
    code = main()
    try:
        out.flush()
    except OSError:
        pass
    os._exit(code)
