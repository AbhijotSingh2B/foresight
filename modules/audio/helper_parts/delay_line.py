"""The line of sound between capture and speakers."""
import threading

from .samples import reshape

# With the delay off. The speakers ask for 30 ms of sound after anything from 15 to 47 ms, and a busy PC holds capture
# up for a moment too: 40 ms ran dry up to 14 times in 10 s, 80 ms does not.
PASSTHROUGH_SECONDS = 0.08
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
