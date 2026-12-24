"""Checks of launcher/esp32_check.py and the services list, run by launcher-deps.test.js. No ESP32 is asked anything."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'launcher'))
import esp32_check  # noqa: E402
import services_view  # noqa: E402

GOOD = {'live': False, 'wifi': {'signal': 80}}


def check(infos, state=None, config=None, **wled):
    """Runs Troubleshoot on a pretend ESP32 whose /json/info answers are `infos`, in order. Returns (text, reconnects)."""
    infos, reconnects = list(infos), []
    replies = {'/json/state': state or {'on': True, 'bri': 128}, '/json/cfg': config or {}}
    text = esp32_check.troubleshoot({'host': '10.0.0.9', 'output': True, **wled}, lambda: reconnects.append(1),
                                    get=lambda host, path: infos.pop(0) if path == '/json/info' else replies[path], pause=lambda s: None)
    return text, len(reconnects)


class Troubleshoot(unittest.TestCase):
    def test_reconnect_helps(self):
        self.assertEqual(check([GOOD, GOOD, GOOD, {'live': True}]), ('The lights are getting through now.', 1))

    def test_working_already_is_left_alone(self):
        self.assertEqual(check([{'live': True}] * 3), ('The ESP32 is taking the lights right now.', 0))

    def test_no_answer(self):
        text, reconnects = check([None, None, None])
        self.assertIn('does not answer at 10.0.0.9', text)
        self.assertEqual(reconnects, 0)

    def test_weak_wifi_is_named_even_when_it_works_again(self):
        weak = {'live': False, 'wifi': {'signal': 26}}
        self.assertIn('weak (26%)', check([weak, None, weak, {'live': True}])[0])
        self.assertIn('weak (26%)', check([weak, weak, weak, None])[0])

    def test_lost_answers(self):
        self.assertIn('missed 1 of 3', check([GOOD, None, GOOD, GOOD])[0])

    def test_switched_off_and_ignoring(self):
        text, _ = check([GOOD] * 4, state={'on': False}, config={'if': {'live': {'en': False}}})
        self.assertIn('switched off', text)
        self.assertIn('Receive UDP realtime', text)

    def test_not_sending_and_unknown(self):
        self.assertIn('Press Start', check([GOOD] * 3, output=False)[0])
        self.assertIn('does not know an ESP32', check([], host='')[0])

    def test_no_cause_found(self):
        self.assertIn('Unplug it', check([GOOD] * 4)[0])


class Buttons(unittest.TestCase):
    def test_only_useful_ones(self):
        verbs = lambda state: services_view.useful_verbs({'state': state, 'actions': ['start', 'stop', 'restart']})
        self.assertEqual(verbs('running'), ['stop', 'restart'])
        self.assertEqual(verbs('problem'), ['stop', 'restart'])
        self.assertEqual(verbs('stopped'), ['start', 'restart'])
        self.assertEqual(services_view.useful_verbs({'state': 'missing'}), [])


if __name__ == '__main__':
    unittest.main()
