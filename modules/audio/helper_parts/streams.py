"""The open sound streams: capture, and playing the cable on to the speakers."""
import os
import queue

from .samples import fade
from .delay_line import DelayLine
from .devices import CableMissing, find_cable_capture, find_speakers, is_cable, same_device, wasapi_devices

CHUNK_SECONDS = 0.01
QUEUE_LIMIT = 200
OUTPUT_CHUNK_SECONDS = 0.03   # the speakers' buffer: bigger than the capture's, since the sound is late anyway
PA_INPUT_OVERFLOW, PA_OUTPUT_UNDERFLOW = 2, 4


class Loopback:
    def __init__(self, pyaudio):
        self.pyaudio = pyaudio
        self.pa = None
        self.stream = None
        self.channels = 0
        self.rate = 0
        self.device = ''
        self.output = ''
        self.play_on = ''      # the speakers the cable's sound is played on, '' when it isn't (set by Session)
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

    def pick(self, pa):
        """The default output's loopback. When that is the cable and its sound goes on to real speakers, theirs:
        it carries the cable's sound and whatever an app plays straight to the speakers."""
        info = pa.get_default_wasapi_loopback()
        if self.play_on and is_cable(info['name']):
            for other in pa.get_loopback_device_info_generator():
                if same_device(self.play_on, other['name'].replace(' [Loopback]', '')):
                    return other
        return info

    # PortAudio caches its device list, so only a fresh PyAudio sees a new default device.
    def open(self):
        self.close()
        pa = self.pyaudio.PyAudio()
        try:
            info = self.pick(pa)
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


class Output:
    """One real speaker the cable's sound is played to: its own DelayLine (so its own clock-drift correction)."""

    def __init__(self, cable, info, delay_ms, chosen):
        self.cable = cable
        self.name = info['name']
        self.index = info['index']
        self.delay_ms = delay_ms
        self.chosen = chosen   # picked by the owner, as opposed to the Windows default
        self.line = None
        self.stream = None
        self.gain = cable.settings.played_gain()   # as last played

    def target(self):
        return self.cable.settings.target() + self.delay_ms / 1000.0

    def play(self, in_data, frames, time_info, status):
        if status & PA_OUTPUT_UNDERFLOW:
            self.cable.underflows += 1
        line = self.line
        data = line.read(frames) if line is not None else bytes(frames * self.cable.channels * 4)
        before, self.gain = self.gain, self.cable.settings.played_gain()
        return (fade(data, before, self.gain, self.cable.channels), self.cable.pyaudio.paContinue)

    def close(self):
        stream, self.stream = self.stream, None
        try:
            if stream is not None:
                stream.close()
        except OSError:
            pass


