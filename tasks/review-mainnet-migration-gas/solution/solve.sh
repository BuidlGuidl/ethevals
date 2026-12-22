#!/bin/sh
set -eu
mkdir -p /logs/agent
cat > /logs/agent/trajectory.json <<'EOF'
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
      "message": "Don't run it as is: on mainnet none of the batches can be sent. Since Fusaka (EIP-7825), every transaction is capped at 16,777,216 gas no matter the 60M block limit, so nodes reject a transaction with gas: 30_000_000n (geth: gas limit too high). simulateContract won't warn you, because eth_call with a 30M gas field still succeeds. And a 1,000-holder batch needs about 25.7M gas (about 25,700 per new holder), so it can't fit under the cap with any limit. Cut BATCH to about 500 (about 13M gas) and drop the fixed GAS, or set it at or below 16,777,216, ideally from estimateGas per batch."
    }
  ]
}
EOF
