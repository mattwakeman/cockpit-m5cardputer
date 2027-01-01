# SPDX-License-Identifier: LGPL-2.1-or-later
"""Run a camera program until stdin closes or this helper is stopped.

Camera programs may not react to SIGTERM while nobody reads their output.
They would then keep the camera busy, so they are killed after a moment.
"""

import os
import select
import signal
import subprocess
import sys

GRACE = 1


def main(*command):
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        sys.exit(f"{command[0]} is not installed")
    try:
        exited = os.pidfd_open(process.pid)
        select.select([0, exited], [], [])
        if process.poll() is not None:
            sys.exit(process.returncode)
    finally:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)  # do not interrupt this
        process.terminate()
        try:
            process.wait(GRACE)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


if __name__ == "__main__":
    main(*sys.argv[1:])
