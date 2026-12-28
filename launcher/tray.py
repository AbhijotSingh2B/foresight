"""The Foresight icon in the Windows system tray while a light show runs.

Left click opens the panel (panel.py, a program of its own that ends when it closes); right click opens a plain menu.
The show opens the icon when it starts (modules/server/tray.js). It is a program of its own, so nothing that goes wrong here
can touch the lights. Between menus it only waits: no polling, and no connection to the show. The menu asks the show
for its state when it opens. One icon per port: a second start hands its show over to the first icon and ends.
The icon goes away when the show has been gone for GRACE_S, so it stays through a restart.

  pythonw launcher\\tray.py --port 4100 --pid 1234    the icon for the show with that process id
"""
import ctypes
import json
import os
import subprocess
import sys
import threading
import time
import webbrowser
import zlib
from ctypes import wintypes

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from live_socket import WebSocket, window_title  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
HOST = '127.0.0.1'
GRACE_S = 10
ANSWER_S = 2
START_S = 15
VOLUMES = (100, 75, 50, 25, 0)


# What the menu says. Plain data, no Windows calls (tested in modules/server/tests/tray.test.js).

def item(label, action=None, tick=False, enabled=True, items=None):
    return {'label': label, 'action': action, 'tick': tick, 'enabled': enabled, 'items': items}


LINE = {'line': True}


def shorten(text, most=48):
    return text if len(text) <= most else text[:most - 3].rstrip() + '...'


def song_line(state):
    song = state.get('song') or {}
    if not song.get('title'):
        return 'Nothing playing'
    return shorten(' - '.join(part for part in (song['title'], song.get('artist')) if part))


def send(**message):
    return ('send', message)


def menu(hello, state, busy=None):
    """The menu for what the show last said; state is None when it does not answer."""
    end = [LINE, item('Open Foresight', ('foresight',)),
           item('Restart show...', ('restart',), enabled=not busy), item('Stop show...', ('stop',), enabled=not busy)]
    if state is None:
        return [item(busy or 'The show is not answering', enabled=False), *end]
    lights = bool((state.get('wled') or {}).get('output'))
    chosen = (state.get('system') or {}).get('choice')
    systems = [{'id': 'auto', 'name': 'Auto'}, *hello.get('systems', [])]
    styles = [item(s['name'], send(type='system', id=s['id']), tick=s['id'] == chosen) for s in systems]
    volume = state.get('volume') or {}
    level = volume.get('level')
    volumes = [item(f'{v}%' if v else 'Mute', send(type='volume', level=v), tick=v == level) for v in VOLUMES]
    delay = state.get('delay') or {}
    delayed = bool(delay.get('on'))
    rows = [item(busy or song_line(state), enabled=False), LINE, item('Open quick controls', ('panel',)),
            item('Open page', ('page',)),
            item('Lights on', send(type='output', on=not lights), tick=lights), item('Style', items=styles)]
    if volume.get('ready'):
        rows.append(item('Volume', items=volumes))
    rows.append(item('Delayed mode', send(type='delay', on=not delayed, seconds=delay.get('seconds', 1.5)), tick=delayed,
                     enabled=delayed or bool(delay.get('ready'))))
    return rows + end


def outcome(flag, answers, said):
    """What to tell the owner after a command, or '' when it did what was asked. Goes by whether the show answers."""
    if flag == '--restart' and not answers:
        return f'The show did not start again. Open Foresight and press Start show.\n\n{said}'.strip()[:700]
    if flag == '--stop' and answers:
        return f'The show is still running.\n\n{said}'.strip()[:700]
    return ''


def came_back(flag, answers, ended, pause=0.5):
    """Waits for a restart: True as soon as the show went away and answers again. The command itself goes on watching
    the new show for a while, and the icon must not stay busy that long. False when the command ends first."""
    gone = False
    while not ended():
        up = answers()
        if flag == '--restart' and gone and up:
            return True
        gone = gone or not up
        time.sleep(pause)
    return False


# Talking to the show: a short visit each time.

