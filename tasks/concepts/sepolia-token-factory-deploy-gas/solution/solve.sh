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
      "message": "The deployment takes about 16.2 million gas on Sepolia. I measured it with eth_estimateGas against a Sepolia RPC: 16,239,884. Forge's dry run against Sepolia prints about 20.9 million, which is 16.1 million plus its 30% margin. Don't trust a default local anvil run (about 2.27 million): since Glamsterdam went live on Sepolia, EIP-8037 charges 1,530 gas per byte of deployed code instead of 200, and the factory's runtime code is 10,290 bytes. Forge needs the wallet to cover its padded limit before it sends. At Sepolia's current fees of well under 1 gwei the deploy costs under 0.02 ETH, so put 0.05 Sepolia ETH in the wallet to cover a fee spike."
    }
  ]
}
ETHEVALS_END
