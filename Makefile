# The web player is served directly from this tree. Native targets are opt-in.
.PHONY: all build test review native test-native clean
all: build

build:
	node tools/check.mjs

test: build
	node --test test/*.test.mjs
	node panim/tools/gen-frames.mjs --check

review:
	node tools/review.mjs $(URL)

native:
	$(MAKE) -C panim build

test-native:
	$(MAKE) -C panim test

clean:
	$(MAKE) -C panim clean
