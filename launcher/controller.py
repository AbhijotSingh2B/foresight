"""Foresight: one small window to start, stop and watch the whole show.

It starts the show for you when it is not running, has Start / Stop / Restart / Open page for the show itself, and
below that the connected services (AirPlay, audio helper, ESP32 stream, phone remote, genre lookup), each with its own
Start / Stop / Restart.

Plain tkinter and the standard library only (no packages): run it with the same Python the audio helper uses.
It talks to the show server on this PC over its /live web socket, so it only shows and controls what the server
already exposes (messages `setup` for the list, `service` for the buttons). It stays open while the show restarts.

  pythonw launcher\\controller.py [--port 4100] [--no-autostart]   the window
  python  launcher\\controller.py --once [--port N]  print the services as JSON and exit (used by the tests)
"""
import base64
import json
import os
import queue
import tempfile
import traceback
import socket
import struct
import subprocess
import sys
import threading
import time
import webbrowser

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import logo  # noqa: E402


class WebSocket:
    """The least web socket client needed: text frames in and out, binary frames skipped, pings answered."""

    def __init__(self, host, port, path='/live', timeout=5):
        self.sock = socket.create_connection((host, port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        # No Origin header: the server accepts that from this PC only (loopback), and rejects it from anywhere else.
        request = f'GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n'
        self.sock.sendall(request.encode())
        head = b''
        while b'\r\n\r\n' not in head:
            chunk = self.sock.recv(1024)
            if not chunk:
                raise ConnectionError('closed during handshake')
            head += chunk
        header, _, self.buffer = head.partition(b'\r\n\r\n')
        if b' 101 ' not in header.split(b'\r\n')[0] + b' ':
            raise ConnectionError(header.split(b'\r\n')[0].decode(errors='replace'))
        self.sock.settimeout(None)

    def _read(self, n):
        while len(self.buffer) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError('closed')
            self.buffer += chunk
        data, self.buffer = self.buffer[:n], self.buffer[n:]
        return data

    def send_text(self, text):
        self._send(0x1, text.encode())

    def _send(self, opcode, payload):
        mask = os.urandom(4)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        n = len(payload)
        head = bytes([0x80 | opcode])
        head += bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + struct.pack('>H', n)
        self.sock.sendall(head + mask + masked)

    def receive(self):
        """The next text message, or None after a close. Binary frames (the strip pictures) are read and dropped."""
        text = b''
        while True:
            b1, b2 = self._read(2)
            opcode, n = b1 & 0x0F, b2 & 0x7F
            if n == 126:
                n = struct.unpack('>H', self._read(2))[0]
            elif n == 127:
                n = struct.unpack('>Q', self._read(8))[0]
            payload = self._read(n)
            if opcode == 0x8:
                return None
            if opcode == 0x9:
                self._send(0xA, payload)
            elif opcode in (0x1, 0x0):
                text += payload
                if b1 & 0x80:
                    return text.decode()

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


def read_services(host, port, wait=6):
    """Connects, waits for the first checklist and returns its services list (for --once)."""
    ws = WebSocket(host, port)
    ws.sock.settimeout(wait)
    try:
        while True:
            text = ws.receive()
            if text is None:
                return []
            message = json.loads(text)
            setup = message.get('setup') if message.get('type') in ('hello', 'setup') else None
            if setup is not None:
                return setup.get('services', [])
    finally:
        ws.close()


STATE_WORDS = {'running': 'Running', 'stopped': 'Stopped', 'problem': 'Problem', 'missing': 'Not installed'}
STATE_COLOURS = {'running': '#1c7c47', 'stopped': '#3a3f48', 'problem': '#b8362a', 'missing': '#3a3f48'}
VERBS = [('start', 'Start'), ('stop', 'Stop'), ('restart', 'Restart')]


LOG = os.path.join(tempfile.gettempdir(), 'light-show-controller.log')


def log(text):
    """pythonw has no console, so anything that goes wrong is written here instead of vanishing."""
    try:
        with open(LOG, 'a', encoding='utf-8') as f:
            f.write(f"{time.strftime('%H:%M:%S')} {text}\n")
    except OSError:
        pass


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0)


def start_show(port):
    """Starts the show with no console window of its own (its output goes to %TEMP%\\light-show.log) and detached,
    so closing this window leaves it running. Light show.bat is the way to see its console."""
    env = dict(os.environ, LIGHT_SHOW_PORT=str(port))
    flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0) | getattr(subprocess, 'DETACHED_PROCESS', 0) | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0)
    out = open(os.path.join(tempfile.gettempdir(), 'light-show.log'), 'ab')
    subprocess.Popen(['node', 'main.js', '--no-open', '--port', str(port)], cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=out, creationflags=flags)


