# SPDX-License-Identifier: LGPL-2.1-or-later
"""Print sensor readings as one JSON object per line, until stopped."""

import glob
import json
import math
import os
import sys
import time

ROOT = os.environ.get("CP0_ROOT", "")  # only set by tests
INTERVAL = 0.2
SLOW_EVERY = 5  # battery and temperature change slowly

# IIO channel type: name, factor from the kernel's unit to the one shown
MOTION = {
    "accel": ("acceleration", 1),  # m/s²
    "anglvel": ("rotation", 180 / math.pi),  # rad/s to °/s
    "magn": ("magnetic", 100),  # gauss to µT
}


# How these chips are mounted: their axes to x right, y to the top edge of the
# screen, z out of it. Taken from ZeroDesk (MIT, © 2026 ZeroDesk authors).
MOUNTING = {
    "bmi270": lambda x, y, z: [y, -x, z],
    "bmm150": lambda x, y, z: [y, x, -z],
}


def read_text(path):
    try:
        with open(path) as f:
            return f.read().strip()
    except OSError:
        return None


def read_number(path):
    try:
        return float(read_text(path))
    except (TypeError, ValueError):
        return None


def find_motion():
    """Map each available reading to its IIO device directory."""
    found = {}
    for path in sorted(glob.glob(ROOT + "/sys/bus/iio/devices/iio:device*")):
        for kind in MOTION:
            if os.path.exists(f"{path}/in_{kind}_x_raw"):
                found.setdefault(kind, path)
    return found


def read_motion(kind, path):
    factor = MOTION[kind][1]
    values = []
    for axis in "xyz":
        raw = read_number(f"{path}/in_{kind}_{axis}_raw")
        scale = read_number(f"{path}/in_{kind}_scale")
        if scale is None:
            scale = read_number(f"{path}/in_{kind}_{axis}_scale")
        if raw is None or scale is None:
            return None
        values.append(round(raw * scale * factor, 2))
    mounting = MOUNTING.get((read_text(path + "/name") or "").lower())
    return mounting(*values) if mounting else values


def read_battery():
    for path in sorted(glob.glob(ROOT + "/sys/class/power_supply/*")):
        if read_text(path + "/type") != "Battery":
            continue

        def scaled(name, divisor, path=path):
            value = read_number(f"{path}/{name}")
            return None if value is None else round(value / divisor, 2)

        return {
            "percent": read_number(path + "/capacity"),
            "status": read_text(path + "/status"),
            "volts": scaled("voltage_now", 1e6),
            "milliamps": scaled("current_now", 1e3),
            "celsius": scaled("temp", 10),
        }
    return None


def read_cpu_temperature():
    value = read_number(ROOT + "/sys/class/thermal/thermal_zone0/temp")
    return None if value is None else round(value / 1000, 1)


def main():
    motion = find_motion()
    slow = {}
    count = 0
    while True:
        if count % SLOW_EVERY == 0:
            slow = {"battery": read_battery(), "cpu": read_cpu_temperature()}
        count += 1
        reading = {MOTION[kind][0]: read_motion(kind, path) for kind, path in motion.items()}
        print(json.dumps({**slow, **reading}), flush=True)
        time.sleep(INTERVAL)


if __name__ == "__main__":
    try:
        main()
    except (BrokenPipeError, KeyboardInterrupt):
        os._exit(0)
    except OSError as e:
        sys.exit(str(e))
