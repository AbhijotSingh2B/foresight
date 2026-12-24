"""What the show needs on this PC: checks each thing, and installs the ones that can be installed.

Checking never downloads or changes anything. Installing only happens when the owner presses a button in Foresight
(launcher/deps_view.py) or answers yes here. Versions are the project's own: package-lock.json, launcher/requirements.txt.

  python launcher\\deps.py            print the list (exit code 1 if something the show needs is missing)
  python launcher\\deps.py --json     the same as JSON
  python launcher\\deps.py --install  offer to install what is missing
"""
import glob
import json
import os
import re
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
CHECK_S = 60  # generous: on a busy PC a slow answer must not look like "missing"
INSTALL_S = 900
PYTHON_VERSION = '3.12'  # the version the audio helper is written for
WINGET = ['install', '-e', '--source', 'winget', '--disable-interactivity', '--accept-package-agreements', '--accept-source-agreements', '--id']
AUDIO_PROBE = "import sys, importlib.metadata as m; print('python', sys.version.split()[0]); import pyaudiowpatch; print('package', m.version('PyAudioWPatch'))"

# What a dependency is needed for: the show cannot start without 'start', is deaf without 'sound', loses one extra without 'extra'.
START, SOUND, EXTRA = 'start', 'sound', 'extra'


class InstallError(Exception):
    """An install that did not work, in words for the owner. `output` is everything the installer printed, for the log."""

    def __init__(self, text, output=''):
        super().__init__(text)
        self.output = output


def run_command(command, cwd=ROOT, timeout=CHECK_S):
    """(exit code, output) of a command, with no window. A program that is missing or hangs gives a code, not an exception."""
    try:
        done = subprocess.run(command, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              encoding='utf-8', errors='replace', creationflags=NO_WINDOW, timeout=timeout)
        return done.returncode, done.stdout
    except subprocess.TimeoutExpired:
        return -1, f'It did not finish within {timeout} seconds.'
    except OSError as err:
        return -1, str(err)


def read_json(path):
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def last_line(text):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return lines[-1] if lines else 'No reason was given.'


def reason(text):
    """The line that says what went wrong. npm and pip end with a hint about logs, and node prints the code line first,
    so: a line that starts with "Error:", else the first one that mentions an error, else the last."""
    for pattern in (r'^\s*\w*Error: .*', r'^.*\berror\b.*'):
        found = re.search(pattern, text, re.I | re.M)
        if found:
            return found.group().strip()
    return last_line(text)


def missing(items):
    """The items that need attention and that Foresight can install, in the order they must be installed."""
    return [i for i in items if i['state'] != 'ok' and i['install'] and i['need'] != EXTRA]


def can_start(items):
    return all(i['state'] != 'missing' for i in items if i['need'] == START)


