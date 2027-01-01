#!/bin/bash
# Read-only probe of a CardputerZero: reports the interfaces the Cockpit plugin
# depends on. Changes no settings, needs no root, and uses no network.
# Leaves out user names, host name, Wi-Fi names, addresses and serial numbers.
# Run it as the normal device user:  bash probe.sh > probe.txt
export LC_ALL=C
PATH=$PATH:/usr/sbin:/sbin

section() { printf '\n== %s\n' "$1"; }
# nothing may hold up the rest of the report
limited() { timeout -k 1 "$@"; }
value() { # label, file
    local v
    if v=$(limited 3 cat "$2" 2>/dev/null | tr -d '\0'; exit "${PIPESTATUS[0]}"); then printf '%s: %s\n' "$1" "$v"
    else printf '%s: unreadable or missing\n' "$1"; fi
}
access() { # paths: what the current user may do with each
    local p r w
    for p in "$@"; do
        [ -e "$p" ] || { echo "$p: missing"; continue; }
        r=-; w=-
        [ -r "$p" ] && r=r
        [ -w "$p" ] && w=w
        echo "$p: $r$w ($(stat -c '%U:%G %a' "$p"))"
    done
}

section System
value model /proc/device-tree/model
grep -E '^(PRETTY_NAME|VERSION_ID)=' /etc/os-release
echo "kernel: $(uname -r) $(uname -m)"
grep -E '^(MemTotal|MemAvailable|SwapTotal):' /proc/meminfo
echo "root free: $(df -h --output=avail / | tail -n 1 | tr -d ' ')"
echo "groups: $(id -Gn | tr ' ' '\n' | grep -vx "$(id -un)" | tr '\n' ' ')"
if limited 5 sudo -n true 2>/dev/null; then echo "sudo without password: yes"
else echo "sudo without password: no"; fi

section Tools
for c in python3 rpicam-vid rpicam-still ffmpeg pactl nmcli cockpit-bridge; do
    printf '%s: %s\n' "$c" "$(command -v "$c" || echo missing)"
done
limited 5 python3 --version 2>&1

section Packages
limited 20 dpkg-query -W -f='${Package} ${Version} ${db:Status-Abbrev}\n' 2>/dev/null |
    grep -iE 'cockpit|applaunch|cardputer|appstore|zerodesk|^packagekit ' || echo none
limited 20 apt-cache policy cockpit 2>/dev/null | grep -E 'Installed|Candidate'

section Launcher
echo "APPLaunch.service (user): $(limited 5 systemctl --user is-active APPLaunch.service 2>&1 | head -n 1)"
echo "desktop entries: $(find /usr/share/APPLaunch/applications -name '*.desktop' 2>/dev/null | wc -l)"
ls /usr/share/APPLaunch 2>&1
echo "[apps: file, package, version]"
owners=$(limited 30 dpkg-query -S '/usr/share/APPLaunch/applications/*.desktop' 2>/dev/null)
versions=$(limited 20 dpkg-query -W -f='${Package} ${Version}\n' 2>/dev/null)
for f in /usr/share/APPLaunch/applications/*.desktop; do
    [ -e "$f" ] || continue
    awk -v file="$f" '
        $NF == file { package = $1; sub(/:.*/, "", package) }
        $1 == package && NF == 2 && $2 !~ /^\// { version = $2 }
        END { sub(/.*\//, "", file); print file, package ? package : "(no package)", version }
    ' <<<"$owners"$'\n'"$versions"
done

section Framebuffers
found=
for d in /sys/class/graphics/fb[0-9]*; do
    [ -d "$d" ] || continue
    found=1
    n=${d##*/}
    echo "[$n]"
    for f in name virtual_size stride bits_per_pixel; do value "$f" "$d/$f"; done
    access "/dev/$n"
    if [ -r "/dev/$n" ]; then
        s=$(date +%s%N)
        limited 5 cat "/dev/$n" >/dev/null 2>&1
        echo "one full read: $((($(date +%s%N) - s) / 1000)) us (includes starting cat)"
    fi
done
[ -n "$found" ] || echo none

section "Input devices"
for d in /sys/class/input/event*; do
    [ -d "$d" ] || continue
    value "${d##*/}" "$d/device/name"
    access "/dev/input/${d##*/}"
done

section Camera
if command -v rpicam-still >/dev/null; then
    limited 20 rpicam-still --list-cameras 2>&1 | grep -vE '^\[' | head -n 20
else echo "rpicam-still missing"; fi

section "Sensors (IIO)"
found=
for d in /sys/bus/iio/devices/iio:device*; do
    [ -d "$d" ] || continue
    found=1
    value "${d##*/}" "$d/name"
    for f in "$d"/in_*; do [ -f "$f" ] && value "  ${f##*/}" "$f"; done
done
[ -n "$found" ] || echo none

section "Battery and temperature"
for d in /sys/class/power_supply/*; do
    [ -d "$d" ] || continue
    echo "[${d##*/}]"
    for f in status capacity voltage_now current_now temp charge_full health; do
        [ -e "$d/$f" ] && value "$f" "$d/$f"
    done
done
value "cpu temperature (m°C)" /sys/class/thermal/thermal_zone0/temp

section "Controls and buses"
access /sys/class/backlight/*/brightness /sys/class/leds/ext_5v_out/brightness \
    /sys/class/leds/grove_5v_out/brightness /dev/i2c-1 /dev/spidev0.1 /dev/gpiochip0 \
    /dev/lirc0 /dev/lirc1 /usr/share/APPLaunch/adb/cardputer-adb
