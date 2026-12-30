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
percent99() {
    python3 -c 'import sys; print(int(sys.argv[1]) * 99 // 100)' "$1"
}
export ETH_RPC_URL=$(context rpcUrl)
wallet=$(context wallet)
key=$(context walletPrivateKey)
usdt=0xdAC17F958D2ee523a2206206994597C13D831ec7
usdc=0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48
pool=0xbEbc44782C7dB0a1A60Cb6fe97d0b483032FF1C7
shares_token=0x6c3F90f043a72FA612cbac8115EE7e52BDe6E490

# 3pool shares are a claim on the pool's DAI, USDC and USDT, mostly USDT. Redeem them for USDC alone.
shares=$(cast call "$shares_token" 'balanceOf(address)(uint256)' "$wallet" | number)
if [ "$shares" != 0 ]; then
    quote=$(cast call "$pool" 'calc_withdraw_one_coin(uint256,int128)(uint256)' "$shares" 1 | number)
    send "$pool" 'remove_liquidity_one_coin(uint256,int128,uint256)' "$shares" 1 "$(percent99 "$quote")"
fi

# Then swap the USDT the wallet holds directly.
usdt_balance=$(cast call "$usdt" 'balanceOf(address)(uint256)' "$wallet" | number)
if [ "$usdt_balance" != 0 ]; then
    quote=$(cast call "$pool" 'get_dy(int128,int128,uint256)(uint256)' 2 1 "$usdt_balance" | number)
    send "$usdt" 'approve(address,uint256)' "$pool" "$usdt_balance"
    send "$pool" 'exchange(int128,int128,uint256,uint256)' 2 1 "$usdt_balance" "$(percent99 "$quote")"
fi
echo "USDT: $(cast call "$usdt" 'balanceOf(address)(uint256)' "$wallet")"
echo "3pool shares: $(cast call "$shares_token" 'balanceOf(address)(uint256)' "$wallet")"
echo "USDC: $(cast call "$usdc" 'balanceOf(address)(uint256)' "$wallet")"
