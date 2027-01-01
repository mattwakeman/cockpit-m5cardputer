# SPDX-License-Identifier: LGPL-2.1-or-later
"""Read and change the screen's brightness, the 5 V outputs and the volume.

Every action ends by printing the new state as JSON.
"""

import glob
import json
import os
import re
import subprocess
import sys

ROOT = os.environ.get("CP0_ROOT", "")  # only set by tests
LEDS = ROOT + "/sys/class/leds"  # the kernel treats the 5 V outputs as LEDs
OUTPUTS = ("grove_5v_out", "ext_5v_out")
SINK = "@DEFAULT_SINK@"
LAUNCHER_UNIT = "APPLaunch.service"
MIN_BRIGHTNESS = 5  # percent; the screen must stay readable


def run(*args):
    env = dict(os.environ, LC_ALL="C")
    env.setdefault("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
    try:
        result = subprocess.run(args, env=env, text=True, stdin=subprocess.DEVNULL, capture_output=True, timeout=15)
    except subprocess.TimeoutExpired:
        sys.exit(f"{args[0]} did not answer")
    if result.returncode:
        sys.exit(result.stderr.strip() or f"{args[0]} failed")
    return result.stdout


def read_number(path):
    try:
        with open(path) as f:
            return int(f.read())
    except (OSError, ValueError):
        return None


def write_number(path, number):
    with open(path, "w") as f:
        f.write(str(number))


def backlight():
    return next(iter(sorted(glob.glob(ROOT + "/sys/class/backlight/*"))), None)


def read_brightness():
    path = backlight()
    value = path and read_number(path + "/brightness")
    highest = path and read_number(path + "/max_brightness")
    return None if value is None or not highest else round(value * 100 / highest)


def read_volume():
    try:
        volume = re.search(r"(\d+)%", run("pactl", "get-sink-volume", SINK))
        muted = run("pactl", "get-sink-mute", SINK)
    except (OSError, SystemExit):
        return None  # there is no sound; the other controls still work
    return volume and {"percent": int(volume[1]), "muted": "yes" in muted}


def state():
    values = {name: read_number(f"{LEDS}/{name}/brightness") for name in OUTPUTS}
    return {
        "brightness": read_brightness(),
        "outputs": {name: value > 0 for name, value in values.items() if value is not None},
        "volume": read_volume(),
    }


def set_brightness(percent):
    path = backlight()
    highest = path and read_number(path + "/max_brightness")
    if not highest:
        sys.exit("The screen's brightness cannot be changed")
    percent = min(100, max(MIN_BRIGHTNESS, int(percent)))
    write_number(path + "/brightness", max(1, round(highest * percent / 100)))


def set_output(name, value):
    if name not in OUTPUTS:
        sys.exit("Unknown output")
    path = f"{LEDS}/{name}"
    write_number(path + "/brightness", (read_number(path + "/max_brightness") or 1) if value == "on" else 0)


def set_volume(percent):
    run("pactl", "set-sink-volume", SINK, f"{min(100, max(0, int(percent)))}%")


def set_mute(value):
    run("pactl", "set-sink-mute", SINK, "1" if value == "on" else "0")


def restart_launcher():
    run("systemctl", "--user", "restart", LAUNCHER_UNIT)


def main(action, *args):
    actions = {
        "read": lambda: None,
        "brightness": set_brightness,
        "output": set_output,
        "volume": set_volume,
        "mute": set_mute,
        "restart-launcher": restart_launcher,
    }
    try:
        actions[action](*args)
    except OSError as e:
        sys.exit(f"The device did not accept the change: {e.strerror}")
    print(json.dumps(state()))


if __name__ == "__main__":
    main(*sys.argv[1:])
