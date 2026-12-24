"""Draws docs/img/banner-light.svg and banner-dark.svg from the Foresight dots in launcher/logo.py.
python docs/dev/draw-banner.py"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'launcher'))
sys.dont_write_bytecode = True
from logo import PALE, ROSE, mark_dots, mix, text_dots  # noqa: E402

W, H = 1200, 360


def circle(x, y, r, colour, extra=''):
    return f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}" fill="#{"%02x%02x%02x" % colour}"{extra}/>'


def banner(dark):
    edge = '' if dark else ' stroke="#ff6ea5" stroke-width="2"'  # the white lead dot needs an outline on white
    out = []
    marks = mark_dots()
    for k, (x, y, r, colour) in enumerate(marks):
        lead = k == len(marks) - 1
        out.append(circle(205 + x * 150, 172 + y * 150, r * 150, colour, edge if lead else ''))
    letters = text_dots('FORESIGHT', 14.2, 0, ROSE)
    left, right = min(d[0] for d in letters), max(d[0] for d in letters)
    for x, y, r, _ in letters:
        out.append(circle(765 + x, 180 + y, r, mix(ROSE, PALE if dark else (255, 150, 190), (x - left) / (right - left))))
    back = '#0a0a0b' if dark else '#ffffff'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" role="img" aria-label="Foresight">'
            f'<rect width="{W}" height="{H}" rx="18" fill="{back}"/>{"".join(out)}</svg>\n')


for name, dark in (('light', False), ('dark', True)):
    (ROOT / 'docs/img' / f'banner-{name}.svg').write_text(banner(dark), encoding='utf-8', newline='\n')
