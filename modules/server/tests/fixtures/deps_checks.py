"""Checks of launcher/deps.py, run by launcher-deps.test.js. Everything is a pretend PC in a temporary folder:
nothing is downloaded or installed, and the real PC is never looked at."""
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

LAUNCHER = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'launcher')
sys.path.insert(0, LAUNCHER)
import controller  # noqa: E402
import deps  # noqa: E402


class FakePC:
    """A project folder and a user folder, with commands that answer from `self` and are written down in `self.ran`."""

    def __init__(self, folder):
        self.folder, self.ran = folder, []
        self.node_version, self.audio, self.ws, self.fail = 'v24.1.0', '0.2.12.9', '8.1.0', None
        self.env = {'PATH': self.path('bin'), 'ProgramFiles': self.path('pf'), 'LOCALAPPDATA': self.path('local'), 'USERPROFILE': self.path('user'), 'SystemRoot': self.path('win')}
        self.write('project/package.json', json.dumps({'engines': {'node': '>=22'}, 'dependencies': {'ws': '^8.0.0'}}))
        self.write('project/package-lock.json', json.dumps({'packages': {'node_modules/ws': {'version': '8.1.0'}}}))
        self.write('project/launcher/requirements.txt', '# a comment\nPyAudioWPatch==0.2.12.9\n')
        self.deps = deps.Dependencies(root=self.path('project'), env=self.env, run=self.run)
        self.venv = 'user/.venvs/wled-lightshow/Scripts/python.exe'

    def path(self, name):
        return os.path.join(self.folder, *name.split('/'))

    def write(self, name, text=''):
        os.makedirs(os.path.dirname(self.path(name)), exist_ok=True)
        with open(self.path(name), 'w', encoding='utf-8') as f:
            f.write(text)

    def everything(self):
        for name in ('bin/winget.exe', 'pf/nodejs/node.exe', 'local/Programs/Python/Python312/python.exe', self.venv):
            self.write(name)
        self.write('project/node_modules/ws/package.json', json.dumps({'version': self.ws}))
        return self

    def run(self, command, cwd=None, timeout=None):
        self.ran.append(command)
        if self.fail:
            return 1, self.fail
        if command[1:] == ['--version']:
            return 0, self.node_version + '\n'
        if deps.AUDIO_PROBE in command:
            if not os.path.isfile(command[0]):
                return -1, 'not found'
            return (0, f'python 3.12.10\npackage {self.audio}\n') if self.audio else (1, 'python 3.12.10\nModuleNotFoundError\n')
        if 'venv' in command:
            self.write(self.venv)
        elif 'pip' in command:
            self.audio = '0.2.12.9'
        elif 'install' in command and command[1].endswith('npm-cli.js'):
            self.write('project/node_modules/ws/package.json', '{"version": "8.1.0"}')
        elif 'OpenJS.NodeJS.LTS' in command:
            self.write('pf/nodejs/node.exe')
        elif command[0] == 'py':
            return -1, 'not found'
        return 0, ''

    def states(self):
        return {i['id']: i['state'] for i in self.deps.check()}


