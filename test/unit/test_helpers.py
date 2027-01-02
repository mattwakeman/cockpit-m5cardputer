# SPDX-License-Identifier: LGPL-2.1-or-later
"""Tests for src/helpers, against a simulated device in a temporary directory."""

import hashlib
import importlib.util
import io
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

HELPERS = Path(__file__).parents[2] / "src/helpers"


def load(name, root=""):
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location(name, HELPERS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    with mock.patch.dict(os.environ, CP0_ROOT=str(root)):
        spec.loader.exec_module(module)
    return module


class DeviceCase(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)

    def write(self, path, content):
        path = self.root / path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content if isinstance(content, bytes) else content.encode())
        return path


class Screen(DeviceCase):
    def add_framebuffer(self, name, width, height, stride, content, bpp=16):
        base = f"sys/class/graphics/{name}"
        self.write(f"{base}/virtual_size", f"{width},{height}\n")
        self.write(f"{base}/stride", f"{stride}\n")
        self.write(f"{base}/bits_per_pixel", f"{bpp}\n")
        return self.write(f"dev/{name}", content)

    def start(self):
        process = subprocess.Popen([sys.executable, HELPERS / "screen.py"], stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   env=dict(os.environ, CP0_ROOT=str(self.root)))
        self.addCleanup(process.communicate)
        self.addCleanup(process.kill)
        return process

    def read_message(self, process):
        kind, *fields = struct.unpack("<BxHHHHH", process.stdout.read(12))
        size = fields[0] * fields[3] * fields[4] // 8 if kind == 1 else fields[0]
        return kind, fields, process.stdout.read(size)

    def test_prefers_builtin_panel(self):
        self.add_framebuffer("fb0", 1920, 1080, 3840, b"")
        self.add_framebuffer("fb1", 320, 170, 640, b"")
        self.assertEqual(load("screen", self.root).find_framebuffer(),
                         (f"{self.root}/dev/fb1", 320, 170, 640, 16))

    def test_sends_only_changed_rows_without_padding(self):
        # 2 pixels and 2 bytes of padding per row
        rows = [b"aaaa__", b"bbbb__", b"cccc__", b"dddd__"]
        path = self.add_framebuffer("fb0", 2, 4, 6, b"".join(rows))
        process = self.start()
        self.assertEqual(self.read_message(process), (1, [2, 4, 0, 4, 16], b"aaaabbbbccccdddd"))
        with open(path, "r+b") as f:
            f.seek(6)
            f.write(b"BBBB__CCCC")
        kind, (_, _, first, count, _), pixels = self.read_message(process)
        # both rows, possibly caught one after the other
        self.assertEqual((kind, first), (1, 1))
        self.assertEqual(pixels[:4], b"BBBB")
        self.assertIn(count, (1, 2))

    def test_keys_are_written_and_released_at_the_end(self):
        self.add_framebuffer("fb0", 2, 1, 4, b"aaaa")
        self.write("sys/class/input/event3/device/name", "tca8418c\n")
        device = self.write("dev/input/event3", b"")
        process = self.start()
        self.read_message(process)
        process.stdin.write(struct.pack("<HB", 30, 1))
        process.stdin.close()
        self.assertEqual(process.wait(timeout=5), 0)
        process.stdin = None
        events = [event[2:] for event in struct.iter_unpack("<qqHHi", device.read_bytes())]
        self.assertEqual(events, [(1, 30, 1), (0, 0, 0), (1, 30, 0), (0, 0, 0)])

    def test_missing_keyboard_is_reported_and_the_picture_continues(self):
        path = self.add_framebuffer("fb0", 2, 1, 4, b"aaaa")
        process = self.start()
        self.read_message(process)
        process.stdin.write(struct.pack("<HB", 30, 1))
        process.stdin.flush()
        kind, _, text = self.read_message(process)
        self.assertEqual((kind, text), (2, b"The built-in keyboard was not found"))
        path.write_bytes(b"bbbb")
        self.assertEqual(self.read_message(process)[0], 1)

    def test_no_framebuffer(self):
        process = self.start()
        _, err = process.communicate(timeout=5)
        self.assertEqual((process.returncode, err.strip()), (1, b"This device has no framebuffer"))


