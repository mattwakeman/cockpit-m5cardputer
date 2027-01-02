# SPDX-License-Identifier: LGPL-2.1-or-later
"""List the official CardputerZero store and install packages from it."""

import contextlib
import hashlib
import json
import os
import signal
import subprocess
import sys
import tempfile
import urllib.request

REGISTRY = "https://cardputer.cc/generated/registry.json"
DOWNLOADS = "https://github.com/CardputerZero/packages/releases/download/"
EXTENSION = "cockpit-m5cardputer"  # this one
# its releases, and its builds between them, whose versions are lower than any release
EXTENSION_FILES = ("https://mattwakeman.github.io/cockpit-m5cardputer/",
                   "https://raw.githubusercontent.com/mattwakeman/cockpit-m5cardputer/main/download/")
IMAGES = "https://raw.githubusercontent.com/"
MAX_REGISTRY = 32 * 1024 * 1024
MAX_PACKAGE = 512 * 1024 * 1024
TIMEOUT = 30


def installed_packages():
    out = subprocess.run(["dpkg-query", "-W", "-f=${db:Status-Status} ${Package} ${Version}\n"],
                         text=True, capture_output=True, check=True).stdout
    rows = (line.split() for line in out.splitlines())
    return {row[1]: row[2] for row in rows if len(row) == 3 and row[0] == "installed"}


def is_older(version, than):
    return subprocess.run(["dpkg", "--compare-versions", version, "lt", than],
                          stderr=subprocess.DEVNULL).returncode == 0


def convert(app, installed):
    """Keep what the page shows; None if the app cannot be installed safely."""
    download = app.get("download") or {}
    package, url, sha256 = download.get("package"), download.get("url") or "", download.get("sha256") or ""
    if not package or not url.startswith(DOWNLOADS) or len(sha256) != 64:
        return None
    have = installed.get(package)
    version = app.get("version") or ""
    icon = app.get("icon") or ""
    return {
        "package": package,
        "title": app.get("title") or package,
        "summary": app.get("summary") or "",
        "description": app.get("description") or "",
        "categories": app.get("categories") or [],
        "author": (app.get("author") or {}).get("display_name") or "",
        "license": app.get("license") or "",
        "version": version,
        "size": download.get("size") or 0,
        "url": url,
        "sha256": sha256,
        "icon": icon if icon.startswith(IMAGES) else None,
        "screenshots": [s for s in app.get("screenshots") or [] if s.startswith(IMAGES)],
        "permissions": sorted(k for k, v in (app.get("permissions") or {}).items() if v),
        "installed": have,
        "update": bool(have and version and is_older(have, version)),
    }


def list_store():
    with urllib.request.urlopen(REGISTRY, timeout=TIMEOUT) as response:
        data = response.read(MAX_REGISTRY + 1)
    if len(data) > MAX_REGISTRY:
        sys.exit("The store's app list is too large")
    installed = installed_packages()
    apps = [converted for app in json.loads(data)["apps"] if (converted := convert(app, installed))]
    print(json.dumps(apps))


def check_extension():
    newest = None
    error = None
    for base in EXTENSION_FILES:
        try:
            with urllib.request.urlopen(base + "version.json", timeout=TIMEOUT) as response:
                found = json.loads(response.read(64 * 1024))
        except OSError as e:  # one is enough; there may be no release yet
            error = e
            continue
        if not newest or is_older(newest["version"], found["version"]):
            newest = {"version": found["version"], "sha256": found["sha256"], "url": f"{base}{EXTENSION}.deb"}
    if not newest:
        raise error
    have = installed_packages().get(EXTENSION)
    print(json.dumps({
        **newest,
        "package": EXTENSION,
        "installed": have,
        "update": bool(have and is_older(have, newest["version"])),
    }))


def report(step, percent=None):
    # the page may be gone; the installation still has to finish
    with contextlib.suppress(OSError):
        print(json.dumps({"step": step, "percent": percent}), flush=True)


def download(url, sha256, path):
    if not url.startswith(DOWNLOADS) and url not in [f"{base}{EXTENSION}.deb" for base in EXTENSION_FILES]:
        sys.exit("This package is not from the official store")
    digest = hashlib.sha256()
    done = 0
    with urllib.request.urlopen(url, timeout=TIMEOUT) as response, open(path, "wb") as f:
        total = int(response.headers.get("Content-Length") or 0)
        last = None
        while chunk := response.read(256 * 1024):
            done += len(chunk)
            if done > MAX_PACKAGE:
                sys.exit("The package is too large")
            digest.update(chunk)
            f.write(chunk)
            percent = done * 100 // total if total else None
            if percent != last:
                report("download", percent)
                last = percent
    if digest.hexdigest() != sha256.lower():
        sys.exit("The package does not match its checksum, so it was not installed. If it is new, try again in a few minutes")


def apt(*args):
    """Run apt-get, report its progress, and return its exit code and output."""
    env = dict(os.environ, LC_ALL="C", DEBIAN_FRONTEND="noninteractive")
    # in its own session, so that closing the page cannot interrupt dpkg
    process = subprocess.Popen(["apt-get", "-o", "APT::Status-Fd=1", "-o", "Dpkg::Use-Pty=0",
                                "-o", "DPkg::Lock::Timeout=60", *args],
                               env=env, text=True, errors="replace", start_new_session=True,
                               stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    output = []
    for line in process.stdout:
        fields = line.split(":")
        if fields[0] in ("dlstatus", "pmstatus") and len(fields) >= 3:
            with contextlib.suppress(ValueError):
                report("dependencies" if fields[0] == "dlstatus" else "install", int(float(fields[2])))
        else:
            output.append(line)
    return process.wait(), "".join(output[-15:]).strip()


def install(package, url, sha256):
    # clean up the temporary directory if the page is closed while downloading
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    # not in /tmp, which is in memory on Debian 13: the device has little of it
    with tempfile.TemporaryDirectory(prefix="cockpit-m5cardputer-", dir="/var/tmp") as directory:
        path = directory + "/package.deb"
        download(url, sha256, path)
        name = subprocess.run(["dpkg-deb", "-f", path, "Package"], text=True, capture_output=True).stdout.strip()
        if name != package:
            sys.exit("The package has a different name than in the store, so it was not installed")

        # from here on, finish even if the page is closed
        for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(number, lambda *_: None)
        options = ["-y", "--no-install-recommends", "install", path]
        if apt("-s", *options)[0]:
            # a dependency is unknown: the package lists are probably old
            report("refresh")
            apt("update")
        report("install")
        code, output = apt(*options)
    if code:
        sys.exit(output or "The installation failed")


def main(action, *args):
    try:
        {"list": list_store, "install": install, "extension": check_extension}[action](*args)
    except OSError as e:
        sys.exit(f"The download site could not be reached: {e}")


if __name__ == "__main__":
    main(*sys.argv[1:])