class Checks(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.pc = FakePC(temp.name)

    def test_all_there(self):
        pc = self.pc.everything()
        states = pc.states()
        self.assertEqual({k: states[k] for k in ('node', 'packages', 'python', 'audio')}, dict.fromkeys(('node', 'packages', 'python', 'audio'), 'ok'))
        self.assertEqual((states['cable'], states['airplay']), ('missing', 'missing'))
        self.assertEqual(deps.missing(pc.deps.check()), [], 'the optional ones are never pushed')
        self.assertFalse(any('install' in c for c in pc.ran), 'checking installs nothing')

    def test_empty_pc(self):
        items = self.pc.deps.check()
        self.assertEqual({i['state'] for i in items}, {'missing'})
        self.assertFalse(deps.can_start(items))
        self.assertIsNone(items[0]['install'], 'no winget: only the download page')
        self.assertIn('nodejs.org', items[0]['link'])

    def test_start_problem_starts_no_program(self):
        pc = self.pc
        self.assertIn('Node.js', pc.deps.start_problem())
        pc.write('pf/nodejs/node.exe')
        self.assertIn('npm packages', pc.deps.start_problem())
        self.assertIsNone(pc.everything().deps.start_problem())
        self.assertEqual(pc.ran, [])

    def test_node_too_old(self):
        self.pc.everything().node_version = 'v18.2.0'
        items = self.pc.deps.check()
        self.assertEqual(items[0]['state'], 'missing')
        self.assertIn('v18.2.0 is too old', items[0]['detail'])
        self.assertFalse(deps.can_start(items))

    def test_other_versions(self):
        self.pc.ws, self.pc.audio = '7.9.0', '0.2.1'
        items = self.pc.everything().deps.check()
        self.assertEqual([i['id'] for i in deps.missing(items)], ['packages', 'audio'])
        self.assertTrue(deps.can_start(items), 'another version does not hold the show back')

    def test_no_sound_can_still_start(self):
        self.pc.everything().audio = None
        items = self.pc.deps.check()
        self.assertEqual([i['id'] for i in deps.missing(items)], ['audio'])
        self.assertTrue(deps.can_start(items))

    def test_store_stub_is_not_node(self):
        self.pc.write('WindowsApps/node.exe')
        self.pc.env['PATH'] = self.pc.path('WindowsApps')
        self.assertIsNone(self.pc.deps.node())

    def test_install_in_order(self):
        pc = self.pc
        pc.audio = None
        pc.write('bin/winget.exe')
        pc.write('local/Programs/Python/Python312/python.exe')
        todo = [i['id'] for i in deps.missing(pc.deps.check())]
        self.assertEqual(todo, ['node', 'packages', 'audio'])
        for id_ in todo:
            pc.deps.install(id_)
        self.assertEqual(deps.missing(pc.deps.check()), [])
        pip = next(c for c in pc.ran if 'pip' in c)
        self.assertEqual(pip[0], pc.path(pc.venv), 'only ever into the helper\'s own folder')
        self.assertFalse(any('ci' in c for c in pc.ran), 'npm ci would delete a shared node_modules')

    def test_failed_install_says_why(self):
        pc = self.pc.everything()
        pc.fail = 'npm error code ENOTFOUND\nA complete log of this run can be found in: x'
        with self.assertRaises(deps.InstallError) as caught:
            pc.deps.install('packages')
        self.assertIn('ENOTFOUND', str(caught.exception))
        self.assertIn('complete log', caught.exception.output)

    def test_success_code_without_the_thing_is_a_failure(self):
        pc = self.pc.everything()
        pc.node_version = 'v18.0.0'
        with self.assertRaises(deps.InstallError):
            pc.deps.install('node')

    def test_run_command_never_raises(self):
        self.assertEqual(deps.run_command(['no-such-program-here'])[0], -1)
        self.assertEqual(deps.run_command([sys.executable, '-c', 'import time; time.sleep(5)'], timeout=0.3)[0], -1)


class StartingTheShow(unittest.TestCase):
    """Uses a small Python program in place of node, so no show is ever started."""

    def start(self, program):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        with open(os.path.join(temp.name, 'main.js'), 'w', encoding='utf-8') as f:
            f.write(program)
        with mock.patch.object(controller, 'ROOT', temp.name), mock.patch.object(controller.tempfile, 'gettempdir', lambda: temp.name), \
                mock.patch.object(deps.Dependencies, 'start_problem', lambda _: None), mock.patch.object(deps.Dependencies, 'node', lambda _: sys.executable):
            controller.start_show(1, watch_s=50)

    def test_an_error_is_reported(self):
        with self.assertRaisesRegex(controller.ShowDidNotStart, 'Error: port taken'):
            self.start("print('hello'); raise SystemExit('Error: port taken')")

    def test_a_clean_end_is_not_an_error(self):
        self.start("print('ok')")

    def test_no_node(self):
        with mock.patch.object(deps.Dependencies, 'node', lambda _: None), self.assertRaisesRegex(controller.ShowDidNotStart, 'Node.js is not installed'):
            controller.start_show(1)


if __name__ == '__main__':
    unittest.main()
