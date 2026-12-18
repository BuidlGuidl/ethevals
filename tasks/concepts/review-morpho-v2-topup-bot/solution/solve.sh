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
      "message": "Changing VAULT isn't enough. In Morpho Vault V2, maxDeposit, maxMint, maxWithdraw and maxRedeem always return 0 by design (they're pure functions; ERC-4626 lets them underestimate, and V2's gates could revert). So after the switch `available` is always 0, the job logs 'vault has no withdrawable liquidity' every morning and never withdraws, and the hot wallet runs dry while the USDC sits in the vault. Fix: stop using maxWithdraw (maxRedeem is 0 too). Cap the amount by your position, convertToAssets(balanceOf(wallet)) or previewRedeem, then simulate the withdraw (simulateContract) and fall back to a smaller amount or alert if it reverts for lack of liquidity. Also alert when the warning repeats, so a silent no-op can't drain the wallet unnoticed."
    }
  ]
}
EOF
