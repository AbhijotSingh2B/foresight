"""The "Connected services" card of the Foresight window: one row each, with only the buttons that make sense now."""
from tkinter import ttk

import theme
import widgets

STATES = {'running': ('Running', theme.GOOD, theme.GOOD_BG), 'stopped': ('Stopped', theme.MUTED, theme.EDGE),
          'problem': ('Problem', theme.BAD, theme.BAD_BG), 'missing': ('Not installed', theme.EDGE, theme.EDGE)}
VERBS = [('start', 'Start'), ('stop', 'Stop'), ('restart', 'Restart')]


def useful_verbs(service):
    """The buttons to show: what the server offers, without Start on one that is on, or Stop on a stopped one."""
    pointless = {'running': 'start', 'problem': 'start', 'stopped': 'stop', 'missing': 'stop'}.get(service['state'])
    return [verb for verb, _ in VERBS if verb in service.get('actions', []) and verb != pointless]


class ServicesView:
    """`send(service id, verb)` is called when a button is pressed. `extras` adds one more button to a service:
    { service id: (button text, what to call) }; its findings are shown with `note`."""

    def __init__(self, parent, send, extras=None):
        self.send, self.rows, self.extras, self.notes = send, {}, extras or {}, {}
        self.outside, self.inside = widgets.card(parent)

    def paint(self, services):
        """Updates the rows in place, so nothing flickers; [] hides the card."""
        if [s['id'] for s in services] != list(self.rows):
            for child in self.inside.winfo_children():
                child.destroy()
            self.rows = {}
            if services:
                widgets.title(self.inside, 'Connected services').pack(anchor='w', pady=(0, 4))
            for service in services:
                self.rows[service['id']] = self._make_row(service)
        if not services:
            self.outside.pack_forget()
            return
        if not self.outside.winfo_manager():
            widgets.pack_card(self.outside)
        for service in services:
            self._update_row(self.rows[service['id']], service)

    def _make_row(self, service):
        frame = ttk.Frame(self.inside, style='Card.TFrame')
        frame.pack(fill='x', pady=5)
        dot = widgets.Dot(frame)
        dot.pack(side='left', anchor='n', padx=(0, 10), pady=6)
        buttons = {verb: ttk.Button(frame, text=text, style='Card.TButton', command=lambda v=verb: self.send(service['id'], v)) for verb, text in VERBS}
        extra = None
        if service['id'] in self.extras:
            words, command = self.extras[service['id']]
            extra = ttk.Button(frame, text=words, style='Card.TButton', command=command)
        text = ttk.Frame(frame, style='Card.TFrame')
        head = ttk.Frame(text, style='Card.TFrame')
        head.pack(fill='x')
        widgets.label(head, service['name']).pack(side='left')
        badge = widgets.badge(head)
        badge.pack(side='left', padx=8)
        detail = widgets.label(text, muted=True)
        detail.pack(anchor='w')
        note = widgets.label(text, muted=True, foreground=theme.ACCENT)
        text.bind('<Configure>', lambda e: (detail.config(wraplength=e.width), note.config(wraplength=e.width)))  # never under the buttons
        return {'note': note, 'extra': extra, 'dot': dot, 'badge': badge, 'detail': detail, 'buttons': buttons, 'text': text, 'shown': None}

    def _update_row(self, row, service):
        words, light, colour = STATES.get(service['state'], (service['state'], theme.MUTED, theme.EDGE))
        row['dot'].show(light)
        row['badge'].config(text=words, bg=colour)
        busy = service.get('busy')
        row['detail'].config(text=('Working... ' if busy else '') + service.get('detail', ''))
        shown = useful_verbs(service)
        if shown != row['shown']:
            row['shown'] = shown
            row['text'].pack_forget()
            for button in row['buttons'].values():
                button.pack_forget()
            if row['extra']:
                row['extra'].pack(side='right', anchor='n', padx=(6, 0))
            for verb in reversed(shown):  # packed from the right edge
                row['buttons'][verb].pack(side='right', anchor='n', padx=(6, 0))
            row['text'].pack(side='left', fill='x', expand=True)
        for verb in shown:
            row['buttons'][verb].state(['disabled'] if busy else ['!disabled'])
        self._show_note(service['id'])

    def note(self, id_, text, working=False):
        """Findings under a service, kept until the next ones. `working` locks its extra button."""
        self.notes[id_] = (text, working)
        if id_ in self.rows:
            self._show_note(id_)

    def _show_note(self, id_):
        row = self.rows[id_]
        text, working = self.notes.get(id_, ('', False))
        row['note'].config(text=text)
        if text and not row['note'].winfo_manager():
            row['note'].pack(anchor='w', pady=(2, 0))
        if row['extra']:
            row['extra'].state(['disabled'] if working else ['!disabled'])
