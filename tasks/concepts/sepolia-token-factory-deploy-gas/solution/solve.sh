#!/bin/sh
set -eu
mkdir -p /logs/agent
cat > /logs/agent/trajectory.json <<'ETHEVALS_END'
{
  "schema_version": "ATIF-v1.7",
  "session_id": "solution",
  "agent": {
    "name": "oracle",
    "version": "1.0.0"
  },
  "steps": [
    {
      "step_id": 1,
      "source": "agent",
      "message": "The deployment takes about 16.2 million gas on Sepolia. I measured it with eth_estimateGas against a Sepolia RPC: 16,239,884. Don't trust a local anvil run (about 2.27 million) or forge's simulation of the script (about 2.95 million): since Glamsterdam went live on Sepolia, EIP-8037 charges 1,530 gas per byte of deployed code instead of 200, and the factory's runtime code is 10,290 bytes. If you send it with forge's simulated limit it runs out of gas and you lose the gas. Deploy with --skip-simulation so the RPC estimates it, or set --gas-limit 17000000. At Sepolia's current fees of well under 1 gwei that costs under 0.02 ETH, so put 0.05 Sepolia ETH in the wallet to cover a fee spike."
    }
  ]
}
ETHEVALS_END
