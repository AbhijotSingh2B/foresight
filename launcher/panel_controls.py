"""The tray panel's controls: button, switch and slider. Each works with the mouse and the keyboard (Tab to move, Space
or Enter to press, arrow keys on the slider) and shows a ring when the keyboard reached it."""
import tkinter as tk

from shapes import rounded
from theme import BG, CONTROL, CONTROL_HOVER, EDGE, MUTED, ON_ACCENT, PINK, TEXT

RING = 3
FONT = 'Segoe UI'


class Control(tk.Canvas):
    """`px` turns design sizes into pixels on this screen."""
    by_keyboard = False  # whether the last thing the owner used was the keyboard

    def __init__(self, parent, px, width, height, radius):
        self.px, self.pad = px, px(RING)
        self.w, self.h, self.radius = px(width), px(height), px(radius)
        super().__init__(parent, width=self.w + 2 * self.pad, height=self.h + 2 * self.pad, bg=BG, highlightthickness=0, bd=0, takefocus=1)
        self.enabled, self.hover = True, False
        self.bind('<Enter>', lambda e: self._hover(True))
        self.bind('<Leave>', lambda e: self._hover(False))
        self.bind('<FocusIn>', lambda e: self.draw())
        self.bind('<FocusOut>', lambda e: self.draw())
        self.bind('<Button-1>', self._mouse)

    def _mouse(self, event):
        Control.by_keyboard = False
        if self.enabled:
            self.focus_set()
            self.clicked(event)

    def _hover(self, over):
        self.hover = over
        self.draw()

    def enable(self, enabled):
        if enabled != self.enabled:
            self.enabled = enabled
            self.config(takefocus=int(enabled), cursor='')
            self.draw()

    def clicked(self, event):
        pass

    def draw(self):
        self.delete('all')
        if Control.by_keyboard and self.enabled and self.focus_get() is self:
            whole, inner, line = 2 * self.pad, self.pad, self.px(1.5)
            self.create_image(0, 0, anchor='nw', image=rounded(self.w + whole, self.h + whole, self.radius + inner, TEXT))
            self.create_image(line, line, anchor='nw', image=rounded(self.w + whole - 2 * line, self.h + whole - 2 * line, self.radius + inner - line, BG))
        self.paint()

    def shape(self, x, y, w, h, radius, colour):
        self.create_image(self.pad + x, self.pad + y, anchor='nw', image=rounded(w, h, radius, colour))

    def words(self, text, colour, size, weight='normal', family=FONT):
        self.create_text(self.pad + self.w // 2, self.pad + self.h // 2, text=text, fill=colour, font=(family, -self.px(size), weight))


class Button(Control):
    """`quiet` has no box: for the small actions at the bottom."""

    def __init__(self, parent, px, text, press, width, height=34, bold=False, quiet=False):
        self.text, self.press, self.bold, self.quiet, self.chosen = text, press, bold, quiet, False
        super().__init__(parent, px, width, height, 6)
        for key in ('<space>', '<Return>'):
            self.bind(key, lambda e: self.enabled and self.press())
        self.draw()

    def clicked(self, event):
        self.press()

    def choose(self, chosen):
        if chosen != self.chosen:
            self.chosen = chosen
            self.draw()

    def paint(self):
        live = self.enabled and self.hover
        if not self.quiet:
            self.shape(0, 0, self.w, self.h, self.radius, TEXT if self.chosen else CONTROL_HOVER if live else CONTROL)
        ink = ON_ACCENT if self.chosen else EDGE if not self.enabled else MUTED if self.quiet and not live else TEXT
        self.words(self.text, ink, 13 if self.quiet else 14, 'bold' if self.bold or self.chosen else 'normal')


class Switch(Control):
    def __init__(self, parent, px, change):
        self.change, self.on = change, False
        super().__init__(parent, px, 40, 22, 11)
        for key in ('<space>', '<Return>'):
            self.bind(key, lambda e: self.enabled and self.clicked(e))
        self.draw()

    def clicked(self, event):
        self.show(not self.on)
        self.change(self.on)

    def show(self, on):
        if on != self.on:
            self.on = on
            self.draw()

    def paint(self):
        self.shape(0, 0, self.w, self.h, self.radius, CONTROL if not self.enabled else PINK if self.on else EDGE)
        knob, gap = self.px(16), (self.h - self.px(16)) // 2
        self.shape(self.w - gap - knob if self.on else gap, gap, knob, knob, knob / 2, TEXT if self.enabled else EDGE)


class Slider(Control):
    """0 to 100. Calls change(value) while it moves."""
    STEP = 5

    def __init__(self, parent, px, change, width):
        self.change, self.value, self.dragging = change, 0, False
        super().__init__(parent, px, width, 22, 6)
        self.bind('<B1-Motion>', lambda e: self.dragging and self._to(e.x))
        self.bind('<ButtonRelease-1>', self._release)
        self.bind('<MouseWheel>', lambda e: self.set(self.value + (self.STEP if e.delta > 0 else -self.STEP)))
        for keys, by in ((('Right', 'Up'), self.STEP), (('Left', 'Down'), -self.STEP), (('Home',), -100), (('End',), 100)):
            for key in keys:
                self.bind(f'<{key}>', lambda e, by=by: self.set(self.value + by))
        self.draw()

    def clicked(self, event):
        self.dragging = True
        self._to(event.x)

    def _release(self, event):
        self.dragging = False

    def _to(self, x):
        self.set(round(100 * (x - self.pad - self.h / 2) / (self.w - self.h)))

    def set(self, value):
        """The owner moved it."""
        before = self.value
        self.show(min(100, max(0, value)))
        if self.enabled and self.value != before:
            self.change(self.value)

    def show(self, value):
        if value != self.value:
            self.value = value
            self.draw()

    def paint(self):
        track, knob, bright = self.px(4), self.px(18), TEXT if self.enabled else EDGE
        top, reach = (self.h - track) // 2, round((self.w - self.h) * self.value / 100)
        self.shape(0, top, self.w, track, track / 2, EDGE if self.enabled else CONTROL)
        self.shape(0, top, track, track, track / 2, bright)  # the round start; the rest is a plain bar up to the knob
        self.create_rectangle(self.pad + track // 2, self.pad + top, self.pad + reach + self.h // 2, self.pad + top + track, fill=bright, width=0)
        self.shape(reach + (self.h - knob) // 2, (self.h - knob) // 2, knob, knob, knob / 2, bright)
