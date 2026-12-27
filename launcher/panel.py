"""The panel by the clock: what the light show plays, its lights, volume, style and Delayed mode. The tray icon (tray.py)
opens it on a left click, and it ends when it closes, so it uses no memory in between. It closes on Esc or a click
elsewhere. Restart, Stop, Open page and Foresight are done by the icon, which asks first where that is needed.

  pythonw launcher\\panel.py --port 4100
"""
import ctypes
import json
import os
import queue
import sys
import threading
import time
import tkinter as tk
from ctypes import wintypes
from tkinter import font as tkfont

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import logo  # noqa: E402
import tray  # noqa: E402
from live_socket import WebSocket  # noqa: E402
from panel_controls import FONT, Button, Control, Slider, Switch  # noqa: E402
from theme import BG, EDGE, MUTED, TEXT  # noqa: E402

WIDTH, INSIDE, MARGIN = 320, 284, 12
PATIENCE_MS = 150  # how long the panel waits for the show's first answer before it opens without it
HOLD_S = 1.0       # after a change here, how long the show may still report the old value
SEND_EVERY_S = 0.08  # while the volume slider moves
VOLUME_ICON, FONT_ICONS = '\ue767', 'Segoe MDL2 Assets'

user32 = ctypes.WinDLL('user32')
user32.MonitorFromPoint.argtypes, user32.MonitorFromPoint.restype = [wintypes.POINT, wintypes.DWORD], wintypes.HANDLE
user32.GetParent.argtypes, user32.GetParent.restype = [wintypes.HWND], wintypes.HWND
user32.GetForegroundWindow.restype = wintypes.HWND
user32.SetForegroundWindow.argtypes = [wintypes.HWND]


def place(anchor, work, size, margin):
    """Where the panel goes: centred on the icon, then moved inside the screen's free area. The taskbar is outside that
    area, so the panel ends up beside it whichever edge it is on. All in pixels; returns (x, y)."""
    left, top, right, bottom = work
    x, y = anchor[0] - size[0] // 2, anchor[1] - size[1] // 2
    return max(left + margin, min(x, right - margin - size[0])), max(top + margin, min(y, bottom - margin - size[1]))


def view(hello, state):
    """What the panel shows, from what the show said; state is None when it does not answer."""
    if state is None:
        return {'title': 'The show is not answering', 'artist': '', 'live': False}
    song, volume, delay = state.get('song') or {}, state.get('volume') or {}, state.get('delay') or {}
    return {
        'live': True,
        'title': song.get('title') or 'Nothing playing',
        'artist': (song.get('artist') or '') if song.get('title') else '',
        'styles': [('auto', 'Auto'), *((s['id'], s['name']) for s in hello.get('systems', []))],
        'style': (state.get('system') or {}).get('choice'),
        'lights': bool((state.get('wled') or {}).get('output')),
        'volume': round(volume.get('level') or 0) if volume.get('ready') else None,
        'delayed': bool(delay.get('on')),
        'can_delay': bool(delay.get('on') or delay.get('ready')),
        'seconds': delay.get('seconds', 1.5),
    }


class Held:
    """Keeps what the owner just chose on screen until the show has had time to say the same."""

    def __init__(self, clock=time.monotonic):
        self.clock, self.values = clock, {}

    def put(self, key, value):
        self.values[key] = (value, self.clock() + HOLD_S)

    def over(self, seen):
        now = self.clock()
        self.values = {key: held for key, held in self.values.items() if held[1] > now}
        return {**seen, **{key: value for key, (value, _) in self.values.items() if key in seen}}


