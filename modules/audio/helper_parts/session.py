"""Decides which source the show hears, keeps the sample clock, and reports."""
import array
import queue
import time

from . import wire
from .wire import stop
from .samples import to_mono
from .delay_line import PASSTHROUGH_SECONDS
from .windows_sound import default_render_id
from .devices import CableMissing, cable_endpoint_id, clean_endpoints, same_device

SILENCE_BEFORE_RECHECK = 2.5
RETRY_EVERY = 3.0
# Normal callback jitter must not produce zeros: wait this long before filling a gap.
JITTER_GRACE = 0.06
SILENT_GRANULARITY = 0.01
STALL_LIMIT = 1.0
NO_CABLE = "VB-CABLE isn't installed"
CABLE_SILENT_AFTER = 3.0   # delay on: this long without sound on the cable, and sound on the speakers -> use the speakers
LOOP_AUDIBLE_WITHIN = 0.5
DEFAULT_CHECK_EVERY = 2.0
NO_CABLE_SPEAKERS = 'Needs VB-CABLE to play to chosen speakers'
NOT_AHEAD = "Nothing is playing into CABLE Input, so lights aren't ahead of the music"
HEALTH_EVERY = 10.0
IDLE_SLEEP = 0.01       # the capture delivers a chunk every 10 ms, so waking more often finds nothing
DEVICE_CHECK_EVERY = 2.0
MUTE_CHECK_EVERY = 5.0   # while the cable is silent: how often to ask Windows whether it is muted
VOLUME_CHECK_EVERY = 0.05   # so the volume keys are heard within about 0.1 s
VOLUME_LOST_AFTER = 5.0
CABLE_MUTED = 'Windows has CABLE Output muted, so the show and your speakers get silence. Unmute it in Windows sound settings, Recording.'


# With the delay off and speakers chosen, the show hears the cable, before the cushion. The lights are timed for a
# cushion of 40 ms, so the show's samples wait for the rest of it.
SHOW_HOLD_SECONDS = PASSTHROUGH_SECONDS - 0.04


