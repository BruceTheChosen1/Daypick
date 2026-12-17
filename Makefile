.PHONY: build install-local test test-native test-sync test-updates check-live live package release

build:
	bash macos/build.sh

install-local:
	bash macos/install-local.sh

test: test-native test-sync test-updates

test-native:
	bash macos/test-native.sh

test-sync:
	bash macos/test.sh

test-updates:
	bash macos/test-updates.sh

check-live:
	xcrun swift macos/Live/Launcher.swift --check

live:
	xcrun swift macos/Live/Launcher.swift

package:
	bash macos/package.sh local "$(VERSION)" "$(BUILD)"

release:
	bash macos/release.sh "$(VERSION)" "$(BUILD)"

.PHONY: test-package
test-package:
	bash macos/test-package.sh

.PHONY: package-windows
PACKAGE_WINDOWS = python3 windows/package.py --prepare --version "$(VERSION)"
package-windows:
	$(PACKAGE_WINDOWS)

-include Makefile.local
