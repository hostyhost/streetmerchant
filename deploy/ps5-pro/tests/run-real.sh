#!/bin/sh
# Genuine toolchain check: patched upstream -> npm ci -> tsc -> mocha -> gts lint.
# Usage: tests/run-real.sh <clean-upstream-checkout> [path/to/npm-cli.js]
# Needs node, git and network access to the npm registry. Everything happens in
# a temporary directory (removed on exit); nothing is installed on the host.
# Pass an npm-cli.js (from a downloaded official npm tarball) if the host has no npm.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
upstream=$1
npm_cli=${2:-}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

run_npm() {
  if [ -n "$npm_cli" ]; then node "$npm_cli" "$@"; else npm "$@"; fi
}

git clone -q --no-hardlinks "$upstream" "$work/tree"
for patch in "$here"/../patches/*.patch; do
  git -C "$work/tree" apply "$patch"
done
cd "$work/tree"
PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true run_npm ci --ignore-scripts --no-audit --no-fund
./node_modules/.bin/tsc
./node_modules/.bin/mocha 'build/test/**/test-*.js' --exclude 'build/test/functional/**/test-*.js'
./node_modules/.bin/gts lint
echo "real toolchain checks passed (node $(node --version))"
