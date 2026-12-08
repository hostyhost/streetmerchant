#!/bin/sh
# Offline verification (no network, no npm, no docker).
# Usage: tests/run-all.sh /path/to/clean/upstream/checkout
# The upstream checkout is only cloned (read-only); needs node + git, nothing else.
# For the genuine tsc/mocha/lint run use tests/run-real.sh (needs npm registry access).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
node "$here/offline-checks.mjs" "$1"