def visit(port, messages=()):
    """Sends the messages and returns (hello, state), or (None, None) when the show does not answer."""
    ws = None
    try:
        ws = WebSocket(HOST, port, '/live?as=tray', timeout=ANSWER_S)
        ws.sock.settimeout(ANSWER_S)
        for message in messages:
            ws.send_text(json.dumps(message))
        hello = None
        until = time.monotonic() + ANSWER_S
        while time.monotonic() < until:
            text = ws.receive()
            if text is None:
                break
            said = json.loads(text)
            if said.get('type') == 'hello':
                hello = said
            elif said.get('type') == 'state' and hello:
                return hello, said
    except (OSError, ValueError):
        pass
    finally:
        if ws:
            ws.close()
    return None, None


def code_stamp(folder=HERE):
    """A number for the icon's own code, never 0 or 1 (what icons before this answered)."""
    stamp = 0
    for name in ('tray.py', 'live_socket.py'):
        with open(os.path.join(folder, name), 'rb') as file:
            stamp = zlib.crc32(file.read(), stamp)
    return stamp | 2


CODE = code_stamp()  # as it was when this program started


# Windows.

user32 = ctypes.WinDLL('user32', use_last_error=True)
shell32 = ctypes.WinDLL('shell32', use_last_error=True)
kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
LRESULT = ctypes.c_ssize_t
WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

WM_NULL, WM_CLOSE, WM_CANCELMODE, WM_LBUTTONUP, WM_RBUTTONUP = 0x00, 0x10, 0x1F, 0x202, 0x205
WM_ICON, WM_SHOW_IS, WM_PANEL = 0x8001, 0x8002, 0x8003  # ours: something happened on the icon; watch this process; the panel closed or wants something
PANEL_ASKS = ('closed', 'page', 'foresight', 'restart', 'stop')  # what the panel can say with WM_PANEL, by number
NIM_ADD, NIM_DELETE, NIF_ALL = 0, 2, 0x1 | 0x2 | 0x4
MF_GRAYED, MF_CHECKED, MF_POPUP, MF_SEPARATOR = 0x1, 0x8, 0x10, 0x800
MB_ASK, MB_WARN = 0x4 | 0x30 | 0x50000, 0x30 | 0x50000  # yes/no and OK, in front of other windows
SYNCHRONIZE, INFINITE, QS_ALLINPUT = 0x100000, 0xFFFFFFFF, 0x04FF
NO_WINDOW, DETACHED = 0x08000000, 0x8 | 0x200


class WNDCLASS(ctypes.Structure):
    _fields_ = [('style', wintypes.UINT), ('lpfnWndProc', WNDPROC), ('cbClsExtra', ctypes.c_int), ('cbWndExtra', ctypes.c_int),
                ('hInstance', wintypes.HINSTANCE), ('hIcon', wintypes.HANDLE), ('hCursor', wintypes.HANDLE), ('hbrBackground', wintypes.HANDLE),
                ('lpszMenuName', wintypes.LPCWSTR), ('lpszClassName', wintypes.LPCWSTR)]


class NOTIFYICONDATA(ctypes.Structure):
    _fields_ = [('cbSize', wintypes.DWORD), ('hWnd', wintypes.HWND), ('uID', wintypes.UINT), ('uFlags', wintypes.UINT),
                ('uCallbackMessage', wintypes.UINT), ('hIcon', wintypes.HANDLE), ('szTip', wintypes.WCHAR * 128),
                ('dwState', wintypes.DWORD), ('dwStateMask', wintypes.DWORD), ('szInfo', wintypes.WCHAR * 256), ('uVersion', wintypes.UINT),
                ('szInfoTitle', wintypes.WCHAR * 64), ('dwInfoFlags', wintypes.DWORD), ('guidItem', ctypes.c_byte * 16), ('hBalloonIcon', wintypes.HANDLE)]


def declare(library, name, result, *arguments):
    function = getattr(library, name)
    function.restype, function.argtypes = result, arguments