class Sensors(DeviceCase):
    def test_units(self):
        imu = "sys/bus/iio/devices/iio:device0"
        for axis, raw in zip("xyz", (0, 100, -200)):
            self.write(f"{imu}/in_accel_{axis}_raw", str(raw))
            self.write(f"{imu}/in_magn_{axis}_raw", str(raw))
        self.write(f"{imu}/in_accel_scale", "0.01")
        self.write(f"{imu}/in_magn_scale", "0.002")
        sensors = load("sensors", self.root)
        found = sensors.find_motion()
        self.assertEqual(set(found), {"accel", "magn"})
        self.assertEqual(sensors.read_motion("accel", found["accel"]), [0, 1, -2])
        self.assertEqual(sensors.read_motion("magn", found["magn"]), [0, 20, -40])

    def test_mounting(self):
        imu = "sys/bus/iio/devices/iio:device0"
        self.write(f"{imu}/name", "bmi270\n")
        self.write(f"{imu}/in_accel_scale", "1")
        for axis, raw in zip("xyz", (1, 2, 3)):
            self.write(f"{imu}/in_accel_{axis}_raw", str(raw))
        sensors = load("sensors", self.root)
        self.assertEqual(sensors.read_motion("accel", sensors.find_motion()["accel"]), [2, -1, 3])

    def test_battery(self):
        self.write("sys/class/power_supply/ac/type", "Mains\n")
        for name, value in {"type": "Battery", "capacity": 80, "status": "Discharging",
                            "voltage_now": 3912000, "current_now": -250000, "temp": 275}.items():
            self.write(f"sys/class/power_supply/bq27220-0/{name}", f"{value}\n")
        self.assertEqual(load("sensors", self.root).read_battery(), {
            "percent": 80, "status": "Discharging", "volts": 3.91, "milliamps": -250, "celsius": 27.5})

    def test_nothing_there(self):
        sensors = load("sensors", self.root)
        self.assertEqual((sensors.find_motion(), sensors.read_battery(), sensors.read_cpu_temperature()),
                         ({}, None, None))


class Camera(unittest.TestCase):
    def start(self, *command):
        process = subprocess.Popen([sys.executable, HELPERS / "camera.py", *command], stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.addCleanup(process.communicate)
        self.addCleanup(process.kill)
        return process

    def test_stubborn_program_is_killed(self):
        process = self.start("sh", "-c", "trap '' TERM; echo $$; while :; do sleep 0.1; done")
        pid = int(process.stdout.readline())
        process.terminate()
        process.wait(timeout=5)
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)

    def test_failures_are_passed_on(self):
        process = self.start("sh", "-c", "echo no cameras >&2; exit 3")
        self.assertEqual((process.wait(timeout=5), process.stderr.read()), (3, b"no cameras\n"))
        self.assertEqual(self.start("no-such-program").wait(timeout=5), 1)


