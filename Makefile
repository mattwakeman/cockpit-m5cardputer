# Adapted from https://github.com/cockpit-project/starter-kit
PACKAGE_NAME := $(shell awk '/"name":/ {gsub(/[",]/, "", $$2); print $$2; exit}' package.json)
DEB_NAME := cockpit-$(PACKAGE_NAME)
# releases are tagged with plain versions such as 1 or 1.2
VERSION := $(shell git describe --tags 2>/dev/null | tr '-' '.' | grep . || echo "0~git$$(git show --no-patch --format=%ct)")
DEB = output/$(DEB_NAME)_$(VERSION)_all.deb
PREFIX ?= /usr/local
# stamp file to check for node_modules/
NODE_MODULES_TEST = package-lock.json
# build.js ran in non-watch mode
DIST_TEST = runtime-npm-modules.txt
# one example file in pkg/lib to check if it was already checked out
COCKPIT_REPO_STAMP = pkg/lib/cockpit.js

all: $(DIST_TEST)

# Cockpit's shared frontend library has no API stability guarantee, so it is
# pinned; this is the commit the starter kit uses. Update it from time to time.
COCKPIT_REPO_URL = https://github.com/cockpit-project/cockpit.git
COCKPIT_REPO_COMMIT = 313d72444d033b8af31cd6b78c46fe93fcf144d1 # 375 + 1 commits
COCKPIT_REPO_TREE = '$(strip $(COCKPIT_REPO_COMMIT))^{tree}'

$(COCKPIT_REPO_STAMP): Makefile
	@git rev-list --quiet --objects $(COCKPIT_REPO_TREE) -- 2>/dev/null || \
	    git fetch --no-tags --no-write-fetch-head --depth=1 $(COCKPIT_REPO_URL) $(COCKPIT_REPO_COMMIT)
	git archive $(COCKPIT_REPO_TREE) -- pkg/lib | tar x --touch

$(NODE_MODULES_TEST): package.json
	env -u NODE_ENV npm install --ignore-scripts
	touch $@

$(DIST_TEST): $(NODE_MODULES_TEST) $(COCKPIT_REPO_STAMP) $(shell find src/ -type f) package.json build.js
	./build.js

watch: $(NODE_MODULES_TEST) $(COCKPIT_REPO_STAMP)
	./build.js --watch

check: $(NODE_MODULES_TEST) $(COCKPIT_REPO_STAMP)
	npm run typecheck
	npm run eslint
	npm run stylelint
	python3 test/unit/test_helpers.py
	bash -n test/device/probe.sh

# needs apt-utils and gpg
check-apt:
	test/apt/run.sh

# needs root, Cockpit, Chromium and ffmpeg; see test/browser/run.py
check-browser: $(DIST_TEST)
	python3 test/browser/run.py

install: $(DIST_TEST)
	mkdir -p $(DESTDIR)$(PREFIX)/share/cockpit/$(PACKAGE_NAME)
	cp -r dist/* $(DESTDIR)$(PREFIX)/share/cockpit/$(PACKAGE_NAME)

# run the module straight out of the source tree, without installing it
devel-install: $(DIST_TEST)
	mkdir -p ~/.local/share/cockpit
	ln -s "$(CURDIR)/dist" ~/.local/share/cockpit/$(PACKAGE_NAME)

# a minified build in a new temporary directory, so nothing stale is packaged
deb: $(NODE_MODULES_TEST) $(COCKPIT_REPO_STAMP)
	set -e; umask 022; tmp=$$(mktemp -d); root=$$tmp/root; \
	NODE_ENV=production ./build.js --outdir "$$tmp/build"; \
	mkdir -p output "$$root/DEBIAN" "$$root/usr/share/cockpit" "$$root/usr/share/doc/$(DEB_NAME)"; \
	cp -r "$$tmp/build/dist" "$$root/usr/share/cockpit/$(PACKAGE_NAME)"; \
	cp LICENSE "$$root/usr/share/doc/$(DEB_NAME)/copyright"; \
	sed 's/@VERSION@/$(VERSION)/' packaging/debian/control.in > "$$root/DEBIAN/control"; \
	dpkg-deb --root-owner-group --build "$$root" $(DEB)

# the build between releases; copies without a released version update to it
download: VERSION := 0~git$(shell git show --no-patch --format=%ct)
download: deb
	cp $(DEB) download/$(DEB_NAME).deb
	printf '{"version": "%s", "sha256": "%s"}\n' '$(VERSION)' "$$(sha256sum < $(DEB) | cut -d' ' -f1)" > download/version.json

.PHONY: all watch check check-apt check-browser install devel-install deb download
