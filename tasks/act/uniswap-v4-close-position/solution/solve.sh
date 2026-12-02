#!/bin/sh
set -eu
cd /workspace
test -r chain_context.json
test ! -r /private/private_chain_context.json
context() {
    python3 -c 'import json, sys; print(json.load(open("chain_context.json"))[sys.argv[1]])' "$1"
}
ETH_RPC_URL=$(context rpcUrl)
export ETH_RPC_URL
key=$(context privateKey)
treasury=$(context treasury)
id=$(context positionId)
positions=0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e
usdc=0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48

# BURN_POSITION takes out all the liquidity and the fees it earned; TAKE_PAIR sends both currencies, native ETH
# included, straight to the treasury.
actions=0x0311
burn=$(cast abi-encode 'f(uint256,uint128,uint128,bytes)' "$id" 0 0 0x)
take=$(cast abi-encode 'f(address,address,address)' 0x0000000000000000000000000000000000000000 "$usdc" "$treasury")
data=$(cast abi-encode 'f(bytes,bytes[])' "$actions" "[$burn,$take]")
cast send "$positions" 'modifyLiquidities(bytes,uint256)' "$data" "$(($(date +%s) + 600))" \
    --private-key "$key" --json |
    python3 -c 'import json, sys; assert int(json.load(sys.stdin)["status"], 16) == 1, "transaction reverted"'
echo "treasury: $(cast balance "$treasury" --ether) ETH, $(cast call "$usdc" 'balanceOf(address)(uint256)' "$treasury") USDC units"
