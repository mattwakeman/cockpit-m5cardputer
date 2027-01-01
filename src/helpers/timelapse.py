# SPDX-License-Identifier: LGPL-2.1-or-later
"""Take time lapses with the camera, and pack them for downloading.

A time lapse is a transient user unit, so that it goes on after the page is
closed. Each has its own directory in ~/Pictures/timelapse.
"""

import glob
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import time
import zipfile

UNIT = "cockpit-m5cardputer-timelapse.service"
BASE = os.path.expanduser("~/Pictures/timelapse")
NAME = re.compile(r"\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d")
VIDEO_RATE = 24  # pictures per second, also shown on the page
MAX_PICTURES = 99999
MAX_AVI = 0xffffffff
KEEP_FREE = 1024 ** 3
START_TIME = 4  # seconds in which a camera problem shows up


def run(*args, check=True):
    env = dict(os.environ, LC_ALL="C")
    env.setdefault("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
    result = subprocess.run(args, env=env, text=True, stdin=subprocess.DEVNULL, capture_output=True)
    if check and result.returncode:
        sys.exit(result.stderr.strip() or f"{args[0]} failed")
    return result.stdout


def running():
    """Return the name of the time lapse in progress, or None."""
    out = run("systemctl", "--user", "show", "-p", "ActiveState", "-p", "Description", UNIT, check=False)
    state = dict(line.split("=", 1) for line in out.splitlines() if "=" in line)
    return state.get("Description") if state.get("ActiveState") in ("active", "activating") else None


def directory(name):
    path = os.path.join(BASE, name)
    if not NAME.fullmatch(name) or not os.path.isdir(path):
        sys.exit("This time lapse no longer exists")
    return path


def pictures(path):
    return sorted(glob.glob(path + "/[0-9]*.jpg"))


def read_settings(path):
    try:
        with open(path + "/settings.json", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def list_all():
    lapses = []
    for name in sorted(os.listdir(BASE), reverse=True) if os.path.isdir(BASE) else []:
        path = os.path.join(BASE, name)
        if NAME.fullmatch(name) and os.path.isdir(path):
            files = pictures(path)
            lapses.append({
                "name": name,
                "pictures": len(files),
                "planned": read_settings(path).get("pictures"),
                "size": sum(os.path.getsize(file) for file in files),
            })
    print(json.dumps({"lapses": lapses, "running": running()}))


def start(interval, count, width, height):
    interval, count, width, height = int(interval), int(count), int(width), int(height)
    if interval < 1 or not 1 <= count <= MAX_PICTURES:
        sys.exit("These settings are not possible")
    if running():
        sys.exit("A time lapse is already running")
    if not shutil.which("rpicam-still"):
        sys.exit("rpicam-still is not installed")
    os.makedirs(BASE, exist_ok=True)
    # a detailed picture takes about half a byte per pixel
    if count * width * height // 2 > shutil.disk_usage(BASE).free - KEEP_FREE:
        sys.exit("There is not enough free space for this many pictures")

    name = time.strftime("%Y-%m-%d_%H-%M-%S")
    path = os.path.join(BASE, name)
    os.mkdir(path)
    with open(path + "/settings.json", "w", encoding="utf-8") as f:
        json.dump({"interval": interval, "pictures": count, "width": width, "height": height}, f)
    log = path + "/camera.log"
    run("systemd-run", "--user", "--collect", f"--unit={UNIT}", f"--description={name}",
        "--expand-environment=no", f"--property=StandardError=append:{log}",
        "--setenv=LIBCAMERA_LOG_LEVELS=*:ERROR",
        # the camera is mounted upside down
        "rpicam-still", "--nopreview", "--verbose", "0", "--rotation", "180", "--quality", "90",
        "--width", str(width), "--height", str(height),
        "--timelapse", str(interval * 1000), "--timeout", str(interval * count * 1000 + interval * 500),
        "--output", path + "/%05d.jpg")

    end = time.monotonic() + START_TIME
    while time.monotonic() < end:
        time.sleep(0.5)
        if pictures(path):
            return
        if not running():
            with open(log, encoding="utf-8", errors="replace") as f:
                problem = f.read().strip()
            delete(name)
            sys.exit(problem or "The camera stopped")


def stop():
    run("systemctl", "--user", "stop", UNIT, check=False)


def whole_pictures(path):
    """Leave out a picture that was cut off when the time lapse was stopped."""
    for file in pictures(path):
        with open(file, "rb") as f:
            data = f.read()
        if data.startswith(b"\xff\xd8") and data.rstrip(b"\0").endswith(b"\xff\xd9"):
            yield file, data


def chunk(kind, data):
    return kind + struct.pack("<I", len(data)) + data + b"\0" * (len(data) % 2)


def write_avi(out, frames, width, height):
    """Write JPEG pictures as a Motion JPEG video, without encoding them again."""
    def header(count, largest):
        main_header = struct.pack("<14I", 1000000 // VIDEO_RATE, largest * VIDEO_RATE, 0, 0x10, count, 0, 1,
                                  largest, width, height, 0, 0, 0, 0)
        stream = struct.pack("<4s4sIHHIIIIIIII4H", b"vids", b"MJPG", 0, 0, 0, 0, 1, VIDEO_RATE, 0, count,
                             largest, 0xffffffff, 0, 0, 0, width, height)
        picture = struct.pack("<IiiHH4sIiiII", 40, width, height, 1, 24, b"MJPG", width * height * 3, 0, 0, 0, 0)
        streams = chunk(b"LIST", b"strl" + chunk(b"strh", stream) + chunk(b"strf", picture))
        return chunk(b"LIST", b"hdrl" + chunk(b"avih", main_header) + streams)

    size = len(header(0, 0))
    out.write(b"\0" * (12 + size + 12))  # written at the end, when the sizes are known
    index = bytearray()
    largest = 0
    position = 4  # in the list of pictures, which starts with its name
    for data in frames:
        part = chunk(b"00dc", data)
        index += struct.pack("<4sIII", b"00dc", 0x10, position, len(data))
        position += len(part)
        largest = max(largest, len(data))
        if 12 + size + 8 + position + 8 + len(index) > MAX_AVI:
            sys.exit("This time lapse is too large for a video. Save the pictures instead.")
        out.write(part)
    out.write(chunk(b"idx1", bytes(index)))
    total = out.tell()
    out.seek(0)
    out.write(b"RIFF" + struct.pack("<I", total - 8) + b"AVI " + header(len(index) // 16, largest) +
              b"LIST" + struct.pack("<I", position) + b"movi")


def pack(name, kind):
    """Make a video or a ZIP file, and print its path."""
    path = directory(name)
    if running() == name:
        sys.exit("This time lapse is still running")
    target = f"{path}/timelapse_{name}.{kind}"
    if not os.path.exists(target):
        if not pictures(path):
            sys.exit("This time lapse has no pictures")
        if sum(map(os.path.getsize, pictures(path))) > shutil.disk_usage(path).free - KEEP_FREE:
            sys.exit("There is not enough free space on the device to prepare the file")
        partial = target + ".part"
        try:
            with open(partial, "wb") as f:
                if kind == "avi":
                    settings = read_settings(path)
                    write_avi(f, (data for _file, data in whole_pictures(path)), settings["width"], settings["height"])
                else:
                    with zipfile.ZipFile(f, "w") as archive:
                        for file, data in whole_pictures(path):
                            archive.writestr(os.path.basename(file), data)
            os.replace(partial, target)
        finally:
            if os.path.exists(partial):
                os.unlink(partial)
    print(json.dumps(target))


def delete(name):
    path = directory(name)
    if running() == name:
        sys.exit("This time lapse is still running")
    # only what this script made, in case something else was put there
    for pattern in ("[0-9]*.jpg*", "settings.json", "camera.log", "timelapse_*.avi*", "timelapse_*.zip*"):
        for file in glob.glob(f"{path}/{pattern}"):
            os.unlink(file)
    try:
        os.rmdir(path)
    except OSError:
        sys.exit(f"The pictures were deleted, but {path} contains other files")


def main(action, *args):
    if action == "pack" and args[1] not in ("avi", "zip"):
        sys.exit("Unknown file type")
    {"list": list_all, "start": start, "stop": stop, "pack": pack, "delete": delete}[action](*args)


if __name__ == "__main__":
    main(*sys.argv[1:])
