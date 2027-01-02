# cockpit-m5cardputer

A [Cockpit](https://cockpit-project.org/) extension for the M5Stack CardputerZero.

| Page | What it does |
|---|---|
| Screen | Shows the built-in screen live once you start it. Typing to the device is off until you switch it on. Saves screenshots. |
| Apps | Starts, stops, updates and removes installed apps |
| App store | Searches, installs, updates and removes apps from [cardputer.cc](https://cardputer.cc) |
| Camera | Shows the camera live once you start it, saves photos to your computer and takes time lapses |
| Sensors | Battery, temperature, level, compass and live motion charts |
| Device controls | Screen brightness, volume, the 5 V outputs, a restart of the launcher and updates of this extension |
| CardputerZero debug | Makes a report about the device that you can copy |

The live screen, camera and sensors stop when you leave their page.
Nothing keeps running after Cockpit is closed, except an app or a time lapse
you started, or an installation in progress.

Time lapses stay on the device, in `~/Pictures/timelapse`, until you delete them.
The saved video is Motion JPEG in an AVI file. VLC plays it on any system.

**Status:** the app store, the camera picture and the debug report have been
checked on a real CardputerZero. The rest has only run on a simulated device.

## Layout

The layout follows Cockpit's [starter kit](https://github.com/cockpit-project/starter-kit).

| Path | Contents |
|---|---|
| `src/` | The extension: `manifest.json`, `index.html` (the template of all pages) and the React code |
| `src/helpers/` | Python scripts that the page runs on the device |
| `download/` | The latest built `.deb`, for direct download and for updates |
| `packaging/debian/` | Metadata for the `.deb` |
| `packaging/apt/` | Makes the apt repository for a release |
| `test/device/` | The script behind the debug page, which also runs on its own |
| `test/unit/` | Tests of the helpers against a simulated device |
| `test/apt/` | Test of the apt repository with a throwaway key |
| `test/browser/` | Test of all pages in a real Cockpit, on a simulated device |
| `build.js`, `Makefile` | Build; the result goes to `dist/` |
| `pkg/lib/` | Cockpit's shared library, fetched by `make` and not committed |

## Build

Needs `git`, `make`, `dpkg-deb`, Node.js and npm. Build on a computer, not on
the device:

    make          # build into dist/
    make check    # type check, lint and unit tests
    make check-apt        # test the apt repository; needs apt-utils and gpg
    make check-browser    # test the pages; in a container, see test/browser/run.py
    make deb      # build output/cockpit-m5cardputer_<version>_all.deb

## Install on the device

Run this on the device. It also installs Cockpit (337 or later) if it is
missing:

    curl -fLO https://raw.githubusercontent.com/mattwakeman/cockpit-m5cardputer/main/download/cockpit-m5cardputer.deb
    sudo apt update
    sudo apt install ./cockpit-m5cardputer.deb

Cockpit is then at `https://<device address>:9090`. Log in as the user that the
device's launcher runs as, because apps are started for that user.

To update, use Device controls, or run the same commands again. To remove the extension:

    sudo apt remove cockpit-m5cardputer

## Troubleshooting

- **"Turn on administrative access to do this":** installing and removing apps needs
  it. Use the button at the top of Cockpit.
- **"Another program is using the camera":** close the camera app on the device.
- **A menu entry is missing or a page looks old after an update:** log out of Cockpit
  and in again.
- **Anything else:** open CardputerZero debug, press Copy report and include the report
  in an [issue](https://github.com/mattwakeman/cockpit-m5cardputer/issues).

## Publish

Copies of the extension look for updates in two places:

- **Releases**, such as 1.0, are in an apt repository on GitHub Pages.
- **Builds between releases** are in `download/` on `main`. Their versions start with
  `0~git`, which is lower than any release, so only copies without a release get them.

### A build between releases

Commit your change in `src/`, then run this and commit its result:

    make download

### A release

On GitHub, open Actions, choose "release", press "Run workflow" and enter a version
number that is higher than the last one. The workflow tests and builds the package,
signs and publishes the apt repository, and creates a GitHub release.

This needs to be set up once:

1. In the repository's Settings, Pages, choose "GitHub Actions" as the source.
2. Create a signing key on a computer with `gpg`:

       gpg --batch --passphrase '' --quick-generate-key "cockpit-m5cardputer apt repository" ed25519 sign never
       gpg --armor --export-secret-keys "cockpit-m5cardputer apt repository" > signing-key.asc

3. In Settings, Secrets and variables, Actions, add a repository secret with the name
   `APT_SIGNING_KEY` and the contents of `signing-key.asc`.
4. Keep `signing-key.asc` somewhere safe and private. With another key, every user has
   to set up the repository again.

## License

LGPL-2.1-or-later, like the starter kit this is based on.