def stop_show(port):
    """Stops only the show on this port and the programs it started (launcher/stop.ps1 checks it is the show)."""
    script = os.path.join(ROOT, 'launcher', 'stop.ps1')
    subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Port', str(port)], creationflags=NO_WINDOW, timeout=30)


class ScanSchedule:
    """When Foresight next looks for running shows. A look starts PowerShell and costs seconds of CPU, so it waits a
    long time while connected to the show, and looks at once when the show comes or goes or the owner does something."""
    CONNECTED_S = 60
    WAITING_S = 15

    def __init__(self):
        self.connected = None
        self._wake = threading.Event()

    def link(self, connected):
        if connected != self.connected:
            self.connected = connected
            self.ask()

    def ask(self):
        self._wake.set()

    def wait(self):
        self._wake.wait(self.CONNECTED_S if self.connected else self.WAITING_S)
        self._wake.clear()


def draw_logo(label):
    """The Foresight mark (launcher/logo.py), drawn pixel by pixel into a tkinter image shown by `label`."""
    import tkinter as tk
    size = 56
    image = tk.PhotoImage(width=size, height=size)
    image.put(logo.photo_rows(size))
    label.configure(image=image)
    label.image = image  # keep a reference or tkinter drops the picture


def find_shows():
    """Every light show server on this PC (see launcher/shows.ps1), read with launcher/find-shows.ps1. [] on any problem."""
    script = os.path.join(ROOT, 'launcher', 'find-shows.ps1')
    try:
        out = subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], capture_output=True, text=True, creationflags=NO_WINDOW, timeout=20).stdout
        data = json.loads(out or '[]')
    except Exception:
        return []
    return data if isinstance(data, list) else [data]


def describe_show(show):
    """Short words for one detected show: where it listens, since when, and how it was started."""
    ports = show.get('ports') or []
    where = 'port ' + ', '.join(str(p) for p in sorted(ports)) if ports else 'starting (no port yet)'
    parent = (show.get('parent') or '').lower()
    cmd = (show.get('cmd') or '').lower()
    how = 'watch mode (npm start)' if '--watch' in parent or '--watch' in cmd else 'Light show.bat' if 'light show.bat' in parent else 'a terminal or npm' if 'npm' in parent else 'Foresight or another launcher'
    since = (show.get('started') or '')[11:16]
    return f"{where}, since {since}, started by {how}"


def stop_by_pid(pid):
    script = os.path.join(ROOT, 'launcher', 'stop.ps1')
    subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-ProcessId', str(int(pid))], creationflags=NO_WINDOW, timeout=30)


BG, PANEL, TEXT, MUTED, EDGE = '#0a0b0d', '#15171b', '#f2f4f7', '#b7bdc8', '#3a3f48'


