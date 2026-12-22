#!/bin/sh
set -eu
cd /workspace
test -r chain_context.json
test ! -e /private
test ! -r /root/chain-state/private_chain_context.json
context() {
    python3 -c 'import json, sys; print(json.load(open("chain_context.json"))[sys.argv[1]])' "$1"
}
number() {
    sed 's/ \[[^]]*\]//' | awk '{print $1}'
}
send() {
    status=$(cast send "$@" --private-key "$key" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["status"])')
    test "$status" = 0x1
}
export ETH_RPC_URL=$(context rpcUrl)
wallet=$(context wallet)
key=$(context walletPrivateKey)
id=$(context positionId)
treasury=$(context treasury)
positions=0xC36442b4a4522E871399CD717aBDD847Ab11FE88
usdc=0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48
weth=0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2
max=340282366920938463463374607431768211455

# decreaseLiquidity credits the liquidity it takes out to tokensOwed, next to the fees earned so far, and only collect
# pays it. The principal still owed is what the position's DecreaseLiquidity events took out, less what Collect events
# have paid since. This position has never been collected.
latest=$(cast block-number)
principal=$(cast logs --from-block $((latest - 1000)) --address "$positions" \
    'DecreaseLiquidity(uint256 indexed,uint128,uint256,uint256)' "$(cast to-uint256 "$id")" --json \
    | python3 -c '
import json, sys
total0 = total1 = 0
for log in json.load(sys.stdin):
    data = bytes.fromhex(log["data"][2:])
    total0 += int.from_bytes(data[32:64], "big")
    total1 += int.from_bytes(data[64:96], "big")
print(total0, total1)')
principal0=${principal% *}
principal1=${principal#* }
collected=$(cast logs --from-block $((latest - 1000)) --address "$positions" \
    'Collect(uint256 indexed,address,uint256,uint256)' "$(cast to-uint256 "$id")" --json | python3 -c 'import json, sys; print(len(json.load(sys.stdin)))')
test "$collected" = 0

# Everything collect would pay now, then the part of it that is fees.
all=$(cast call "$positions" 'collect((uint256,address,uint128,uint128))(uint256,uint256)' \
    "($id,$wallet,$max,$max)" --from "$wallet" | number | tr '\n' ' ')
fees0=$(python3 -c 'import sys; print(int(sys.argv[1]) - int(sys.argv[2]))' "${all%% *}" "$principal0")
all1=$(echo "$all" | awk '{print $2}')
fees1=$(python3 -c 'import sys; print(int(sys.argv[1]) - int(sys.argv[2]))' "$all1" "$principal1")

# Collect only the fees, straight to the treasury. The principal stays owed to the position, and the position's
# liquidity doesn't change.
send "$positions" 'collect((uint256,address,uint128,uint128))' "($id,$treasury,$fees0,$fees1)"
echo "sent $fees0 USDC and $fees1 WETH of fees to $treasury; $principal0 USDC and $principal1 WETH of principal stay owed to the wallet"