H, U, I, S = wintypes.HANDLE, wintypes.UINT, ctypes.c_int, wintypes.LPCWSTR
declare(user32, 'DefWindowProcW', LRESULT, H, U, wintypes.WPARAM, wintypes.LPARAM)
declare(user32, 'RegisterClassW', wintypes.ATOM, ctypes.POINTER(WNDCLASS))
declare(user32, 'CreateWindowExW', H, wintypes.DWORD, S, S, wintypes.DWORD, I, I, I, I, H, H, H, ctypes.c_void_p)
declare(user32, 'DestroyWindow', wintypes.BOOL, H)
declare(user32, 'FindWindowW', H, S, S)
declare(user32, 'PostMessageW', wintypes.BOOL, H, U, wintypes.WPARAM, wintypes.LPARAM)
declare(user32, 'SendMessageTimeoutW', LRESULT, H, U, wintypes.WPARAM, wintypes.LPARAM, U, U, ctypes.POINTER(ctypes.c_size_t))
declare(user32, 'PeekMessageW', wintypes.BOOL, ctypes.POINTER(wintypes.MSG), H, U, U, U)
declare(user32, 'DispatchMessageW', LRESULT, ctypes.POINTER(wintypes.MSG))
declare(user32, 'MsgWaitForMultipleObjects', wintypes.DWORD, wintypes.DWORD, ctypes.POINTER(H), wintypes.BOOL, wintypes.DWORD, wintypes.DWORD)
declare(user32, 'LoadImageW', H, H, S, U, I, I, U)
declare(user32, 'CreatePopupMenu', H)
declare(user32, 'AppendMenuW', wintypes.BOOL, H, U, ctypes.c_size_t, S)
declare(user32, 'DestroyMenu', wintypes.BOOL, H)
declare(user32, 'TrackPopupMenu', I, H, U, I, I, I, H, ctypes.c_void_p)
declare(user32, 'SetForegroundWindow', wintypes.BOOL, H)
declare(user32, 'ShowWindow', wintypes.BOOL, H, I)
declare(user32, 'MessageBoxW', I, H, S, S, U)
declare(shell32, 'Shell_NotifyIconW', wintypes.BOOL, wintypes.DWORD, ctypes.POINTER(NOTIFYICONDATA))
declare(kernel32, 'OpenProcess', H, wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
declare(kernel32, 'CloseHandle', wintypes.BOOL, H)
declare(kernel32, 'CreateMutexW', H, ctypes.c_void_p, wintypes.BOOL, S)
declare(kernel32, 'GetModuleHandleW', H, S)


def window_class(port):
    return f'ForesightTray-{port}'


def hand_over(port, pid):
    """Gives this show to the icon that is already there. True when it took it and runs the same code. An icon with other
    code (from before an update) is asked to leave, so the caller can take its place."""
    window = user32.FindWindowW(window_class(port), None)
    took = ctypes.c_size_t(0)
    if not window or not user32.SendMessageTimeoutW(window, WM_SHOW_IS, pid, 0, 0, 5000, ctypes.byref(took)) or not took.value:
        return False
    if took.value == CODE:
        return True
    user32.PostMessageW(window, WM_CANCELMODE, 0, 0)  # an open menu would keep it
    user32.PostMessageW(window, WM_CLOSE, 0, 0)
    return False


class Tray:
    def __init__(self, port, pid):
        self.port = port
        self.show = None       # a handle to the show's process, or None while there is none
        self.gone_at = time.monotonic()
        self.busy = None       # what is being done to the show right now, in words
        self.running = True
        self.panel = None      # the panel's process
        self.panel_closed = 0  # when it last said it closed
        self.watch(pid)
        self.taskbar_created = user32.RegisterWindowMessageW('TaskbarCreated')
        self.on_message = WNDPROC(self.handle)  # kept, or Python frees it
        module = kernel32.GetModuleHandleW(None)
        kind = WNDCLASS(lpfnWndProc=self.on_message, hInstance=module, lpszClassName=window_class(port))
        user32.RegisterClassW(ctypes.byref(kind))
        # A hidden top-level window: a message-only one would not hear that Explorer restarted.
        self.window = user32.CreateWindowExW(0, window_class(port), 'Foresight tray', 0, 0, 0, 0, 0, None, None, module, None)
        icon = user32.LoadImageW(None, os.path.join(HERE, 'light-show.ico'), 1, user32.GetSystemMetrics(49), user32.GetSystemMetrics(50), 0x10)
        tip = 'Foresight light show' + ('' if port == 4100 else f' (port {port})')
        self.icon = NOTIFYICONDATA(cbSize=ctypes.sizeof(NOTIFYICONDATA), hWnd=self.window, uID=1, uFlags=NIF_ALL, uCallbackMessage=WM_ICON, hIcon=icon, szTip=tip)
        self.add_icon()

    def add_icon(self):
        return shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(self.icon))

    def watch(self, pid):
        handle = kernel32.OpenProcess(SYNCHRONIZE, False, pid)
        if not handle:
            return
        if self.show:
            kernel32.CloseHandle(self.show)
        self.show = handle

    def handle(self, window, message, wparam, lparam):
        try:
            if message == WM_ICON and lparam == WM_LBUTTONUP:
                self.open_panel()
            elif message == WM_ICON and lparam == WM_RBUTTONUP:
                self.open_menu()
            elif message == WM_SHOW_IS:
                self.watch(wparam)
                return CODE  # taken; hand_over compares it with its own
            elif message == WM_PANEL and wparam < len(PANEL_ASKS):
                self.panel_closed = time.monotonic()
                if wparam:
                    self.do((PANEL_ASKS[wparam],))
            elif message == self.taskbar_created:
                self.add_icon()
            elif message == WM_CLOSE:
                self.running = False
                return 0
        except Exception as problem:  # never let a menu mistake end the icon
            note(f'tray: {problem!r}')
        return user32.DefWindowProcW(window, message, wparam, lparam)

    def run(self):
        """Sleeps until a message comes, the show ends, or it has been gone too long."""
        message = wintypes.MSG()
        while self.running:
            wait = INFINITE
            if not self.show:
                left = GRACE_S - (time.monotonic() - self.gone_at)
                if left <= 0 and not self.busy:
                    break
                wait = max(500, int(left * 1000))
            handles = (H * 1)(self.show)
            woke = user32.MsgWaitForMultipleObjects(1 if self.show else 0, handles, False, wait, QS_ALLINPUT)
            if self.show and woke == 0:
                kernel32.CloseHandle(self.show)
                self.show, self.gone_at = None, time.monotonic()
            while user32.PeekMessageW(ctypes.byref(message), None, 0, 0, 1):
                user32.DispatchMessageW(ctypes.byref(message))
        shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(self.icon))
        user32.DestroyWindow(self.window)

    # The menu

    def build(self, rows, actions):
        handle = user32.CreatePopupMenu()
        for row in rows:
            if row.get('line'):
                user32.AppendMenuW(handle, MF_SEPARATOR, 0, None)
                continue
            flags = (MF_CHECKED if row['tick'] else 0) | (0 if row['enabled'] else MF_GRAYED)
            label = row['label'].replace('&', '&&')
            if row['items'] is not None:
                user32.AppendMenuW(handle, flags | MF_POPUP, self.build(row['items'], actions), label)
            else:
                actions.append(row['action'])
                user32.AppendMenuW(handle, flags, len(actions), label)
        return handle

    def open_menu(self):
        hello, state = visit(self.port)
        actions = []
        handle = self.build(menu(hello, state, self.busy), actions)
        point = wintypes.POINT()
        user32.GetCursorPos(ctypes.byref(point))
        user32.SetForegroundWindow(self.window)  # or the menu would not close on a click elsewhere
        chosen = user32.TrackPopupMenu(handle, 0x100 | 0x2, point.x, point.y, 0, self.window, None)
        user32.PostMessageW(self.window, WM_NULL, 0, 0)
        user32.DestroyMenu(handle)
        if chosen:
            self.do(actions[chosen - 1])

    def do(self, action):
        kind = action[0]
        if self.busy and kind in ('stop', 'restart'):
            return
        if kind == 'send':
            visit(self.port, [action[1]])
        elif kind == 'panel':
            self.open_panel()
        elif kind == 'page':
            self.open_page()
        elif kind == 'foresight':
            self.open_foresight()
        elif kind == 'stop' and self.ask('Stop the show? The lights stop and AirPlay from the phone disconnects.'):
            self.command('--stop', 'Stopping the show...')
        elif kind == 'restart' and self.ask('Restart the show? The lights and AirPlay drop for about 15 seconds.'):
            self.command('--restart', 'Restarting the show...')

    def open_panel(self):
        """Opens the panel. A click on the icon while it is open closes it (it loses the focus), so that click does
        not open it again. If the panel cannot open, the page does."""
        if (self.panel and self.panel.poll() is None) or time.monotonic() - self.panel_closed < 0.4:
            return
        self.panel = subprocess.Popen([sys.executable, os.path.join(HERE, 'panel.py'), '--port', str(self.port)], creationflags=DETACHED)
        user32.AllowSetForegroundWindow(self.panel.pid)

        def watch(panel=self.panel):
            if panel.wait():
                note(f'tray: the panel ended with code {panel.returncode}')
                self.open_page()
        threading.Thread(target=watch, daemon=True).start()

    def open_page(self):
        webbrowser.open(f'http://{HOST}:{self.port}/')

    def open_foresight(self):
        window = user32.FindWindowW('TkTopLevel', window_title(self.port))
        if window:
            user32.ShowWindow(window, 9)
            user32.SetForegroundWindow(window)
        else:
            subprocess.Popen([sys.executable, os.path.join(HERE, 'controller.py'), '--port', str(self.port), '--no-autostart'], creationflags=DETACHED)

    def ask(self, question):
        return user32.MessageBoxW(self.window, question, 'Foresight', MB_ASK) == 6

    def answers(self, wanted):
        """Whether the show answers. A show that was just started gets a while to do so."""
        until = time.monotonic() + (START_S if wanted else 0)
        while visit(self.port)[1] is None:
            if time.monotonic() >= until:
                return False
            time.sleep(0.5)
        return True

    def command(self, flag, words):
        """Runs a show command (controller.py) beside the icon, and says so if it went wrong."""
        self.busy = words

        def work():
            try:
                process = subprocess.Popen([sys.executable, os.path.join(HERE, 'controller.py'), flag, '--port', str(self.port)],
                                           stdout=subprocess.PIPE, encoding='utf-8', errors='replace', env=dict(os.environ, PYTHONIOENCODING='utf-8'),
                                           creationflags=NO_WINDOW)
                if came_back(flag, lambda: visit(self.port)[1] is not None, lambda: process.poll() is not None):
                    self.busy = None
                    return
                said = process.communicate(timeout=120)[0].strip() if process.returncode else ''
            except (OSError, subprocess.SubprocessError) as error:
                said = str(error)
            problem = outcome(flag, self.answers(wanted=flag == '--restart'), said)
            if problem:
                note(f'tray {flag}: {problem}')
                user32.MessageBoxW(None, problem, 'Foresight', MB_WARN)
            self.busy = None  # last: the icon stays at least until the message is read
        threading.Thread(target=work, daemon=True).start()


