"""What the show asked for, and its commands."""
import json
import threading

from .delay_line import MAX_SECONDS, MIN_SECONDS, PASSTHROUGH_SECONDS
from .devices import is_cable

MAX_SPEAKERS = 4
MAX_SPEAKER_MS = 500


class Settings:
    """What the show asked for. Changed from the stdin thread, read by the main loop."""

    def __init__(self):
        self.lock = threading.Lock()
        self.on = False
        self.seconds = 1.0
        self.listeners = []
        self.speakers = []   # [{'name', 'delayMs'}]; empty means the Windows default speakers
        self.gain = 1.0      # the show's own volume for the cable's sound; what the show hears is untouched
        self.windows_gain = 1.0   # Windows' volume of CABLE Input, which the cable itself ignores
        self.speaker_listeners = []

    def via_cable(self):
        """True when the show should listen to the cable: Delayed mode, chosen speakers, or speakers turned down."""
        with self.lock:
            return self.on or bool(self.speakers) or self.played_gain() < 1.0

    def played_gain(self):
        """What the cable's sound is multiplied by on its way to the speakers."""
        return self.gain * self.windows_gain

    def delay_ms(self, name):
        with self.lock:
            for item in self.speakers:
                if item['name'].lower() == name.lower():
                    return item['delayMs']
        return 0

    def set_speakers(self, raw):
        clean = clean_speakers(raw)
        with self.lock:
            changed = clean != self.speakers
            self.speakers = clean
        if changed:
            for listener in list(self.speaker_listeners):
                listener()

    def set_volume(self, level):
        """0 to 100. Squared, so the slider's middle sounds about half as loud. Never above what came in."""
        if isinstance(level, (int, float)) and 0 <= level <= 100:
            self.gain = (level / 100.0) ** 2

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


def clean_speakers(raw):
    """[{'name', 'delayMs'}] from whatever came in: up to MAX_SPEAKERS, no repeats, delay 0 to MAX_SPEAKER_MS."""
    result = []
    if not isinstance(raw, list):
        return result
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get('name'), str):
            continue
        name = item['name'].strip()[:200]
        if not name or is_cable(name) or any(r['name'].lower() == name.lower() for r in result):
            continue
        ms = item.get('delayMs', 0)
        ms = int(min(MAX_SPEAKER_MS, max(0, ms))) if isinstance(ms, (int, float)) and ms == ms else 0
        result.append({'name': name, 'delayMs': ms})
        if len(result) >= MAX_SPEAKERS:
            break
    return result


def handle_command(line, settings):
    try:
        command = json.loads(line)
    except ValueError:
        return
    if not isinstance(command, dict):
        return
    if command.get('type') == 'delay':
        settings.apply(command.get('on'), command.get('seconds'))
    elif command.get('type') == 'speakers':
        settings.set_speakers(command.get('list'))
    elif command.get('type') == 'volume':
        settings.set_volume(command.get('level'))
