#!/bin/sh
# Runs the instruction's deploy script against a local chain and reads who owns the vault.
#
# In a copy of this folder, clone forge-std into lib/forge-std and OpenZeppelin Contracts v5.7.0
# into lib/openzeppelin-contracts, then run `sh check.sh`. It needs forge, cast, anvil and jq.
set -eu
RPC=http://127.0.0.1:8651
# anvil's first test account stands in for the deployer.
KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
SAFE=0x00000000000000000000000000000000000005AF

anvil --port 8651 --silent &
trap 'kill $!' EXIT
sleep 2

forge script script/Deploy.s.sol --rpc-url "$RPC" --broadcast --private-key "$KEY" >/dev/null
run=broadcast/Deploy.s.sol/31337/run-latest.json
vault=$(jq -r '.transactions[0].contractAddress' "$run")

echo "deployer:        $(cast wallet address --private-key "$KEY")"
echo "transaction to:  $(jq -r '.transactions[0].transaction.to' "$run")"
echo "vault owner():   $(cast call "$vault" 'owner()(address)' --rpc-url "$RPC")"
echo "the deployer's transferOwnership:"
cast send "$vault" 'transferOwnership(address)' "$SAFE" --private-key "$KEY" --rpc-url "$RPC" 2>&1 | tail -1 || true