class Dependencies:
    """`env` and `run` can be replaced, so the tests never look at or change the real PC."""

    def __init__(self, root=ROOT, env=None, run=run_command):
        self.root = root
        self.env = os.environ if env is None else env
        self.run = run
        self.installers = {'node': self._install_node, 'packages': self._install_packages, 'python': self._install_python, 'audio': self._install_audio}

    # ---- where things are ----

    def _find(self, program, *folders):
        """A program on the PATH, or in its usual folder: one installed a moment ago is not on this process's PATH yet."""
        found = shutil.which(program, path=self.env.get('PATH', ''))
        if found and 'windowsapps' not in found.lower():  # those are stubs that only open the Microsoft Store
            return found
        for variable, *parts in folders:
            path = os.path.join(self.env.get(variable) or '', *parts)
            if self.env.get(variable) and os.path.isfile(path):
                return path
        return None

    def node(self):
        return self._find('node.exe', ('ProgramFiles', 'nodejs', 'node.exe'), ('LOCALAPPDATA', 'Programs', 'nodejs', 'node.exe'))

    def winget(self):
        return shutil.which('winget.exe', path=self.env.get('PATH', ''))

    def venv_python(self):
        return os.path.join(self.env.get('USERPROFILE', ''), '.venvs', 'wled-lightshow', 'Scripts', 'python.exe')

    def base_python(self):
        """A Python 3.12 the audio helper's own environment can be made from."""
        folder = 'Python' + PYTHON_VERSION.replace('.', '')
        for variable, *parts in (('LOCALAPPDATA', 'Programs', 'Python', folder), ('ProgramFiles', folder)):
            path = os.path.join(self.env.get(variable) or '', *parts, 'python.exe')
            if self.env.get(variable) and os.path.isfile(path):
                return path
        code, out = self.run(['py', '-' + PYTHON_VERSION, '-c', 'import sys; print(sys.executable)'])
        return last_line(out) if code == 0 else None

    # ---- what is wanted ----

    def wanted_node(self):
        found = re.search(r'\d+', read_json(os.path.join(self.root, 'package.json')).get('engines', {}).get('node', ''))
        return int(found.group()) if found else 0

    def wanted_packages(self):
        """{name: version}: the names in package.json, at the versions in package-lock.json."""
        locked = read_json(os.path.join(self.root, 'package-lock.json')).get('packages', {})
        names = read_json(os.path.join(self.root, 'package.json')).get('dependencies', {})
        return {name: locked.get(f'node_modules/{name}', {}).get('version') for name in names}

    def requirements(self):
        return os.path.join(self.root, 'launcher', 'requirements.txt')

    def wanted_audio(self):
        try:
            with open(self.requirements(), encoding='utf-8') as f:
                found = re.search(r'^PyAudioWPatch==(\S+)', f.read(), re.M)
        except OSError:
            return None
        return found.group(1) if found else None

    # ---- checks ----

    def check(self):
        """Every dependency, in install order: [{ id, name, need, state: ok|missing|old, detail, install, link }].
        `install` is the question to ask before installing it, or None when Foresight cannot."""
        with ThreadPoolExecutor() as pool:  # the two that start programs, side by side
            node, sound = pool.submit(self._check_node), pool.submit(self._check_python_and_audio)
            return [node.result(), self._check_packages(), *sound.result(), self._check_cable(), self._check_airplay()]

    def start_problem(self):
        """Why the show cannot start, or None. Only looks at files, so starting the show never waits for `check`."""
        if not self.node():
            return 'Node.js is not installed. Install it under "What the show needs".'
        if self._check_packages()['state'] == 'missing':
            return "The project's npm packages are not installed. Install them under \"What the show needs\"."
        return None

    @staticmethod
    def _item(id_, name, need, state, detail, install=None, link=None):
        return {'id': id_, 'name': name, 'need': need, 'state': state, 'detail': detail, 'install': None if state == 'ok' else install, 'link': None if state == 'ok' else link}

    def _winget_question(self, what):
        return f'{what} with winget, the Windows installer? This downloads it and accepts its licence terms.' if self.winget() else None

    def _check_node(self):
        wanted, node = self.wanted_node(), self.node()
        code, out = self.run([node, '--version']) if node else (-1, '')
        version = re.search(r'v(\d+)\.\S+', out) if code == 0 else None
        if not version:
            state, detail = 'missing', f'Runs the show. Version {wanted} or newer is needed.'
        elif int(version.group(1)) < wanted:
            state, detail = 'missing', f'{version.group()} is too old. Version {wanted} or newer is needed.'
        else:
            state, detail = 'ok', version.group()
        return self._item('node', 'Node.js', START, state, detail, self._winget_question('Install Node.js'), 'https://nodejs.org/en/download')

    def _check_packages(self):
        have = {name: read_json(os.path.join(self.root, 'node_modules', *name.split('/'), 'package.json')).get('version') for name in self.wanted_packages()}
        gone, different = [], []
        for name, version in self.wanted_packages().items():
            if not have[name]:
                gone.append(name)
            elif version and have[name] != version:
                different.append(f'{name} is {have[name]}, the project uses {version}')
        state = 'missing' if gone else 'old' if different else 'ok'
        detail = ('Not installed: ' + ', '.join(gone)) if gone else '; '.join(different) or ', '.join(f'{n} {v}' for n, v in have.items())
        return self._item('packages', 'Page connection (npm)', START, state, detail, "Download the project's npm packages (npm install)?")

    def _audio_pythons(self):
        """The same Pythons, in the same order, as pythonCandidates in modules/audio/index.js."""
        named, venv = self.env.get('LIGHTSHOW_PYTHON'), self.venv_python()
        return ([[named]] if named else []) + ([[venv]] if os.path.isfile(venv) else []) + [['py', '-' + PYTHON_VERSION]]

    def _check_python_and_audio(self):
        python = audio = None
        for command in self._audio_pythons():
            _, out = self.run([*command, '-c', AUDIO_PROBE])
            version, package = re.search(r'^python (\S+)', out, re.M), re.search(r'^package (\S+)', out, re.M)
            python = python or (version and version.group(1))
            if package:
                python, audio = version.group(1), package.group(1)
                break
        base = python or self.base_python()
        wanted = self.wanted_audio()
        state = 'missing' if not audio else 'old' if wanted and audio != wanted else 'ok'
        detail = {'missing': 'PyAudioWPatch is not installed. Without it the show cannot hear the music.',
                  'old': f'PyAudioWPatch is {audio}, the project uses {wanted}', 'ok': f'PyAudioWPatch {audio}'}[state]
        return [
            self._item('python', f'Python {PYTHON_VERSION}', SOUND, 'ok' if base else 'missing', python or ('Installed' if base else 'Runs the audio helper, which hears the music.'),
                       self._winget_question(f'Install Python {PYTHON_VERSION}'), 'https://www.python.org/downloads/windows/'),
            self._item('audio', 'Audio helper package', SOUND, state, detail, f'Download PyAudioWPatch {wanted or ""} into its own folder ({os.path.dirname(os.path.dirname(self.venv_python()))})?'),
        ]

    def _check_cable(self):
        windows = self.env.get('SystemRoot', '')
        found = any(glob.glob(os.path.join(glob.escape(windows), 'System32', *parts)) for parts in (('drivers', 'vbaudio_cable*.sys'), ('DriverStore', 'FileRepository', 'vbmmecable*')))
        return self._item('cable', 'VB-CABLE', EXTRA, 'ok' if found else 'missing', '' if found else 'Lets the show delay the sound to meet the lights.', link='https://vb-audio.com/Cable/')

    def _check_airplay(self):
        tools = self.env.get('LIGHTSHOW_TOOLS') or os.path.join(self.env.get('USERPROFILE', ''), '.tools')  # as modules/airplay/paths.js
        found = os.path.isfile(os.path.join(tools, 'uxplay', 'src', 'build', 'uxplay.exe'))
        return self._item('airplay', 'AirPlay receiver (UxPlay)', EXTRA, 'ok' if found else 'missing', '' if found else 'Plays music from an iPhone through this PC.', link='https://github.com/FDH2/UxPlay')

    # ---- installs ----

    def install(self, id_):
        """Installs one dependency and checks that it is really there. Raises InstallError if it is not."""
        out = self.installers[id_]()
        item = next(i for i in self.check() if i['id'] == id_)
        if item['state'] != 'ok':
            raise InstallError(f"{item['name']} is still not ready. {reason(out)}", out)
        return item

    def _must_run(self, command, what):
        code, out = self.run(command, cwd=self.root, timeout=INSTALL_S)
        if code != 0:
            raise InstallError(f'{what} did not work. {reason(out)}', out)
        return out

    def _with_winget(self, package, *extra):
        winget = self.winget()
        if not winget:
            raise InstallError('winget was not found on this PC. Use the download page instead.')
        # winget also gives an error code when the package is already there, so install() judges by checking again.
        return self.run([winget, *WINGET, package, *extra], cwd=self.root, timeout=INSTALL_S)[1]

    def _install_node(self):
        return self._with_winget('OpenJS.NodeJS.LTS')

    def _install_packages(self):
        node = self.node()
        if not node:
            raise InstallError('Install Node.js first.')
        npm = os.path.join(os.path.dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js')
        # "install", not "ci": ci deletes node_modules first, which a worktree shares with the live show.
        return self._must_run([node, npm, 'install', '--no-audit', '--no-fund'], 'npm install')

    def _install_python(self):
        return self._with_winget('Python.Python.' + PYTHON_VERSION, '--scope', 'user')

    def _install_audio(self):
        python = self.venv_python()
        if not os.path.isfile(python):
            base = self.base_python()
            if not base:
                raise InstallError(f'Install Python {PYTHON_VERSION} first.')
            self._must_run([base, '-m', 'venv', os.path.dirname(os.path.dirname(python))], "Making the audio helper's folder")
        return self._must_run([python, '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '-r', self.requirements()], 'pip install')


def main(argv):
    dependencies = Dependencies()
    items = dependencies.check()
    if '--json' in argv:
        print(json.dumps(items))
    else:
        for i in items:
            print(f"{'OK      ' if i['state'] == 'ok' else 'optional' if i['need'] == EXTRA else i['state'].ljust(8)}  {i['name']}{': ' if i['detail'] else ''}{i['detail']}")
    if '--install' in argv:
        for i in missing(items):
            if input(f"{i['install']} [y/N] ").strip().lower() == 'y':
                try:
                    print(f"Installing {i['name']}...", flush=True)
                    dependencies.install(i['id'])
                    print('Done.')
                except InstallError as err:
                    print(err)
        items = dependencies.check()
    return 0 if all(i['state'] == 'ok' or i['need'] == EXTRA for i in items) else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv))
