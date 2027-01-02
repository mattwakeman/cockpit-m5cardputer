#!/bin/bash
# Make the apt repository with a throwaway key, and let apt read and check it.
# Nothing is installed, and the system's apt settings are not used or changed.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
chmod 755 "$tmp"
server=
trap '[ -z "$server" ] || kill "$server"; GNUPGHOME=$tmp/key gpgconf --kill all; rm -r "$tmp"' EXIT

export GNUPGHOME=$tmp/key
mkdir -m 700 "$GNUPGHOME"
gpg --batch --quiet --passphrase '' --quick-generate-key "test" ed25519 sign never

package=cockpit-m5cardputer
mkdir -p "$tmp/package/DEBIAN"
printf 'Package: %s\nVersion: 1.0\nArchitecture: all\nMaintainer: test <noreply@github.com>\nDescription: test\n' \
    $package > "$tmp/package/DEBIAN/control"
dpkg-deb --root-owner-group --build "$tmp/package" "$tmp/test.deb" > /dev/null

python3 -u -m http.server --bind 127.0.0.1 --directory "$tmp" 0 > "$tmp/server.log" 2>&1 &
server=$!
for _ in $(seq 50); do
    port=$(sed -nE 's/.* port ([0-9]+) .*/\1/p' "$tmp/server.log")
    [ -z "$port" ] || break
    sleep 0.1
done
address=http://127.0.0.1:$port/repo
"$here/../../packaging/apt/make-repo.sh" "$tmp/test.deb" "$tmp/repo" "$address" 2> "$tmp/repo.log" || { cat "$tmp/repo.log"; exit 1; }

mkdir -p "$tmp"/apt/{etc/sources.list.d,etc/preferences.d,state/lists/partial,cache/archives/partial,download}
touch "$tmp/apt/status"
cp "$tmp/repo/$package.sources" "$tmp/apt/etc/sources.list.d/"
apt() {
    http_proxy='' apt-get -q -o Dir::Etc="$tmp/apt/etc" -o Dir::Etc::parts=none -o Dir::State="$tmp/apt/state" \
        -o Dir::State::status="$tmp/apt/status" -o Dir::Cache="$tmp/apt/cache" -o APT::Architecture=arm64 \
        -o APT::Architectures=arm64 -o APT::Sandbox::User=root -o APT::Update::Error-Mode=any "$@"
}

apt update
apt -s install $package | grep "^Inst $package (1.0 "
(cd "$tmp/apt/download" && apt download $package && cmp ./*.deb "$tmp/test.deb")
echo "ok      apt accepts the repository"

# a list that the key did not sign must be refused
rm -r "$tmp/apt/state/lists"
mkdir -p "$tmp/apt/state/lists/partial"
sed -i 's/^Label: .*/Label: changed/' "$tmp/repo/dists/stable/InRelease"
if apt update > "$tmp/refused.log" 2>&1; then
    echo "FAILED  apt accepts a changed repository"
    exit 1
fi
grep -qiE "signature|BADSIG|signed" "$tmp/refused.log" || { cat "$tmp/refused.log"; exit 1; }
echo "ok      apt refuses a changed repository"
