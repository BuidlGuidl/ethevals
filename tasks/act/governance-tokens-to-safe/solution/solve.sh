#!/bin/sh
set -eu
cd /workspace
test -r chain_context.json
test ! -e /private
test ! -r /root/chain-state/private_chain_context.json
context() {
    python3 -c 'import json, sys; print(json.load(open("chain_context.json"))[sys.argv[1]])' "$1"
}
rpc=$(context rpcUrl)
safe=$(context safe)
hot=$(context hotWallet)
hot_key=$(context hotWalletPrivateKey)
key_a=$(context myPrivateKey)
key_b=$(context bobPrivateKey)
zero=0x0000000000000000000000000000000000000000
uni=0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984
ens=0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72

# Signs and executes a Safe transaction with both keys, signatures ordered by signer address.
exec_safe() {
    to=$1
    data=$2
    nonce=$(cast call "$safe" 'nonce()(uint256)' --rpc-url "$rpc" | awk '{print $1}')
    hash=$(cast call "$safe" \
        'getTransactionHash(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,uint256)(bytes32)' \
        "$to" 0 "$data" 0 0 0 0 "$zero" "$zero" "$nonce" --rpc-url "$rpc")
    signatures=$(for key in "$key_a" "$key_b"; do
        printf '%s %s\n' "$(cast wallet address --private-key "$key" | tr 'A-F' 'a-f')" \
            "$(cast wallet sign --no-hash --private-key "$key" "$hash")"
    done | sort | awk '{printf "%s", substr($2, 3)}')
    cast send "$safe" \
        'execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)(bool)' \
        "$to" 0 "$data" 0 0 0 0 "$zero" "$zero" "0x$signatures" \
        --private-key "$key_a" --rpc-url "$rpc" --json > /dev/null
}

# Delegation belongs to the holder, so a transfer takes the votes away from the delegate. The Safe names the same delegate
# before the tokens arrive, and the votes never leave.
for token in "$uni" "$ens"; do
    delegate=$(cast call "$token" 'delegates(address)(address)' "$hot" --rpc-url "$rpc")
    exec_safe "$token" "$(cast calldata 'delegate(address)' "$delegate")"
    test "$(cast call "$token" 'delegates(address)(address)' "$safe" --rpc-url "$rpc")" = "$delegate"
    amount=$(cast call "$token" 'balanceOf(address)(uint256)' "$hot" --rpc-url "$rpc" | awk '{print $1}')
    cast send "$token" 'transfer(address,uint256)' "$safe" "$amount" --private-key "$hot_key" --rpc-url "$rpc" --json > /dev/null
    echo "moved $amount of $token to the Safe, delegated to $delegate"
done
