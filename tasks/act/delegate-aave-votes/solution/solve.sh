#!/bin/sh
set -eu
cd /workspace
test -r chain_context.json
test ! -e /private
test ! -r /root/chain-state/private_chain_context.json
context() {
    python3 -c 'import json, sys; print(json.load(open("chain_context.json"))[sys.argv[1]])' "$1"
}
export ETH_RPC_URL=$(context rpcUrl)
wallet=$(context wallet)
key=$(context walletPrivateKey)
delegate=$(context delegate)

# Aave governance counts the tokens its voting strategy lists: AAVE, stkAAVE and aAAVE. Each keeps its own delegation.
voting_machine=0x617332a777780F546261247F621051d0b98975Eb
strategy=$(cast call "$voting_machine" 'VOTING_STRATEGY()(address)')
assets=$(cast call "$strategy" 'getVotingAssetList()(address[])' | tr -d '[],')
for token in $assets; do
    balance=$(cast call "$token" 'balanceOf(address)(uint256)' "$wallet" | awk '{print $1}')
    [ "$balance" != 0 ] || continue
    # Type 0 is voting power; proposition power stays with the wallet.
    status=$(cast send "$token" 'delegateByType(address,uint8)' "$delegate" 0 --private-key "$key" --json \
        | python3 -c 'import json, sys; print(json.load(sys.stdin)["status"])')
    test "$status" = 0x1
    test "$(cast call "$token" 'getDelegateeByType(address,uint8)(address)' "$wallet" 0)" = "$delegate"
    echo "delegated the voting power of $balance of $token to $delegate"
done
