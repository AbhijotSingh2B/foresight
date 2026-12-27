"""Asks Windows about its sound devices. Read-only: nothing here changes a setting."""
import time

from .devices import CABLE_CAPTURE_NAME


def mm_devices():
    """(ole, guid, method, release, enumerator) for Windows' list of sound devices. Release the enumerator after."""
    import ctypes
    import uuid
    ole = ctypes.OleDLL('ole32')
    ole.CoInitializeEx(None, 0)

    class GUID(ctypes.Structure):
        _fields_ = [('a', ctypes.c_uint32), ('b', ctypes.c_uint16), ('c', ctypes.c_uint16), ('d', ctypes.c_ubyte * 8)]

    def guid(text):
        u = uuid.UUID(text)
        g = GUID()
        g.a, g.b, g.c = u.time_low, u.time_mid, u.time_hi_version
        for i, byte in enumerate(u.bytes[8:]):
            g.d[i] = byte
        return g

    def method(obj, index, *argtypes):
        vtable = ctypes.cast(ctypes.cast(obj, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
        return ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *argtypes)(vtable[index])

    def release(obj):
        method(obj, 2)(obj)

    enumerator = ctypes.c_void_p()
    ole.CoCreateInstance(ctypes.byref(guid('BCDE0395-E52F-467C-8E3D-C4579291692E')), None, 1,
                         ctypes.byref(guid('A95664D2-9614-4F35-A746-DE8DB63617E6')), ctypes.byref(enumerator))
    return ole, guid, method, release, enumerator


def default_render_id():
    """Id of Windows' default speakers, or '' if it cannot be read. Read-only; changes nothing."""
    try:
        import ctypes
        ole, guid, method, release, enumerator = mm_devices()

        device = ctypes.c_void_p()
        method(enumerator, 4, ctypes.c_int, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p))(enumerator, 0, 0, ctypes.byref(device))
        text = ctypes.c_wchar_p()
        method(device, 5, ctypes.POINTER(ctypes.c_wchar_p))(device, ctypes.byref(text))
        value = text.value or ''
        ole.CoTaskMemFree(ctypes.cast(text, ctypes.c_void_p))
        release(device)
        release(enumerator)
        return value
    except Exception:
        return ''


def render_endpoints(flow=0):
    """[(id, friendly name)] of the active speakers/outputs (flow 1: recording devices) Windows knows, or None if it cannot be read.
    Read-only; changes nothing. Used to list devices and to notice one coming or going."""
    try:
        import ctypes
        ole, guid, method, release, enumerator = mm_devices()

        class KEY(ctypes.Structure):
            _fields_ = [('fmtid', type(guid('00000000-0000-0000-0000-000000000000'))), ('pid', ctypes.c_uint32)]

        collection = ctypes.c_void_p()
        found = []
        try:
            # eRender = 0, eCapture = 1, DEVICE_STATE_ACTIVE = 1
            if method(enumerator, 3, ctypes.c_int, ctypes.c_uint, ctypes.POINTER(ctypes.c_void_p))(enumerator, flow, 1, ctypes.byref(collection)) != 0:
                return None
            count = ctypes.c_uint()
            method(collection, 3, ctypes.POINTER(ctypes.c_uint))(collection, ctypes.byref(count))
            key = KEY(guid('A45C254E-DF1C-4EFD-8020-67D146A850E0'), 14)   # PKEY_Device_FriendlyName
            for index in range(count.value):
                device = ctypes.c_void_p()
                method(collection, 4, ctypes.c_uint, ctypes.POINTER(ctypes.c_void_p))(collection, index, ctypes.byref(device))
                try:
                    text = ctypes.c_wchar_p()
                    method(device, 5, ctypes.POINTER(ctypes.c_wchar_p))(device, ctypes.byref(text))
                    ident = text.value or ''
                    ole.CoTaskMemFree(ctypes.cast(text, ctypes.c_void_p))
                    name = ''
                    store = ctypes.c_void_p()
                    if method(device, 4, ctypes.c_uint, ctypes.POINTER(ctypes.c_void_p))(device, 0, ctypes.byref(store)) == 0:
                        try:
                            value = (ctypes.c_byte * 24)()
                            if method(store, 5, ctypes.POINTER(KEY), ctypes.c_void_p)(store, ctypes.byref(key), ctypes.addressof(value)) == 0:
                                vt = ctypes.c_ushort.from_buffer(value).value
                                if vt == 31:   # VT_LPWSTR
                                    name = ctypes.c_wchar_p.from_buffer(value, 8).value or ''
                                ole.PropVariantClear(ctypes.byref(value))
                        finally:
                            release(store)
                    if ident:
                        found.append((ident, name))
                finally:
                    release(device)
        finally:
            if collection:
                release(collection)
            release(enumerator)
        return found
    except Exception:
        return None


