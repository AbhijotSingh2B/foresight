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
import msvcrt
import os
import sys
import threading

from helper_parts import wire
from helper_parts.wire import out, stop
from helper_parts.windows_sound import VolumeReader, cable_muted, render_endpoints
from helper_parts.settings import Settings, handle_command
from helper_parts.streams import Cable, Loopback
from helper_parts.session import Session

EXIT_MISSING_PACKAGE = 3


def watch_parent(settings=None):
    try:
        for line in iter(sys.stdin.buffer.readline, b''):
            if settings is not None:
                handle_command(line, settings)
    except (OSError, ValueError):
        pass
    stop.set()


def main():
    msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    try:
        import pyaudiowpatch as pyaudio
    except ImportError:
        wire.send_json(type='error', message='PyAudioWPatch is not installed. Run: pip install PyAudioWPatch')
        return EXIT_MISSING_PACKAGE
    settings = Settings()
    threading.Thread(target=watch_parent, args=(settings,), daemon=True).start()
    session = Session(
        lambda s: Cable(pyaudio, s), lambda: Loopback(pyaudio), settings, endpoints=render_endpoints, muted=cable_muted,
        volume=VolumeReader().read)
    try:
        session.run()
    except OSError:
        pass
    finally:
        session.close_all()
    return 0


if __name__ == '__main__':
    code = main()
    try:
        out.flush()
    except OSError:
        pass
    os._exit(code)
