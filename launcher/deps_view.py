"""The "What the show needs" part of the Foresight window: one line when all is well, a list with Install buttons when not.

The checks and installs themselves are in deps.py and run on their own thread; tkinter is only touched from the window's
thread, by `pump`, which the window calls from its timer.
"""
import queue
import threading
import webbrowser
from tkinter import messagebox, ttk

import deps
import theme
import widgets

DOTS = {'ok': theme.GOOD, 'missing': theme.BAD, 'old': theme.WARN}
WORDS = {'ok': 'Installed', 'missing': 'Missing', 'old': 'Other version'}


class DependencyView:
    """`show_running()` says whether the show is up, `log(text)` writes to Foresight's log, `on_check(items)` hears every result."""

    def __init__(self, parent, show_running, log, on_check, dependencies=None):
        self.show_running, self.log, self.on_check = show_running, log, on_check
        self.dependencies = dependencies or deps.Dependencies()
        self.items, self.busy, self.problem, self.open = None, 'Checking what the show needs...', '', False
        self.inbox = queue.Queue()
        outside, self.frame = widgets.card(parent)
        widgets.pack_card(outside)
        self.paint()
        self._background(lambda: None)

    # ---- work, on its own thread ----

    def _background(self, work):
        def run():
            problem = ''
            try:
                work()
            except deps.InstallError as err:
                problem = str(err)
                self.log(f'install: {err}\n{err.output}')
            except Exception as err:
                problem = f'Something went wrong: {err}'
                self.log(f'install: {err!r}')
            try:
                items = self.dependencies.check()
            except Exception as err:
                items, problem = [], f'Could not check what is installed: {err}'
                self.log(f'dependency check: {err!r}')
            self.inbox.put(('done', (items, problem)))
        threading.Thread(target=run, daemon=True).start()

    def pump(self):
        """Shows whatever the work thread has reported. Called from the window's thread."""
        while not self.inbox.empty():
            kind, value = self.inbox.get_nowait()
            if kind == 'busy':
                self.busy = value
            else:
                self.busy = ''
                self.items, self.problem = value
                self.on_check(self.items)
            self.paint()

    def check(self):
        if not self.busy:
            self.busy, self.problem = 'Checking what the show needs...', ''
            self.paint()
            self._background(lambda: None)

    def install(self, items):
        # A running show has these files open, and changing them under it could stop the lights.
        if self.show_running() and any(i['state'] == 'old' or i['id'] == 'packages' for i in items):
            messagebox.showinfo('Foresight', 'Stop the show first, then install. The show is using these files.')
            return
        if self.busy or not messagebox.askyesno('Foresight', '\n\n'.join(i['install'] for i in items)):
            return

        def work():
            for i in items:
                self.inbox.put(('busy', f"Installing {i['name']}. This can take a few minutes..."))
                self.dependencies.install(i['id'])
        self.busy, self.problem = 'Installing...', ''
        self.paint()
        self._background(work)

    # ---- drawing ----

    def paint(self):
        for child in self.frame.winfo_children():
            child.destroy()
        items = self.items or []
        wrong = [i for i in items if i['state'] != 'ok' and i['need'] != deps.EXTRA]
        self._paint_head(items, wrong)
        if self.problem:
            widgets.label(self.frame, self.problem, muted=True, foreground=theme.BAD, wraplength=480).pack(anchor='w', pady=(6, 0))
        if self.busy:
            widgets.label(self.frame, self.busy, muted=True).pack(anchor='w', pady=(6, 6))
            bar = ttk.Progressbar(self.frame, mode='indeterminate')
            bar.pack(fill='x')
            bar.start(14)
        elif wrong or self.open:
            for title, extra in (('Needed', False), ('Optional', True)):
                widgets.label(self.frame, title, muted=True).pack(anchor='w', pady=(12, 2))
                for item in items:
                    if (item['need'] == deps.EXTRA) == extra:
                        self._paint_item(item)

    def _button(self, parent, text, command, style='Card.TButton'):
        button = ttk.Button(parent, text=text, command=command, style=style)
        button.pack(side='right', padx=(8, 0))

    def _paint_head(self, items, wrong):
        head = ttk.Frame(self.frame, style='Card.TFrame')
        head.pack(fill='x')
        widgets.title(head, 'What the show needs').pack(side='left')
        if self.busy:
            return
        if items:
            words, colour = (f'{len(wrong)} to fix', theme.BAD_BG) if wrong else ('All set', theme.GOOD_BG)
            widgets.badge(head, words, colour).pack(side='left', padx=10)
        fixable = deps.missing(items)
        if len(fixable) > 1:
            self._button(head, 'Install all', lambda: self.install(fixable), 'Accent.TButton')
        self._button(head, 'Check again', self.check)
        if items and not wrong:
            self._button(head, 'Hide' if self.open else 'Details', self.toggle)

    def _paint_item(self, item):
        optional = item['need'] == deps.EXTRA and item['state'] != 'ok'
        row = ttk.Frame(self.frame, style='Card.TFrame')
        row.pack(fill='x', pady=3)
        dot = widgets.Dot(row, theme.EDGE if optional else DOTS[item['state']])
        dot.pack(side='left', anchor='n', padx=(0, 10), pady=6)
        if item['install']:
            self._button(row, 'Install', lambda: self.install([item]), 'Accent.TButton')
        elif item['link']:
            self._button(row, 'Download page', lambda: webbrowser.open(item['link']))
        fine = item['state'] == 'ok'
        words = 'Not installed' if optional else WORDS[item['state']]
        if fine:
            widgets.label(row, item['detail'] or words, muted=True).pack(side='right')
        text = ttk.Frame(row, style='Card.TFrame')
        text.pack(side='left', fill='x', expand=True)
        widgets.label(text, item['name'] if fine else f"{item['name']}: {words.lower()}").pack(anchor='w')
        if not fine:
            widgets.label(text, item['detail'], muted=True, wraplength=340).pack(anchor='w')

    def toggle(self):
        self.open = not self.open
        self.paint()
