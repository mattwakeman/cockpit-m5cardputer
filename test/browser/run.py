#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Run pages.js against dist/ in a real Cockpit, on a simulated CardputerZero.

Needs root. It installs and removes small test packages with apt, one of them in
place of this extension if that is installed, so use a container or another machine that does not matter.
"""

import contextlib
import hashlib
import json
import math
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
DIST = HERE.parents[1] / "dist"
PORT = 9110
APPS = "usr/share/APPLaunch/applications"
TEST_APP = "cockpit-m5cardputer-testapp"
EXTENSION = "cockpit-m5cardputer"
BROKEN_APP = "cockpit-m5cardputer-broken"  # the store has another package in its place
WIDTH, HEIGHT = 320, 170

FILES = {
    "dev/input/event2": "",
    "sys/class/graphics/fb0/bits_per_pixel": "16",
    "sys/class/graphics/fb0/stride": str(WIDTH * 2),
    "sys/class/graphics/fb0/virtual_size": f"{WIDTH},{HEIGHT}",
    "sys/class/input/event2/device/name": "tca8418c",
    "sys/class/power_supply/bq27220-0/type": "Battery",
    "sys/class/power_supply/bq27220-0/capacity": "76",
    "sys/class/power_supply/bq27220-0/status": "Discharging",
    "sys/class/thermal/thermal_zone0/temp": "48312",
    "sys/bus/iio/devices/iio:device0/name": "bmi270",
    "sys/bus/iio/devices/iio:device0/in_accel_scale": "0.001",
    "sys/bus/iio/devices/iio:device0/in_anglvel_scale": "0.001",
    "sys/bus/iio/devices/iio:device1/name": "bmm150",
    "sys/bus/iio/devices/iio:device1/in_magn_scale": "0.00001",
    "sys/class/backlight/backlight/brightness": "50",
    "sys/class/backlight/backlight/max_brightness": "100",
    "sys/class/leds/grove_5v_out/brightness": "1",
    "sys/class/leds/ext_5v_out/brightness": "0",
    f"{APPS}/demo.desktop": "[Desktop Entry]\nType=Application\nName=Demo Game\nExec=/opt/demo\n",
}

# stand-ins for programs that need the real device; {launched} and {lapse} say what runs, {sound} holds the volume
PROGRAMS = {
    # pictures of a realistic size matter: with small ones it always stops when told to
    "rpicam-vid": """while [ $# -gt 0 ]; do
    case "$1" in
    --width) width=$2;;
    --height) height=$2;;
    esac
    shift
done
exec ffmpeg -loglevel error -re -f lavfi -i "testsrc2=s=${{width}}x$height:r=15" -c:v mjpeg -q:v 5 -f mjpeg -""",
    # a picture at once, and then the others
    "rpicam-still": """while [ $# -gt 0 ]; do
    case "$1" in
    --output) output=$2;;
    --width) width=$2;;
    --height) height=$2;;
    --timelapse) interval=$2;;
    --timeout) count=$(($2 / interval));;
    esac
    shift
done
exec ffmpeg -loglevel error -re -f lavfi -i "testsrc=s=${{width}}x$height:r=1000/$interval" \\
    -frames:v $count -start_number 0 "$output\"""",
    # apps only leave a note; a time lapse runs
    "systemd-run": """case "$*" in
*timelapse*)
    for argument; do
        case "$argument" in
        --description=*) echo "${{argument#*=}}" > {lapse};;
        esac
    done
    while [ "${{1#-}}" != "$1" ]; do shift; done
    "$@" > /dev/null 2>&1 & echo $! > {lapse}.pid;;
*) echo demo > {launched};;
esac""",
    "systemctl": """case "$*" in
*show*timelapse*)
    if [ -s {lapse}.pid ] && kill -0 $(cat {lapse}.pid) 2> /dev/null; then
        printf 'ActiveState=active\\nDescription=%s\\n' "$(cat {lapse})"
    else echo ActiveState=inactive; fi;;
*restart*) : > {launched}.restarted;;
*stop*timelapse*) kill $(cat {lapse}.pid);;
*show*) [ -s {launched} ] && printf 'ActiveState=active\\nDescription=demo\\n' || echo ActiveState=inactive;;
*stop*) : > {launched};;
esac""",
    "pactl": """case "$1" in
get-sink-volume) echo "Volume: front-left: 26214 /  $(cat {sound} || echo 40%) / -23.88 dB";;
get-sink-mute) echo "Mute: no";;
set-sink-volume) echo "$3" > {sound};;
esac""",
}


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def replace(path, number):
    """Write in one step, so that a reader never sees an empty file."""
    new = path.with_name(path.name + "~")
    new.write_text(str(round(number)))
    new.replace(path)


def make_programs(directory, **files):
    for name, script in PROGRAMS.items():
        write(directory / name, "#!/bin/sh\n" + script.format(**files) + "\n")
        (directory / name).chmod(0o755)


