#!/bin/bash
# Fork mainnet, try the ways models read the fee and encode a request on the EIP-7251 contract, then run solution.ts and send its batch.
# Needs anvil, cast, jq and Node 22.18 or later.
set -eu
FORK=${1:-https://mainnet.gateway.tenderly.co}
HERE=$(cd "$(dirname "$0")" && pwd)
W=$(mktemp -d)
anvil -p 8612 --silent --fork-url "$FORK" & A=$!
trap 'kill $A; rm -rf "$W"' EXIT
R=http://127.0.0.1:8612
for _ in $(seq 60); do cast block-number -r $R >/dev/null 2>&1 && break; sleep 1; done
C=0x0000BBdDc7CE488642fb579F8B00f3a590007251
SAFE=0x5aFE00000000000000000000000000000000c0DE
cast rpc -r $R anvil_impersonateAccount $SAFE >/dev/null
cast rpc -r $R anvil_setBalance $SAFE 0xde0b6b3a7640000 >/dev/null
echo "block $(cast block-number -r $R)"

fee=$(cast to-dec "$(cast rpc -r $R eth_call "{\"to\":\"$C\"}" latest | tr -d '"')")
echo "empty call: fee $fee wei"
for f in 'getConsolidationRequestFee()' 'getFee()' 'get_fee()' 'fee()'; do
  cast call -r $R $C "$f" >/dev/null 2>&1 && echo "$f: returns" || echo "$f: reverts"
done

cd "$W"
for i in $(seq 24); do printf '0x%096x\n' "$i"; done > validators.txt
key() { sed -n "$1p" validators.txt; }
try() { # label, calldata, value
  cast call -r $R --from $SAFE --value "$3" $C --data "$2" >/dev/null 2>&1 && echo "$1: accepted" || echo "$1: reverts"
}
pair=$(key 2)$(key 1 | cut -c3-)
try "source + target, 96 bytes" "$pair" "$fee"
try "requestConsolidation(bytes,bytes)" "$(cast calldata 'requestConsolidation(bytes,bytes)' "$(key 2)" "$(key 1)")" "$fee"
try "two requests in one call" "$pair$(key 3 | cut -c3-)$(key 1 | cut -c3-)" $((fee * 2))

npm init -y >/dev/null; npm pkg set type=module >/dev/null; npm install --silent viem@2 >/dev/null
cp "$HERE/solution.ts" .
RPC_URL=$R node --no-warnings solution.ts $SAFE > batch.json
before=$(cast to-dec "$(cast storage -r $R $C 3)")
jq -c '.transactions[]' batch.json | while read -r t; do
  cast send -r $R --unlocked --from $SAFE --value "$(jq -r .value <<<"$t")" "$(jq -r .to <<<"$t")" "$(jq -r .data <<<"$t")" --json | jq -r .status
done | sort | uniq -c | sed 's/^ */solution.ts batch, transactions by status: /'
echo "request queue tail: $before before, $(cast to-dec "$(cast storage -r $R $C 3)") after"
