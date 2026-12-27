"""The Refresh button in the Foresight window: checks everything again now. It only looks; it never starts, stops or
restarts anything."""
import time
from tkinter import ttk

LONGEST_S = 12  # a check that hangs does not keep the button locked


class Refresh:
    """`checks` is a list of (start, finished) pairs: start() begins a check, finished() says whether it is done."""

    def __init__(self, parent, checks, clock=time.monotonic):
        self.checks, self.clock = checks, clock
        self.until = None
        box = ttk.Frame(parent)
        box.pack(side='right', anchor='n')
        self.button = ttk.Button(box, text='Refresh', command=self.press, width=13)
        self.button.pack(anchor='e')
        self.note = ttk.Label(box, text='', style='Muted.TLabel')
        self.note.pack(anchor='e', pady=(4, 0))

    @property
    def working(self):
        return self.until is not None

    def press(self):
        if self.working:
            return
        self.until = self.clock() + LONGEST_S
        self.button.config(text='Checking...')
        self.button.state(['disabled'])
        self.note.config(text='')
        for start, _ in self.checks:
            start()

    def tick(self):
        """Called a few times a second by the window."""
        if not self.working:
            return
        done = all(finished() for _, finished in self.checks)
        if done or self.clock() > self.until:
            self.until = None
            self.button.config(text='Refresh')
            self.button.state(['!disabled'])
            self.note.config(text=time.strftime('Checked %H:%M:%S') if done else 'Some checks did not finish')