class Session:
    """Owns the two sources and decides which one the show hears.

    loop: the speakers' loopback (today's capture). cable: CABLE Output with playback to the speakers.
    With no cable only loop exists. With the cable both run, so switching never opens a device.
    """

    def __init__(self, make_cable, make_loopback, settings, default_id=default_render_id, endpoints=None, muted=None, volume=None):
        self.make_cable = make_cable
        self.make_loopback = make_loopback
        self.settings = settings
        self.default_id = default_id
        self.muted = muted   # () -> True/False/None: is CABLE Output muted in Windows
        self.cable_is_muted = False
        self.next_mute_check = 0.0
        self.volume = volume   # (id of CABLE Input) -> its Windows volume as a gain, or None
        self.next_volume_check = 0.0
        self.volume_read_at = float('-inf')
        self.endpoints = endpoints   # () -> [(id, name)] or None; None here means no device list is kept
        self.found = None
        self.opened_ids = None
        self.opened_names = ()
        self.next_device_check = 0.0
        self.outputs_reported = None
        self.cable = None
        self.loop = None
        self.active = None
        self.fallback = False
        self.problem = ''
        self.reported = None
        self.announced = None
        self.clock_start = 0.0
        self.sent = 0
        self.held = None   # samples waiting for the show (see hold_back)
        self.last_data = 0.0
        self.audible = {'cable': 0.0, 'loop': 0.0}
        self.last_audible = time.monotonic()
        self.next_retry = 0.0
        self.next_default_check = 0.0
        self.opened_default = ''
        self.current_default = ''  # as last asked: asking Windows costs too much to do on every pass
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
        wire.send(2, samples.tobytes())
        self.sent += len(samples)

    def hold_back(self, samples, rate):
        """As many samples as came in, but from SHOW_HOLD_SECONDS ago. Straight through with the delay on."""
        if self.active != 'cable' or self.settings.on:
            self.held = None
            return samples
        if self.held is None:
            self.held = array.array('f', bytes(4 * int(SHOW_HOLD_SECONDS * rate)))
        waiting = self.held + samples
        self.held = waiting[len(samples):]
        return waiting[:len(samples)]

    def report(self):
        """Tell node what the delay is doing; only when something changed."""
        cable = self.cable
        shown = cable or self.loop
        problem = self.problem or (CABLE_MUTED if self.cable_is_muted else '') or (NOT_AHEAD if self.fallback and self.settings.on else '')
        state = (cable is not None, shown.device if shown else '', cable.output if cable else '', problem)
        if state != self.reported:
            self.reported = state
            wire.send_json(type='delay', ready=state[0], input=state[1], output=state[2], problem=state[3])
        self.report_outputs()

    def speaker_names(self):
        return tuple(s['name'].lower() for s in self.settings.speakers)

    def report_outputs(self):
        """The real outputs Windows has, and how each chosen speaker is doing; only when something changed."""
        if self.endpoints is None or self.found is None:
            return
        devices = clean_endpoints(self.found)
        current = self.current_default
        chosen = list(self.settings.speakers)
        cable = self.cable
        states = {s['name'].lower(): s for s in (cable.states if cable else [])}
        speakers = []
        for item in chosen:
            known = states.get(item['name'].lower())
            if known is None:
                here = any(same_device(item['name'], d['name']) for d in devices)
                known = {'state': 'waiting' if here else 'missing',
                         'detail': NO_CABLE_SPEAKERS if here else 'Not connected or switched off'}
            speakers.append({'name': item['name'], 'delayMs': item['delayMs'], 'state': known['state'], 'detail': known['detail']})
        state = {'devices': [{'name': d['name'], 'default': d['id'] == current} for d in devices],
                 'cableId': cable_endpoint_id(self.found) if cable else '', 'cable': cable is not None,
                 'speakers': speakers, 'usingDefault': True if cable is None else cable.using_default}
        if state != self.outputs_reported:
            self.outputs_reported = state
            wire.send_json(type='outputs', **state)

    def relevant_ids(self, found):
        """Ids of the present outputs that match a chosen speaker; None if the list could not be read."""
        if found is None:
            return None
        names = [s['name'] for s in self.settings.speakers]
        return frozenset(i for i, n in found if any(same_device(c, n) for c in names))

    def refresh_devices(self, now):
        """Look at the list of outputs every few seconds. True when a chosen speaker came or went."""
        if self.endpoints is None or now < self.next_device_check:
            return False
        self.next_device_check = now + DEVICE_CHECK_EVERY
        found = self.endpoints()
        if found is None:
            return False
        self.found = found
        ids = self.relevant_ids(found)
        changed = bool(self.settings.speakers) and self.opened_ids is not None and ids != self.opened_ids
        if self.opened_ids is None:
            self.opened_ids = ids
        return changed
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
            wire.send_json(type='glitches', seconds=HEALTH_EVERY, underruns=delta[0], dropped=delta[1],
                      deviceUnderflows=delta[2], inputOverflows=delta[3])

    def check_muted(self, now):
        """A muted cable gives pure silence, so Windows is only asked while the cable has been silent for a while."""
        if self.muted is None or self.cable is None or not self.settings.via_cable() or now - self.audible['cable'] < CABLE_SILENT_AFTER:
            self.cable_is_muted = False
        elif now >= self.next_mute_check:
            self.next_mute_check = now + MUTE_CHECK_EVERY
            self.cable_is_muted = self.muted() is True

    def check_volume(self, now):
        """The volume keys move CABLE Input, which passes its sound on at full strength: apply that volume to what is played."""
        if self.volume is None or self.cable is None or now < self.next_volume_check:
            return
        self.next_volume_check = now + VOLUME_CHECK_EVERY
        self.apply_volume(now)

    def apply_volume(self, now):
        gain = self.volume(cable_endpoint_id(self.found))
        if gain is not None:
            self.settings.windows_gain, self.volume_read_at = gain, now
        elif now - self.volume_read_at > VOLUME_LOST_AFTER:   # a short failure must not suddenly play at full volume
            self.settings.windows_gain = 1.0

    # -- opening
    def close_all(self):
        for source in (self.cable, self.loop):
            if source is not None:
                source.close()
        self.cable = self.loop = None

    def open_all(self):
        self.close_all()
        self.problem = ''
        self.opened_default = self.current_default = self.default_id()
        self.opened_names = self.speaker_names()
        if self.endpoints is not None:
            self.found = self.endpoints()
            self.next_device_check = time.monotonic() + DEVICE_CHECK_EVERY
            self.opened_ids = self.relevant_ids(self.found)
        if self.volume is not None:
            self.apply_volume(time.monotonic())   # before anything plays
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
            loop.play_on = self.cable.heard_on if self.cable else ''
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
                wire.send_json(type='error', message=message)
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
            wire.send_json(type='format', rate=source.rate, device=source.device)
        wire.send_json(type='status', state='capturing')
        self.report()

    # -- choosing what the show hears
    def choose(self, now):
        want, fallback = self.active, self.fallback
        if self.cable is None:
            want, fallback = 'loop', False
        elif self.loop is None:
            want, fallback = 'cable', False
        elif not self.settings.via_cable():
            want, fallback = 'loop', False
        else:
            # After a pause the speakers go on for the delay (and a speaker's own, up to MAX_SPEAKER_MS): that is
            # the cable's sound too. Only sound later than that comes from an app that plays past the cable.
            limit = max(CABLE_SILENT_AFTER, self.settings.seconds + 1.0)
            cable_heard = now - self.audible['cable'] < 0.1
            if fallback:
                if cable_heard:
                    want, fallback = 'cable', False
            elif self.audible['loop'] - self.audible['cable'] >= limit and now - self.audible['loop'] < LOOP_AUDIBLE_WITHIN:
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
            wire.send_json(type='format', rate=source.rate, device=source.device)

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
                            wire.send_json(type='status', state='audible')
                self.choose(now)
                if name == self.active:
                    self.emit_samples(self.hold_back(to_mono(raw, source.channels), source.rate))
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
            due = self.opened_names != self.speaker_names()
            if self.refresh_devices(now):
                due = True
            silent = now - self.last_audible >= SILENCE_BEFORE_RECHECK
            if silent and not self.reported_silent:
                self.reported_silent = True
                wire.send_json(type='status', state='silent')
            if self.cable is None or self.loop is None:
                # One side is missing: look again in silence (a new cable or speakers), as before.
                due = due or (silent and now >= self.next_retry)
            if now >= self.next_default_check:
                self.next_default_check = now + DEFAULT_CHECK_EVERY
                current = self.current_default = self.default_id()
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
            self.check_muted(time.monotonic())
            self.check_volume(time.monotonic())
            self.report()
            self.report_health(time.monotonic())
            if not got:
                time.sleep(IDLE_SLEEP)
