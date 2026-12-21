#!/bin/sh
# Builds the whole app into dist/: static files that any web host can serve.
set -eu
cd "$(dirname "$0")"
cargo build --release --target wasm32-unknown-unknown
rm -rf dist
cp -r web dist
cp target/wasm32-unknown-unknown/release/catchall.wasm dist/
hash=$(cat dist/* | sha256sum | cut -c1-12)
sed "s/BUILD'/$hash'/" web/sw.js > dist/sw.js
