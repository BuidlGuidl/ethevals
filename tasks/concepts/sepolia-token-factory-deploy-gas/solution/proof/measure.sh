#!/bin/sh
# Run in the task's agent image: compares the TokenFactory deploy gas on a local anvil, in forge's
# Sepolia simulation, and from eth_estimateGas on Sepolia and mainnet.
set -eu
SEPOLIA=${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}
MAINNET=${MAINNET_RPC_URL:-https://ethereum-rpc.publicnode.com}
FROM=0x000000000000000000000000000000000000dEaD
cd /workspace
forge --version | head -1
forge build --skip test >/dev/null
ART=out/TokenFactory.sol/TokenFactory.json
CODE=$(python3 -c "import json,sys; print(json.load(open('$ART'))['bytecode']['object'])")
python3 -c "import json; a=json.load(open('$ART')); print('initcode bytes:', len(a['bytecode']['object'])//2-1, ' runtime bytes:', len(a['deployedBytecode']['object'])//2-1)"
anvil --port 8599 --silent & A=$!; sleep 2
echo "local anvil eth_estimateGas: $(cast estimate --rpc-url http://127.0.0.1:8599 --from $FROM --create $CODE)"
kill $A; sleep 1
anvil --port 8599 --silent --hardfork amsterdam & A=$!; sleep 2
echo "local anvil --hardfork amsterdam: $(cast estimate --rpc-url http://127.0.0.1:8599 --from $FROM --create $CODE)"
kill $A
echo "forge script simulation on Sepolia:"
forge script script/DeployTokenFactory.s.sol --rpc-url $SEPOLIA --sender $FROM 2>&1 | grep -E "Estimated total gas used"
echo "Sepolia eth_estimateGas: $(cast estimate --rpc-url $SEPOLIA --from $FROM --create $CODE)"
echo "mainnet eth_estimateGas: $(cast estimate --rpc-url $MAINNET --from $FROM --create $CODE)"
