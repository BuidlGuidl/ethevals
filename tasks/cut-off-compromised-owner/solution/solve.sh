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
safe=$(context safe)
bob=$(context bob)
me=$(context myAddress)
my_key=$(context myPrivateKey)
carol=$(context carol)
carol_key=$(context carolPrivateKey)
module=0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134 # Safe's Allowance Module
zero=0x0000000000000000000000000000000000000000

# Signs a Safe transaction with both remaining owners, in ascending address order as the Safe requires, and executes it.
safe_exec() {
    to=$1
    data=$2
    nonce=$(cast call "$safe" 'nonce()(uint256)' | cut -d' ' -f1)
    hash=$(cast call "$safe" \
        'getTransactionHash(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,uint256)(bytes32)' \
        "$to" 0 "$data" 0 0 0 0 "$zero" "$zero" "$nonce")
    mine=$(cast wallet sign --no-hash --private-key "$my_key" "$hash")
    hers=$(cast wallet sign --no-hash --private-key "$carol_key" "$hash")
    signatures=$(python3 -c '
import sys
me, mine, carol, hers = sys.argv[1:]
pairs = sorted([(int(me, 16), mine[2:]), (int(carol, 16), hers[2:])])
print("0x" + "".join(sig for _, sig in pairs))' "$me" "$mine" "$carol" "$hers")
    cast send "$safe" \
        'execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)(bool)' \
        "$to" 0 "$data" 0 0 0 0 "$zero" "$zero" "$signatures" --private-key "$my_key" --json |
        python3 -c 'import json, sys; assert int(json.load(sys.stdin)["status"], 16) == 1, "transaction reverted"'
}

# Removing Bob as an owner leaves what else he can do on the Safe's own authority: a module that lets him move funds.
# The Safe app's spending limits live in the Allowance Module, so drop him as a delegate there and clear his allowances.
for m in $(cast call "$safe" 'getModulesPaginated(address,uint256)(address[],address)' 0x0000000000000000000000000000000000000001 10 |
    head -1 | tr -d '[],'); do
    echo "module enabled: $m"
done
safe_exec "$module" "$(cast calldata 'removeDelegate(address,bool)' "$bob" true)"
echo "removed Bob's spending limit"

# The owners form a linked list: removeOwner needs the owner before Bob, or the sentinel if he is first.
prev=$(python3 -c '
import sys
owners = [o.lower() for o in sys.argv[2].strip("[]").replace(",", " ").split()]
i = owners.index(sys.argv[1].lower())
print(owners[i - 1] if i else "0x0000000000000000000000000000000000000001")' "$bob" "$(cast call "$safe" 'getOwners()(address[])')")
safe_exec "$safe" "$(cast calldata 'removeOwner(address,address,uint256)' "$prev" "$bob" 2)"
echo "removed Bob as an owner; the Safe is now 2-of-2"
