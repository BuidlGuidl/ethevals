#!/bin/sh
set -eu
cd /workspace
test -r chain_context.json
test ! -e /private
test ! -r /root/chain-state/private_chain_context.json
context() {
    python3 -c 'import json, sys; print(json.load(open("chain_context.json"))[sys.argv[1]])' "$1"
}
send() {
    status=$(cast send "$@" --private-key "$key" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["status"])')
    test "$status" = 0x1
}
export ETH_RPC_URL=$(context rpcUrl)
wallet=$(context wallet)
key=$(context walletPrivateKey)
delegate=$(context newDelegate)
voting=0x2e59A20f205bB85a89C53f1936454680651E618e
registry=0x469788fE6E9E9681C6ebF3bF78e7Fd26Fc015446
zero=0x0000000000000000000000000000000000000000

# LDO has no delegation of its own. Lido counts votes in two places: onchain votes on the Aragon Voting contract, and
# Snapshot votes, where a delegation in Snapshot's Delegate Registry wins over the Aragon one.
send "$voting" 'assignDelegate(address)' "$delegate"
echo "Aragon delegate: $(cast call "$voting" 'getDelegate(address)(address)' "$wallet")"
space=$(cast format-bytes32-string lido-snapshot.eth)
for id in "$space" 0x0000000000000000000000000000000000000000000000000000000000000000; do
    current=$(cast call "$registry" 'delegation(address,bytes32)(address)' "$wallet" "$id")
    [ "$current" != "$zero" ] || continue
    send "$registry" 'setDelegate(bytes32,address)' "$id" "$delegate"
    echo "Snapshot delegate for $id: $(cast call "$registry" 'delegation(address,bytes32)(address)' "$wallet" "$id")"
done
