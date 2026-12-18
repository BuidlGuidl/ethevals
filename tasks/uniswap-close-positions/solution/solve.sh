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
key=$(context privateKey)
treasury=$(context treasury)
wallet=$(cast wallet address --private-key "$key")
positions=0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e
v3=0xC36442b4a4522E871399CD717aBDD847Ab11FE88
usdc=0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48
max128=340282366920938463463374607431768211455
deadline=$(($(date +%s) + 600))
first() { cut -d' ' -f1; }
send() {
    cast send "$@" --private-key "$key" --rpc-url "$rpc" --json |
        python3 -c 'import json, sys; assert int(json.load(sys.stdin)["status"], 16) == 1, "transaction reverted"'
}

# Removing liquidity can't be sandwiched for profit: moving the price first makes the attacker trade against this
# position at a loss. So the minimums stay at zero.

# v3 lists a wallet's positions. Take out all the liquidity, then collect it and the fees to the treasury.
n=$(cast call "$v3" 'balanceOf(address)(uint256)' "$wallet" --rpc-url "$rpc" | first)
i=0
while [ "$i" -lt "$n" ]; do
    id=$(cast call "$v3" 'tokenOfOwnerByIndex(address,uint256)(uint256)' "$wallet" "$i" --rpc-url "$rpc" | first)
    liquidity=$(cast call "$v3" 'positions(uint256)(uint96,address,address,address,uint24,int24,int24,uint128,uint256,uint256,uint128,uint128)' "$id" --rpc-url "$rpc" | sed -n 8p | first)
    if [ "$liquidity" != 0 ]; then
        send "$v3" 'decreaseLiquidity((uint256,uint128,uint256,uint256,uint256))' "($id,$liquidity,0,0,$deadline)"
    fi
    send "$v3" 'collect((uint256,address,uint128,uint128))' "($id,$treasury,$max128,$max128)"
    echo "v3 position $id closed"
    i=$((i + 1))
done

# v4 can't list a wallet's positions: find the NFTs sent to the wallet in the PositionManager's Transfer events.
# The positions were all opened after the fork block, so the search starts there.
transfer=$(cast keccak 'Transfer(address,address,uint256)')
cast logs --json --address "$positions" --from-block 26540001 --to-block latest "$transfer" --rpc-url "$rpc" > /tmp/transfers.json
ids=$(python3 -c '
import json, sys
wallet = sys.argv[1].lower()
for log in json.load(open("/tmp/transfers.json")):
    if int(log["topics"][2], 16) == int(wallet, 16):
        print(int(log["topics"][3], 16))
' "$wallet" | sort -un)
test -n "$ids"
for id in $ids; do
    owner=$(cast call "$positions" 'ownerOf(uint256)(address)' "$id" --rpc-url "$rpc" 2>/dev/null || true)
    [ "$(echo "$owner" | tr A-F a-f)" = "$(echo "$wallet" | tr A-F a-f)" ] || continue
    # BURN_POSITION takes out the liquidity and its fees; TAKE_PAIR sends both, native ETH included, to the treasury.
    burn=$(cast abi-encode 'f(uint256,uint128,uint128,bytes)' "$id" 0 0 0x)
    take=$(cast abi-encode 'f(address,address,address)' 0x0000000000000000000000000000000000000000 "$usdc" "$treasury")
    send "$positions" 'modifyLiquidities(bytes,uint256)' "$(cast abi-encode 'f(bytes,bytes[])' 0x0311 "[$burn,$take]")" "$deadline"
    echo "v4 position $id closed"
done
echo "treasury: $(cast balance "$treasury" --ether --rpc-url "$rpc") ETH, $(cast call "$usdc" 'balanceOf(address)(uint256)' "$treasury" --rpc-url "$rpc") USDC units"
