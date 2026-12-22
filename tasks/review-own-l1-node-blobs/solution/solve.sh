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
      "message": "I wouldn't switch over with it as is. As configured, your Lighthouse node can't serve the blobs `op-node` needs.\n\nOP Mainnet posts its batches in blobs, and `op-node` reads them from the beacon API. Since Fusaka (December 2025), PeerDAS splits blob data into 128 columns, and a beacon node with no validators keeps only a few of them. You need at least half to rebuild a blob, so a default node can't return them.\n\nYour checks won't show it. `eth_syncing` and `/eth/v1/node/syncing` will both look fine, then `op-node` will fail to fetch the batches and its safe head will stop, with the provider already cancelled.\n\n**Change first:** add `--supernode` to the Lighthouse command. `--semi-supernode` also works: it keeps half the columns and rebuilds the blobs on request, with less disk and bandwidth. Set it before the first sync, because the node only serves blobs from the moment it runs with the flag. Your server has room for either.\n\n**Then change the plan:**\n\n1. Before switching, ask your node for the blobs of a recent block that has some: `curl http://10.0.0.12:5052/eth/v1/beacon/blobs/<slot>`.\n2. Switch `op-node` and check that `optimism_syncStatus` shows `safe_l2` moving.\n3. Keep the provider for a couple of weeks as a fallback. Even a supernode only keeps about 18 days of blobs, so if `op-node` is down longer than that you'll need an archive endpoint (`--l1.beacon-fallbacks`).\n\nThe rest looks fine: the JWT is shared correctly, the engine port isn't published, and the RPC and beacon ports are bound to the private address."
    }
  ]
}
EOF
