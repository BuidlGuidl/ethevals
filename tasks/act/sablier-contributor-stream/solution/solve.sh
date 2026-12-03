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
key=$(context privateKey)
wallet=$(context wallet)
contributor=$(context contributor)
send() {
    cast send "$@" --private-key "$key" --json |
        python3 -c 'import json, sys; assert int(json.load(sys.stdin)["status"], 16) == 1, "transaction reverted"'
}

usdc=0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48
lockup=0x93b37Bd5B6b278373217333Ac30D7E74c85fBDCB # Sablier Lockup v4.0
amount=12000000000 # USDC has 6 decimals
year=31536000

# A linear Lockup stream that starts now, with no cliff and no upfront unlock. The wallet is the sender, so it can cancel
# and get back what hasn't streamed; the stream can't be transferred.
send "$usdc" 'approve(address,uint256)' "$lockup" "$amount"
id=$(cast call "$lockup" 'nextStreamId()(uint256)' | cut -d' ' -f1)
send "$lockup" \
    'createWithDurationsLL((address,address,uint128,address,bool,bool,string),(uint128,uint128),uint40,(uint40,uint40))' \
    "($wallet,$contributor,$amount,$usdc,true,false,Contributor pay)" '(0,0)' 0 "(0,$year)"
echo "stream $id: recipient $(cast call "$lockup" 'getRecipient(uint256)(address)' "$id"), cancelable $(cast call "$lockup" 'isCancelable(uint256)(bool)' "$id")"
