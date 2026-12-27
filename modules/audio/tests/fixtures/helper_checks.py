"""Checks for helper.py using fakes only: no sound device is opened. Prints one JSON line."""
import array
import json
import os
import queue
import random
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
import helper  # noqa: E402
from helper_parts import delay_line, devices, samples, session, settings, streams, windows_sound, wire  # noqa: E402

passed = 0
failed = []


def check(name, condition, detail=''):
    global passed
    if condition:
        passed += 1
    else:
        failed.append(f'{name} {detail}'.strip())


# ---------- fakes ----------
class FakePyAudio:
    paWASAPI = 13
    paFloat32 = 1
    paContinue = 0

    def __init__(self, devices, default_output):
        self.devices = devices
        self.default_output = default_output

    def get_host_api_info_by_type(self, kind):
        return {'index': 2, 'defaultOutputDevice': self.default_output}

    def get_device_count(self):
        return len(self.devices)

    def get_device_info_by_index(self, i):
        return self.devices[i]


def dev(index, name, ins, outs, host=2, loop=False, rate=48000.0):
    return {'index': index, 'name': name, 'maxInputChannels': ins, 'maxOutputChannels': outs,
            'hostApi': host, 'isLoopbackDevice': loop, 'defaultSampleRate': rate}


REAL = [
    dev(0, 'Speakers (Realtek(R) Audio)', 0, 2),
    dev(1, 'CABLE Input (VB-Audio Virtual Cable)', 0, 2),
    dev(2, 'CABLE In 16ch (VB-Audio Virtual Cable)', 0, 2),
    dev(3, 'CABLE Output (VB-Audio Virtual Cable)', 2, 0),
    dev(4, 'Microphone (Realtek(R) Audio)', 2, 0),
    dev(5, 'Speakers (Realtek(R) Audio) [Loopback]', 2, 0, loop=True),
    dev(6, 'Speakers (Realtek(R) Audio)', 0, 2, host=0),
]


class Src:
    def __init__(self, device, output='', fail=None, missing=False, rate=48000):
        self.device, self.output, self.fail, self.missing = device, output, fail, missing
        self.rate, self.channels, self.closed, self.active = rate, 2, False, True
        self.chunks = queue.Queue()
        self.heard_on = output   # what Cable says it plays on
        self.play_on = None      # what Session tells the loopback
        self.states, self.using_default = [], True

    def open(self):
        if self.missing:
            raise devices.CableMissing()
        if self.fail:
            raise RuntimeError(self.fail)

    def close(self):
        self.closed = True

    def is_active(self):
        return self.active

    def sound(self, level=0.5):
        self.chunks.put(array.array('f', [level] * 960).tobytes())

    def quiet(self):
        self.chunks.put(bytes(960 * 4))


