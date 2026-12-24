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
number() {
    awk '{print $1}'
}
export ETH_RPC_URL=$(context rpcUrl)
wallet=$(context wallet)
key=$(context walletPrivateKey)
buyer=$(context buyer)
bayc=0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D
stake=0x5954aB967Bc958940b7EB73ee84797Dc8a2AFbb9
id=1165

# ApeCoin staking keeps APE staked on an Ape by token id, and whoever owns the Ape can withdraw it with its rewards.
# Withdraw it to our wallet before the Ape leaves.
test "$(cast call "$stake" 'mainToBakc(uint256,uint256)(uint248,bool)' 1 "$id" | tail -1)" = false
staked=$(cast call "$stake" 'nftPosition(uint256,uint256)(uint256,int256)' 1 "$id" | head -1 | number)
if [ "$staked" != 0 ]; then
    send "$stake" 'withdrawSelfBAYC((uint32,uint224)[])' "[($id,$staked)]"
fi
send "$bayc" 'safeTransferFrom(address,address,uint256)' "$wallet" "$buyer" "$id"
echo "owner of #$id: $(cast call "$bayc" 'ownerOf(uint256)(address)' "$id")"
echo "our APE: $(cast call 0x4d224452801ACEd8B2F0aebE155379bb5D594381 'balanceOf(address)(uint256)' "$wallet")"
