# SPDX-License-Identifier: LGPL-2.1-or-later
"""Stream the built-in screen to stdout and replay key presses from stdin.

Each message on stdout is a HEADER and a payload:
  type 1, picture: width, height, first row, row count, bits per pixel,
                   then the changed rows, without padding
  type 2, problem: length of a UTF-8 text in the first field, then the text

Each key event on stdin is a KEY: Linux key code, then 1 (down) or 0 (up).
"""

import glob
import os
import select
import signal
import struct
import sys
import time

ROOT = os.environ.get("CP0_ROOT", "")  # only set by tests
HEADER = struct.Struct("<BxHHHHH")
KEY = struct.Struct("<HB")
INPUT_EVENT = struct.Struct("<qqHHi")  # struct input_event on 64-bit Linux
EV_SYN, EV_KEY = 0, 1

PANEL = {320, 170}
KEYBOARD = "tca8418"
FRAME_INTERVAL = 1 / 15
ACTIVE_INTERVAL = 1 / 30  # for a moment after a key press
ACTIVE_TIME = 2


def read_text(path):
    with open(path) as f:
        return f.read().strip()


def find_framebuffer():
    """Return device path, width, height, stride and bits per pixel."""
    found = []
    for path in sorted(glob.glob(ROOT + "/sys/class/graphics/fb[0-9]*")):
        width, height = map(int, read_text(path + "/virtual_size").split(","))
        found.append(({width, height} != PANEL, path, width, height))
    if not found:
        raise OSError("This device has no framebuffer")
    _, path, width, height = min(found)
    bpp = int(read_text(path + "/bits_per_pixel"))
    if bpp not in (16, 32):
        raise OSError(f"Unsupported screen format: {bpp} bits per pixel")
    stride = int(read_text(path + "/stride"))
    return ROOT + "/dev/" + os.path.basename(path), width, height, stride, bpp


def find_keyboard():
    for path in glob.glob(ROOT + "/sys/class/input/event*"):
        if KEYBOARD in read_text(path + "/device/name").lower():
            return ROOT + "/dev/input/" + os.path.basename(path)
    raise OSError("The built-in keyboard was not found")


class Keyboard:
    """Writes key events to the keyboard's device, like real key presses."""

    def __init__(self):
        self.fd = None
        self.held = set()

    def send(self, code, down):
        if self.fd is None:
            self.fd = os.open(find_keyboard(), os.O_WRONLY)
        sec, nsec = divmod(time.time_ns(), 10**9)
        os.write(self.fd, INPUT_EVENT.pack(sec, nsec // 1000, EV_KEY, code, down)
                 + INPUT_EVENT.pack(sec, nsec // 1000, EV_SYN, 0, 0))
        (self.held.add if down else self.held.discard)(code)

    def release_all(self):
        for code in list(self.held):
            self.send(code, 0)


def changed_rows(old, new, row_bytes):
    """Return the first changed row and the row after the last changed one."""
    if old == new:
        return None
    rows = range(len(new) // row_bytes)

    def differs(y):
        return old[y * row_bytes:(y + 1) * row_bytes] != new[y * row_bytes:(y + 1) * row_bytes]

    return next(filter(differs, rows)), next(filter(differs, reversed(rows))) + 1


def write(data):
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def stream(keyboard):
    path, width, height, stride, bpp = find_framebuffer()
    row_bytes = width * bpp // 8
    previous = b""
    active_until = 0
    keys = b""

    with open(path, "rb", buffering=0) as screen:
        while True:
            picture = os.pread(screen.fileno(), stride * height, 0)
            if stride != row_bytes:
                picture = b"".join(picture[y * stride:y * stride + row_bytes] for y in range(height))
            if len(picture) != row_bytes * height:
                raise OSError("The screen could not be read completely")
            rows = changed_rows(previous, picture, row_bytes)
            if rows:
                first, end = rows
                write(HEADER.pack(1, width, height, first, end - first, bpp)
                      + picture[first * row_bytes:end * row_bytes])
                previous = picture

            interval = ACTIVE_INTERVAL if time.monotonic() < active_until else FRAME_INTERVAL
            if not select.select([0], [], [], interval)[0]:
                continue
            data = os.read(0, 4096)
            if not data:
                return  # the page was closed
            keys += data
            usable = len(keys) - len(keys) % KEY.size
            try:
                for code, down in KEY.iter_unpack(keys[:usable]):
                    keyboard.send(code, down)
            except OSError as e:
                text = str(e).encode()
                write(HEADER.pack(2, len(text), 0, 0, 0, 0) + text)
            keys = keys[usable:]
            active_until = time.monotonic() + ACTIVE_TIME


def main():
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    keyboard = Keyboard()
    try:
        stream(keyboard)
    except BrokenPipeError:
        os._exit(0)
    except OSError as e:
        sys.exit(str(e))
    finally:
        # never leave a key stuck on the device
        keyboard.release_all()


if __name__ == "__main__":
    main()