def cable_muted():
    """Whether Windows has CABLE Output muted, or None if it cannot be read. Read-only; changes nothing."""
    try:
        import ctypes
        found = render_endpoints(flow=1) or []
        ident = next((i for i, name in found if name.startswith(CABLE_CAPTURE_NAME)), None)
        if ident is None:
            return None
        _ole, guid, method, release, enumerator = mm_devices()
        device, volume, muted = ctypes.c_void_p(), ctypes.c_void_p(), ctypes.c_int()
        method(enumerator, 5, ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_void_p))(enumerator, ident, ctypes.byref(device))
        iid = guid('5CDF2C82-841E-4546-9722-0CF74078229A')   # IAudioEndpointVolume
        method(device, 3, ctypes.c_void_p, ctypes.c_uint, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p))(
            device, ctypes.addressof(iid), 1, None, ctypes.byref(volume))
        method(volume, 15, ctypes.POINTER(ctypes.c_int))(volume, ctypes.byref(muted))
        for obj in (volume, device, enumerator):
            release(obj)
        return bool(muted.value)
    except Exception:
        return None


class VolumeReader:
    """Windows' volume of one sound device as a gain, 0 to 1 (0 when muted), or None if it cannot be read.
    Read-only; changes nothing. Keeps the device open between calls: a read then costs about 0.1 ms."""

    RETRY_SECONDS = 2.0

    def __init__(self):
        self.ident = None
        self.volume = None    # IAudioEndpointVolume
        self.retry_at = 0.0

    def read(self, ident):
        try:
            if ident != self.ident:
                self.close()
                self.ident, self.retry_at = ident, 0.0
            if self.volume is None:
                if not ident or time.monotonic() < self.retry_at:
                    return None
                self.retry_at = time.monotonic() + self.RETRY_SECONDS
                self.open(ident)
            return self.gain()
        except Exception:
            self.close()
            return None

    def open(self, ident):
        import ctypes
        _ole, guid, self.method, self.release, enumerator = mm_devices()
        device, volume = ctypes.c_void_p(), ctypes.c_void_p()
        try:
            check(self.method(enumerator, 5, ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_void_p))(enumerator, ident, ctypes.byref(device)))
            iid = guid('5CDF2C82-841E-4546-9722-0CF74078229A')   # IAudioEndpointVolume
            check(self.method(device, 3, ctypes.c_void_p, ctypes.c_uint, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p))(
                device, ctypes.addressof(iid), 1, None, ctypes.byref(volume)))
        finally:
            for obj in (device, enumerator):
                if obj:
                    self.release(obj)
        self.volume = volume
        self.get_level = self.method(volume, 8, ctypes.POINTER(ctypes.c_float))    # GetMasterVolumeLevel, in dB
        self.get_slider = self.method(volume, 9, ctypes.POINTER(ctypes.c_float))   # GetMasterVolumeLevelScalar, 0 to 1
        self.get_mute = self.method(volume, 15, ctypes.POINTER(ctypes.c_int))      # GetMute

    def gain(self):
        import ctypes
        level, slider, muted = ctypes.c_float(), ctypes.c_float(), ctypes.c_int()
        check(self.get_level(self.volume, ctypes.byref(level)))
        check(self.get_slider(self.volume, ctypes.byref(slider)))
        check(self.get_mute(self.volume, ctypes.byref(muted)))
        if muted.value or slider.value <= 0:
            return 0.0
        return min(1.0, 10 ** (level.value / 20))   # as loud as Windows would have made it

    def close(self):
        volume, self.volume = self.volume, None
        if volume is not None:
            self.release(volume)


def check(result):
    if result != 0:
        raise OSError(result)