class TimeLapse(DeviceCase):
    NAME = "2027-01-31_21-45-00"
    PICTURE = b"\xff\xd8picture\xff\xd9"

    def setUp(self):
        super().setUp()
        self.lapse = load("timelapse")
        self.lapse.BASE = str(self.root)
        self.lapse.START_TIME = 0.1
        self.lapse.KEEP_FREE = 0
        self.state = ""
        self.calls = []
        self.lapse.run = self.run_fake
        which = mock.patch("shutil.which", return_value="/usr/bin/rpicam-still")
        which.start()
        self.addCleanup(which.stop)

    def run_fake(self, *args, check=True):
        self.calls.append(args)
        return self.state

    def output(self, function, *args):
        with mock.patch("sys.stdout", new_callable=io.StringIO) as out:
            function(*args)
        return json.loads(out.getvalue())

    def add(self, count):
        self.write(f"{self.NAME}/settings.json", '{"pictures": 9, "width": 64, "height": 48}')
        for i in range(count):
            self.write(f"{self.NAME}/{i:05}.jpg", self.PICTURE)
        self.write(f"{self.NAME}/99999.jpg", b"\xff\xd8cut off")

    def test_start(self):
        self.state = "ActiveState=inactive\n"
        with self.assertRaises(SystemExit):  # the camera stopped at once
            with mock.patch("builtins.open", side_effect=self.open_with_log):
                self.lapse.start("5", "10", "640", "480")
        command = next(call for call in self.calls if call[0] == "systemd-run")
        self.assertEqual(command[command.index("--timelapse") + 1], "5000")
        self.assertEqual(command[command.index("--timeout") + 1], "52500")
        self.assertEqual(list(self.root.iterdir()), [])  # nothing is left behind

    def open_with_log(self, path, *args, **kwargs):
        if str(path).endswith("camera.log"):
            return io.StringIO("no cameras available")
        return io.open(path, *args, **kwargs)

    def test_start_refuses(self):
        for settings in (("0", "10"), ("5", "0"), ("5", "100000")):
            with self.assertRaises(SystemExit):
                self.lapse.start(*settings, "640", "480")
        self.state = f"ActiveState=active\nDescription={self.NAME}\n"
        with self.assertRaises(SystemExit):
            self.lapse.start("5", "10", "640", "480")
        self.assertNotIn("systemd-run", [call[0] for call in self.calls])

    def test_list(self):
        self.add(2)
        self.write("other/00000.jpg", b"")
        result = self.output(self.lapse.list_all)
        self.assertEqual([(x["name"], x["pictures"], x["planned"]) for x in result["lapses"]], [(self.NAME, 3, 9)])

    def test_zip(self):
        self.add(2)
        with zipfile.ZipFile(self.output(self.lapse.pack, self.NAME, "zip")) as archive:
            self.assertEqual(archive.namelist(), ["00000.jpg", "00001.jpg"])

    def test_avi(self):
        self.add(3)
        data = Path(self.output(self.lapse.pack, self.NAME, "avi")).read_bytes()
        self.assertEqual((data[:4], data[8:12]), (b"RIFF", b"AVI "))
        self.assertEqual(struct.unpack_from("<I", data, 4)[0], len(data) - 8)
        movi = data.index(b"movi")
        index = data.index(b"idx1")
        self.assertEqual(struct.unpack_from("<I", data, movi - 4)[0], index - movi)
        offsets = [struct.unpack_from("<I", data, index + 8 + i * 16 + 8)[0] for i in range(3)]
        for offset in offsets:
            self.assertEqual(data[movi + offset + 8:][:len(self.PICTURE)], self.PICTURE)
        self.assertEqual(data.count(self.PICTURE), 3)

    def test_delete(self):
        self.add(1)
        other = self.write(f"{self.NAME}/notes.txt", "mine")
        with self.assertRaises(SystemExit):
            self.lapse.delete(self.NAME)
        self.assertEqual(list(other.parent.iterdir()), [other])
        for name in ("..", "other", ""):
            with self.assertRaises(SystemExit):
                self.lapse.delete(name)


