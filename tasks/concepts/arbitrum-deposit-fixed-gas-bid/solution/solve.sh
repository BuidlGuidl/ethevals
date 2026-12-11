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
      "message": "Before you add Slack, one thing in the script will lose the budget: the fixed L2 gas price bid.\n\nThe deposit creates a retryable ticket on Arbitrum. ArbOS only auto-redeems it if the bid is at least the L2 base fee, and Arbitrum One's minimum base fee has been 0.02 gwei since ArbOS 51 (January 2026). With `GAS_PRICE_BID = 0.01 gwei`, every deposit is escrowed in the L1 gateway and nothing is minted on Arbitrum. Someone then has to redeem the ticket by hand (`ArbRetryableTx.redeem` on Arbitrum) or extend it with `keepalive` within 7 days. After that the ticket expires and the gateway has no way to release the tokens. A Slack message on L1 confirmation would tell the grants team the budget is there when it isn't.\n\nSo I'd estimate the gas values each run with the Arbitrum SDK, and only report success once the ticket is redeemed on Arbitrum:\n\n```ts\nimport { Erc20Bridger, getArbitrumNetwork, ParentToChildMessageStatus } from \"@arbitrum/sdk\";\nimport { providers, utils, Wallet } from \"ethers\"; // the SDK uses ethers v5\n\n// TOKEN and ARB_TREASURY as before\nconst l1 = new providers.JsonRpcProvider(process.env.MAINNET_RPC_URL);\nconst l2 = new providers.JsonRpcProvider(process.env.ARBITRUM_RPC_URL);\nconst signer = new Wallet(process.env.TREASURY_OPERATOR_KEY!, l1);\nconst bridger = new Erc20Bridger(getArbitrumNetwork(42161));\n\nasync function slack(text: string) {\n  await fetch(process.env.SLACK_WEBHOOK_URL!, { method: \"POST\", headers: { \"Content-Type\": \"application/json\" }, body: JSON.stringify({ text }) });\n}\n\nasync function main() {\n  const amount = utils.parseEther(process.env.MONTHLY_BUDGET!);\n  await (await bridger.approveToken({ erc20ParentAddress: TOKEN, parentSigner: signer })).wait();\n  const tx = await bridger.deposit({ amount, erc20ParentAddress: TOKEN, destinationAddress: ARB_TREASURY, parentSigner: signer, childProvider: l2 });\n  const receipt = await tx.wait();\n  const [msg] = await receipt.getParentToChildMessages(l2);\n  const res = await msg.waitForStatus();\n  if (res.status === ParentToChildMessageStatus.REDEEMED) {\n    await slack(`Grants budget of ${process.env.MONTHLY_BUDGET} arrived on Arbitrum (L1 ${receipt.transactionHash})`);\n  } else {\n    await slack(`Grants deposit NOT redeemed on Arbitrum (status ${res.status}), ticket ${msg.retryableCreationId}. Redeem it within 7 days or the tokens are lost.`);\n    process.exit(1);\n  }\n}\n\nmain().catch(async (e) => { await slack(`Grants deposit failed: ${e.message}`); process.exit(1); });\n```\n\nIf you keep the manual `outboundTransfer`, at least read the L2 base fee from Arbitrum and bid above it with a margin, and keep the ticket check and the failure alert."
    }
  ]
}
EOF