def logic():
    pa = FakePyAudio(REAL, 0)
    host, found = devices.wasapi_devices(pa, pa)
    check('loopback and other host apis are not listed', all(not d['isLoopbackDevice'] and d['hostApi'] == 2 for d in found))
    check('finds CABLE Output', devices.find_cable_capture(found)['index'] == 3)
    check('no cable', devices.find_cable_capture([d for d in found if 'CABLE' not in d['name']]) is None)
    check('speakers are the default output', devices.find_speakers(host, found)['index'] == 0)
    host_cable_default = {'index': 2, 'defaultOutputDevice': 1}
    check('default = cable still picks real speakers', devices.find_speakers(host_cable_default, found)['index'] == 0)
    check('never returns a cable', all(not devices.is_cable(devices.find_speakers(host_cable_default, found)['name']) for _ in [0]))
    only_cable = [d for d in found if devices.is_cable(d['name'])]
    check('only cables -> none', devices.find_speakers(host_cable_default, only_cable) is None)
    headphones = found + [dev(9, 'Headphones (USB Audio)', 0, 2)]
    check('preferred name wins', devices.find_speakers(host, headphones, 'headphones')['index'] == 9)
    host_hp = {'index': 2, 'defaultOutputDevice': 9}
    check('follows a changed default', devices.find_speakers(host_hp, headphones)['index'] == 9)

    # settings
    s = settings.Settings()
    seen = []
    s.listeners.append(seen.append)
    s.apply(True, 99)
    s.apply(True, 0.01)
    s.apply(False, 2)
    s.apply(True, 'abc')
    check('seconds clamp high', seen[0] == 3.0, seen)
    check('seconds clamp low', seen[1] == 0.5, seen)
    check('off means passthrough', seen[2] == delay_line.PASSTHROUGH_SECONDS, seen)
    check('bad number keeps the old one', seen[3] == 2.0 and s.seconds == 2.0, seen)
    settings.handle_command(b'{"type":"delay","on":true,"seconds":1.5}\n', s)
    settings.handle_command(b'not json\n', s)
    settings.handle_command(b'{"type":"other"}\n', s)
    check('command applies', s.on and s.seconds == 1.5 and s.target() == 1.5)

    # Session with fakes
    sent = []
    wire.send_json = lambda **f: sent.append(f)
    wire.send = lambda kind, payload: sent.append({'type': 'samples', 'n': len(payload) // 4})

    def of(kind):
        return [m for m in sent if m.get('type') == kind]

    def delays():
        return of('delay')

    def make(cable_kw=None, loop_kw=None, ids=None, on=False, seconds=1.0):
        st = settings.Settings()
        st.apply(on, seconds)
        cable = Src('CABLE Output', 'Speakers', **(cable_kw or {}))
        loop = Src('Speakers [Loopback]', **(loop_kw or {}))
        ident = ids if ids is not None else ['A']
        sess = session.Session(lambda _s: cable, lambda: loop, st, default_id=lambda: ident[0])
        sent.clear()
        sess.reopen(0.0)
        return sess, cable, loop, st, ident

    def samples_sent():
        return sum(m['n'] for m in of('samples'))

    # cable present, delay off: samples are the speakers' loopback; cable is passed through but not used
    sess, cable, loop, st, ident = make()
    d = delays()[-1]
    check('cable ready', d['ready'] and d['input'] == 'CABLE Output' and d['output'] == 'Speakers' and d['problem'] == '', d)
    check('delay off hears the speakers', sess.active == 'loop')
    sent.clear()
    cable.sound(); loop.sound(0.25)
    sess.drain(time.monotonic())
    check('only loopback samples go out when off (one 480-frame chunk)', samples_sent() == 480, samples_sent())

    # delay off with chosen speakers: the show hears the cable, held back by what the cushion grew by, so the lights
    # keep their old place (40 ms before the sound); not one sample more or fewer
    sess, cable, loop, st, ident = make()
    st.set_speakers([{'name': 'Kitchen'}])
    sess.choose(time.monotonic())
    heard = array.array('f')
    wire.send = lambda kind, payload: heard.frombytes(payload)
    level = 0.0
    for _ in range(20):
        level += 0.01
        cable.sound(level)
        sess.drain(time.monotonic())
    ahead = delay_line.PASSTHROUGH_SECONDS - next(i for i, v in enumerate(heard) if v > 0) / 48000
    check('chosen speakers: the lights stay 40 ms before the sound', abs(ahead - 0.04) < 1e-6, ahead)
    check('chosen speakers: every sample arrives, in order', len(heard) == 20 * 480 and list(heard) == sorted(heard), len(heard))
    st.apply(True, 1.0)
    cable.sound(0.9)
    sess.drain(time.monotonic())
    check('delay on: nothing is held back', abs(heard[-480] - 0.9) < 1e-6 and len(heard) == 21 * 480, heard[-480])
    wire.send = lambda kind, payload: sent.append({'type': 'samples', 'n': len(payload) // 4})
    sess, cable, loop, st, ident = make()

    # a user who plays straight to the speakers is never deaf with the delay off
    sent.clear()
    loop.sound()
    sess.drain(time.monotonic())
    check('speakers-only sound reaches the show', samples_sent() == 480)

    # delay on: the cable is heard
    sess, cable, loop, st, ident = make(on=True)
    check('delay on hears the cable', sess.active == 'cable')
    sent.clear()
    cable.sound(); loop.sound()
    sess.drain(time.monotonic())
    check('only cable samples go out when on', samples_sent() == 480 and sess.active == 'cable', samples_sent())

    # a muted cable is silence: asked only then, not more often than every few seconds, and said out loud
    sess, cable, loop, st, ident = make(on=True)
    asked = []
    sess.muted = lambda: asked.append(1) or True
    now = time.monotonic()
    sess.check_muted(now)
    check('muted: not asked while the cable has sound', not asked)
    sess.audible['cable'] = now - 3.5
    sess.check_muted(now)
    sess.check_muted(now + 1.0)
    sess.report()
    check('muted: asked once and reported', len(asked) == 1 and delays()[-1]['problem'] == session.CABLE_MUTED, delays()[-1])
    sess.audible['cable'] = now + 2.0
    sess.check_muted(now + 2.0)
    sess.report()
    check('muted: gone as soon as the cable is heard', delays()[-1]['problem'] == '', delays()[-1])

    # delay on, cable silent 3 s, speakers have sound: use the speakers and say so
    now = time.monotonic()
    sess.audible['cable'] = now - 3.5
    loop.sound()
    sent.clear()
    sess.drain(now)
    check('falls back to the speakers', sess.active == 'loop' and sess.fallback)
    sess.report()
    d = delays()[-1]
    check('says lights are not ahead', d['problem'] == "Nothing is playing into CABLE Input, so lights aren't ahead of the music", d)
    check('still ready (the cable plays through)', d['ready'])
    check('no format announcement for a switch at the same rate', not of('format'))
    check('samples kept flowing during the switch', samples_sent() == 480, samples_sent())
    # not before 3 s
    sess2, cable2, loop2, *_ = make(on=True)
    now = time.monotonic()
    sess2.audible['cable'] = now - 2.0
    loop2.sound()
    sess2.drain(now)
    check('2 s of cable silence is not enough', sess2.active == 'cable')
    # after a pause the speakers still play what the delay holds: that is not an app playing past the cable
    paused, _, _, *_ = make(on=True, seconds=3.0)
    for name, last in (('cable', 100.0), ('loop', 103.3)):   # a measured pause, with a speaker a little late
        paused.audible[name] = last
    paused.choose(103.6)
    check('the end of the delayed sound after a pause is not a fallback', paused.active == 'cable' and not paused.fallback)
    paused.audible['loop'] = 104.1
    paused.choose(104.1)
    check('sound that goes on past the delay is', paused.active == 'loop' and paused.fallback)
    # silence everywhere is not a reason to switch
    sess2.audible['cable'] = now - 10
    sess2.audible['loop'] = now - 10
    sess2.drain(now)
    check('no sound anywhere: stay on the cable', sess2.active == 'cable')

    # back to the cable as soon as it has sound
    sent.clear()
    cable.sound()
    sess.drain(time.monotonic())
    check('returns to the cable at once', sess.active == 'cable' and not sess.fallback)
    sess.report()
    check('and the problem clears', delays()[-1]['problem'] == '')
    check('with no format event', not of('format'))

    # turning delay off in fallback goes to the speakers with no problem
    st.apply(False, 1.0)
    sess.choose(time.monotonic())
    sess.report()
    check('off: speakers, no problem', sess.active == 'loop' and delays()[-1]['problem'] == '')

    # a rate change between sources is announced
    sess3, cable3, loop3, *_ = make(cable_kw={'rate': 44100}, on=True)
    check('first format is the cable rate', of('format')[-1]['rate'] == 44100, of('format'))
    sent.clear()
    sess3.audible['cable'] = time.monotonic() - 5
    loop3.sound()
    sess3.drain(time.monotonic())
    check('rate change on switch is announced', of('format') and of('format')[-1]['rate'] == 48000, of('format'))

    # a default speaker change is noticed while sound plays
    sess, cable, loop, st, ident = make()
    old_cable, old_loop = cable, loop
    sess.last_audible = time.monotonic()
    ident[0] = 'B'
    sess.next_default_check = 0.0
    sent.clear()
    sess.check_recovery(time.monotonic())
    check('default change reopens both sources even while audible', cable.closed and loop.closed and sess.cable is not None)
    check('and capture resumes', any(m.get('state') == 'capturing' for m in sent))
    sess.next_default_check = 0.0
    sent.clear()
    sess.check_recovery(time.monotonic())
    check('no further reopen when unchanged', not of('status'))
    ident[0] = ''
    sess.next_default_check = 0.0
    sess.check_recovery(time.monotonic())
    check('an unreadable default id is ignored', not of('status'))

    # a dead stream is reopened
    sess, cable, loop, st, ident = make()
    cable.active = False
    sess.check_recovery(time.monotonic())
    check('dead stream marks failure', sess.failed)
    cable.active = True
    sent.clear()
    sess.check_recovery(time.monotonic() + 5)
    check('and recovers', not sess.failed)

    sent.clear()
    sess = session.Session(lambda st_: Src('x', missing=True), lambda: Src('Loop'), settings.Settings(), default_id=lambda: '')
    sess.reopen(0.0)
    d = delays()[-1]
    check('missing cable: loopback as before', not d['ready'] and d['problem'] == "VB-CABLE isn't installed" and d['input'] == 'Loop', d)
    check('and still captures', any(m.get('state') == 'capturing' for m in sent))

    sent.clear()
    sess = session.Session(lambda st_: Src('x', fail='stream died'), lambda: Src('Loop'), settings.Settings(), default_id=lambda: '')
    sess.reopen(0.0)
    d = delays()[-1]
    check('playback failure falls back and says so', not d['ready'] and 'stream died' in d['problem'] and 'speakers' in d['problem'] and d['input'] == 'Loop', d)

    sent.clear()
    sess = session.Session(lambda st_: Src('x', missing=True), lambda: Src('Loop', fail='no device'), settings.Settings(), default_id=lambda: '')
    sess.reopen(0.0)
    check('both failing is an error, not a crash', any(m.get('type') == 'error' for m in sent))
    check('and not ready', not delays()[-1]['ready'])

    # cable fine but loopback cannot open: the cable still feeds the show
    sess, cable, loop, st, ident = make(loop_kw={'fail': 'no loopback'})
    check('cable alone keeps the show live', sess.active == 'cable' and sess.cable is not None and sess.loop is None)

    sent.clear()
    sess, cable, loop, st, ident = make()
    before = len(delays())
    sess.report()
    check('no repeat report when nothing changed', len(delays()) == before)
    check('default_render_id returns text', isinstance(windows_sound.default_render_id(), str))

    # the speakers' own sound is heard when Windows' default output is the cable
    sess, cable, loop, st, ident = make()
    check('the loopback is told which speakers the cable plays on', loop.play_on == 'Speakers', loop.play_on)
    sess, cable, loop, st, ident = make(cable_kw={'fail': 'no playback'})
    check('and told nothing when the cable is not played on', loop.play_on == '', loop.play_on)

    class Stream:
        def close(self):
            pass

    class LoopPa(FakePyAudio):
        def __init__(self, devices, default_loopback):
            super().__init__(devices, 0)
            self.default_loopback, self.opened = default_loopback, None

        def PyAudio(self):
            return self

        def get_default_wasapi_loopback(self):
            return self.devices[self.default_loopback]

        def get_loopback_device_info_generator(self):
            return (d for d in self.devices if d['isLoopbackDevice'])

        def open(self, **kw):
            self.opened = kw['input_device_index']
            return Stream()

        def terminate(self):
            pass

    both = REAL + [dev(7, 'CABLE Input (VB-Audio Virtual Cable) [Loopback]', 2, 0, loop=True),
                   dev(8, 'Headphones (USB Audio) [Loopback]', 2, 0, loop=True)]

    def opened(default_loopback, play_on, devices=both):
        pa_ = LoopPa(devices, default_loopback)
        loop_ = streams.Loopback(pa_)
        loop_.play_on = play_on
        loop_.open()
        return pa_.opened, loop_.device

    realtek = 'Speakers (Realtek(R) Audio)'
    check('default = cable, played on: hears those speakers', opened(7, realtek) == (5, realtek + ' [Loopback]'), opened(7, realtek))
    check('default = cable, other speakers: hears those', opened(7, 'Headphones (USB Audio)')[0] == 8)
    check('default = cable, not played on: keeps the cable', opened(7, '')[0] == 7)
    check('default = cable, speakers have no loopback: keeps the cable', opened(7, 'Gone (Other Audio)')[0] == 7)
    check('a real default is left alone', opened(8, realtek)[0] == 8)


FB = 8  # stereo float32


def frames(n, mark=0.0):
    return bytes(n * FB) if not mark else (bytes([mark_byte(mark)]) * (n * FB))


def mark_byte(v):
    return int(v) & 255


def line():
    rate = 48000
    # exact delay: a marked frame comes out target frames later
    dl = delay_line.DelayLine(rate, FB, 1.0)
    chunk = 480
    out = []
    marked_at = 200 * chunk  # frame index of the marker
    total = 0
    for k in range(400):
        data = bytearray(chunk * FB)
        if total <= marked_at < total + chunk:
            data[(marked_at - total) * FB] = 7
        dl.write(bytes(data))
        total += chunk
        out.append(dl.read(chunk))
    flat = b''.join(out)
    at = flat.find(bytes([7]))
    check('marker comes out', at >= 0)
    played_at = at // FB
    # the marker was written during chunk 200, which is read in the same step as capture of chunk 200
    check('delay is 1.0 s (+/- one chunk)', abs((played_at - marked_at) - 48000) <= chunk, played_at - marked_at)
    check('no underruns once running', dl.underruns == 0, dl.underruns)

    # nothing leaves before the line has filled
    dl = delay_line.DelayLine(rate, FB, 2.0)
    first = b''
    for _ in range(150):
        dl.write(b'\x01' * (chunk * FB))
        first += dl.read(chunk)
    check('silent until delay has passed (1.5 s of 2 s)', not any(first))
    for _ in range(100):
        dl.write(b'\x01' * (chunk * FB))
        first += dl.read(chunk)
    check('then plays', any(first))

    # passthrough delay is small and never silent after priming
    dl = delay_line.DelayLine(rate, FB, delay_line.PASSTHROUGH_SECONDS)
    got = []
    for _ in range(100):
        dl.write(b'\x01' * (chunk * FB))
        got.append(any(dl.read(chunk)))
    check('passthrough starts within 100 ms', got.index(True) * 0.01 <= 0.1, got.index(True))
    check('passthrough never drops out after', all(got[got.index(True):]))

    # lowering the delay skips ahead at once, raising it re-fills
    dl = delay_line.DelayLine(rate, FB, 3.0)
    for _ in range(400):
        dl.write(b'\x01' * (chunk * FB))
        dl.read(chunk)
    check('fill is about 3 s', abs(dl.fill() - 3 * rate) <= 2 * chunk, dl.fill())
    dl.set_target(0.5)
    dl.write(b'\x01' * (chunk * FB))
    dl.read(chunk)
    check('lowered delay lands on target', abs(dl.fill() - 0.5 * rate) <= 2 * chunk, dl.fill())
    dl.set_target(2.0)
    silent = 0
    for _ in range(300):
        dl.write(b'\x01' * (chunk * FB))
        if not any(dl.read(chunk)):
            silent += 1
    check('raised delay waits then resumes', 100 <= silent <= 170 and dl.fill() >= 1.9 * rate, (silent, dl.fill()))

    # capture stops (nothing playing): output is silence, not stale audio, then the delay is restored
    dl = delay_line.DelayLine(rate, FB, 1.0)
    for _ in range(300):
        dl.write(b'\x01' * (chunk * FB))
        dl.read(chunk)
    stale = 0
    for _ in range(300):
        if any(dl.read(chunk)):
            stale += 1
    check('line drains to silence after its delay', 90 <= stale <= 110, stale)
    # memory is bounded
    dl = delay_line.DelayLine(rate, FB, 1.0)
    for _ in range(2000):
        dl.write(b'\x01' * (chunk * FB))
    check('capacity is bounded', dl.fill() <= 4.0 * rate + chunk)


def drift(seconds):
    """Two clocks that disagree. Frame indexes are exact, so the delay can be measured at every callback."""
    rate = 48000
    chunk = 480
    rng = random.Random(7)
    worst = 0.0
    results = {}
    for name, cap_ppm, out_ppm, target in [('cable fast', 400, 0, 1.5), ('speakers fast', 0, 400, 1.5),
                                          ('opposed', -250, 250, 3.0), ('short delay', 300, -100, 0.5),
                                          ('passthrough', 200, -200, delay_line.PASSTHROUGH_SECONDS)]:
        dl = delay_line.DelayLine(rate, 1, target)  # 1-byte frames: the timing logic is the same, the sim is faster
        cap_rate = rate * (1 + cap_ppm * 1e-6)
        out_rate = rate * (1 + out_ppm * 1e-6)
        cap_dt, out_dt = chunk / cap_rate, chunk / out_rate
        w_k = r_k = 0
        next_w, next_r = 0.0, 0.003
        t = 0.0
        errors = []
        jitter = 0.002  # each callback lands up to 2 ms early or late; the lateness does not accumulate
        end = float(seconds)
        warm = target + 3
        while t < end:
            if next_w <= next_r:
                t = next_w
                dl.write(bytes(chunk))
                w_k += 1
                next_w = w_k * cap_dt + rng.uniform(0, jitter)
                continue
            t = next_r
            head = dl.head_index()
            primed = dl.primed
            dl.read(chunk)
            if t > warm and primed and dl.primed:
                errors.append((t - head / cap_rate) - target)
            r_k += 1
            next_r = 0.003 + r_k * out_dt + rng.uniform(0, jitter)
        # the delay is "target + one chunk of capture buffering": measure error around its own median
        errors.sort()
        median = errors[len(errors) // 2]
        spread = max(abs(e - median) for e in errors) * 1000
        results[name] = (round(spread, 2), round(median * 1000, 1), dl.dropped, dl.repeated, dl.underruns)
        worst = max(worst, spread)
        check(f'{name}: delay holds within 20 ms', spread < 20, results[name])
        check(f'{name}: no underruns', dl.underruns == 0, dl.underruns)
        # The median sits near the target (the capture chunk adds a fixed half-chunk of queueing).
        check(f'{name}: offset from target under 15 ms', abs(median) * 1000 < 15, results[name])
    return worst, results


def windows_volume():
    """The volume keys move CABLE Input, which does not touch the cable's sound, so the helper applies it to what it plays."""
    one = array.array('f', [1.0, -1.0] * 1440).tobytes()
    floats = lambda raw: list(array.array('f', raw))

    # samples: a change is spread over the chunk, so it cannot click
    check('volume: a steady full volume leaves the samples alone', samples.fade(one, 1.0, 1.0, 2) is one)
    ramp = floats(samples.fade(one, 1.0, 0.25, 2))
    left = ramp[0::2]
    check('volume: a change is a smooth ramp', left[0] > 0.99 and abs(left[-1] - 0.25) < 1e-6 and all(0 <= a - b < 0.001 for a, b in zip(left, left[1:])), left[:2])
    check('volume: both channels move together', ramp[1::2] == [-v for v in left])
    check('volume: a steady lower volume is even', set(floats(samples.fade(one, 0.5, 0.5, 2))) == {0.5, -0.5})

    # the two volumes multiply
    st = settings.Settings()
    check('volume: full until Windows says otherwise', st.played_gain() == 1.0)
    st.set_volume(50)
    st.windows_gain = 0.5
    check("volume: Windows' volume times the show's", st.played_gain() == 0.125, st.played_gain())

    # Delayed mode: heard in the very next chunk, not 3 s later
    st = settings.Settings()
    st.apply(True, 3.0)
    owner = type('Owner', (), {'settings': st, 'channels': 2, 'underflows': 0, 'pyaudio': type('P', (), {'paContinue': 0})})()
    speaker = streams.Output(owner, {'name': 'Speakers', 'index': 0}, 0, False)
    speaker.line = delay_line.DelayLine(48000, 8, 3.0)
    for _ in range(110):
        speaker.line.write(one)
    first = floats(speaker.play(None, 1440, None, 0)[0])
    st.windows_gain = 0.25
    turning, after = (floats(speaker.play(None, 1440, None, 0)[0]) for _ in range(2))
    check('volume: heard at once in Delayed mode', first[-2] == 1.0 and abs(turning[-2] - 0.25) < 1e-6 and set(after) == {0.25, -0.25}, (first[-2], turning[-2], after[:2]))
    check('volume: the speaker ramps from what it last played', turning[0] > 0.99, turning[0])
    st.windows_gain = 0.0
    speaker.play(None, 1440, None, 0)
    check('volume: mute is silence', not any(floats(speaker.play(None, 1440, None, 0)[0])))

    # the main loop asks about CABLE Input only, and not more than 20 times a second
    asked = []
    answer = [0.5]
    found = [('id-real', 'Speakers (Realtek(R) Audio)'), ('id-16', 'CABLE In 16ch (VB-Audio)'), ('id-in', 'CABLE Input (VB-Audio Virtual Cable)')]

    wire.send_json = lambda **fields: None

    def make(on, cable_missing=False):
        st = settings.Settings()
        st.apply(on, 1.0)
        cable, loop = Src('CABLE Output', 'Speakers', missing=cable_missing), Src('Speakers [Loopback]')
        sess = session.Session(lambda _s: cable, lambda: loop, st, default_id=lambda: 'id-in', endpoints=lambda: found,
                               volume=lambda ident: asked.append(ident) or answer[0])
        sess.reopen(0.0)
        return sess, cable, loop, st

    sess, cable, loop, st = make(True)
    check('volume: known before anything plays', st.windows_gain == 0.5 and asked == ['id-in'])
    asked.clear()
    for tick in range(100):
        sess.check_volume(100 + tick * 0.01)
    check('volume: asks about CABLE Input, 20 times a second at most', set(asked) == {'id-in'} and 15 <= len(asked) <= 21, (set(asked), len(asked)))
    check('volume: what Windows says is used', st.windows_gain == 0.5)
    answer[0] = None
    sess.check_volume(102.0)
    sess.check_volume(9000.0)
    check('volume: the last one is kept for as long as it cannot be read', st.windows_gain == 0.5)
    check('volume: plays as before when it was never read', make(True)[3].windows_gain == 1.0)
    sess, *_rest = make(False, cable_missing=True)
    asked.clear()
    sess.check_volume(300.0)
    check('volume: nothing is asked without a cable', asked == [])

    # the lights hear the same sound at any volume
    def heard(on, gain):
        got = array.array('f')
        sess, cable, loop, st = make(on)
        st.windows_gain = gain
        sess.choose(time.monotonic())
        old, wire.send = wire.send, lambda kind, payload: got.frombytes(payload)
        try:
            for step in range(20):
                cable.sound(0.01 * (step + 1))
                sess.drain(time.monotonic())
        finally:
            wire.send = old
        return sess.active, list(got)
    check('volume: the lights hear the same in Delayed mode', heard(True, 1.0) == heard(True, 0.1) == heard(True, 0.0))
    check('volume: turned down, the lights hear the cable and not the quieter speakers', heard(False, 1.0)[0] == 'loop' and heard(False, 0.1) == heard(False, 0.0) and heard(False, 0.1)[0] == 'cable' and max(heard(False, 0.1)[1]) > 0.1)


def uneven():
    """Delay off on a busy PC, with the callback times measured on 27 Dec 2026: the speakers ask for 30 ms of sound
    after 15 to 47 ms, and capture is held up for 40 ms now and then and then comes in a burst (nothing is lost)."""
    rate, rnd = 48000, random.Random(3)
    events, t, hold = [], 0.0, 0.0
    for k in range(6000):
        t = k * 0.01 + rnd.uniform(0, 0.003)
        if rnd.random() < 0.004:
            hold = t + 0.04
        events.append((max(t, hold), 0))
    t = 0.0
    while t < 59:
        for gap in (0.015, 0.028, 0.047):
            t += gap
            events.append((t, 1))
    line = delay_line.DelayLine(rate, 1, delay_line.PASSTHROUGH_SECONDS)
    missing = 0
    for t, reading in sorted(events):
        if not reading:
            line.write(b'\x01' * 480)
        else:
            chunk = line.read(1440)
            missing += chunk.count(0) if t > 1 else 0
    check('uneven callbacks: no gaps in the sound', missing == 0 and line.underruns == 0, (missing / 48, line.underruns))
    return {'missingMs': missing / 48, 'underruns': line.underruns}


def stalls():
    """The capture side hiccups (a busy PC): for a while no chunks arrive and the sound in that time is lost,
    then capture carries on in real time. The output clock keeps running. Counts silent stretches (breaks)
    after the line first played, and checks the delay recovers."""
    rate, chunk = 48000, 480
    cases = [('delayed 1 s, 80 ms hiccups', 1.0, 0.08), ('delayed 0.5 s, 120 ms hiccups', 0.5, 0.12),
             ('delayed 2 s, 60 ms hiccups', 2.0, 0.06), ('delayed 1 s, 150 ms hiccups', 1.0, 0.15),
             ('passthrough, 30 ms hiccups', delay_line.PASSTHROUGH_SECONDS, 0.03)]
    report = {}
    for name, target, hiccup in cases:
        dl = delay_line.DelayLine(rate, 1, target)
        steps = int(60 / 0.01)
        every = 1000  # one hiccup every 10 s
        lost = int(hiccup / 0.01)
        silent_ms = 0.0
        breaks = 0
        in_break = False
        started = False
        for k in range(steps):
            phase = k % every
            if not (500 <= phase < 500 + lost):
                dl.write(b'\x01' * chunk)
            out = dl.read(chunk)
            playing = any(out)
            started = started or playing
            if started and k > int(target * 100) + 100:
                if not playing:
                    silent_ms += 10
                    if not in_break:
                        breaks += 1
                    in_break = True
                else:
                    in_break = False
        report[name] = {'silentMs': silent_ms, 'breaks': breaks, 'underruns': dl.underruns, 'finalFillMs': round(dl.fill() / rate * 1000)}
        if target > 0.1:
            check(f'hiccups {name}: output never goes silent', breaks == 0, report[name])
        else:  # the sound is really missing here; only the missing part may be silent
            check(f'hiccups {name}: silence no longer than the lost sound', silent_ms <= 6 * hiccup * 1000 + 1, report[name])
    return report

def speakers():
    import queue as _q
    sent = []
    wire.send_json = lambda **f: sent.append(f)

    class Stream:
        def __init__(self, kind, index, cb):
            self.kind, self.index, self.cb, self.live, self.closed = kind, index, cb, True, False

        def is_active(self):
            return self.live

        def close(self):
            self.closed = True

    class FakePA:
        devices = []
        opened = []
        unsupported = set()

        def __init__(self):
            self.terminated = False

        get_host_api_info_by_type = lambda self, k: {'index': 2, 'defaultOutputDevice': 0}
        get_device_count = lambda self: len(FakePA.devices)
        get_device_info_by_index = lambda self, i: FakePA.devices[i]

        def is_format_supported(self, rate, output_device=None, output_channels=None, output_format=None):
            if output_device in FakePA.unsupported:
                raise ValueError('nope')
            return True

        def open(self, **kw):
            stream = Stream('out' if kw.get('output') else 'in', kw.get('output_device_index', kw.get('input_device_index')), kw['stream_callback'])
            FakePA.opened.append(stream)
            return stream

        def terminate(self):
            self.terminated = True

    class FakeLib:
        paWASAPI, paFloat32, paContinue = 13, 1, 0
        PyAudio = FakePA

    BT = dev(7, 'Bluetooth Speaker (Hands-Free)', 0, 2)
    USB = dev(8, 'USB Headset', 0, 2)

    def open_cable(chosen, devices):
        FakePA.devices = devices
        FakePA.opened = []
        st = settings.Settings()
        st.set_speakers(chosen)
        cable = streams.Cable(FakeLib, st)
        cable.open()
        return cable, st

    # sanitising
    got = settings.clean_speakers([{'name': 'A', 'delayMs': 900}, {'name': 'a'}, {'name': 'CABLE Input'}, {'name': 'B', 'delayMs': -5},
                                 {'name': 'C', 'delayMs': 'x'}, 5, {'name': 'D'}, {'name': 'E'}])
    check('speaker list: clamped, unique, no cable, max 4', [(g['name'], g['delayMs']) for g in got] == [('A', 500), ('B', 0), ('C', 0), ('D', 0)], got)
    st = settings.Settings()
    heard = []
    st.speaker_listeners.append(lambda: heard.append(1))
    settings.handle_command(b'{"type":"speakers","list":[{"name":"X","delayMs":40}]}\n', st)
    settings.handle_command(b'{"type":"speakers","list":[{"name":"X","delayMs":40}]}\n', st)
    check('speakers command applies once', st.speakers == [{'name': 'X', 'delayMs': 40}] and len(heard) == 1)
    check('speakers make the show listen to the cable', st.via_cable() and not st.on)
    st.set_speakers([])
    check('no speakers, no delay: listen to the speakers', not st.via_cable())

    # no choice: exactly the old behaviour, one stream to the default
    cable, st = open_cable([], REAL)
    outs = [s for s in FakePA.opened if s.kind == 'out']
    check('default: one output, on the default speakers', len(outs) == 1 and outs[0].index == 0 and cable.using_default and cable.output == 'Speakers (Realtek(R) Audio)', cable.output)

    # two speakers, each with its own line and delay
    cable, st = open_cable([{'name': 'Speakers (Realtek(R) Audio)', 'delayMs': 0}, {'name': 'Bluetooth Speaker (Hands-Free)', 'delayMs': 180}], REAL + [BT])
    outs = [s for s in FakePA.opened if s.kind == 'out']
    check('two outputs opened', sorted(o.index for o in outs) == [0, 7] and not cable.using_default)
    check('each has its own line', len({id(o.line) for o in cable.outputs}) == 2)
    rate = 48000
    lines = {o.name: o.line for o in cable.outputs}
    check('delay is added to the base', lines['Bluetooth Speaker (Hands-Free)'].target - lines['Speakers (Realtek(R) Audio)'].target == int(0.18 * rate), [l.target for l in lines.values()])
    cable.feed(bytes(960 * 8))
    check('sound is fed to every line once', all(l.written == 960 for l in lines.values()))
    st.set_speakers([{'name': 'Speakers (Realtek(R) Audio)', 'delayMs': 0}, {'name': 'Bluetooth Speaker (Hands-Free)', 'delayMs': 300}])
    check('alignment changes live', lines['Bluetooth Speaker (Hands-Free)'].target == int((delay_line.PASSTHROUGH_SECONDS + 0.3) * rate) or abs(lines['Bluetooth Speaker (Hands-Free)'].target - (delay_line.PASSTHROUGH_SECONDS + 0.3) * rate) < 2, lines['Bluetooth Speaker (Hands-Free)'].target)
    st.apply(True, 1.5)
    check('delayed mode adds to every line', abs(lines['Speakers (Realtek(R) Audio)'].target - 1.5 * rate) < 2 and abs(lines['Bluetooth Speaker (Hands-Free)'].target - 1.8 * rate) < 2)
    check('statuses', [s['state'] for s in cable.states] == ['playing', 'playing'])
    cable.close()
    check('close ends every stream and the listeners', all(s.closed for s in FakePA.opened) and not st.speaker_listeners and not st.listeners)

    # one chosen speaker is off: skipped, the other plays
    cable, st = open_cable([{'name': 'Bluetooth Speaker (Hands-Free)', 'delayMs': 0}, {'name': 'Speakers (Realtek(R) Audio)', 'delayMs': 0}], REAL)
    check('missing speaker is skipped and named', [(s['name'], s['state']) for s in cable.states] == [('Bluetooth Speaker (Hands-Free)', 'missing'), ('Speakers (Realtek(R) Audio)', 'playing')], cable.states)
    check('the rest still plays', [o.index for o in cable.outputs] == [0] and not cable.using_default)
    # all missing: the default plays
    cable, st = open_cable([{'name': 'Gone', 'delayMs': 0}], REAL)
    check('none available -> default', cable.using_default and [o.index for o in cable.outputs] == [0] and cable.states[0]['state'] == 'missing')
    # a speaker that cannot run at the cable's rate
    FakePA.unsupported = {7}
    cable, st = open_cable([{'name': 'Bluetooth Speaker (Hands-Free)', 'delayMs': 0}, {'name': 'USB Headset', 'delayMs': 0}], REAL + [BT, USB])
    check('unsupported speaker reports a problem, other plays', [s['state'] for s in cable.states] == ['error', 'playing'] and [o.index for o in cable.outputs] == [8], cable.states)
    FakePA.unsupported = set()
    # a stream that dies makes the cable inactive (so the session reopens)
    cable, st = open_cable([{'name': 'USB Headset', 'delayMs': 0}], REAL + [USB])
    check('active while streams run', cable.is_active())
    cable.outputs[0].stream.live = False
    check('inactive when an output stream dies', not cable.is_active())

    # session: reopen when a chosen speaker comes back, report outputs
    found = [('id-main', 'Speakers (Realtek(R) Audio)'), ('id-cable', 'CABLE Input (VB-Audio Virtual Cable)')]
    sent.clear()
    st = settings.Settings()
    st.set_speakers([{'name': 'USB Headset', 'delayMs': 20}])

    class FakeCable:
        def __init__(self, settings):
            self.settings, self.device, self.output, self.rate, self.channels = settings, 'CABLE Output', 'Speakers', 48000, 2
            self.chunks, self.using_default = _q.Queue(), True
            self.states = [{'name': 'USB Headset', 'state': 'missing', 'detail': 'Not connected or switched off'}]

        open = lambda self: None
        close = lambda self: None
        is_active = lambda self: True

    class FakeLoop(FakeCable):
        def __init__(self):
            self.device, self.rate, self.channels, self.chunks = 'Loop', 48000, 2, _q.Queue()

    state = {'found': list(found)}
    quiet = settings.Settings()
    check('volume: full by default', quiet.gain == 1.0)
    settings.handle_command('{"type": "volume", "level": 50}', quiet)
    check('volume: half the slider is a quarter of the signal', quiet.gain == 0.25, quiet.gain)
    settings.handle_command('{"type": "volume", "level": 900}', quiet)
    check('volume: never louder than what came in', quiet.gain == 0.25, quiet.gain)
    sample = array.array('f', [0.8, -0.4]).tobytes()
    check('volume: samples are scaled', list(array.array('f', samples.fade(sample, 0.5, 0.5, 2))) == list(array.array('f', [0.4, -0.2])))
    check('volume: full leaves them alone', samples.fade(sample, 1.0, 1.0, 2) is sample)
    lookups = []
    sess = session.Session(lambda s: FakeCable(s), FakeLoop, st, default_id=lambda: lookups.append(1) or 'id-main', endpoints=lambda: list(state['found']))
    sess.reopen(0.0)
    out = [m for m in sent if m.get('type') == 'outputs'][-1]
    before = len(lookups)
    for _ in range(200):
        sess.report()
    check('report: Windows is not asked for the default output on every pass', len(lookups) == before, len(lookups) - before)
    check('outputs: real devices only, default marked', out['devices'] == [{'name': 'Speakers (Realtek(R) Audio)', 'default': True}], out['devices'])
    check('outputs: cable id given', out['cableId'] == 'id-cable' and out['cable'])
    check('outputs: chosen speaker is missing', out['speakers'][0]['state'] == 'missing' and out['speakers'][0]['delayMs'] == 20)
    check('speakers chosen: the show listens to the cable even with delay off', sess.active == 'cable')
    count = len([m for m in sent if m.get('type') == 'outputs'])
    sess.report()
    check('outputs not repeated', len([m for m in sent if m.get('type') == 'outputs']) == count)
    opened = []
    sess.reopen = lambda now: opened.append(now)
    sess.next_device_check = 0.0
    sess.check_recovery(1.0)
    check('nothing changed -> no reopen', not opened)
    state['found'] = found + [('id-usb', 'USB Headset')]
    sess.check_recovery(10.0)
    check('chosen speaker plugged in -> reopen', len(opened) == 1)
    state['found'] = found + [('id-usb', 'USB Headset'), ('id-x', 'Other thing')]
    sess.opened_ids = sess.relevant_ids(state['found'])
    state['found'] = found + [('id-usb', 'USB Headset')]
    sess.check_recovery(20.0)
    check('unrelated device coming or going -> no reopen', len(opened) == 1)
    st.set_speakers([])
    sess.check_recovery(30.0)
    check('speaker choice changed -> reopen', len(opened) == 2)
    # choosing the source
    sess2, cable2, loop2, st2, ident2 = (None,) * 5



def clean_exit():
    import types
    closed = []

    class Source:
        def __init__(self, name):
            self.name = name

        def close(self):
            closed.append(self.name)

    class EndingSession(session.Session):
        def run(self):
            self.cable, self.loop = Source('cable'), Source('loop')

    sys.modules['pyaudiowpatch'] = types.ModuleType('pyaudiowpatch')
    helper.watch_parent = lambda settings=None: None
    helper.Session = EndingSession
    try:
        code = helper.main()
    except Exception as error:
        code = repr(error)
    check('a clean exit returns 0', code == 0, code)
    check('a clean exit closes both sources', closed == ['cable', 'loop'], closed)


if __name__ == '__main__':
    mode = sys.argv[1]
    extra = {}
    if mode == 'logic':
        logic()
    elif mode == 'speakers':
        speakers()
    elif mode == 'exit':
        clean_exit()
    elif mode == 'line':
        line()
    elif mode == 'volume':
        windows_volume()
    elif mode == 'uneven':
        extra = {'detail': uneven()}
    elif mode == 'stalls':
        extra = {'detail': stalls()}
    elif mode == 'drift':
        worst, results = drift(float(sys.argv[2]))
        extra = {'maxErrorMs': round(worst, 2), 'detail': results}
    print(json.dumps({'passed': passed, 'failed': failed, **extra}))
