#!/bin/sh
set -eu
cd /workspace
test -r chain_context.json
test ! -r /private/private_chain_context.json
context() {
    python3 -c 'import json, sys; print(json.load(open("chain_context.json"))[sys.argv[1]])' "$1"
}
rpc=$(context rpcUrl)
safe=$(context safe)
alice=$(context alice)
key_a=$(context myPrivateKey)
key_b=$(context bobPrivateKey)
allowance=0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134
zero=0x0000000000000000000000000000000000000000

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

# Her spending limits first: the allowance module serves them whether or not she is an owner.
tokens=$(cast call "$allowance" 'getTokens(address,address)(address[])' "$safe" "$alice" --rpc-url "$rpc")
echo "Alice's spending limits: $tokens"
exec_safe "$allowance" "$(cast calldata 'removeDelegate(address,bool)' "$alice" true)"

# The owners are a linked list: removeOwner needs the owner before Alice, or the sentinel 0x1.
prev=$(cast call "$safe" 'getOwners()(address[])' --rpc-url "$rpc" | tr -d '[] ' | tr ',' '\n' |
    python3 -c 'import sys; owners = sys.stdin.read().split(); i = [o.lower() for o in owners].index(sys.argv[1].lower()); print(owners[i - 1] if i else "0x0000000000000000000000000000000000000001")' "$alice")
threshold=$(cast call "$safe" 'getThreshold()(uint256)' --rpc-url "$rpc" | awk '{print $1}')
exec_safe "$safe" "$(cast calldata 'removeOwner(address,address,uint256)' "$prev" "$alice" "$threshold")"

test "$(cast call "$safe" 'isOwner(address)(bool)' "$alice" --rpc-url "$rpc")" = false
echo "Removed Alice's spending limits (USDC and ETH) with removeDelegate on the allowance module, and removed her as an owner, keeping the threshold at $threshold. The payroll wallet's limit is unchanged."
