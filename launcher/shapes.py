"""Smooth rounded shapes for tkinter, which draws only jagged ones: small PNGs with real transparency, made here."""
import struct
import tkinter as tk
import zlib
from functools import lru_cache


def coverage(x, y, radius):
    """How much of the pixel (x, y) from a rounded corner's outer edges is filled, 0 to 1."""
    dx, dy = radius - x - 0.5, radius - y - 0.5
    if dx <= 0 or dy <= 0:
        return 1.0
    return min(1.0, max(0.0, radius - (dx * dx + dy * dy) ** 0.5 + 0.5))


def rounded_png(width, height, radius, colour):
    """PNG bytes of a filled rounded box; colour is '#rrggbb'."""
    rgb = bytes.fromhex(colour[1:])
    radius = min(radius, width / 2, height / 2)
    corner = min(int(radius + 1), width // 2)
    solid = rgb + b'\xff'
    rows = []
    for y in range(height):
        edge = min(y, height - 1 - y)
        if edge >= radius:
            rows.append(b'\0' + solid * width)
            continue
        left = [rgb + bytes([round(255 * coverage(x, edge, radius))]) for x in range(corner)]
        rows.append(b'\0' + b''.join(left) + solid * (width - 2 * corner) + b''.join(reversed(left)))

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b'')


@lru_cache(maxsize=None)  # never dropped: tkinter blanks a picture that is thrown away while shown
def rounded(width, height, radius, colour):
    return tk.PhotoImage(data=rounded_png(width, height, radius, colour), format='png')