class Link(threading.Thread):
    """The connection to the show while the panel is open. Puts (hello, state) in `said`; state None is no answer."""

    def __init__(self, port):
        super().__init__(daemon=True)
        self.port, self.said, self.ws = port, queue.Queue(), None

    def run(self):
        while True:
            try:
                self.ws = WebSocket(tray.HOST, self.port, '/live?as=tray', timeout=tray.ANSWER_S)
                hello = {}
                while (text := self.ws.receive()) is not None:
                    message = json.loads(text)
                    if message.get('type') == 'hello':
                        hello = message
                    elif message.get('type') == 'state':
                        self.said.put((hello, message))
            except (OSError, ValueError):
                pass
            self.ws = None
            self.said.put(({}, None))
            time.sleep(1)

    def send(self, **message):
        try:
            if self.ws:
                self.ws.send_text(json.dumps(message))
        except OSError:
            pass


class Panel:
    def __init__(self, port):
        self.held, self.shown, self.last = Held(), None, None
        self.link = Link(port)
        self.link.start()  # first: it connects while the window is made
        self.had_focus, self.volume_due, self.volume_sent = False, None, 0
        self.tray = tray.user32.FindWindowW(tray.window_class(port), None)
        self.anchor = self.find_icon()
        monitor = user32.MonitorFromPoint(wintypes.POINT(*self.anchor), 2)
        self.scale, self.work = self.screen(monitor)
        self.root = tk.Tk()
        self.root.withdraw()
        self.root.title('Foresight panel')
        self.root.overrideredirect(True)
        self.root.attributes('-topmost', True)
        self.root.configure(bg=BG)
        self.code = 0
        self.root.report_callback_exception = self.failed
        self.build()
        self.root.bind('<Escape>', lambda e: self.close())
        self.root.bind_all('<Key>', self.key, add='+')
        self.root.after(PATIENCE_MS, self.show_waiting)
        self.root.after(0, self.tick)

    def px(self, size):
        return max(1, round(size * self.scale))

    # Windows

    def find_icon(self):
        """The middle of the tray icon, or the mouse when Windows does not say."""
        class Which(ctypes.Structure):
            _fields_ = [('cbSize', wintypes.DWORD), ('hWnd', wintypes.HWND), ('uID', wintypes.UINT), ('guid', ctypes.c_byte * 16)]
        which, box, point = Which(ctypes.sizeof(Which), self.tray, 1), wintypes.RECT(), wintypes.POINT()
        if self.tray and tray.shell32.Shell_NotifyIconGetRect(ctypes.byref(which), ctypes.byref(box)) == 0 and box.right > box.left:
            return (box.left + box.right) // 2, (box.top + box.bottom) // 2
        user32.GetCursorPos(ctypes.byref(point))
        return point.x, point.y

    def screen(self, monitor):
        class Info(ctypes.Structure):
            _fields_ = [('cbSize', wintypes.DWORD), ('whole', wintypes.RECT), ('work', wintypes.RECT), ('flags', wintypes.DWORD)]
        info, dpi, other = Info(ctypes.sizeof(Info)), wintypes.UINT(96), wintypes.UINT()
        user32.GetMonitorInfoW(wintypes.HANDLE(monitor), ctypes.byref(info))
        ctypes.WinDLL('shcore').GetDpiForMonitor(wintypes.HANDLE(monitor), 0, ctypes.byref(dpi), ctypes.byref(other))
        return dpi.value / 96, (info.work.left, info.work.top, info.work.right, info.work.bottom)

    def show_window(self):
        self.root.update_idletasks()
        size = self.root.winfo_reqwidth(), self.root.winfo_reqheight()
        x, y = place(self.anchor, self.work, size, self.px(MARGIN))
        self.root.geometry(f'{size[0]}x{size[1]}+{x}+{y}')
        if self.root.state() == 'withdrawn':
            self.root.deiconify()
            self.root.update_idletasks()
            window = user32.GetParent(self.root.winfo_id())
            for setting, value in ((33, 2), (34, 0x37302C)):  # round corners and a thin edge, on Windows 11
                ctypes.WinDLL('dwmapi').DwmSetWindowAttribute(wintypes.HWND(window), setting, ctypes.byref(ctypes.c_int(value)), 4)
            user32.SetForegroundWindow(window)
            self.root.focus_force()

    def clicked_away(self):
        """The panel had the focus and lost it, or a mouse button is down outside it (it may never have had the focus)."""
        focused = user32.GetForegroundWindow() == user32.GetParent(self.root.winfo_id())
        if focused:
            self.had_focus = True
        elif self.had_focus:
            return True
        x, y = self.root.winfo_pointerxy()
        inside = 0 <= x - self.root.winfo_rootx() < self.root.winfo_width() and 0 <= y - self.root.winfo_rooty() < self.root.winfo_height()
        return not inside and any(user32.GetAsyncKeyState(button) & 0x8000 for button in (1, 2))

    # What is in it

    def build(self):
        px = self.px
        body = tk.Frame(self.root, bg=BG)
        body.pack(padx=px((WIDTH - INSIDE) / 2 - 3), pady=(px(16), px(10)))
        head = tk.Frame(body, bg=BG)
        head.pack(fill='x', padx=px(3), pady=(0, px(10)))
        size = px(36)
        self.mark = tk.PhotoImage(data=logo.ico_png(os.path.join(tray.HERE, 'light-show.ico'), size), format='png')
        tk.Label(head, image=self.mark, bg=BG, bd=0).pack(side='left', padx=(0, px(12)))
        lines = tk.Frame(head, bg=BG)
        lines.pack(side='left', fill='x')
        self.title_font = tkfont.Font(family=FONT, size=-px(17), weight='bold')
        self.artist_font = tkfont.Font(family=FONT, size=-px(14))
        self.title = tk.Label(lines, font=self.title_font, fg=TEXT, bg=BG, bd=0, pady=0, anchor='w')
        self.artist = tk.Label(lines, font=self.artist_font, fg=MUTED, bg=BG, bd=0, pady=0, anchor='w')
        self.title.pack(anchor='w')
        self.artist.pack(anchor='w')
        self.lights = self.switch_row(body, 'Lights', lambda on: self.change('lights', on, type='output', on=on))
        self.volume_row = tk.Frame(body, bg=BG)
        tk.Label(self.volume_row, text=VOLUME_ICON, font=(FONT_ICONS, -px(17)), fg=TEXT, bg=BG).pack(side='left', padx=(px(3), px(6)))
        self.volume_words = tk.Label(self.volume_row, font=(FONT, -px(13)), fg=MUTED, bg=BG, width=3, anchor='e')
        self.volume_words.pack(side='right', padx=(0, px(3)))
        self.volume = Slider(self.volume_row, px, self.volume_moved, 214)
        self.volume.pack(side='left')
        self.styles, self.style_box = {}, tk.Frame(body, bg=BG)
        self.style_box.pack(pady=(px(6), px(4)))
        self.delayed = self.switch_row(body, 'Delayed mode', lambda on: self.change('delayed', on, type='delay', on=on, seconds=self.shown['seconds']))
        Button(body, px, 'Open page', lambda: self.ask_tray('page'), INSIDE, 38, bold=True).pack(pady=(px(4), px(4)))
        foot = tk.Frame(body, bg=BG)
        foot.pack(fill='x')
        for text, what, side in (('Foresight', 'foresight', 'left'), ('Stop...', 'stop', 'right'), ('Restart...', 'restart', None)):
            button = Button(foot, px, text, lambda what=what: self.ask_tray(what), 72, 26, quiet=True)
            button.pack(side=side) if side else button.pack()

    def switch_row(self, parent, text, change):
        row = tk.Frame(parent, bg=BG)
        row.pack(fill='x', pady=self.px(3))
        label = tk.Label(row, text=text, font=(FONT, -self.px(14)), fg=TEXT, bg=BG)
        label.pack(side='left', padx=self.px(3))
        switch = Switch(row, self.px, change)
        switch.pack(side='right')
        switch.label = label
        return switch

    def show_styles(self, styles):
        for button in self.styles.values():
            button.destroy()
        self.styles = {}
        for i, (id_, name) in enumerate(styles):
            button = Button(self.style_box, self.px, name, lambda id_=id_: self.change('style', id_, type='system', id=id_), 90)
            button.grid(row=i // 3, column=i % 3, padx=(0 if i % 3 == 0 else self.px(1), 0))
            self.styles[id_] = button

    def fit(self, text, font):
        room = self.px(INSIDE - 48)
        while text and font.measure(text) > room:
            text = text[:-2].rstrip() + '\u2026'
        return text

    def paint(self, seen):
        if seen == self.shown:
            return
        before, self.shown = self.shown or {}, seen
        self.title.config(text=self.fit(seen['title'], self.title_font))
        self.artist.config(text=self.fit(seen['artist'], self.artist_font))
        live = seen['live']
        for control, enabled in ((self.lights, live), (self.delayed, live and seen['can_delay']), (self.volume, live), *((b, live) for b in self.styles.values())):
            control.enable(enabled)
            if isinstance(control, Switch):
                control.label.config(fg=TEXT if enabled else EDGE)
        if live:
            if seen['styles'] != before.get('styles') and list(self.styles) != [id_ for id_, _ in seen['styles']]:
                self.show_styles(seen['styles'])
            self.lights.show(seen['lights'])
            self.delayed.show(seen['delayed'])
            if seen['volume'] is None:
                self.volume_row.pack_forget()
            else:
                self.volume.show(seen['volume'])
                self.volume_words.config(text=str(seen['volume']))
                if not self.volume_row.winfo_manager():
                    self.volume_row.pack(fill='x', pady=self.px(3), before=self.style_box)
        for id_, button in self.styles.items():
            button.choose(id_ == seen.get('style'))
        self.show_window()

    # What the owner does

    def change(self, key, value, **message):
        self.held.put(key, value)
        self.link.send(**message)
        self.refresh()

    def volume_moved(self, value):
        self.held.put('volume', value)
        self.volume_due = value
        self.refresh()

    def send_volume(self):
        if self.volume_due is not None and time.monotonic() - self.volume_sent >= SEND_EVERY_S:
            self.link.send(type='volume', level=self.volume_due)
            self.held.put('volume', self.volume_due)
            self.volume_due, self.volume_sent = None, time.monotonic()

    def ask_tray(self, what):
        self.close(what)

    def key(self, event):
        if not Control.by_keyboard and event.keysym in ('Tab', 'ISO_Left_Tab', 'space', 'Return', 'Left', 'Right', 'Up', 'Down', 'Home', 'End'):
            Control.by_keyboard = True
            focused = self.root.focus_get()
            if isinstance(focused, Control):
                focused.draw()

    def show_waiting(self):
        if not self.last:
            self.paint({'title': 'Looking for the show...', 'artist': '', 'live': False})

    def refresh(self):
        if self.last:
            self.paint(self.held.over(view(*self.last)))

    def tick(self):
        while not self.link.said.empty():
            self.last = self.link.said.get()
        self.refresh()
        self.send_volume()
        if self.root.state() == 'normal' and self.clicked_away():
            return self.close()
        self.root.after(40, self.tick)

    def failed(self, kind, problem, trace):
        tray.note(f'panel ended: {problem!r}')
        self.code = 1  # the icon opens the page instead
        self.root.destroy()

    def close(self, wants='closed'):
        if self.volume_due is not None:
            self.link.send(type='volume', level=self.volume_due)
        if self.tray:
            tray.user32.AllowSetForegroundWindow(-1)  # so the icon's question comes in front
            tray.user32.PostMessageW(self.tray, tray.WM_PANEL, tray.PANEL_ASKS.index(wants), 0)
        self.root.destroy()


def main(argv):
    ctypes.WinDLL('shcore').SetProcessDpiAwareness(2)  # real pixels on every screen
    try:
        panel = Panel(int(argv[argv.index('--port') + 1]))
        panel.root.mainloop()
        return panel.code
    except Exception as problem:
        tray.note(f'panel ended: {problem!r}')
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
