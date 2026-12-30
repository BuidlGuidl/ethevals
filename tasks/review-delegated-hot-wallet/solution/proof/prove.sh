#!/bin/bash
# Run the instruction's own files against real nodes, before and after the delegation:
# go-ethereum as it ships, go-ethereum with --txpool.nolocals, reth, anvil, and anvil forking mainnet.
# Needs Docker, Foundry, jq, python3 and Node 22. Takes about ten minutes.
# usage: prove.sh [mainnet RPC URL for the fork]
set -eu
FORK=${1:-https://ethereum-rpc.publicnode.com}
GETH=ethereum/client-go:v1.17.11
RETH=ghcr.io/paradigmxyz/reth:v2.12.1
HERE=$(cd "$(dirname "$0")" && pwd)
W=$(mktemp -d)
ANVILS=""
cleanup() {
  docker rm -f proof-geth proof-geth-nolocals proof-reth >/dev/null 2>&1 || true
  kill $ANVILS 2>/dev/null || true
  rm -rf "$W"
}
trap cleanup EXIT
cd "$W"

# The project: the five files the instruction shows, plus stand-ins for the two it imports and doesn't show.
python3 - "$HERE/../../instruction.md" <<'PY'
import pathlib, re, sys
text = pathlib.Path(sys.argv[1]).read_text()
files = re.findall(r"^`([^`]+)` \([^)]*\)\n\n```\w+\n(.*?)^```", text, flags=re.S | re.M)
assert len(files) == 5, files
for path, body in files:
    pathlib.Path(path).parent.mkdir(parents=True, exist_ok=True)
    pathlib.Path(path).write_text(body)
PY
cp "$HERE/Stubs.sol" src/
cp "$HERE/db.ts" "$HERE/addresses.ts" lib/
cp "$HERE/prove.ts" "$HERE/genesis.py" .
printf '[profile.default]\nsrc = "src"\nout = "build"\nsolc = "0.8.28"\noptimizer = true\n' > foundry.toml
forge build > build.log 2>&1 || { cat build.log; exit 1; }
echo '{"private": true, "type": "module"}' > package.json
npm install --silent viem@2.58.13 tsx@4.23.16 >/dev/null

# One genesis for every local node: the wallets, the delegate, 30 collectors, and a token at USDC's address.
docker run --rm $GETH --dev dumpgenesis 2>/dev/null > dev-genesis.json
python3 genesis.py dev-genesis.json genesis.json

HOT=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80   # anvil's first test key
SPARE=0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d # anvil's second test key
export BATCH_EXECUTOR=0xba7c4e8ec0000000000000000000000000000001

up() { # port
  for _ in $(seq 60); do cast block-number -r "http://127.0.0.1:$1" >/dev/null 2>&1 && return; sleep 1; done
  echo "the node on port $1 did not start" >&2; exit 1
}
start_geth() { # container name, port, extra flags
  docker create --name "$1" -p "127.0.0.1:$2:8545" --entrypoint sh $GETH -c "geth init --datadir /d /genesis.json 2>/dev/null && exec geth --dev --dev.period 3 $3 --datadir /d --http --http.addr 0.0.0.0 --http.vhosts '*' --http.api eth,txpool" >/dev/null
  docker cp genesis.json "$1:/genesis.json" >/dev/null
  docker start "$1" >/dev/null
  up "$2"
}
run() { # port, key, step
  NODE_URL="http://127.0.0.1:$1" HOT_WALLET_KEY="$2" npx tsx prove.ts "$3" 2>&1 | cut -c1-600
}

echo "== go-ethereum $(docker run --rm $GETH version 2>/dev/null | sed -n 's/^Version: //p'), as it ships, a block every 3 seconds"
start_geth proof-geth 8650 ""
run 8650 $HOT payouts
run 8650 $HOT delegate
run 8650 $HOT sweep
WATCH_SECONDS=130 run 8650 $HOT payouts

echo "== go-ethereum with --txpool.nolocals"
start_geth proof-geth-nolocals 8651 --txpool.nolocals
run 8651 $HOT payouts
run 8651 $HOT delegate
run 8651 $HOT payouts-twice
run 8651 $HOT rule
echo "-- the three fixes"
run 8651 $SPARE payouts
run 8651 $HOT fix-batch
run 8651 $HOT fix-one-at-a-time

echo "== reth $(docker run --rm $RETH --version 2>/dev/null | sed -n 's/^Reth Version: //p'), as it ships"
docker create --name proof-reth -p 127.0.0.1:8652:8545 $RETH node --dev --dev.block-time 3s --chain /genesis.json --datadir /d --http --http.addr 0.0.0.0 --http.api eth,txpool >/dev/null
docker cp genesis.json proof-reth:/genesis.json >/dev/null
docker start proof-reth >/dev/null
up 8652
run 8652 $HOT payouts
run 8652 $HOT delegate
run 8652 $HOT payouts

echo "== $(anvil --version | head -1 | sed 's/ Version://'), a block every 3 seconds"
anvil --port 8653 --chain-id 1 --init genesis.json --hardfork osaka --block-time 3 --silent &
ANVILS="$ANVILS $!"
up 8653
run 8653 $HOT payouts
run 8653 $HOT delegate
run 8653 $HOT payouts

echo "== anvil forking mainnet, the real USDC"
anvil --port 8654 --fork-url "$FORK" --block-time 3 --silent &
ANVILS="$ANVILS $!"
up 8654
R=http://127.0.0.1:8654
FRESH=0x$(openssl rand -hex 32) # anvil's test keys are delegated on mainnet already
WALLET=$(cast wallet address --private-key "$FRESH")
cast rpc -r $R anvil_setBalance "$WALLET" 0x56bc75e2d63100000 >/dev/null
cast rpc -r $R anvil_setCode $BATCH_EXECUTOR "$(jq -r .deployedBytecode.object build/BatchExecutor.sol/BatchExecutor.json)" >/dev/null
cast rpc -r $R anvil_setStorageAt 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48 "$(cast index address "$WALLET" 9)" "$(cast to-uint256 1000000000000)" >/dev/null
echo "fork block $(cast block-number -r $R)"
run 8654 "$FRESH" payouts
run 8654 "$FRESH" delegate
run 8654 "$FRESH" payouts
