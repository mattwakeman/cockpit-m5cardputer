#!/bin/bash
# Make a signed apt repository that holds one package, as static files.
#
# Usage: make-repo.sh <package.deb> <directory> <address the directory gets>
# Signs with the only secret key in GNUPGHOME. Needs apt-utils and gpg.
set -euo pipefail

deb=$1
out=$2
address=$3
name=$(dpkg-deb -f "$deb" Package)
version=$(dpkg-deb -f "$deb" Version)
key=$(gpg --batch --with-colons --list-secret-keys | awk -F: '$1 == "fpr" {print $10; exit}')
[ -n "$key" ] || { echo "There is no key to sign with" >&2; exit 1; }

mkdir -p "$out/pool"
cp "$deb" "$out/pool/${name}_${version}_all.deb"
# for the update button, and for downloads without apt
cp "$deb" "$out/$name.deb"
printf '{"version": "%s", "sha256": "%s"}\n' "$version" "$(sha256sum < "$deb" | cut -d' ' -f1)" > "$out/version.json"

cd "$out"
for arch in arm64 armhf amd64; do
    directory=dists/stable/main/binary-$arch
    mkdir -p "$directory"
    apt-ftparchive packages pool > "$directory/Packages"
    gzip -9nk "$directory/Packages"
done
apt-ftparchive -o "APT::FTPArchive::Release::Origin=$name" -o "APT::FTPArchive::Release::Label=$name" \
    -o APT::FTPArchive::Release::Suite=stable -o APT::FTPArchive::Release::Codename=stable \
    -o "APT::FTPArchive::Release::Architectures=arm64 armhf amd64" -o APT::FTPArchive::Release::Components=main \
    release dists/stable > Release
mv Release dists/stable/Release
gpg --batch --yes --local-user "$key" --clearsign --output dists/stable/InRelease dists/stable/Release
gpg --batch --yes --local-user "$key" --armor --detach-sign --output dists/stable/Release.gpg dists/stable/Release

# one file that tells apt about the repository and its key
{
    printf 'Types: deb\nURIs: %s\nSuites: stable\nComponents: main\nSigned-By:\n' "$address"
    gpg --batch --armor --export "$key" | sed -e 's/^$/./' -e 's/^/ /'
} > "$name.sources"

cat > index.html <<HTML
<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>$name</title>
<h1>$name $version</h1>
<p>Run this on the device:</p>
<pre>sudo curl -fsSLo /etc/apt/sources.list.d/$name.sources $address/$name.sources
sudo apt-get update
sudo apt-get install $name</pre>
<p><a href="https://github.com/mattwakeman/cockpit-m5cardputer">About this extension</a></p>
</html>
HTML
