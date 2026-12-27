"""The Foresight mark: an arc of halftone dots (a light trail) with one white lead dot ahead of it, so the
lights fire before the sound. Dots are baby-rose to pale pink, with a thin dark edge so it reads on any background.
Standard library only.
  python launcher/logo.py            rewrites launcher/light-show.ico (16, 32, 48 px, a smooth stroke at these sizes), docs/foresight-logo.png
                                     and the phone home-screen icon (modules/web/apple-touch-icon.png, icon.svg)
  photo_rows(size)                   the mark for tkinter's PhotoImage.put, on the window's dark background
  mark_dots(size) / lockup_dots()    the dots (x, y, radius, colour) in a -1..1 square; lockup adds FORESIGHT below"""
import math
import os
import struct
import zlib

BG = (10, 11, 13)       # the controller window
PAGE_BG = (10, 10, 11)  # the web page
ROSE, PALE, WHITE, EDGE = (255, 110, 165), (255, 205, 225), (255, 255, 255), (16, 16, 26)
TEXT_PINK = (255, 170, 205)
CX, CY, R, HALF = 0.0, 0.06, 0.56, 0.125            # the arc: centre, radius, half thickness
START, END, LEAD = math.radians(88), math.radians(364), math.radians(46)  # sweep clockwise from the top; lead sits in the gap

FONT = {  # 5x7 dot-matrix letters
    'F': '11111 10000 10000 11110 10000 10000 10000', 'O': '01110 10001 10001 10001 10001 10001 01110',
    'R': '11110 10001 10001 11110 10100 10010 10001', 'E': '11111 10000 10000 11110 10000 10000 11111',
    'S': '01111 10000 10000 01110 00001 00001 11110', 'I': '11111 00100 00100 00100 00100 00100 11111',
    'G': '01110 10001 10000 10111 10001 10001 01110', 'H': '10001 10001 10001 11111 10001 10001 10001',
    'T': '11111 00100 00100 00100 00100 00100 00100',
}


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def arc_distance(x, y):
    """(distance to the arc's outline, 0..1 along the sweep); round caps."""
    angle = (math.atan2(y - CY, x - CX) + math.pi / 2) % (2 * math.pi)
    if angle < START:
        angle += 2 * math.pi
    if angle <= END:
        return abs(math.hypot(x - CX, y - CY) - R) - HALF, (angle - START) / (END - START)
    best = (1e9, 0.0)
    for a, t in ((START, 0.0), (END, 1.0)):
        d = math.hypot(x - CX - R * math.sin(a), y - CY + R * math.cos(a)) - HALF
        best = min(best, (d, t))
    return best


def mark_dots(pitch=0.105):
    """Halftone arc: a square grid, each dot sized by how much arc is under it; the tail fades; plus the lead dot."""
    dots, n = [], int(1.1 / pitch)
    for j in range(-n, n + 1):
        for i in range(-n, n + 1):
            x, y = i * pitch, j * pitch
            d, t = arc_distance(x, y)
            cover = max(0.0, min(1.0, 0.5 - d / (pitch * 2.2))) * (0.55 + 0.45 * t)
            if cover > 0.04:
                dots.append((x, y, pitch * 0.56 * math.sqrt(cover), mix(ROSE, PALE, t)))
    dots.append((CX + R * math.sin(LEAD), CY - R * math.cos(LEAD), pitch * 0.95, WHITE))
    return dots


def text_dots(word, pitch, y, colour):
    columns = len(word) * 6 - 1
    x0 = -columns * pitch / 2 + pitch / 2
    return [(x0 + (k * 6 + i) * pitch, y + (j - 3) * pitch, pitch * 0.42, colour)
            for k, letter in enumerate(word) for j, row in enumerate(FONT[letter].split())
            for i, bit in enumerate(row) if bit == '1']


def lockup_dots():
    """The mark smaller and higher, with FORESIGHT in dots below it. Square -1..1 on x; y runs about -0.9..0.9."""
    scale = 0.66
    arc = [(x * scale, y * scale - 0.30, r * scale, c) for x, y, r, c in mark_dots()]
    return arc + text_dots('FORESIGHT', 0.033, 0.66, TEXT_PINK)


