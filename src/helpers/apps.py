# SPDX-License-Identifier: LGPL-2.1-or-later
"""List, start, stop and remove the apps of the device's launcher.

Only one program can use the screen at a time, so an app is started as a
systemd user unit that conflicts with the launcher, and starts the launcher
again when it ends. It keeps running when the page is closed.
"""

import base64
import glob
import json
import os
import re
import signal
import subprocess
import sys

ROOT = os.environ.get("CP0_ROOT", "")  # only set by tests
LAUNCHER_DIR = "/usr/share/APPLaunch"
LAUNCHER_UNIT = "APPLaunch.service"
LAUNCHER_BINARY = "M5CardputerZero-APPLaunch"
LAUNCHER_PACKAGE = "applaunch"
APP_UNIT = "cockpit-m5cardputer-app.service"
ICON_TYPES = {".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".svg": "svg+xml", ".webp": "webp"}
MAX_ICON = 256 * 1024


def run(*args, check=True):
    env = dict(os.environ, LC_ALL="C")
    env.setdefault("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
    result = subprocess.run(args, env=env, text=True, stdin=subprocess.DEVNULL, capture_output=True,
                            start_new_session=True)
    if check and result.returncode:
        sys.exit(result.stderr.strip() or f"{args[0]} failed")
    return result.stdout


def parse_desktop(path):
    """Return the [Desktop Entry] keys, or None if this is not a visible app."""
    entry = {}
    section = None
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in map(str.strip, f):
            if line.startswith("["):
                section = line
            elif section == "[Desktop Entry]" and "=" in line and not line.startswith("#"):
                key, value = line.split("=", 1)
                entry[key.strip()] = value.strip()
    hidden = "true" in (entry.get("NoDisplay", "").lower(), entry.get("Hidden", "").lower())
    if hidden or not entry.get("Exec") or entry.get("Type", "Application") != "Application":
        return None
    return entry


def read_icon(name):
    """Return an icon as a data: URL. Names are relative to the launcher."""
    if not name:
        return None
    for path in (os.path.join(LAUNCHER_DIR, name), os.path.join(LAUNCHER_DIR, "share/images", name)):
        kind = ICON_TYPES.get(os.path.splitext(path)[1].lower())
        try:
            if kind and os.path.getsize(ROOT + path) <= MAX_ICON:
                with open(ROOT + path, "rb") as f:
                    return f"data:image/{kind};base64," + base64.b64encode(f.read()).decode()
        except OSError:
            pass
    return None


def owners(*patterns):
    """Map each installed file that matches to the package it belongs to."""
    found = {}
    for line in run("dpkg-query", "-S", *patterns, check=False).splitlines():
        package, sep, path = line.partition(": ")
        if sep and not line.startswith("diversion "):
            found[path] = package.split(",")[0].split(":")[0]
    return found


def versions(packages):
    if not packages:
        return {}
    out = run("dpkg-query", "-W", "-f=${Package} ${Version}\n", "--", *sorted(packages), check=False)
    return dict(line.split(" ", 1) for line in out.splitlines())


def desktop_files():
    return sorted(glob.glob(f"{ROOT}{LAUNCHER_DIR}/applications/*.desktop"))


def protected_packages():
    return set(owners(f"*/{LAUNCHER_BINARY}").values()) | {
        LAUNCHER_PACKAGE, "cockpit-bridge", "cockpit-ws", "cockpit-m5cardputer"}


def unit_state(unit):
    out = run("systemctl", "--user", "show", "-p", "ActiveState", "-p", "Description", unit, check=False)
    return dict(line.split("=", 1) for line in out.splitlines() if "=" in line)


def list_apps():
    files = desktop_files()
    packages = owners(*[path[len(ROOT):] for path in files]) if files else {}
    package_versions = versions(set(packages.values()))
    protected = protected_packages()
    apps = []
    for path in files:
        entry = parse_desktop(path)
        if not entry:
            continue
        package = packages.get(path[len(ROOT):])
        apps.append({
            "id": os.path.basename(path)[:-len(".desktop")],
            "name": entry.get("Name") or os.path.basename(path),
            "comment": entry.get("Comment", ""),
            "terminal": entry.get("Terminal", "").lower() == "true",
            "icon": read_icon(entry.get("Icon")),
            "package": package,
            "version": package_versions.get(package),
            "removable": package is not None and package not in protected,
        })
    state = unit_state(APP_UNIT)
    running = state.get("Description") if state.get("ActiveState") in ("active", "activating") else None
    print(json.dumps({"apps": sorted(apps, key=lambda a: a["name"].lower()), "running": running}))


def list_updatable():
    """Print the apps' packages that apt can download, and so update."""
    files = desktop_files()
    packages = set(owners(*[path[len(ROOT):] for path in files]).values()) if files else set()
    found = set()
    name = None
    for line in run("apt-cache", "policy", "--", *sorted(packages), check=False).splitlines() if packages else []:
        if not line.startswith(" "):
            name = line.rstrip(":")
        elif re.match(r"\s+-?\d+ \S+:/", line):  # a priority and a URL; installed ones have a plain path
            found.add(name)
    print(json.dumps(sorted(found)))


def launch(app_id):
    path = f"{ROOT}{LAUNCHER_DIR}/applications/{app_id}.desktop"
    if path not in desktop_files():
        sys.exit("This app is no longer installed")
    entry = parse_desktop(path)
    if not entry or entry.get("Terminal", "").lower() == "true":
        sys.exit("This app cannot be started from here")
    # drop field codes such as %f, which stand for files to open
    command = re.sub(r"%(.)", lambda m: "%" if m[1] == "%" else "", entry["Exec"]).strip()
    stop()
    run("systemd-run", "--user", "--collect", f"--unit={APP_UNIT}", f"--description={app_id}",
        "--expand-environment=no", f"--working-directory={LAUNCHER_DIR}",
        f"--property=Conflicts={LAUNCHER_UNIT}", f"--property=After={LAUNCHER_UNIT}",
        f"--property=ExecStopPost=systemctl --user --no-block start {LAUNCHER_UNIT}",
        "/bin/sh", "-c", command)


def stop():
    run("systemctl", "--user", "stop", APP_UNIT, check=False)


def removal_plan(package):
    """Return every package that removing this one would remove."""
    out = run("apt-get", "-s", "remove", "--", package)
    return [line.split()[1] for line in out.splitlines() if line.startswith("Remv ")]


def checked_plan(package):
    plan = removal_plan(package)
    needed = protected_packages().intersection(plan)
    if needed:
        sys.exit("Removing this app would also remove " + ", ".join(sorted(needed)))
    return plan


def remove(package, *expected):
    if sorted(checked_plan(package)) != sorted(expected):
        sys.exit("The packages to remove have changed, please try again")
    os.environ["DEBIAN_FRONTEND"] = "noninteractive"
    # finish even if the page is closed
    for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
        signal.signal(number, lambda *_: None)
    run("apt-get", "-o", "DPkg::Lock::Timeout=60", "-y", "remove", "--", package)


def main(action, *args):
    actions = {
        "list": list_apps,
        "updatable": list_updatable,
        "launch": launch,
        "stop": stop,
        "plan": lambda package: print(json.dumps(checked_plan(package))),
        "remove": remove,
    }
    actions[action](*args)


if __name__ == "__main__":
    main(*sys.argv[1:])
