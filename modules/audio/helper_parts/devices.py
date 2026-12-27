"""Which device is the cable, and which are real speakers."""

CABLE_CAPTURE_NAME = 'CABLE Output'
CABLE_MARK = 'CABLE'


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


def clean_endpoints(found):
    """Real outputs only (never a cable), as [{'name', 'id'}]."""
    return [{'id': i, 'name': n} for i, n in (found or []) if n and not is_cable(n)]


def cable_endpoint_id(found):
    """The id of CABLE Input (what an app plays into to reach the cable), or ''."""
    for ident, name in found or []:
        if name.upper().startswith('CABLE INPUT'):
            return ident
    return ''


def same_device(wanted, name):
    wanted, name = wanted.lower(), name.lower()
    return wanted == name or (len(wanted) >= 12 and name.startswith(wanted)) or (len(name) >= 12 and wanted.startswith(name))
