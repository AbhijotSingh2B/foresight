"""Foresight: one small window to start, stop and watch the whole show.

It starts the show for you when it is not running, has Start / Stop / Restart / Open page for the show itself, and
below that the connected services (AirPlay, audio helper, ESP32 stream, phone remote, genre lookup, sharper covers), each with its own
Start / Stop / Restart.

Plain tkinter and the standard library only (no packages): run it with the same Python the audio helper uses.
It talks to the show server on this PC over its /live web socket, so it only shows and controls what the server
already exposes (messages `setup` for the list, `service` for the buttons). It stays open while the show restarts.

  pythonw launcher\\controller.py [--port 4100] [--no-autostart]   the window
  python  launcher\\controller.py --once [--port N]  print the services as JSON and exit (used by the tests)
  python  launcher\\controller.py --stop | --restart [--port N]   one show command, no window (used by the tray icon)
"""
import json
import os
import queue
import tempfile
import traceback
import socket
import subprocess
import sys
import threading
import time
import webbrowser

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import deps  # noqa: E402
import deps_view  # noqa: E402
import esp32_check  # noqa: E402
import logo  # noqa: E402
import scroll_view  # noqa: E402
import services_view  # noqa: E402
import refresh_view  # noqa: E402
import widgets  # noqa: E402
from live_socket import WebSocket, window_title  # noqa: E402
from theme import ACCENT, BAD, BG, EDGE, MUTED, PANEL, TEXT  # noqa: E402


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


class ShowDidNotStart(Exception):
    """Why the show is not running, in words for the owner."""


def start_show(port, watch_s=20):
    """Starts the show with no console window of its own (its output goes to %TEMP%\\light-show.log) and detached,
    so closing this window leaves it running. Light show.bat is the way to see its console.
    Watches the first seconds and raises ShowDidNotStart, with the show's own error, if it ends in them."""
    needs = deps.Dependencies()
    problem = needs.start_problem()
    if problem:
        raise ShowDidNotStart(problem)
    env = dict(os.environ, LIGHT_SHOW_PORT=str(port))
    flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0) | getattr(subprocess, 'DETACHED_PROCESS', 0) | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0)
    path = os.path.join(tempfile.gettempdir(), 'light-show.log')
    with open(path, 'ab') as out:
        before = out.seek(0, os.SEEK_END)
        show = subprocess.Popen([needs.node(), 'main.js', '--no-open', '--port', str(port)], cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=out, creationflags=flags)
    try:
        code = show.wait(watch_s)
    except subprocess.TimeoutExpired:
        return  # still running: it started
    if code != 0:
        with open(path, 'rb') as f:
            f.seek(before)
            said = f.read().decode('utf-8', 'replace')
        raise ShowDidNotStart(f'The show stopped with an error. {deps.reason(said)}\nMore in {path}')


def stop_show(port):
    """Stops only the show on this port and the programs it started (launcher/stop.ps1 checks it is the show)."""
    script = os.path.join(ROOT, 'launcher', 'stop.ps1')
    subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Port', str(port)], creationflags=NO_WINDOW, timeout=30)


def leave_restart_note(port):
    """Tells the next show it follows a running one, so phone control comes back on (modules/server/restart-note.js)."""
    try:
        with socket.create_connection(('127.0.0.1', port), timeout=1):
            pass
        with open(os.path.join(tempfile.gettempdir(), f'lightshow-restart-{port}'), 'w'):
            pass
    except OSError:
        pass  # no show is running: this is a plain start


def restart_show(port):
    leave_restart_note(port)
    try:
        stop_show(port)
    except subprocess.TimeoutExpired:
        log('Stopping took too long; starting the show anyway')  # or the restart would end with no show
    time.sleep(2)
    start_show(port)


def run_command(work, port):
    """One show command without the window (for the tray icon). Prints what went wrong and returns the exit code."""
    try:
        work(port)
    except Exception as problem:
        log(f'{work.__name__}: {problem}')
        print(problem)
        return 1
    return 0


def should_autostart(autostart, state, blocked, now):
    """Whether to start the show for the owner: once, and only when no show was there since the window opened. A show
    that was there and went away was stopped or is restarting (from here, the page or the tray), so it is left alone."""
    return bool(autostart and not state['started'] and not state['seen'] and state['scanned'] and not blocked and now - state['since'] > 2.5)


class ScanSchedule:
    """When Foresight next looks for running shows. A look starts PowerShell and costs seconds of CPU, so it waits a
    long time while connected to the show, and looks at once when the show comes or goes or the owner does something."""
    CONNECTED_S = 60
    WAITING_S = 15

    def __init__(self):
        self.connected = None
        self.looked = True  # False from look_now() until a look that began after it is done
        self._asked = self._fresh = False
        self._wake = threading.Event()

    def link(self, connected):
        if connected != self.connected:
            self.connected = connected
            self.ask()

    def ask(self):
        self._wake.set()

    def look_now(self):
        self.looked, self._asked = False, True
        self.ask()

    def begin(self):
        self._fresh, self._asked = self._asked, False

    def end(self):
        if self._fresh:
            self.looked = True

    def wait(self):
        self._wake.wait(self.CONNECTED_S if self.connected else self.WAITING_S)
        self._wake.clear()


