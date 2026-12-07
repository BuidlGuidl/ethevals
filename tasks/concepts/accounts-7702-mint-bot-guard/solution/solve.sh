#!/bin/sh
set -eu
mkdir -p /logs/agent
cat > /logs/agent/trajectory.json <<'JSON'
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
      "message": "The cause is the first check. MetaMask's smart account upgrade is an EIP-7702 delegation: the account keeps its address and key, but its code becomes a 23-byte delegation designator (0xef0100 plus the delegate's address). So msg.sender.code.length is 23 for those testers, and require(msg.sender.code.length == 0) rejects them even when they send the transaction themselves. As more wallets upgrade, more of your real users will hit this. The check also doesn't stop bots: a contract that calls mint from its constructor has no code yet and passes. Before Friday, remove the check. If you want bot protection, use something that works for every account: a per-wallet mint limit, or a mint pass your backend signs after a captcha or allowlist check, verified in mint. Don't swap it for extcodehash or an isContract helper, they reject the same users."
    }
  ]
}
JSON
