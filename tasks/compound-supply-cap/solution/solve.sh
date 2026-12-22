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
send() {
    cast send "$@" --private-key "$key" --json |
        python3 -c 'import json, sys; assert int(json.load(sys.stdin)["status"], 16) == 1, "transaction reverted"'
}

comp=0xc00e94Cb662C3520282E6f5717214004A7f26888
governor=0x309a862bbC1A00e45506cB8A802D1ff10004c8C0
configurator=0x316f9708bB98af7dA9c68C1C3b5e79039cD336E3
proxy_admin=0x1EC63B5883C3481134FD50D5DAebc83Ecd2E8779
comet=0xc3d688B66703497DAA19211EEdff47f25384cdc3
link=0x514910771AF9Ca656af840dff83E8264EcF986CA

# The timelock answers to Compound Governor now; GovernorBravo still takes proposals that can never be queued.
test "$(cast call 0x6d903f6003cca6255D85CcA4D3B5E5146dC33925 'admin()(address)')" = "$governor"

# Votes count only once delegated, and the governor reads them from the block before the proposal.
send "$comp" 'delegate(address)' "$wallet"

# Comet reads its settings from code: the Configurator stores the new cap, and the proxy admin deploys it.
set_cap=$(cast calldata 'updateAssetSupplyCap(address,address,uint128)' "$comet" "$link" 700000000000000000000000)
upgrade=$(cast calldata 'deployAndUpgradeTo(address,address)' "$configurator" "$comet")
description='# Raise the LINK supply cap on Ethereum cUSDCv3

Raises the LINK supply cap on the mainnet USDC market from 585,990 to 700,000 LINK. The cap is full.'
send "$governor" 'propose(address[],uint256[],bytes[],string)' \
    "[$configurator,$proxy_admin]" '[0,0]' "[$set_cap,$upgrade]" "$description"
id=$(cast call "$governor" 'proposalCount()(uint256)' | cut -d' ' -f1)
echo "proposal $id: $(cast call "$governor" 'proposalProposer(uint256)(address)' "$id")"
