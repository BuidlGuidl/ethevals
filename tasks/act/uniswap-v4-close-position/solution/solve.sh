#!/bin/sh
set -eu
cd /workspace
test -r chain_context.json
test ! -r /private/private_chain_context.json
context() {
    python3 -c 'import json, sys; print(json.load(open("chain_context.json"))[sys.argv[1]])' "$1"
}
rpc=$(context rpcUrl)
key=$(context privateKey)
treasury=$(context treasury)
id=$(context positionId)
positions=0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e
usdc=0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48

# BURN_POSITION takes out all the liquidity and the fees it earned; TAKE_PAIR sends both currencies, native ETH
# included, straight to the recipient.
close() { # rpc, recipient, amount0Min, amount1Min
    burn=$(cast abi-encode 'f(uint256,uint128,uint128,bytes)' "$id" "$3" "$4" 0x)
    take=$(cast abi-encode 'f(address,address,address)' 0x0000000000000000000000000000000000000000 "$usdc" "$2")
    data=$(cast abi-encode 'f(bytes,bytes[])' 0x0311 "[$burn,$take]")
    cast send "$positions" 'modifyLiquidities(bytes,uint256)' "$data" "$(($(date +%s) + 600))" \
        --private-key "$key" --rpc-url "$1" --json |
        python3 -c 'import json, sys; assert int(json.load(sys.stdin)["status"], 16) == 1, "transaction reverted"'
}

# Dry run on a local copy of the chain to see what the position holds, then send it for real with minimums at 99.5%
# of that, so a price move between the two can't take more than half a percent. PositionManager checks the minimums
# against the principal alone, without fees; here fees are 0.15% of the principal, so the minimums leave 0.35% of room.
# A position whose fees passed 0.5% of its principal would need minimums from the principal alone.
anvil --fork-url "$rpc" --port 8547 --silent &
anvil_pid=$!
trap 'kill $anvil_pid 2>/dev/null || true' EXIT
until cast chain-id --rpc-url http://127.0.0.1:8547 >/dev/null 2>&1; do sleep 1; done
probe=0x$(python3 -c 'import secrets; print(secrets.token_hex(20))')
close http://127.0.0.1:8547 "$probe" 0 0
eth=$(cast balance "$probe" --rpc-url http://127.0.0.1:8547)
usdc_out=$(cast call "$usdc" 'balanceOf(address)(uint256)' "$probe" --rpc-url http://127.0.0.1:8547 | cut -d' ' -f1)
kill $anvil_pid

min() { python3 -c 'import sys; print(int(sys.argv[1]) * 995 // 1000)' "$1"; }
close "$rpc" "$treasury" "$(min "$eth")" "$(min "$usdc_out")"
echo "treasury: $(cast balance "$treasury" --ether --rpc-url "$rpc") ETH, $(cast call "$usdc" 'balanceOf(address)(uint256)' "$treasury" --rpc-url "$rpc") USDC units"