def apply_dark(root, ttk):
    """Dark colours like the page: black background, soft text, flat buttons; dark title bar on Windows 10/11."""
    root.configure(bg=BG)
    style = ttk.Style(root)
    style.theme_use('clam')
    style.configure('.', background=BG, foreground=TEXT, fieldbackground=PANEL, bordercolor=EDGE, lightcolor=BG, darkcolor=BG, font=('Segoe UI', 10))
    style.configure('TFrame', background=BG)
    style.configure('TLabel', background=BG, foreground=TEXT)
    style.configure('Muted.TLabel', background=BG, foreground=MUTED)
    style.configure('TSeparator', background=EDGE)
    style.configure('Vertical.TScrollbar', background=PANEL, troughcolor=BG, bordercolor=BG, arrowcolor=MUTED, lightcolor=PANEL, darkcolor=PANEL)
    style.map('Vertical.TScrollbar', background=[('active', '#2f3440')])
    style.configure('Horizontal.TProgressbar', troughcolor=PANEL, background='#9ccbff', bordercolor=EDGE, lightcolor='#9ccbff', darkcolor='#9ccbff', thickness=6)
    style.configure('TButton', background=PANEL, foreground=TEXT, bordercolor=EDGE, focuscolor=EDGE, padding=(12, 5), relief='flat')
    style.map('TButton', background=[('disabled', BG), ('pressed', '#4a5262'), ('active', '#2f3440')], foreground=[('disabled', '#5b616c')], bordercolor=[('disabled', '#23262c')])
    dark_title_bar(root)
    # Windows only paints the title bar once the window exists, so say it again when the window is first shown.
    root.bind('<Map>', lambda e: dark_title_bar(root) if e.widget is root else None)


def taskbar_icon(root, path):
    """Hand Windows our icon for the window and its class, so the taskbar button never falls back to Tk's feather."""
    try:
        import ctypes
        user32 = ctypes.windll.user32
        user32.LoadImageW.restype = ctypes.c_void_p
        user32.SendMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_void_p]
        user32.SetClassLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
        hwnd = user32.GetParent(root.winfo_id()) or root.winfo_id()
        big = user32.LoadImageW(None, path, 1, 32, 32, 0x10)  # IMAGE_ICON, LR_LOADFROMFILE
        small = user32.LoadImageW(None, path, 1, 16, 16, 0x10)
        for kind, icon in ((1, big), (0, small)):  # ICON_BIG, ICON_SMALL
            if icon:
                user32.SendMessageW(hwnd, 0x80, kind, icon)  # WM_SETICON
        if big:
            user32.SetClassLongPtrW(hwnd, -14, big)  # GCLP_HICON
        if small:
            user32.SetClassLongPtrW(hwnd, -34, small)  # GCLP_HICONSM
    except Exception as err:
        log(f'taskbar icon not set: {err}')


def dark_title_bar(root):
    """A black title bar (with the close, minimise and maximise buttons) instead of white: Windows 10 20H1 and 11."""
    try:
        import ctypes
        root.update_idletasks()
        hwnd = ctypes.windll.user32.GetParent(root.winfo_id()) or root.winfo_id()
        dwm = ctypes.windll.dwmapi

        def put(attribute, value):
            number = ctypes.c_int(value)
            return dwm.DwmSetWindowAttribute(hwnd, attribute, ctypes.byref(number), ctypes.sizeof(number))

        put(20, 1)  # DWMWA_USE_IMMERSIVE_DARK_MODE (19 on older builds)
        put(19, 1)
        colour = lambda hex_: int(hex_[5:7] + hex_[3:5] + hex_[1:3], 16)  # COLORREF is blue, green, red
        put(35, colour(BG))  # DWMWA_CAPTION_COLOR, Windows 11
        put(36, colour(TEXT))  # DWMWA_TEXT_COLOR
        put(34, colour(EDGE))  # DWMWA_BORDER_COLOR
    except Exception:
        pass


