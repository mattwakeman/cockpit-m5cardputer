# cockpit-m5cardputer

A [Cockpit](https://cockpit-project.org/) extension for the M5Stack CardputerZero.

Planned: screen sharing, app management, an app store, live camera and sensor
readings. So far the extension only shows the device model.

## Layout

The layout follows Cockpit's [starter kit](https://github.com/cockpit-project/starter-kit).

| Path | Contents |
|---|---|
| `src/` | The extension: `manifest.json`, `index.html` and the React code |
| `download/` | The latest built `.deb`, for direct download |
| `packaging/debian/` | Metadata for the `.deb` |
| `test/device/` | Scripts to run on a CardputerZero |
| `build.js`, `Makefile` | Build; the result goes to `dist/` |
| `pkg/lib/` | Cockpit's shared library, fetched by `make` and not committed |

## Build

Needs `git`, `make`, `dpkg-deb`, Node.js and npm. Build on a computer, not on
the device:

    make          # build into dist/
    make check    # type check and lint
    make deb      # build output/cockpit-m5cardputer_<version>_all.deb

## Install on the device

Run this on the device. It also installs Cockpit (337 or later) if it is
missing:

    curl -fLO https://raw.githubusercontent.com/mattwakeman/cockpit-m5cardputer/main/download/cockpit-m5cardputer.deb
    sudo apt update
    sudo apt install ./cockpit-m5cardputer.deb

Cockpit is then at `https://<device address>:9090`.

## Release

Push a version tag. A workflow then builds the package and publishes it as
`cockpit-m5cardputer.deb` in a GitHub release:

    git tag 0.1
    git push origin 0.1

## License

LGPL-2.1-or-later, like the starter kit this is based on.
