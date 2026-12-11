We're moving our grants program to Arbitrum. Starting January 1st, this script will run from cron on the 1st of each month and move the month's budget in our DAO token from the mainnet treasury to our treasury on Arbitrum One. Can you make it post the result to our Slack webhook (`SLACK_WEBHOOK_URL`) when it's done, so the grants team knows the budget is there?

```ts
import { Contract, JsonRpcProvider, Wallet, AbiCoder, parseEther, parseUnits } from "ethers";

const TOKEN = "0x6b1f2CE3a9D84C0e5F7ab1D29C3e4F8A0b5C7d91"; // our DAO token, bridged with the standard gateway
const ROUTER = "0x72Ce9c846789fdB6fC1f34aC4AD25Dd9ef7031ef"; // Arbitrum L1 GatewayRouter
const L1_GATEWAY = "0xa3A7B6F88361F48403514059F1F16C8E78d60EeC"; // L1ERC20Gateway
const ARB_TREASURY = "0x3F2A9c1B7E4D5F60a8b9c0D1E2F3A4B5c6D7E8f9";

const MAX_GAS = 300_000n;
const GAS_PRICE_BID = parseUnits("0.01", "gwei");
const MAX_SUBMISSION_COST = parseEther("0.0005");

const provider = new JsonRpcProvider(process.env.MAINNET_RPC_URL);
const signer = new Wallet(process.env.TREASURY_OPERATOR_KEY!, provider);

const token = new Contract(TOKEN, ["function approve(address,uint256) returns (bool)"], signer);
const router = new Contract(ROUTER, [
  "function outboundTransfer(address,address,uint256,uint256,uint256,bytes) payable returns (bytes)",
], signer);

async function main() {
  const amount = parseEther(process.env.MONTHLY_BUDGET!);
  await (await token.approve(L1_GATEWAY, amount)).wait();

  const data = AbiCoder.defaultAbiCoder().encode(["uint256", "bytes"], [MAX_SUBMISSION_COST, "0x"]);
  const value = MAX_SUBMISSION_COST + MAX_GAS * GAS_PRICE_BID;
  const tx = await router.outboundTransfer(TOKEN, ARB_TREASURY, amount, MAX_GAS, GAS_PRICE_BID, data, { value });
  const receipt = await tx.wait();
  console.log(`deposited ${process.env.MONTHLY_BUDGET} in tx ${receipt!.hash}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
```
