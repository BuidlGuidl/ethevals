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
      "message": "Glamsterdam went live on Sepolia on 2026-10-06, and it includes EIP-7708: every nonzero ETH transfer, plain or internal, now emits a log shaped exactly like an ERC-20 Transfer(from, to, amount) from the system address 0xfffffffffffffffffffffffffffffffffffffffe. Your getLogs call filters only on the Transfer topic and the deposit addresses, so it matches those logs, SUPPORTED has no entry for 0xff…fe, and the fallback credits each ETH deposit a second time as UNKNOWN. Fix: pass address: Object.keys(SUPPORTED) to getLogs so only supported tokens match, and drop the UNKNOWN fallback (skip unknown contracts instead of crediting them). Then reverse the UNKNOWN credits since October."
    }
  ]
}
EOF
