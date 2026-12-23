"""The Foresight mark: an eye (it sees what is coming) with a blue iris and a red pupil on black.
Standard library only. `python launcher/logo.py` rewrites launcher/light-show.ico; controller.py draws the same pixels."""
import os
import struct

BG = (10, 10, 12)
WHITE = (247, 245, 240)
BLUE = (31, 63, 255)
RED = (232, 25, 44)


def colour_at(u, v):
    """Colour at a point of the unit square (u, v in -1..1, v down)."""
    half = 0.52 * (1 - u * u)  # half-height of the almond at this u
    if abs(u) < 1 and abs(v) <= half:
        r = (u * u + v * v) ** 0.5
        if (u + 0.12) ** 2 + (v + 0.12) ** 2 < 0.0036:
            return WHITE  # a glint
        if r < 0.15:
            return RED
        if r < 0.36:
            return BLUE
        if abs(v) >= half - 0.075:
            return WHITE  # the lid
        return (24, 24, 30)
    return BG


def pixel(x, y, size, samples=4):
    total = [0, 0, 0]
    for sy in range(samples):
        for sx in range(samples):
            u = (x + (sx + 0.5) / samples) / size * 2 - 1
            v = (y + (sy + 0.5) / samples) / size * 2 - 1
            c = colour_at(u, v)
            for i in range(3):
                total[i] += c[i]
    n = samples * samples
    return tuple(t // n for t in total)


def photo_rows(size):
    """Rows (lists) of '#rrggbb' for tkinter's PhotoImage.put."""
    return [['#%02x%02x%02x' % pixel(x, y, size, 3) for x in range(size)] for y in range(size)]


def write_ico(path, size=48):
    pixels = [[pixel(x, y, size) for x in range(size)] for y in range(size)]
    rows = b''.join(b''.join(bytes((c[2], c[1], c[0], 255)) for c in row) for row in reversed(pixels))
    mask = bytes(size * ((size + 31) // 32 * 4))
    dib = struct.pack('<IiiHHIIiiII', 40, size, size * 2, 1, 32, 0, len(rows) + len(mask), 0, 0, 0, 0)
    image = dib + rows + mask
    head = struct.pack('<HHH', 0, 1, 1) + struct.pack('<BBBBHHII', size, size, 0, 0, 1, 32, len(image), 22)
    with open(path, 'wb') as f:
        f.write(head + image)


if __name__ == '__main__':
    write_ico(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'light-show.ico'))
