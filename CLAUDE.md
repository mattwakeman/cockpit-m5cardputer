# cockpit-m5cardputer

A Cockpit extension for the M5Stack CardputerZero. `README.md` covers the pages,
the layout, building and installing. This file has what the code does not show.

## Commands

    make check                            # type check, lint, unit tests, probe syntax
    npm run eslint:fix                    # fix most lint errors
    python3 test/unit/test_helpers.py     # helper tests only, about 2 seconds
    make check-browser                    # use every page in a real Cockpit, about 30 seconds
    make check-apt                        # apt repository with a throwaway key, about 1 second
    make devel-install                    # once: serve dist/ from a local Cockpit
    make watch                            # rebuild on changes

## Design decisions

- **Nothing stays on the device.** There is no service or daemon. The page runs
  the scripts in `src/helpers/` through Cockpit's bridge, as text bundled into
  `index.js`. They use only Python's standard library. Apps and time lapses outlive
  the page, as transient user units.
- **All device access goes through `src/device.ts`.** Components do not call
  `cockpit.spawn` themselves.
- **One HTML page per menu entry.** `build.js` makes them from `src/index.html`
  and the entries in `src/manifest.json`. To add a page, add a manifest entry and
  a line in `src/app.tsx`.
- **Hidden pages must let go of the device.** Cockpit keeps visited pages loaded
  in the background, so `app.tsx` unmounts Screen, Camera and Sensors when they
  are hidden. Screen and Camera also wait for a start button.
- **Typing to the device is off by default,** and held keys are released when the
  view closes.
- **Camera programs run through `helpers/camera.py`,** because they can ignore
  SIGTERM while nobody reads their output and would keep the camera busy.
- **Only one program can use the camera.** Wait for the last one to let go before
  starting another, and do not offer the live picture during a time lapse.
- **Time lapse videos are not encoded again.** `helpers/timelapse.py` puts the JPEG
  pictures into an AVI file, which needs no extra software and little CPU time.
- **Buttons look the same everywhere.** Use `variant="secondary"`, with `isDanger` if
  it removes something, and `size="sm"` in lists and cards. Only the main action of a
  dialog or page is filled. Do not use text links as buttons, or put labels among buttons.
- **Installs are checked.** `helpers/store.py` accepts only known hosts, and
  checks the SHA-256 and the package name before it runs apt. Removal refuses to
  take the launcher or Cockpit with it, and removes only what the user confirmed.
- **The extension updates from two places.** Device controls takes the highest version
  from the apt repository on GitHub Pages (releases) and from `download/version.json` on
  `main` (`0~git…` builds, lower than any release). So merging a new build offers it to
  everyone without a release. Versions must only go up.
- **The apt repository holds only the newest release,** and its key is in the `.sources`
  file that users download. A new key breaks updates for all of them.
- **Support Cockpit 337,** the version in Debian 13. `pkg/lib` is pinned to a newer
  commit in the `Makefile`, so check that a new API also exists in 337.

## Hardware facts

The assumptions come from [ZeroDesk](https://github.com/richardhxwang/zerodesk)
(MIT). "Confirmed" means that a debug report or a check on a real device shows it. When a
report confirms or contradicts one, update the code and this table together.

| What | Assumed | Confirmed | Used in |
|---|---|---|---|
| Screen | `/dev/fb0`, 320×170, RGB565 (size and format are read from sysfs) | Yes, except the colour order | `helpers/screen.py` |
| Keyboard | input device with `tca8418` in its name | Yes, `tca8418c` | `helpers/screen.py` |
| Launcher | user unit `APPLaunch.service`, files in `/usr/share/APPLaunch`, package `applaunch` | Yes | `helpers/apps.py` |
| One app at a time | an app and the launcher cannot share the screen | No | `helpers/apps.py` |
| Motion sensors | `bmi270` and `bmm150` through IIO | Yes | `helpers/sensors.py` |
| Sensor axes | as in `MOUNTING` | No | `helpers/sensors.py` |
| Camera | `rpicam-vid` and `rpicam-still` | Yes, with an `imx219` | `device.ts`, `helpers/timelapse.py` |
| Camera mounting | upside down | Yes | `device.ts`, `helpers/timelapse.py` |
| Screen brightness | first entry in `/sys/class/backlight`; the `video` group can write it | Yes, except its effect | `helpers/controls.py` |
| 5 V outputs | LEDs `grove_5v_out` and `ext_5v_out`, where 0 is off; the `gpio` group can write them | Yes, except their effect | `helpers/controls.py` |
| Volume | `pactl` and the default sink | Only that `pactl` exists | `helpers/controls.py` |

- The device has 361 MB of memory, and most of it is in use. `/tmp` is in memory on
  Debian 13, so put large files in `/var/tmp`.
- The launcher package has an app entry of its own (`zclaw.desktop`), which cannot
  be removed by itself.
- The apps that M5Stack installs are mostly not in the store's list, so the store
  neither shows nor updates them. Apt has no source for them either, so the Apps page
  says "No update source".

## Testing

- The unit tests build a fake device in a temporary directory. The helpers find it
  through the environment variable `CP0_ROOT`, which exists only for tests.
- `test/browser/run.py` starts Cockpit on a simulated device with a fake store, and
  `pages.js` uses every page in Chromium. It needs root and installs a small package
  with apt, so run it in a container. Set `CHROMIUM` if the browser is not at
  `/usr/bin/chromium`.
- All suites run on every pull request, in `.github/workflows/test.yml`. The browser
  test runs on Debian 13, for the same Cockpit version as the device.
- The browser test does not judge looks. After changing a page, also look at it, in
  light and dark mode.
- Say plainly whether something ran on a real device or only on a simulated one.

## Keep in mind

- `test/device/probe.sh` is both the debug page's script and a public download. Do
  not move it. It must stay read-only and must not print user names, the host name,
  Wi-Fi names, addresses or serial numbers.
- `download/cockpit-m5cardputer.deb` is a committed build that the README links to.
  Commit changes in `src/`, run `make download` and commit its result. A unit test
  checks that the package and `download/version.json` match.
- Images may only come from the hosts in `content-security-policy` in the manifest.
- The chart colours in `app.scss` were checked for colour blindness on both
  backgrounds. Check again before changing them.
- Wrap text that users see in `_()`.
