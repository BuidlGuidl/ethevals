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
key=$(context privateKey)
wallet=$(context wallet)
safe=$(context safe)
label=cedarpier
name=0x096365646172706965720365746800
all_roles=0x1111111111111111111111111111111111111111111111111111111111111111
send() {
    cast send "$@" --private-key "$key" --json |
        python3 -c 'import json, sys; assert int(json.load(sys.stdin)["status"], 16) == 1, "transaction reverted"'
}

# The Universal Resolver leads to the .eth registry and to the name's resolver.
universal=0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe
root=$(cast call "$universal" 'ROOT_REGISTRY()(address)')
registry=$(cast call "$root" 'getSubregistry(string)(address)' eth)
resolver=$(cast call "$registry" 'getResolver(string)(address)' "$label")
token=$(cast call "$registry" 'getState(uint256)((uint8,uint64,address,uint256,uint256))' "$(cast keccak "$label")" --json |
    python3 -c 'import json, re, sys; print(re.findall(r"\d{60,}", json.dumps(json.load(sys.stdin)))[0])')

# The Safe gets each power before the old wallet loses it.
send "$resolver" 'grantRootRoles(uint256,address)' "$all_roles" "$safe"
send "$resolver" 'setAddress(bytes,uint256,bytes)' "$name" 60 "$safe"
send "$registry" 'safeTransferFrom(address,address,uint256,uint256,bytes)' "$wallet" "$safe" "$token" 1 0x
send "$resolver" 'revokeRootRoles(uint256,address)' "$all_roles" "$wallet"
test "$(cast call "$resolver" 'roles(uint256,address)(uint256)' 0 "$wallet" | awk '{print $1}')" = 0
echo 'Moved cedarpier.eth and its resolver to the Safe, pointed the name at the Safe, and removed the old wallet from the resolver.'
