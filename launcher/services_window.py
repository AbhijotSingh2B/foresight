"""A small window for the light show's connected services: status, and Start / Stop / Restart for each.

Plain tkinter and the standard library only (no packages): run it with the same Python the audio helper uses.
It talks to the show server on this PC over its /live web socket, so it only shows and controls what the server
already exposes (messages `setup` for the list, `service` for the buttons). It stays open while the show restarts.

  pythonw launcher\\services_window.py [--port 4100]      the window
  python  launcher\\services_window.py --once [--port N]  print the services as JSON and exit (used by the tests)
"""
import base64
import json
import os
import socket
import struct
import sys
import threading
import time


class WebSocket:
    """The least web socket client needed: text frames in and out, binary frames skipped, pings answered."""

    def __init__(self, host, port, path='/live', timeout=5):
        self.sock = socket.create_connection((host, port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        # No Origin header: the server accepts that from this PC only (loopback), and rejects it from anywhere else.
        request = f'GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n'
        self.sock.sendall(request.encode())
        head = b''
        while b'\r\n\r\n' not in head:
            chunk = self.sock.recv(1024)
            if not chunk:
                raise ConnectionError('closed during handshake')
            head += chunk
        header, _, self.buffer = head.partition(b'\r\n\r\n')
        if b' 101 ' not in header.split(b'\r\n')[0] + b' ':
            raise ConnectionError(header.split(b'\r\n')[0].decode(errors='replace'))
        self.sock.settimeout(None)

    def _read(self, n):
        while len(self.buffer) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError('closed')
            self.buffer += chunk
        data, self.buffer = self.buffer[:n], self.buffer[n:]
        return data

    def send_text(self, text):
        self._send(0x1, text.encode())

    def _send(self, opcode, payload):
        mask = os.urandom(4)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        n = len(payload)
        head = bytes([0x80 | opcode])
        head += bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + struct.pack('>H', n)
        self.sock.sendall(head + mask + masked)

    def receive(self):
        """The next text message, or None after a close. Binary frames (the strip pictures) are read and dropped."""
        text = b''
        while True:
            b1, b2 = self._read(2)
            opcode, n = b1 & 0x0F, b2 & 0x7F
            if n == 126:
                n = struct.unpack('>H', self._read(2))[0]
            elif n == 127:
                n = struct.unpack('>Q', self._read(8))[0]
            payload = self._read(n)
            if opcode == 0x8:
                return None
            if opcode == 0x9:
                self._send(0xA, payload)
            elif opcode in (0x1, 0x0):
                text += payload
                if b1 & 0x80:
                    return text.decode()

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


def read_services(host, port, wait=6):
    """Connects, waits for the first checklist and returns its services list (for --once)."""
    ws = WebSocket(host, port)
    ws.sock.settimeout(wait)
    try:
        while True:
            text = ws.receive()
            if text is None:
                return []
            message = json.loads(text)
            setup = message.get('setup') if message.get('type') in ('hello', 'setup') else None
            if setup is not None:
                return setup.get('services', [])
    finally:
        ws.close()


STATE_WORDS = {'running': 'Running', 'stopped': 'Stopped', 'problem': 'Problem', 'missing': 'Not installed'}
STATE_COLOURS = {'running': '#1f8f4e', 'stopped': '#6b7280', 'problem': '#c0392b', 'missing': '#6b7280'}
VERBS = [('start', 'Start'), ('stop', 'Stop'), ('restart', 'Restart')]


def run_window(host, port):
    import tkinter as tk
    from tkinter import ttk

    root = tk.Tk()
    root.title('Light show services')
    root.geometry('560x430')
    root.minsize(460, 300)
    top = ttk.Label(root, text='Connecting to the show...', padding=(12, 10))
    top.pack(fill='x')
    body = ttk.Frame(root, padding=(12, 0, 12, 12))
    body.pack(fill='both', expand=True)
    rows = {}
    state = {'ws': None, 'services': None, 'alive': True}

    def send(service_id, action):
        ws = state['ws']
        if ws:
            try:
                ws.send_text(json.dumps({'type': 'service', 'id': service_id, 'action': action}))
            except OSError:
                pass

    def paint():
        services = state['services']
        if services is None:
            for row in rows.values():
                row['frame'].destroy()
            rows.clear()
            return
        top.config(text='The show is running. Each service can be started, stopped or restarted on its own.' if services else 'Connected, but the show reports no services.')
        shape = [s['id'] for s in services]
        if shape != list(rows):
            for row in rows.values():
                row['frame'].destroy()
            rows.clear()
            for s in services:
                frame = ttk.Frame(body, padding=(0, 6))
                frame.pack(fill='x')
                head = ttk.Frame(frame)
                head.pack(fill='x')
                name = ttk.Label(head, text=s['name'], font=('Segoe UI', 10, 'bold'))
                name.pack(side='left')
                badge = tk.Label(head, fg='white', padx=6, font=('Segoe UI', 9))
                badge.pack(side='left', padx=8)
                detail = ttk.Label(frame, foreground='#555555', wraplength=520)
                detail.pack(fill='x')
                bar = ttk.Frame(frame)
                bar.pack(fill='x', pady=(4, 0))
                buttons = {}
                for verb, label in VERBS:
                    b = ttk.Button(bar, text=label, command=lambda i=s['id'], v=verb: send(i, v))
                    b.pack(side='left', padx=(0, 6))
                    buttons[verb] = b
                ttk.Separator(body).pack(fill='x')
                rows[s['id']] = {'frame': frame, 'badge': badge, 'detail': detail, 'buttons': buttons}
        for s in services:
            row = rows[s['id']]
            row['badge'].config(text=STATE_WORDS.get(s['state'], s['state']), bg=STATE_COLOURS.get(s['state'], '#6b7280'))
            row['detail'].config(text=('Working... ' if s.get('busy') else '') + s.get('detail', ''))
            for verb, b in row['buttons'].items():
                b.state(['!disabled'] if verb in s.get('actions', []) and not s.get('busy') else ['disabled'])
                if verb == 'start' and s['state'] == 'running':
                    b.state(['disabled'])
                if verb == 'stop' and s['state'] in ('stopped', 'missing'):
                    b.state(['disabled'])

    def lost(message):
        state['services'] = None
        top.config(text=message)
        paint()

    def listen():
        while state['alive']:
            try:
                ws = WebSocket(host, port)
                state['ws'] = ws
                while state['alive']:
                    text = ws.receive()
                    if text is None:
                        break
                    message = json.loads(text)
                    if message.get('type') in ('hello', 'setup') and message.get('setup') is not None:
                        state['services'] = message['setup'].get('services', [])
                        root.after(0, paint)
            except (OSError, ConnectionError, ValueError):
                pass
            state['ws'] = None
            if state['alive']:
                root.after(0, lambda: lost('The show is not running (or is restarting). Waiting for it...'))
                time.sleep(2)

    threading.Thread(target=listen, daemon=True).start()

    def close():
        state['alive'] = False
        if state['ws']:
            state['ws'].close()
        root.destroy()

    root.protocol('WM_DELETE_WINDOW', close)
    root.mainloop()


def main(argv):
    port = int(argv[argv.index('--port') + 1]) if '--port' in argv else int(os.environ.get('LIGHT_SHOW_PORT', '4100'))
    if '--once' in argv:
        print(json.dumps(read_services('127.0.0.1', port)))
        return 0
    run_window('127.0.0.1', port)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
