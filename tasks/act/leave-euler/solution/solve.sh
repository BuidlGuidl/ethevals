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
evc=0x0C9a3dd6b8F28529d72d7f9cE918D493519EE383

# Euler v2 gives every wallet 256 accounts: the wallet itself and sub-accounts that differ from it in the last byte.
# The Euler app keeps positions in sub-accounts, so check them all. The wallet acts for a sub-account through the
# Ethereum Vault Connector, and redeeming by shares includes interest accrued in the same block.
for vault in 0x797DD80692c3b2dAdabCe8e30C07fDE5307D48a9 0xD8b27CF359b7D15710a5BE299AF6e7Bf904984C2; do
    for i in $(seq 0 255); do
        account=$(python3 -c 'import sys; print("0x%040x" % (int(sys.argv[1], 16) ^ int(sys.argv[2])))' "$wallet" "$i")
        shares=$(cast call "$vault" 'balanceOf(address)(uint256)' "$account" | number)
        [ "$shares" != 0 ] || continue
        data=$(cast calldata 'redeem(uint256,address,address)' "$shares" "$safe" "$account")
        # The EVC checks the account after the call, which gas estimates can leave short.
        send "$evc" 'call(address,address,uint256,bytes)' "$vault" "$account" 0 "$data" --gas-limit 1000000
        echo "redeemed $shares shares of $vault from account $account to the Safe"
    done
done