def note(text):
    """pythonw has no console: problems go to the log Foresight uses."""
    try:
        with open(os.path.join(os.environ.get('TEMP', '.'), 'light-show-controller.log'), 'a', encoding='utf-8') as log:
            log.write(f"{time.strftime('%H:%M:%S')} {text}\n")
    except OSError:
        pass


def leave_family(argv):
    """Starts the icon again without a living parent. Stopping the show ends everything below it, and the icon has to
    outlive a restart. The venv's python is only a starter for the real one, so that one is used directly."""
    real = getattr(sys, '_base_executable', None) or sys.executable
    subprocess.Popen([real, os.path.abspath(__file__), *argv, '--alone'], creationflags=DETACHED, close_fds=True, cwd=HERE)


def main(argv):
    port = int(argv[argv.index('--port') + 1])
    pid = int(argv[argv.index('--pid') + 1])
    if '--alone' not in argv:
        return leave_family(argv)
    for _ in range(300):  # half a minute: an icon that is asked to leave may have a question open
        mutex = kernel32.CreateMutexW(None, False, f'Local\\{window_class(port)}')
        if ctypes.get_last_error() != 183:
            break
        kernel32.CloseHandle(mutex)  # there is an icon already: opening, staying, or just leaving (then this one takes over)
        if hand_over(port, pid):
            return None
        time.sleep(0.1)
    else:
        return note('tray: the icon that is there does not answer')
    user32.SetProcessDPIAware()  # a sharp menu on a scaled screen
    try:
        Tray(port, pid).run()
    except Exception as problem:
        note(f'tray ended: {problem!r}')
        raise
    finally:
        kernel32.CloseHandle(mutex)


if __name__ == '__main__':
    main(sys.argv[1:])