def rasterise(dots, width, height, samples=2):
    """Premultiplied-average RGBA rows. Every dot gets a thin dark edge underneath (so pale pink reads on white)."""
    cell = 0.12
    buckets = {}
    for dot in dots:
        buckets.setdefault((math.floor(dot[0] / cell), math.floor(dot[1] / cell)), []).append(dot)
    px = 2.0 / width
    edge = 0.5 if width >= 200 else 0.3
    rows = []
    for y in range(height):
        row = []
        for x in range(width):
            total = [0.0, 0.0, 0.0, 0.0]
            for sy in range(samples):
                for sx in range(samples):
                    u = (x + (sx + 0.5) / samples) / width * 2 - 1
                    v = ((y + (sy + 0.5) / samples) / height * 2 - 1) * height / width
                    r = g = b = a = 0.0
                    ci, cj = math.floor(u / cell), math.floor(v / cell)
                    for di in (-1, 0, 1):
                        for dj in (-1, 0, 1):
                            for dx, dy, radius, colour in buckets.get((ci + di, cj + dj), ()):
                                d = math.hypot(u - dx, v - dy) - radius
                                for layer, alpha in ((EDGE, edge * max(0.0, min(1.0, 0.5 - (d - px * 0.7) / px))),
                                                     (colour, max(0.0, min(1.0, 0.5 - d / px)))):
                                    r, g, b = [c * alpha + p * (1 - alpha) for c, p in zip(layer, (r, g, b))]
                                    a = alpha + a * (1 - alpha)
                    total[0] += r; total[1] += g; total[2] += b; total[3] += a
            n = samples * samples
            row.append(tuple(t / n for t in total))
        rows.append(row)
    return rows


def straight(pixel):
    """(r, g, b, a) 0..255 from a premultiplied-average pixel."""
    r, g, b, a = pixel
    if a <= 0:
        return 0, 0, 0, 0
    return min(255, int(r / a)), min(255, int(g / a)), min(255, int(b / a)), min(255, int(a * 255))


def solid_rows(size, samples=4):
    """For tiny icons halftone turns to a grid of noise, so draw the arc as one smooth gradient stroke and a lead dot."""
    px = 2.0 / size
    rows = []
    for y in range(size):
        row = []
        for x in range(size):
            total = [0.0, 0.0, 0.0, 0.0]
            lead_x, lead_y = CX + R * math.sin(LEAD), CY - R * math.cos(LEAD)
            for sy in range(samples):
                for sx in range(samples):
                    u = (x + (sx + 0.5) / samples) / size * 2 - 1
                    v = (y + (sy + 0.5) / samples) / size * 2 - 1
                    d, t = arc_distance(u, v)
                    layers = [(EDGE, 0.55 * max(0.0, min(1.0, 0.5 - (d - px * 0.8) / px))),
                              (mix(ROSE, PALE, t), max(0.0, min(1.0, 0.5 - d / px)))]
                    dd = math.hypot(u - lead_x, v - lead_y) - 0.15
                    layers += [(EDGE, 0.55 * max(0.0, min(1.0, 0.5 - (dd - px * 0.8) / px))),
                               (WHITE, max(0.0, min(1.0, 0.5 - dd / px)))]
                    r = g = b = a = 0.0
                    for colour, alpha in layers:
                        r, g, b = [c * alpha + p * (1 - alpha) for c, p in zip(colour, (r, g, b))]
                        a = alpha + a * (1 - alpha)
                    total[0] += r; total[1] += g; total[2] += b; total[3] += a
            row.append(tuple(t / samples ** 2 for t in total))
        rows.append(row)
    return rows


def icon_rows(size, samples):
    return solid_rows(size, samples) if size < 56 else rasterise(mark_dots(), size, size, samples)


def photo_rows(size):
    """Rows of '#rrggbb' for tkinter's PhotoImage.put, the mark on the window's dark background."""
    rows = icon_rows(size, 3)
    out = []
    for row in rows:
        line = []
        for pixel in row:
            r, g, b, a = straight(pixel)
            line.append('#%02x%02x%02x' % mix(BG, (r, g, b), a / 255))
        out.append(line)
    return out