class Apps(DeviceCase):
    DIRECTORY = "usr/share/APPLaunch"

    def setUp(self):
        super().setUp()
        self.calls = []
        self.outputs = {}
        self.apps = load("apps", self.root)
        self.apps.run = self.run_fake

    def run_fake(self, *args, check=True):
        self.calls.append(args)
        return next((out for start, out in self.outputs.items() if args[:len(start)] == start), "")

    def add_app(self, name, text):
        self.write(f"{self.DIRECTORY}/applications/{name}.desktop", "[Desktop Entry]\n" + text)

    def test_list(self):
        self.add_app("demo", "Name=Demo\nExec=/opt/demo %f\nIcon=demo.png\n[Desktop Action x]\nName=Wrong\n")
        self.add_app("home", "Name=Home\nExec=/opt/home\n")
        self.add_app("hidden", "Name=Hidden\nExec=x\nNoDisplay=true\n")
        self.write(f"{self.DIRECTORY}/share/images/demo.png", b"png")
        base = f"/{self.DIRECTORY}"
        self.outputs = {
            ("dpkg-query", "-S", f"*/{self.apps.LAUNCHER_BINARY}"):
                f"applaunch: {base}/bin/{self.apps.LAUNCHER_BINARY}\n",
            ("dpkg-query", "-S"):
                f"demo:arm64: {base}/applications/demo.desktop\napplaunch: {base}/applications/home.desktop\n",
            ("dpkg-query", "-W"): "applaunch 1.0\ndemo 2.1-3\n",
            ("systemctl",): "ActiveState=active\nDescription=demo\n",
        }
        with mock.patch("sys.stdout", new_callable=io.StringIO) as out:
            self.apps.list_apps()
        result = json.loads(out.getvalue())
        self.assertEqual(result["running"], "demo")
        demo, home = result["apps"]
        self.assertEqual((demo["name"], demo["package"], demo["removable"]), ("Demo", "demo", True))
        self.assertEqual((demo["version"], home["version"]), ("2.1-3", "1.0"))
        self.assertEqual(demo["icon"], "data:image/png;base64,cG5n")
        self.assertEqual((home["name"], home["package"], home["removable"]), ("Home", "applaunch", False))

    def test_updatable(self):
        self.add_app("demo", "Name=Demo\nExec=x\n")
        base = f"/{self.DIRECTORY}/applications"
        self.outputs = {
            ("dpkg-query", "-S"): f"music: {base}/music.desktop\ndemo: {base}/demo.desktop\n",
            # from a real device, and from Debian
            ("apt-cache", "policy"):
                "music:\n  Installed: 0.1.7\n  Candidate: 0.1.7\n  Version table:\n"
                " *** 0.1.7 100\n        100 /var/lib/dpkg/status\n"
                "demo:\n  Installed: 1\n  Candidate: 2\n  Version table:\n"
                "     2 500\n        500 http://deb.debian.org/debian trixie/main arm64 Packages\n"
                " *** 1 100\n        100 /var/lib/dpkg/status\n",
        }
        with mock.patch("sys.stdout", new_callable=io.StringIO) as out:
            self.apps.list_updatable()
        self.assertEqual(json.loads(out.getvalue()), ["demo"])

    def test_launch(self):
        self.add_app("demo", "Name=Demo\nExec=env A=$B /opt/demo %U 100%%\n")
        self.apps.launch("demo")
        start = self.calls[-1]
        self.assertEqual(start[0], "systemd-run")
        self.assertEqual(start[-3:], ("/bin/sh", "-c", "env A=$B /opt/demo  100%"))
        self.assertIn("--property=Conflicts=APPLaunch.service", start)

    def test_launch_rejects_other_files(self):
        self.write("evil.desktop", "[Desktop Entry]\nExec=evil\n")
        with self.assertRaises(SystemExit):
            self.apps.launch("../../../../evil")
        self.assertEqual(self.calls, [])

    def test_removal_never_takes_the_launcher(self):
        self.outputs = {
            ("apt-get", "-s"): "Remv demo [1]\nRemv applaunch [2]\n",
            ("dpkg-query",): f"applaunch: /usr/bin/{self.apps.LAUNCHER_BINARY}\n",
        }
        with self.assertRaisesRegex(SystemExit, "applaunch"):
            self.apps.remove("demo", "demo", "applaunch")

    def test_the_launcher_is_kept_even_if_its_program_is_not_found(self):
        self.outputs = {("apt-get", "-s"): "Remv applaunch [0.6.111]\n"}
        with self.assertRaisesRegex(SystemExit, "applaunch"):
            self.apps.remove("applaunch", "applaunch")

    def test_removal_must_match_what_was_confirmed(self):
        self.outputs = {("apt-get", "-s"): "Remv demo [1]\nRemv extra [2]\n"}
        with self.assertRaisesRegex(SystemExit, "changed"):
            self.apps.remove("demo", "demo")
        self.assertFalse([call for call in self.calls if "-y" in call])


class Controls(DeviceCase):
    def setUp(self):
        super().setUp()
        self.light = self.write("sys/class/backlight/backlight/brightness", "128")
        self.write("sys/class/backlight/backlight/max_brightness", "255")
        self.grove = self.write("sys/class/leds/grove_5v_out/brightness", "1")
        self.controls = load("controls", self.root)
        self.calls = []
        self.controls.run = self.run_fake

    def run_fake(self, *args):
        self.calls.append(args)
        return {"get-sink-volume": "Volume: front-left: 26214 /  40% / -23.88 dB,   front-right: 26214 /  40%\n",
                "get-sink-mute": "Mute: yes\n"}.get(args[1], "")

    def act(self, *args):
        with mock.patch("sys.stdout", new_callable=io.StringIO) as out:
            self.controls.main(*args)
        return json.loads(out.getvalue())

    def test_read(self):
        self.assertEqual(self.act("read"), {
            "brightness": 50, "outputs": {"grove_5v_out": True}, "volume": {"percent": 40, "muted": True}})

    def test_read_without_sound(self):
        self.controls.run = mock.Mock(side_effect=SystemExit("no server"))
        self.assertIsNone(self.act("read")["volume"])

    def test_brightness_never_goes_dark(self):
        self.assertEqual(self.act("brightness", "100")["brightness"], 100)
        self.assertEqual(self.light.read_text(), "255")
        self.act("brightness", "0")
        self.assertEqual(self.light.read_text(), "13")

    def test_outputs(self):
        self.assertFalse(self.act("output", "grove_5v_out", "off")["outputs"]["grove_5v_out"])
        self.assertEqual(self.grove.read_text(), "0")
        self.act("output", "grove_5v_out", "on")
        self.assertEqual(self.grove.read_text(), "1")
        with self.assertRaises(SystemExit):
            self.act("output", "../backlight", "off")

    def test_volume_is_limited(self):
        self.act("volume", "400")
        self.assertEqual(self.calls[0][-1], "100%")


