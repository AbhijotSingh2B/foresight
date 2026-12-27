"""The web socket to the show server on this PC, for Foresight and the tray icon. Standard library only."""
import base64
import os
import socket
import struct


def window_title(port):
    """The title of the Foresight window, which the tray icon finds it by. The usual port is left out."""
    return 'Foresight' if port == 4100 else f'Foresight (port {port})'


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
