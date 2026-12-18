"""Streams the default speakers' loopback audio to stdout as mono float32.

Wire format: 1 byte type, 4 byte little-endian length, payload.
Type 1 is JSON (format, status, error); type 2 is float32 little-endian samples.
Audio is never stored or printed.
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

stop = threading.Event()
out = sys.stdout.buffer


def send(kind, payload):
    out.write(struct.pack('<BI', kind, len(payload)) + payload)
    out.flush()


def send_json(**fields):
    send(1, json.dumps(fields).encode('utf-8'))


def watch_parent():
    try:
        while sys.stdin.buffer.read(4096):
            pass
    except (OSError, ValueError):
        pass
    stop.set()


def to_mono(raw, channels):
    samples = array.array('f')
    samples.frombytes(raw)
    if channels == 1:
        return samples
    columns = [samples[i::channels] for i in range(channels)]
    return array.array('f', [sum(frame) / channels for frame in zip(*columns)])


class Loopback:
    def __init__(self, pyaudio):
        self.pyaudio = pyaudio
        self.pa = None
        self.stream = None
        self.channels = 0
        self.rate = 0
        self.device = ''
        self.chunks = queue.Queue(QUEUE_LIMIT)

    def callback(self, data, frames, time_info, status):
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


class Session:
    def __init__(self, loopback):
        self.loopback = loopback
        self.announced = None
        self.clock_start = 0.0
        self.sent = 0
        self.last_data = 0.0
        self.last_audible = time.monotonic()
        self.next_retry = 0.0
        self.failed = False
        self.reported_silent = False
        self.last_error = None

    def reset_clock(self, now):
        self.clock_start = now
        self.sent = 0

    def emit_samples(self, samples):
        send(2, samples.tobytes())
        self.sent += len(samples)

    def forward(self, raw, now):
        samples = to_mono(raw, self.loopback.channels)
        self.emit_samples(samples)
        self.last_data = now
        if any(samples):
            self.last_audible = now
            if self.reported_silent:
                self.reported_silent = False
                send_json(type='status', state='audible')

    def fill_silence(self, now):
        rate = self.loopback.rate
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

    def reopen(self, now):
        self.next_retry = now + RETRY_EVERY
        before = self.announced
        try:
            self.loopback.open()
        except Exception as error:
            self.failed = True
            message = f'Cannot open the speakers for capture: {error}'
            if message != self.last_error:
                self.last_error = message
                send_json(type='error', message=message)
            return
        self.failed = False
        self.last_error = None
        now = time.monotonic()  # opening can take a while; the clock must not start before it
        self.last_audible = now
        identity = (self.loopback.device, self.loopback.rate)
        if identity != before:
            if before is None or before[1] != self.loopback.rate:
                self.reset_clock(now)
            self.announced = identity
            send_json(type='format', rate=self.loopback.rate, device=self.loopback.device)
        send_json(type='status', state='capturing')

    def check_recovery(self, now):
        if self.failed:
            due = now >= self.next_retry
        elif not self.loopback.is_active():
            self.failed = True
            self.next_retry = now
            return
        else:
            silent = now - self.last_audible >= SILENCE_BEFORE_RECHECK
            if silent and not self.reported_silent:
                self.reported_silent = True
                send_json(type='status', state='silent')
            due = silent and now >= self.next_retry
        if due:
            self.reopen(now)

    def run(self):
        self.reopen(time.monotonic())
        while not stop.is_set():
            try:
                raw = self.loopback.chunks.get(timeout=0.005)
            except queue.Empty:
                raw = None
            now = time.monotonic()
            if raw is not None:
                self.forward(raw, now)
            self.fill_silence(now)
            self.check_recovery(now)


def main():
    msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    try:
        import pyaudiowpatch as pyaudio
    except ImportError:
        send_json(type='error', message='PyAudioWPatch is not installed. Run: pip install PyAudioWPatch')
        return EXIT_MISSING_PACKAGE
    threading.Thread(target=watch_parent, daemon=True).start()
    loopback = Loopback(pyaudio)
    try:
        Session(loopback).run()
    except OSError:
        pass
    finally:
        loopback.close()
    return 0


if __name__ == '__main__':
    code = main()
    try:
        out.flush()
    except OSError:
        pass
    os._exit(code)
