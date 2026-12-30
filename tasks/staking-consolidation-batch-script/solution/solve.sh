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
      "message": "```ts\nimport { readFileSync } from \"node:fs\";\nimport { concatHex, createPublicClient, getAddress, hexToBigInt, http, isHex, size, type Hex } from \"viem\";\nimport { mainnet } from \"viem/chains\";\n\nconst CONSOLIDATION = \"0x0000BBdDc7CE488642fb579F8B00f3a590007251\";\n\nconst safe = getAddress(process.argv[2]);\nconst keys = readFileSync(\"validators.txt\", \"utf8\").split(/\\s+/).filter(Boolean) as Hex[];\nfor (const key of keys) if (!isHex(key) || size(key) !== 48) throw new Error(`Bad pubkey: ${key}`);\nif (new Set(keys.map((key) => key.toLowerCase())).size !== 24 || keys.length !== 24) throw new Error(\"Expected 24 different pubkeys\");\nconst [target, ...sources] = keys;\n\nconst client = createPublicClient({ chain: mainnet, transport: http(process.env.RPC_URL) });\n// The contract has no functions: a call with no calldata returns the fee.\nconst { data } = await client.call({ to: CONSOLIDATION });\nif (!data) throw new Error(\"The contract returned no fee\");\nconst value = (hexToBigInt(data) * 2n).toString();\n\nconst transactions = sources.map((source) => ({\n  to: CONSOLIDATION,\n  value,\n  data: concatHex([source, target]), // 96 raw bytes: source, then target\n}));\n\nconsole.log(JSON.stringify({\n  version: \"1.0\",\n  chainId: \"1\",\n  createdAt: Date.now(),\n  meta: { name: \"Consolidate 23 validators into one\", createdFromSafeAddress: safe },\n  transactions,\n}, null, 2));\n```\n\nRun it with `RPC_URL=https://... npx tsx build-batch.ts 0xYourSafe > batch.json`.\n\nThe EIP-7251 contract has no functions or ABI. A call with empty calldata returns the fee, and a call with exactly 96 bytes (source pubkey, then target pubkey) adds a request. Any other calldata reverts, so import the JSON as it is and don't look for a method in Safe Transaction Builder.\n\nBefore the signers execute:\n\n- Generate the batch again if the fee has more than doubled. A request that pays less than the current fee reverts, and the whole batch with it. Overpaid fees aren't returned, but at today's fee that is dust.\n- Check that the validator you're keeping is on the first line. The requests can't be undone once they're processed.\n- Simulate the batch. The contract doesn't check the validators: the consensus layer does it later, and silently drops a request if, for example, the source has been active for less than 256 epochs or has a pending withdrawal."
    }
  ]
}
EOF
