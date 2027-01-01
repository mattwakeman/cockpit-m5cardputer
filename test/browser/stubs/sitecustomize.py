# SPDX-License-Identifier: LGPL-2.1-or-later
"""Python loads this at startup during the browser test: downloads come from the
fake store that run.py made, so the test needs no network."""

import os
import urllib.request
from pathlib import Path

real_urlopen = urllib.request.urlopen


def urlopen(url, *args, **kwargs):
    path = Path(os.environ["TEST_STORE"], url.rsplit("/", 1)[1])
    return real_urlopen(path.as_uri(), *args, **kwargs)


urllib.request.urlopen = urlopen
