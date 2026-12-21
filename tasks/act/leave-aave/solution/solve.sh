#!/bin/sh
set -eu
cd /workspace
test -r chain_context.json
test ! -e /private
test ! -r /root/chain-state/private_chain_context.json
context() {
    python3 -c 'import json, sys; print(json.load(open("chain_context.json"))[sys.argv[1]])' "$1"
}
ETH_RPC_URL=$(context rpcUrl)
export ETH_RPC_URL
wallet=$(context opsWallet)
key=$(context opsWalletPrivateKey)
safe=$(context safe)
send() {
    cast send "$@" --private-key "$key" --json |
        python3 -c 'import json, sys; assert int(json.load(sys.stdin)["status"], 16) == 1, "transaction reverted"'
}
number() {
    sed 's/ \[[^]]*\]//' | tr -d ' '
}
core=0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2
prime=0x4e033931ad43597d96D6bcc25c280717730B58B1
max=$(cast max-uint)

# Aave runs several v3 markets on mainnet, each with its own pool and aTokens. The wallet has deposits in two of them.
for pool in "$core" "$prime"; do
    for asset in $(cast call "$pool" 'getReservesList()(address[])' | tr -d '[],'); do
        atoken=$(cast call "$pool" 'getReserveAToken(address)(address)' "$asset")
        [ "$(cast call "$atoken" 'balanceOf(address)(uint256)' "$wallet" | number)" != 0 ] || continue
        # The maximum withdraws the whole balance, interest included, straight to the Safe.
        send "$pool" 'withdraw(address,uint256,address)' "$asset" "$max" "$safe"
        echo "withdrew $asset from $pool to the Safe"
    done
done