def make_package(build, version, deb, name=TEST_APP):
    """A package, which adds an app to the launcher if it is the test app."""
    write(build / "DEBIAN/control",
          f"Package: {name}\nVersion: {version}\nArchitecture: all\nMaintainer: test <noreply@github.com>\n"
          "Description: Installed by a test of cockpit-m5cardputer\n")
    if name == TEST_APP:
        write(build / APPS / "testapp.desktop", "[Desktop Entry]\nType=Application\nName=Test App\nExec=/bin/true\n")
    subprocess.run(["dpkg-deb", "--root-owner-group", "--build", build, deb], check=True, stdout=subprocess.DEVNULL)


def make_store(store, build):
    """A store with an app that can be installed, and another whose download is broken."""
    store.mkdir()
    make_package(build / "old", "1", store / "old.deb")
    make_package(build / "broken", "1", store / "old-broken.deb", BROKEN_APP)
    deb = store / "testapp.deb"
    make_package(build / "new", "2", deb)

    make_package(build / "extension1", "0~git1", store / "old-extension.deb", EXTENSION)
    newest = store / f"{EXTENSION}.deb"
    make_package(build / "extension2", "0~git2", newest, EXTENSION)
    write(store / "version.json", json.dumps({
        "version": "0~git2", "sha256": hashlib.sha256(newest.read_bytes()).hexdigest()}))

    def entry(title, package):
        return {
            "title": title,
            "summary": "An app for testing",
            "version": "2",
            "download": {
                "package": package,
                "url": "https://github.com/CardputerZero/packages/releases/download/test/testapp.deb",
                "sha256": hashlib.sha256(deb.read_bytes()).hexdigest(),
                "size": deb.stat().st_size,
            },
        }
    write(store / "registry.json", json.dumps({
        "apps": [entry("Test App", TEST_APP), entry("Broken App", BROKEN_APP)],
    }))


def animate(root, stop):
    """Change the picture, and rock the device while its top edge points east."""
    iio = root / "sys/bus/iio/devices"
    start = time.monotonic()
    with open(root / "dev/fb0", "wb", buffering=0) as screen:
        while not stop.wait(0.05):
            now = time.monotonic() - start
            screen.seek(0)
            screen.write(round(now * 1000 % 65536).to_bytes(2, "little") * WIDTH * HEIGHT)
            angle = 0.25 * math.sin(now)
            readings = {
                "iio:device0/in_accel": (9.8 * math.sin(angle), 0, 9.8 * math.cos(angle), 0.001),
                "iio:device0/in_anglvel": (0, 0.25 * math.cos(now), 0, 0.001),
                "iio:device1/in_magn": (0.4 * math.sin(angle), -0.3, 0.4 * math.cos(angle), 0.00001),
            }
            for name, (*vector, scale) in readings.items():
                for axis, value in zip("xyz", vector):
                    replace(iio / f"{name}_{axis}_raw", value / scale)


def has_system_bus():
    with contextlib.suppress(FileNotFoundError):
        return subprocess.run(["dbus-send", "--system", "--print-reply", "--dest=org.freedesktop.DBus", "/",
                               "org.freedesktop.DBus.GetId"], capture_output=True).returncode == 0
    return False


def main():
    if os.geteuid() != 0:
        sys.exit("The browser test installs a package, so it needs root. Run it in a container.")
    if not (DIST / "manifest.json").exists():
        sys.exit("dist/ is missing: run make first")

    with tempfile.TemporaryDirectory(prefix="cockpit-m5cardputer-test-") as directory, contextlib.ExitStack() as cleanup:
        tmp = Path(directory)
        root = tmp / "root"
        for path, text in FILES.items():
            write(root / path, text)
        make_programs(tmp / "bin", launched=tmp / "launched", lapse=tmp / "lapse", sound=tmp / "sound")
        make_store(tmp / "store", tmp / "package")
        (tmp / "home").mkdir()
        (tmp / "data/cockpit").mkdir(parents=True)
        (tmp / "data/cockpit/m5cardputer").symlink_to(DIST)

        stop = threading.Event()
        animation = threading.Thread(target=animate, args=(root, stop))
        animation.start()
        cleanup.callback(animation.join)
        cleanup.callback(stop.set)

        def start(*command, **options):
            process = subprocess.Popen(command, **options)
            cleanup.callback(process.wait)
            cleanup.callback(process.terminate)

        if not has_system_bus():
            # containers have none, and Cockpit's bridge needs it
            Path("/run/dbus").mkdir(exist_ok=True)
            start("dbus-daemon", "--system", "--nofork", "--nopidfile", stderr=subprocess.DEVNULL)

        start("/usr/lib/cockpit/cockpit-ws", "--no-tls", "--address=127.0.0.1", f"--port={PORT}",
              "--local-session=cockpit-bridge",
              env=dict(os.environ, CP0_ROOT=str(root), TEST_STORE=str(tmp / "store"),
                       PATH=f"{tmp / 'bin'}:{os.environ['PATH']}", PYTHONPATH=str(HERE / "stubs"),
                       HOME=str(tmp / "home"),
                       XDG_DATA_HOME=str(tmp / "data")))

        # in case a failure leaves it installed
        cleanup.callback(subprocess.run, ["dpkg", "--purge", TEST_APP, BROKEN_APP, EXTENSION], capture_output=True)
        return subprocess.run(["node", HERE / "pages.js", f"http://127.0.0.1:{PORT}", root, tmp / "store"], timeout=180).returncode


if __name__ == "__main__":
    sys.exit(main())
