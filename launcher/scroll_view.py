"""The scrolling part of the Foresight window: glides with the wheel instead of jumping.

Do not try WS_EX_COMPOSITED (off-screen drawing) here: tkinter then repaints without end and the window hangs."""
import tkinter as tk
from tkinter import ttk

from theme import BG

WHEEL_PX, KEY_PX, FRAME_MS = 90, 60, 15


class ScrollView:
    """Put content in `inner`. The bar on the right only shows when the content is taller than the window."""

    def __init__(self, root):
        self.area = ttk.Frame(root)
        self.area.pack(fill='both', expand=True)
        self.canvas = tk.Canvas(self.area, bg=BG, highlightthickness=0, bd=0, yscrollincrement=1, yscrollcommand=self._fit)
        self.bar = ttk.Scrollbar(self.area, orient='vertical', command=self.canvas.yview)
        self.canvas.pack(side='left', fill='both', expand=True)
        self.inner = ttk.Frame(self.canvas, padding=(0, 0, 0, 12))
        window = self.canvas.create_window((0, 0), window=self.inner, anchor='nw')
        self.canvas.bind('<Configure>', lambda e: self.canvas.itemconfigure(window, width=e.width))
        self.inner.bind('<Configure>', lambda e: self.canvas.configure(scrollregion=self.canvas.bbox('all')))
        self.needed, self.left = False, 0
        root.bind_all('<MouseWheel>', lambda e: self.glide(-e.delta / 120 * WHEEL_PX))
        for key, pixels in (('<Up>', lambda: -KEY_PX), ('<Down>', lambda: KEY_PX), ('<Prior>', lambda: -self.canvas.winfo_height()), ('<Next>', self.canvas.winfo_height)):
            root.bind(key, lambda e, p=pixels: self.glide(p()))

    def _fit(self, first, last):
        self.bar.set(first, last)
        needed = float(first) > 0 or float(last) < 1
        if needed != self.needed:
            self.needed = needed
            if needed:
                self.bar.pack(side='right', fill='y', before=self.canvas)
            else:
                self.bar.pack_forget()

    def glide(self, pixels):
        """Moves by `pixels` over a few frames; more wheel turns while it moves simply add up."""
        if not self.needed:
            return
        moving = self.left != 0
        self.left += pixels
        if not moving:
            self._step()

    def _step(self):
        move = round(self.left * 0.35) or (1 if self.left > 0 else -1)
        before = self.canvas.yview()
        self.canvas.yview_scroll(move, 'units')
        self.canvas.update_idletasks()  # the whole move is drawn now, not when tkinter gets round to it
        self.left -= move
        if abs(self.left) < 1 or self.canvas.yview() == before:  # there, or at the end of the list
            self.left = 0
        else:
            self.canvas.after(FRAME_MS, self._step)
