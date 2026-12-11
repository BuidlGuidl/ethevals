#!/bin/sh
# Read the facts the answer relies on from Arbitrum One and mainnet.
# Run: ARBITRUM_RPC_URL=<url> MAINNET_RPC_URL=<url> sh check.sh   (needs foundry's cast)
set -eu
A=${ARBITRUM_RPC_URL:-https://arb1.arbitrum.io/rpc}
M=${MAINNET_RPC_URL:-https://ethereum-rpc.publicnode.com}

ARB_GAS_INFO=0x000000000000000000000000000000000000006C
ARB_RETRYABLE_TX=0x000000000000000000000000000000000000006E
ROUTER=0x72Ce9c846789fdB6fC1f34aC4AD25Dd9ef7031ef

echo "Arbitrum block: $(cast block-number -r $A)"
echo "minimum L2 base fee (wei): $(cast call $ARB_GAS_INFO 'getMinimumGasPrice()(uint256)' -r $A)"
echo "current L2 base fee (wei): $(cast base-fee -r $A)"
echo "the script's bid (wei):    $(cast to-unit 0.01gwei wei)"
echo "retryable lifetime (s):    $(cast call $ARB_RETRYABLE_TX 'getLifetime()(uint256)' -r $A)"

echo "mainnet block: $(cast block-number -r $M)"
for t in LINK:0x514910771AF9Ca656af840dff83E8264EcF986CA UNI:0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984 LDO:0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32; do
  echo "gateway for ${t%%:*}: $(cast call $ROUTER 'getGateway(address)(address)' ${t#*:} -r $M)"
done