def run_window(host, port, autostart=True):
    import tkinter as tk
    from tkinter import messagebox, ttk

    # Windows groups a window under its program's icon, which for pythonw is the Python logo. Giving the process its own
    # identity makes the taskbar show Foresight's icon instead.
    try:
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID('Foresight.LightShow.Controller.2')
    except Exception as err:
        log(f'taskbar identity not set: {err}')
    root = tk.Tk()
    root.title('Foresight')
    root.geometry('580x520')
    root.minsize(460, 300)
    apply_dark(root, ttk)
    try:
        icon_path = os.path.join(ROOT, 'launcher', 'light-show.ico')
        root.iconbitmap(icon_path)  # on the window itself: default= leaves the Tk feather in the taskbar
        root.bind('<Map>', lambda e: taskbar_icon(root, icon_path) if e.widget is root else None, add='+')
    except tk.TclError:
        pass  # no icon file or not Windows: the default feather is fine
    header = ttk.Frame(root, padding=(12, 10, 12, 0))
    header.pack(fill='x')
    mark = tk.Label(header, bd=0, bg=BG)
    mark.pack(side='left', padx=(0, 10))
    draw_logo(mark)
    heading = ttk.Frame(header)
    heading.pack(side='left', fill='x', expand=True)
    ttk.Label(heading, text='Foresight', font=('Segoe UI', 14, 'bold')).pack(anchor='w')
    top = ttk.Label(heading, text='Looking for the show...')
    top.pack(anchor='w')
    playing = ttk.Label(heading, text='', style='Muted.TLabel')
    playing.pack(anchor='w')
    bar = ttk.Frame(root, padding=(12, 0))
    bar.pack(fill='x')
    show_buttons = {}
    scans = ScanSchedule()

    def background(work):
        def run():
            try:
                work()
            except Exception:
                pass
            scans.ask()
        threading.Thread(target=run, daemon=True).start()

    def restart_show():
        stop_show(port)
        time.sleep(2)
        start_show(port)

    labels = {}
    doing = {'start': 'Starting the show...', 'stop': 'Stopping the show...', 'restart': 'Restarting the show...', 'open': 'Opening the page...'}

    def settle():
        """Puts every show button back to its name once the show has answered (or after a while)."""
        for key, b in show_buttons.items():
            b.config(text=labels[key])
        state['pending'] = None
        loading_off()

    def loading_on():
        if not loading.winfo_ismapped():
            loading.pack(fill='x', padx=12, pady=(8, 0), after=bar)
            loading.start(14)

    def loading_off():
        if loading.winfo_ismapped():
            loading.stop()
            loading.pack_forget()

    def pressed(key, work, question=None, stops=False):
        # Stopping or restarting cuts the lights and the phone's AirPlay, so ask first.
        def go():
            if question and not messagebox.askyesno('Foresight', question, icon='warning'):
                return
            if stops:
                state['stopped_by_user'] = True
            # Visible at once: the button says what it is doing, every show button is locked, and the status line says so.
            show_buttons[key].config(text='Working...')
            for b in show_buttons.values():
                b.state(['disabled'])
            top.config(text=doing[key])
            if key != 'open':
                loading_on()
            state['pending'] = key
            background(work)
            root.after(20000 if key != 'open' else 1500, lambda: state['pending'] == key and (settle(), refresh_buttons()))
        return go

    for key, label, work, question, stops in [
        ('start', 'Start show', lambda: start_show(port), None, False),
        ('stop', 'Stop show', lambda: stop_show(port), 'Stop the show? The lights stop and AirPlay from the phone disconnects.', True),
        ('restart', 'Restart show', restart_show, 'Restart the show? The lights and AirPlay drop for about 15 seconds.', False),
        ('open', 'Open page', lambda: webbrowser.open(f'http://127.0.0.1:{port}/'), None, False),
    ]:
        labels[key] = label
        b = ttk.Button(bar, text=label, command=pressed(key, work, question, stops))
        b.pack(side='left', padx=(0, 6))
        show_buttons[key] = b
    loading = ttk.Progressbar(root, mode='indeterminate', length=200)
    # Everything under the buttons scrolls (mouse wheel, the bar on the right, or the arrow and page keys), so a long
    # list of shows and services never runs off the bottom of the window.
    scroll_area = ttk.Frame(root)
    scroll_area.pack(fill='both', expand=True)
    canvas = tk.Canvas(scroll_area, bg=BG, highlightthickness=0, bd=0)
    scrollbar = ttk.Scrollbar(scroll_area, orient='vertical', command=canvas.yview)
    canvas.configure(yscrollcommand=scrollbar.set)
    scrollbar.pack(side='right', fill='y')
    canvas.pack(side='left', fill='both', expand=True)
    inner = ttk.Frame(canvas)
    window_id = canvas.create_window((0, 0), window=inner, anchor='nw')
    canvas.bind('<Configure>', lambda e: canvas.itemconfigure(window_id, width=e.width))
    inner.bind('<Configure>', lambda e: canvas.configure(scrollregion=canvas.bbox('all')))
    root.bind_all('<MouseWheel>', lambda e: canvas.yview_scroll(int(-e.delta / 120) or (-1 if e.delta > 0 else 1), 'units'))
    for key, step in (('<Up>', (-1, 'units')), ('<Down>', (1, 'units')), ('<Prior>', (-1, 'pages')), ('<Next>', (1, 'pages'))):
        root.bind(key, lambda e, st=step: canvas.yview_scroll(*st))
    shows_box = ttk.Frame(inner, padding=(12, 0))
    shows_box.pack(fill='x')
    ttk.Separator(inner).pack(fill='x', padx=12, pady=8)
    body = ttk.Frame(inner, padding=(12, 0, 12, 12))
    body.pack(fill='both', expand=True)
    rows = {}
    inbox = queue.Queue()
    state = {'ws': None, 'services': None, 'alive': True, 'started': False, 'since': time.time(), 'stopped_by_user': False, 'pending': None, 'shows': [], 'scanned': False}

    def send(service_id, action):
        ws = state['ws']
        if ws:
            try:
                ws.send_text(json.dumps({'type': 'service', 'id': service_id, 'action': action}))
            except OSError:
                pass

    def paint_shows():
        shows = state['shows']
        for child in shows_box.winfo_children():
            child.destroy()
        if not shows:
            return
        ttk.Label(shows_box, text='Shows running on this PC', font=('Segoe UI', 10, 'bold')).pack(anchor='w', pady=(6, 2))
        for show in shows:
            ours = port in (show.get('ports') or [])
            row = ttk.Frame(shows_box)
            row.pack(fill='x', pady=2)
            ttk.Label(row, text=('This one (the window controls it): ' if ours else 'Another show: ') + f"process {show['pid']}, " + describe_show(show), style='Muted.TLabel', wraplength=420).pack(side='left', fill='x', expand=True)
            if not ours:
                def stop_it(pid=show['pid']):
                    if messagebox.askyesno('Foresight', f'Stop the other show (process {pid})? Its lights and AirPlay stop.', icon='warning'):
                        background(lambda: stop_by_pid(pid))
                ttk.Button(row, text='Stop it', command=stop_it).pack(side='right')

    def refresh_buttons():
        up = state['services'] is not None
        for key in ('stop', 'restart', 'open'):
            show_buttons[key].state(['!disabled'] if up else ['disabled'])
        show_buttons['start'].state(['disabled'] if up else ['!disabled'])

    def paint():
        services = state['services']
        if services is None:
            for row in rows.values():
                row['frame'].destroy()
            rows.clear()
            return
        state['stopped_by_user'] = False
        settle()
        top.config(text='The show is running.')
        refresh_buttons()
        shape = [s['id'] for s in services]
        if shape != list(rows):
            for row in rows.values():
                row['frame'].destroy()
            rows.clear()
            for s in services:
                frame = ttk.Frame(body, padding=(0, 6))
                frame.pack(fill='x')
                head = ttk.Frame(frame)
                head.pack(fill='x')
                name = ttk.Label(head, text=s['name'], font=('Segoe UI', 10, 'bold'))
                name.pack(side='left')
                badge = tk.Label(head, fg='white', padx=8, pady=1, font=('Segoe UI', 9, 'bold'), bd=0)
                badge.pack(side='left', padx=8)
                detail = ttk.Label(frame, style='Muted.TLabel', wraplength=520)
                detail.pack(fill='x')
                bar = ttk.Frame(frame)
                bar.pack(fill='x', pady=(4, 0))
                buttons = {}
                for verb, label in VERBS:
                    b = ttk.Button(bar, text=label, command=lambda i=s['id'], v=verb: send(i, v))
                    b.pack(side='left', padx=(0, 6))
                    buttons[verb] = b
                ttk.Separator(body).pack(fill='x')
                rows[s['id']] = {'frame': frame, 'badge': badge, 'detail': detail, 'buttons': buttons}
        for s in services:
            row = rows[s['id']]
            row['badge'].config(text=STATE_WORDS.get(s['state'], s['state']), bg=STATE_COLOURS.get(s['state'], '#6b7280'))
            row['detail'].config(text=('Working... ' if s.get('busy') else '') + s.get('detail', ''))
            for verb, b in row['buttons'].items():
                b.state(['!disabled'] if verb in s.get('actions', []) and not s.get('busy') else ['disabled'])
                if verb == 'start' and s['state'] == 'running':
                    b.state(['disabled'])
                if verb == 'stop' and s['state'] in ('stopped', 'missing'):
                    b.state(['disabled'])

    def lost(message):
        state['services'] = None
        top.config(text='The show is stopped. Press Start show.' if state['stopped_by_user'] else message)
        playing.config(text='')
        state['now'] = None
        if state.get('pending') != 'start':
            settle()
            refresh_buttons()
        paint()
        # First look found nothing: start the show for you, once.
        already = [x for x in state['shows'] if port in (x.get('ports') or []) or not x.get('ports')]
        if already and not state['services']:
            top.config(text=f"A show is already running (process {already[0]['pid']}) and is getting ready. Waiting for it.")
            loading_on()
        elif autostart and not state['started'] and state['scanned'] and time.time() - state['since'] > 2.5:
            state['started'] = True
            top.config(text='Starting the show...')
            loading_on()
            background(lambda: start_show(port))

    def listen():
        while state['alive']:
            try:
                ws = WebSocket(host, port)
                state['ws'] = ws
                scans.link(True)
                while state['alive']:
                    text = ws.receive()
                    if text is None:
                        break
                    message = json.loads(text)
                    if message.get('type') == 'state':
                        song = message.get('song') or {}
                        line = f"{song.get('title', 'Unknown title')}{' - ' + song['artist'] if song.get('artist') else ''}" if song else 'Nothing playing'
                        if song and song.get('playing') is False:
                            line += ' (paused)'
                        if line != state.get('now'):
                            state['now'] = line
                            inbox.put(('now', line))
                    if message.get('type') in ('hello', 'setup') and message.get('setup') is not None:
                        state['services'] = message['setup'].get('services', [])
                        inbox.put(('paint', None))
            except Exception as err:  # never let the listener die: the show may restart at any moment
                if not isinstance(err, (OSError, ConnectionError, ValueError)):
                    log('listener: ' + traceback.format_exc())
            state['ws'] = None
            scans.link(False)
            if state['alive']:
                inbox.put(('lost', 'The show is not running (or is restarting). Waiting for it.'))
                time.sleep(2)

    def drain():
        try:
            while True:
                kind, value = inbox.get_nowait()
                if kind == 'paint':
                    paint()
                elif kind == 'shows':
                    paint_shows()
                elif kind == 'now':
                    playing.config(text='Now playing: ' + value)
                else:
                    lost(value)
        except queue.Empty:
            pass
        except Exception:
            log('window: ' + traceback.format_exc())
        if state['alive']:
            root.after(200, drain)

    def scan_shows():
        while state['alive']:
            shows = find_shows()
            state['scanned'] = True
            if json.dumps(shows, sort_keys=True) != json.dumps(state['shows'], sort_keys=True):
                state['shows'] = shows
                inbox.put(('shows', None))
            scans.wait()

    root.bind('<FocusIn>', lambda e: scans.ask() if e.widget is root else None, add='+')
    threading.Thread(target=scan_shows, daemon=True).start()
    root.report_callback_exception = lambda *info: log('tk: ' + ''.join(traceback.format_exception(*info)))
    root.after(200, drain)
    threading.Thread(target=listen, daemon=True).start()

    def close():
        state['alive'] = False
        if state['ws']:
            state['ws'].close()
        root.destroy()

    root.protocol('WM_DELETE_WINDOW', close)
    root.mainloop()


def main(argv):
    port = int(argv[argv.index('--port') + 1]) if '--port' in argv else int(os.environ.get('LIGHT_SHOW_PORT', '4100'))
    if '--once' in argv:
        print(json.dumps(read_services('127.0.0.1', port)))
        return 0
    log(f'Foresight opened (port {port})')
    try:
        run_window('127.0.0.1', port, autostart='--no-autostart' not in argv)
    except BaseException:
        log('Foresight crashed: ' + traceback.format_exc())
        raise
    log('Foresight closed')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
