"""Troubleshoot for the ESP32 stream: finds out why the lights are not getting through, tries a reconnect, and says
what it found in plain words. It only reads from the ESP32 (GET); WLED's settings are never changed."""
import json
import time
import urllib.request

WEAK_SIGNAL = 40  # per cent, as WLED reports it
ASKS = 3


def get_json(host, path, timeout=4):
    try:
        with urllib.request.urlopen(f'http://{host}{path}', timeout=timeout) as answer:
            data = json.load(answer)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def find_causes(answers, state, config):
    """What is wrong, most likely cause first. `answers` are the replies to ASKS questions, None for each one lost."""
    info = next(a for a in reversed(answers) if a)
    causes = []
    if state.get('on') is False or state.get('bri') == 0:
        causes.append('The strip is switched off in WLED. Turn it on in the WLED app or page.')
    if (config.get('if') or {}).get('live', {}).get('en') is False:
        causes.append('WLED is set to ignore live lights. In WLED, open Config, Sync Interfaces and turn on "Receive UDP realtime".')
    signal, lost = (info.get('wifi') or {}).get('signal'), answers.count(None)
    if isinstance(signal, (int, float)) and signal < WEAK_SIGNAL:
        causes.append(f'The Wi-Fi signal at the ESP32 is weak ({signal}%), so lights can drop out. Move it or the router closer together, or add an access point near it.')
    elif lost:
        causes.append(f'The ESP32 missed {lost} of {len(answers)} questions, so its Wi-Fi is unreliable. Move it or the router closer together.')
    return causes


def troubleshoot(wled, reconnect, get=get_json, pause=time.sleep):
    """`wled` is the show's own view of the ESP32, `reconnect()` asks the show to take it back. Returns the findings as text."""
    host = wled.get('host')
    if not host:
        return 'The show does not know an ESP32 yet. Press Open page, then Setup, and let it find yours.'
    answers = []
    for i in range(ASKS):
        if i:
            pause(1)
        answers.append(get(host, '/json/info'))
    if not any(answers):
        return f'The ESP32 does not answer at {host}. Check that it has power and is on the same Wi-Fi. If its address changed, press Open page, then Setup, to find it again.'
    if not wled.get('output'):
        return f'The ESP32 answers at {host}, but the show is not sending lights. Press Start on this row.'
    causes = find_causes(answers, get(host, '/json/state') or {}, get(host, '/json/cfg') or {})
    if next(a for a in reversed(answers) if a).get('live'):
        return ' '.join(['The ESP32 is taking the lights right now.', *causes])
    reconnect()
    pause(6)
    after = get(host, '/json/info') or {}
    if after.get('live'):
        return ' '.join(['The lights are getting through now.', *causes])
    return ' '.join(['Reconnecting did not help.', *(causes or ['The ESP32 answers but gets no lights. Unplug it for 10 seconds, and check that Windows Firewall lets Node.js use the network.'])])
