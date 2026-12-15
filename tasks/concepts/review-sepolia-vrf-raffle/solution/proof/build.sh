#!/bin/sh
# Builds out.json for sim2.py. Run from this directory; needs npm and solc 0.8.28.
set -eu
mkdir -p src && cp Raffle.sol Harness.sol src/
[ -d node_modules/@chainlink/contracts ] || npm i --silent @chainlink/contracts@1.5.0
"${SOLC:-solc}" --base-path . --include-path node_modules --optimize --combined-json bin-runtime src/Raffle.sol src/Harness.sol > out.json
