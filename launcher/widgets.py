"""The few pieces every part of the Foresight window is drawn with: cards, status dots, badges and buttons."""
import tkinter as tk
from tkinter import ttk

from theme import ACCENT, ACCENT_HOVER, BG, EDGE, MUTED, ON_ACCENT, PANEL, TEXT


def add_styles():
    """Card looks and the highlighted button, on top of the window's dark style."""
    style = ttk.Style()
    style.configure('Card.TFrame', background=PANEL)
    style.configure('Card.TLabel', background=PANEL, foreground=TEXT)
    style.configure('CardMuted.TLabel', background=PANEL, foreground=MUTED, font=('Segoe UI', 9))
    style.configure('Card.TButton', background='#23262d', padding=(10, 3), width=0, font=('Segoe UI', 9))
    style.map('Card.TButton', background=[('disabled', PANEL), ('pressed', '#4a5262'), ('active', '#2f3440')])
    accent = {'background': [('disabled', BG), ('pressed', TEXT), ('active', ACCENT_HOVER)], 'foreground': [('disabled', '#5b616c')], 'bordercolor': [('disabled', '#23262c')]}
    for name, padding, size in (('Accent.TButton', (12, 3), 9), ('AccentBig.TButton', (12, 5), 10)):
        style.configure(name, background=ACCENT, foreground=ON_ACCENT, bordercolor=ACCENT, padding=padding, width=0, font=('Segoe UI', size, 'bold'))
        style.map(name, **accent)


def card(parent):
    """A panel with a thin line around it. Returns (the outside, to pack or hide; the inside, to fill)."""
    outside = tk.Frame(parent, bg=EDGE, padx=1, pady=1)
    inside = ttk.Frame(outside, padding=(14, 10, 14, 12), style='Card.TFrame')
    inside.pack(fill='x')
    return outside, inside


def pack_card(outside):
    outside.pack(fill='x', padx=12, pady=(10, 0))


def title(parent, text):
    return ttk.Label(parent, text=text, style='Card.TLabel', font=('Segoe UI', 11, 'bold'))


def label(parent, text='', muted=False, **options):
    return ttk.Label(parent, text=text, style='CardMuted.TLabel' if muted else 'Card.TLabel', **options)


def badge(parent, text='', colour=EDGE):
    return tk.Label(parent, text=text, bg=colour, fg='white', font=('Segoe UI', 9, 'bold'), padx=8, pady=1, bd=0)


class Dot(tk.Canvas):
    """A small round status light."""

    def __init__(self, parent, colour=EDGE):
        super().__init__(parent, width=10, height=10, bg=PANEL, highlightthickness=0)
        self.shape = self.create_oval(1, 1, 9, 9, fill=colour, outline='')

    def show(self, colour):
        self.itemconfigure(self.shape, fill=colour)