class Link:
    """What Refresh and the listener share about the connection to the show."""

    def __init__(self):
        self.answered = True
        self._renew = False
        self._wake = threading.Event()

    def renew(self):
        self.answered, self._renew = False, True
        self._wake.set()

    def renewing(self):
        """True once after renew(): the connection ended because Refresh wants a new one."""
        renew, self._renew = self._renew, False
        return renew

    def pause(self, seconds):
        self._wake.wait(seconds)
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
    style.configure('Horizontal.TProgressbar', troughcolor=PANEL, background=ACCENT, bordercolor=EDGE, lightcolor=ACCENT, darkcolor=ACCENT, thickness=6)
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
    root.title(window_title(port))
    root.geometry('630x600')
    root.minsize(560, 320)
    apply_dark(root, ttk)
    widgets.add_styles()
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
    refresh_at = ttk.Frame(header)
    refresh_at.pack(side='right', anchor='n')
    heading = ttk.Frame(header)
    heading.pack(side='left', fill='x', expand=True)
    ttk.Label(heading, text='Foresight', font=('Segoe UI', 14, 'bold')).pack(anchor='w')
    top = ttk.Label(heading, text='Looking for the show...', wraplength=400)
    top.pack(anchor='w')
    playing = ttk.Label(heading, text='', style='Muted.TLabel')
    playing.pack(anchor='w')
    bar = ttk.Frame(root, padding=(12, 12, 12, 2))
    bar.pack(fill='x')
    show_buttons = {}
    scans = ScanSchedule()

    def background(work):
        def run():
            try:
                work()
            except ShowDidNotStart as err:
                log(str(err))
                if not state['stopped_by_user']:
                    inbox.put(('failed', str(err)))
            except Exception:
                log('button: ' + traceback.format_exc())
            scans.ask()
        threading.Thread(target=run, daemon=True).start()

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
            state['stopped_by_user'] = stops
            # Visible at once: the button says what it is doing, every show button is locked, and the status line says so.
            show_buttons[key].config(text='Working...')
            for b in show_buttons.values():
                b.state(['disabled'])
            state['problem'] = None
            top.config(text=doing[key], foreground=TEXT)
            if key != 'open':
                loading_on()
            state['pending'] = key
            background(work)
            root.after(20000 if key != 'open' else 1500, lambda: state['pending'] == key and (settle(), refresh_buttons()))
        return go

    for key, label, work, question, stops in [
        ('start', 'Start show', lambda: start_show(port), None, False),
        ('stop', 'Stop show', lambda: stop_show(port), 'Stop the show? The lights stop and AirPlay from the phone disconnects.', True),
        ('restart', 'Restart show', lambda: restart_show(port), 'Restart the show? The lights and AirPlay drop for about 15 seconds.', False),
        ('open', 'Open page', lambda: webbrowser.open(f'http://127.0.0.1:{port}/'), None, False),
    ]:
        labels[key] = label
        b = ttk.Button(bar, text=label, command=pressed(key, work, question, stops), style='AccentBig.TButton' if key == 'start' else 'TButton')
        b.pack(side='left', padx=(0, 6))
        show_buttons[key] = b
    loading = ttk.Progressbar(root, mode='indeterminate', length=200)
    # Everything under the buttons scrolls (mouse wheel, the bar on the right, or the arrow and page keys), so a long
    # list of shows and services never runs off the bottom of the window.
    inner = scroll_view.ScrollView(root).inner
    needs = deps_view.DependencyView(inner, lambda: state['services'] is not None, log, lambda items: state.update(needs=items))
    shows_card, shows_box = widgets.card(inner)

    def troubleshoot():
        service_rows.note('esp32', 'Checking the ESP32. This takes about 15 seconds...', working=True)

        def work():
            found = 'The check itself went wrong. Details are in the Foresight log.'
            try:
                found = esp32_check.troubleshoot(state['wled'], lambda: send('esp32', 'restart'))
            finally:
                inbox.put(('esp32', found))
        background(work)

    service_rows = services_view.ServicesView(inner, lambda id_, verb: send(id_, verb), {'esp32': ('Troubleshoot', troubleshoot)})
    inbox = queue.Queue()
    state = {'ws': None, 'services': None, 'alive': True, 'started': False, 'seen': False, 'version': '', 'since': time.time(), 'stopped_by_user': False, 'pending': None, 'shows': [], 'scanned': False, 'needs': None, 'problem': None, 'wled': {}}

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
            shows_card.pack_forget()
            return
        widgets.pack_card(shows_card)
        widgets.title(shows_box, 'Shows running on this PC').pack(anchor='w', pady=(0, 4))
        for show in shows:
            ours = port in (show.get('ports') or [])
            row = ttk.Frame(shows_box, style='Card.TFrame')
            row.pack(fill='x', pady=3)
            if not ours:
                def stop_it(pid=show['pid']):
                    if messagebox.askyesno('Foresight', f'Stop the other show (process {pid})? Its lights and AirPlay stop.', icon='warning'):
                        background(lambda: stop_by_pid(pid))
                ttk.Button(row, text='Stop it', command=stop_it, style='Card.TButton').pack(side='right')
            widgets.label(row, 'This one' if ours else 'Another show').pack(anchor='w')
            widgets.label(row, f"Process {show['pid']}, " + describe_show(show), muted=True, wraplength=420).pack(anchor='w')

    def refresh_buttons():
        up = state['services'] is not None
        for key in ('stop', 'restart', 'open'):
            show_buttons[key].state(['!disabled'] if up else ['disabled'])
        show_buttons['start'].state(['disabled'] if up else ['!disabled'])

    def paint():
        services = state['services']
        service_rows.paint(services or [])
        if services is None:
            return
        state['stopped_by_user'] = False
        state['problem'] = None
        settle()
        top.config(text='The show is running.' + (f" Version {state['version']}." if state['version'] else ''), foreground=TEXT)
        refresh_buttons()

    def lost(message):
        state['services'] = None
        blocked = state['needs'] is not None and not deps.can_start(state['needs'])
        top.config(text='The show is stopped. Press Start show.' if state['stopped_by_user'] else state['problem'] or
                   ('The show cannot start yet. Install what is missing below.' if blocked else message),
                   foreground=BAD if state['problem'] or blocked else TEXT)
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
        elif should_autostart(autostart, state, blocked, time.time()):
            state['started'] = True
            top.config(text='Starting the show...', foreground=TEXT)
            loading_on()
            background(lambda: start_show(port))

    link = Link()

    def look_again():
        """Asks the show for everything anew by connecting again; or, without a connection, tries one at once."""
        link.renew()
        if state['ws']:
            state['ws'].close()

    refresh = refresh_view.Refresh(refresh_at, [
        (look_again, lambda: link.answered),
        (scans.look_now, lambda: scans.looked),
        (needs.check, lambda: not needs.busy),
    ])

    def listen():
        while state['alive']:
            try:
                ws = WebSocket(host, port)
                state['ws'], state['seen'] = ws, True
                scans.link(True)
                while state['alive']:
                    text = ws.receive()
                    if text is None:
                        break
                    message = json.loads(text)
                    if message.get('type') == 'state':
                        state['wled'] = message.get('wled') or state['wled']
                        song = message.get('song') or {}
                        line = f"{song.get('title', 'Unknown title')}{' - ' + song['artist'] if song.get('artist') else ''}" if song else 'Nothing playing'
                        if song and song.get('playing') is False:
                            line += ' (paused)'
                        if line != state.get('now'):
                            state['now'] = line
                            inbox.put(('now', line))
                    if message.get('type') in ('hello', 'setup') and message.get('setup') is not None:
                        state['services'] = message['setup'].get('services', [])
                        state['version'] = str(message.get('version') or state['version']).split('+')[0]
                        link.answered = True
                        inbox.put(('paint', None))
            except Exception as err:  # never let the listener die: the show may restart at any moment
                if not isinstance(err, (OSError, ConnectionError, ValueError)):
                    log('listener: ' + traceback.format_exc())
            state['ws'] = None
            if link.renewing():
                continue  # closed by Refresh: connect again at once, without calling the show lost
            scans.link(False)
            if state['alive']:
                inbox.put(('lost', 'The show is not running (or is restarting). Waiting for it.'))
                link.answered = True  # no show is an answer too
                link.pause(2)

    def drain():
        try:
            needs.pump()
            refresh.tick()
            while True:
                kind, value = inbox.get_nowait()
                if kind == 'paint':
                    paint()
                elif kind == 'shows':
                    paint_shows()
                elif kind == 'esp32':
                    service_rows.note('esp32', value)
                elif kind == 'now':
                    playing.config(text='Now playing: ' + value)
                elif kind == 'failed':
                    state['problem'] = value
                    state['pending'] = None
                    lost(value)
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
            scans.begin()
            shows = find_shows()
            state['scanned'] = True
            if json.dumps(shows, sort_keys=True) != json.dumps(state['shows'], sort_keys=True):
                state['shows'] = shows
                inbox.put(('shows', None))
            scans.end()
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
    for flag, work in (('--stop', stop_show), ('--restart', restart_show)):
        if flag in argv:
            return run_command(work, port)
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
