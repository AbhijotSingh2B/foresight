"""What the helper writes to the show: JSON messages and samples (see helper.py for the format)."""
import json
import struct
import sys
import threading

stop = threading.Event()
out = sys.stdout.buffer


def send(kind, payload):
    out.write(struct.pack('<BI', kind, len(payload)) + payload)
    out.flush()


def send_json(**fields):
    send(1, json.dumps(fields).encode('utf-8'))