class Download(unittest.TestCase):
    def test_version_file_matches_the_package(self):
        """If this fails, run `make download`."""
        directory = Path(__file__).resolve().parents[2] / "download"
        about = json.loads((directory / "version.json").read_text())
        deb = directory / "cockpit-m5cardputer.deb"
        self.assertEqual(about["sha256"], hashlib.sha256(deb.read_bytes()).hexdigest())
        version = subprocess.run(["dpkg-deb", "-f", deb, "Version"], text=True, capture_output=True, check=True).stdout
        self.assertEqual(about["version"], version.strip())


class Store(unittest.TestCase):
    def setUp(self):
        self.store = load("store")
        self.app = {"title": "Demo", "version": "1.2", "icon": "https://example.com/tracker.png",
                    "permissions": {"network": True, "camera": False},
                    "download": {"package": "demo", "url": self.store.DOWNLOADS + "demo.deb", "sha256": "0" * 64}}

    def test_convert(self):
        app = self.store.convert(self.app, {"demo": "1.1-1"})
        self.assertEqual((app["installed"], app["update"]), ("1.1-1", True))
        self.assertEqual((app["permissions"], app["icon"]), (["network"], None))
        self.assertFalse(self.store.convert(self.app, {"demo": "1.2-1"})["update"])

    def test_other_download_hosts_are_left_out(self):
        self.app["download"]["url"] = "https://example.com/demo.deb"
        self.assertIsNone(self.store.convert(self.app, {}))

    def check_extension(self, installed, *versions):
        """versions: in the releases and between them; None if not there"""
        def urlopen(url, **_):
            version = versions[[base + "version.json" for base in self.store.EXTENSION_FILES].index(url)]
            if not version:
                raise OSError("not found")
            return io.BytesIO(json.dumps({"version": version, "sha256": "abc"}).encode())

        with mock.patch.object(self.store.urllib.request, "urlopen", urlopen), \
             mock.patch.object(self.store, "installed_packages", lambda: {"cockpit-m5cardputer": installed}), \
             mock.patch("sys.stdout", new_callable=io.StringIO) as out:
            self.store.check_extension()
        result = json.loads(out.getvalue())
        source = [base + "cockpit-m5cardputer.deb" for base in self.store.EXTENSION_FILES].index(result["url"])
        return result["version"], source, result["update"]

    def test_extension(self):
        self.assertEqual(self.check_extension("0~git3", None, "0~git20"), ("0~git20", 1, True))
        self.assertEqual(self.check_extension("0~git3", "1.0", "0~git20"), ("1.0", 0, True))
        self.assertEqual(self.check_extension("1.0", "1.0", "0~git20"), ("1.0", 0, False))
        with self.assertRaises(OSError):
            self.check_extension("1.0", None, None)

    def test_only_known_downloads(self):
        for url in ("https://example.com/x.deb", self.store.EXTENSION_FILES[1] + "other.deb"):
            with self.assertRaisesRegex(SystemExit, "official"):
                self.store.download(url, "0" * 64, "/nonexistent")

    def test_checksum(self):
        class Response(io.BytesIO):
            headers = {"Content-Length": "4"}

        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.object(self.store.urllib.request, "urlopen", lambda *_, **__: Response(b"data")), \
             mock.patch("sys.stdout", new_callable=io.StringIO):
            path = directory + "/x.deb"
            self.store.download(self.app["download"]["url"], hashlib.sha256(b"data").hexdigest(), path)
            with self.assertRaisesRegex(SystemExit, "checksum"):
                self.store.download(self.app["download"]["url"], "0" * 64, path)


if __name__ == "__main__":
    unittest.main()