def ico_png(path, size):
    """PNG bytes of the largest picture in our .ico, made `size` pixels wide. Drawing the mark anew takes 0.2 s."""
    with open(path, 'rb') as f:
        data = f.read()
    width = data[6]
    start = struct.unpack('<I', data[18:22])[0] + 40

    def pixel(x, y):
        at = start + ((width - 1 - y) * width + x) * 4
        return data[at + 2], data[at + 1], data[at], data[at + 3]
    raw = b''
    for row in range(size):
        raw += b'\0'
        v = min(width - 1, max(0, (row + 0.5) * width / size - 0.5))
        for column in range(size):
            u = min(width - 1, max(0, (column + 0.5) * width / size - 0.5))
            x, y, right, down = int(u), int(v), u % 1, v % 1
            near = [(pixel(min(x + i, width - 1), min(y + j, width - 1)), (right if i else 1 - right) * (down if j else 1 - down)) for i in (0, 1) for j in (0, 1)]
            alpha = sum(p[3] * share for p, share in near)
            raw += bytes([*(round(sum(p[c] * p[3] * share for p, share in near) / alpha) if alpha else 0 for c in range(3)), round(alpha)])
    return png_bytes(raw, size, size, 6)


def write_ico(path, sizes=(48, 32, 16)):
    """A multi-size .ico with real transparency."""
    images = []
    for size in sizes:
        rows = icon_rows(size, 4)
        body = b''.join(b''.join(bytes((c[2], c[1], c[0], c[3])) for c in map(straight, row)) for row in reversed(rows))
        mask = bytes(size * ((size + 31) // 32 * 4))
        head = struct.pack('<IiiHHIIiiII', 40, size, size * 2, 1, 32, 0, len(body) + len(mask), 0, 0, 0, 0)
        images.append((size, head + body + mask))
    offset = 6 + 16 * len(images)
    directory, blob = b'', b''
    for size, data in images:
        directory += struct.pack('<BBBBHHII', size, size, 0, 0, 1, 32, len(data), offset + len(blob))
        blob += data
    with open(path, 'wb') as f:
        f.write(struct.pack('<HHH', 0, 1, len(images)) + directory + blob)


def home_dots():
    """The mark filling a home-screen tile: centred on the arc with room for the corner rounding."""
    return [(x * 0.98, (y - CY) * 0.98, r * 0.98, c) for x, y, r, c in mark_dots()]


def write_home_icons(folder):
    """The phone's home-screen icon: apple-touch-icon.png (opaque, iOS rounds the corners) and icon.svg, on the page's black."""
    dots = home_dots()
    rows = rasterise(dots, 180, 180, 3)
    raw = b''.join(b'\x00' + bytes(v for pixel in row for v in mix(PAGE_BG, straight(pixel)[:3], straight(pixel)[3] / 255)) for row in rows)
    write_png_rows(os.path.join(folder, 'apple-touch-icon.png'), raw, 180, 180, 2)
    circles = ''.join('<circle cx="%.1f" cy="%.1f" r="%.1f" fill="#%02x%02x%02x"/>' % ((x + 1) * 90, (y + 1) * 90, r * 90, *c)
                      for x, y, r, c in dots)
    with open(os.path.join(folder, 'icon.svg'), 'w') as f:
        f.write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180"><rect width="180" height="180" fill="#0a0a0b"/>'
                '<g stroke="#101018" stroke-opacity=".5" stroke-width="1">' + circles + '</g></svg>\n')


def png_bytes(raw, width, height, colour_type):
    """A PNG from its rows, each starting with a 0 byte; colour_type 6 is RGBA."""
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, colour_type, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))


def write_png_rows(path, raw, width, height, colour_type):
    with open(path, 'wb') as f:
        f.write(png_bytes(raw, width, height, colour_type))


def write_png(path, width=480, height=560):
    """The lockup (mark + FORESIGHT) as a transparent PNG, for the README or any page."""
    rows = rasterise(lockup_dots(), width, height, 3)
    raw = b''.join(b'\x00' + bytes(v for pixel in row for v in straight(pixel)) for row in rows)
    write_png_rows(path, raw, width, height, 6)


if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    write_ico(os.path.join(here, 'light-show.ico'))
    os.makedirs(os.path.join(here, '..', 'docs'), exist_ok=True)
    write_png(os.path.join(here, '..', 'docs', 'foresight-logo.png'))
    write_home_icons(os.path.join(here, '..', 'modules', 'web'))