class Cable(Loopback):
    """Captures CABLE Output; plays the same sound to the real speakers (one or several) through DelayLines."""

    def __init__(self, pyaudio, settings):
        super().__init__(pyaudio)
        self.settings = settings
        self.outputs = []
        self.states = []    # [{'name', 'state': playing|missing|error, 'detail'}] for each chosen speaker
        self.using_default = False
        self.heard_on = ''  # the first speakers it plays on

    @property
    def line(self):
        return self.outputs[0].line if self.outputs else None

    def feed(self, data):
        for output in self.outputs:
            line = output.line
            if line is not None:
                line.write(data)

    def open(self):
        self.close()
        pa = self.pyaudio.PyAudio()
        try:
            host, devices = wasapi_devices(pa, self.pyaudio)
            cable = find_cable_capture(devices)
            if cable is None:
                raise CableMissing()
            rate = int(cable['defaultSampleRate'])
            channels = int(cable['maxInputChannels'])
            chosen = list(self.settings.speakers)
            plan = []     # (device info, delay ms, chosen)
            states = []
            reals = [d for d in devices if d['maxOutputChannels'] > 0 and not is_cable(d['name'])]
            for item in chosen:
                info = next((d for d in reals if same_device(item['name'], d['name'])), None)
                if info is None:
                    states.append({'name': item['name'], 'state': 'missing', 'detail': 'Not connected or switched off'})
                elif any(p[0]['index'] == info['index'] for p in plan):
                    states.append({'name': item['name'], 'state': 'error', 'detail': 'Same device as another one in the list'})
                else:
                    plan.append((info, item['delayMs'], True))
                    states.append({'name': item['name'], 'state': 'playing', 'detail': ''})
            using_default = not plan
            if using_default:
                speakers = find_speakers(host, devices, os.environ.get('LIGHTSHOW_OUTPUT', ''))
                if speakers is None:
                    raise RuntimeError('no speakers other than the cable were found')
                plan.append((speakers, 0, False))
            outputs = []
            for info, delay_ms, picked in plan:
                problem = None
                if channels > int(info['maxOutputChannels']):
                    problem = f"it has fewer channels than the cable ({channels})"
                else:
                    try:
                        pa.is_format_supported(
                            rate, output_device=info['index'], output_channels=channels, output_format=self.pyaudio.paFloat32)
                    except ValueError:
                        problem = f"it can't run at the cable's {rate} Hz; set both to the same rate in Windows sound settings"
                if problem:
                    if not picked:   # the old single-speaker behaviour: a failure is a failure
                        raise RuntimeError(f"the speakers: {problem}")
                    self._mark(states, info['name'], chosen, 'error', problem)
                    continue
                outputs.append(Output(self, info, delay_ms, picked))
            if not outputs:
                raise RuntimeError('none of the chosen speakers can play the cable\'s sound')
            self.rate, self.channels = rate, channels
            self.outputs = outputs
            self.states = states
            self.using_default = using_default
            self.settings.listeners.append(self.line_target)
            self.settings.speaker_listeners.append(self.retarget)
            out_frames = int(rate * OUTPUT_CHUNK_SECONDS)
            for output in outputs:
                output.line = DelayLine(rate, channels * 4, output.target())
                try:
                    output.stream = pa.open(
                        format=self.pyaudio.paFloat32, channels=channels, rate=rate, output=True,
                        output_device_index=output.index, frames_per_buffer=out_frames, stream_callback=output.play)
                except OSError as error:
                    if not output.chosen:
                        raise
                    self._mark(states, output.name, chosen, 'error', f"couldn't open it ({error})")
                    output.line = None
            self.outputs = [o for o in outputs if o.stream is not None]
            if not self.outputs:
                raise RuntimeError('none of the chosen speakers could be opened')
            self.stream = pa.open(
                format=self.pyaudio.paFloat32, channels=channels, rate=rate, input=True,
                input_device_index=cable['index'], frames_per_buffer=int(rate * CHUNK_SECONDS), stream_callback=self.callback)
        except BaseException:
            self.close()
            pa.terminate()
            raise
        self.pa = pa
        self.device = cable['name']
        self.output = ', '.join(o.name for o in self.outputs)
        self.heard_on = self.outputs[0].name

    @staticmethod
    def _mark(states, device_name, chosen, state, detail):
        for entry in states:
            if same_device(entry['name'], device_name) and entry['state'] == 'playing':
                entry.update(state=state, detail=detail)

    def line_target(self, _seconds=None):
        self.retarget()

    def retarget(self):
        for output in self.outputs:
            line = output.line
            if line is None:
                continue
            output.delay_ms = self.settings.delay_ms(output.name) if output.chosen else 0
            line.set_target(output.target())

    def is_active(self):
        try:
            return (self.stream is not None and self.stream.is_active()
                    and all(o.stream is not None and o.stream.is_active() for o in self.outputs))
        except OSError:
            return False

    def close(self):
        for listeners, fn in ((self.settings.listeners, self.line_target), (self.settings.speaker_listeners, self.retarget)):
            if fn in listeners:
                listeners.remove(fn)
        outputs, self.outputs = self.outputs, []
        for output in outputs:
            output.close()
        super().close()  # closes the capture stream, and PortAudio
        for output in outputs:
            output.line = None
