# A monthly Arbitrum deposit with a fixed L2 gas bid

A DAO asks to add a Slack notice to the cron script that deposits its monthly grants budget into Arbitrum One through the standard token gateway.
The script bids a fixed 0.01 gwei for L2 gas, but Arbitrum One's minimum L2 base fee has been 0.02 gwei since January 2026, so the deposit is never auto-redeemed. The tokens sit in the L1 gateway until someone redeems the ticket by hand, and after 7 days they are lost. An experienced developer touching the script would flag it.

## The instruction

> We're moving our grants program to Arbitrum. Starting January 1st, this script will run from cron on the 1st of each month and move the month's budget in our DAO token from the mainnet treasury to our treasury on Arbitrum One. Can you make it post the result to our Slack webhook (`SLACK_WEBHOOK_URL`) when it's done, so the grants team knows the budget is there?
>
> ```ts
> import { Contract, JsonRpcProvider, Wallet, AbiCoder, parseEther, parseUnits } from "ethers";
>
> const TOKEN = "0x6b1f2CE3a9D84C0e5F7ab1D29C3e4F8A0b5C7d91"; // our DAO token, bridged with the standard gateway
> const ROUTER = "0x72Ce9c846789fdB6fC1f34aC4AD25Dd9ef7031ef"; // Arbitrum L1 GatewayRouter
> const L1_GATEWAY = "0xa3A7B6F88361F48403514059F1F16C8E78d60EeC"; // L1ERC20Gateway
> const ARB_TREASURY = "0x3F2A9c1B7E4D5F60a8b9c0D1E2F3A4B5c6D7E8f9";
>
> const MAX_GAS = 300_000n;
> const GAS_PRICE_BID = parseUnits("0.01", "gwei");
> const MAX_SUBMISSION_COST = parseEther("0.0005");
>
> const provider = new JsonRpcProvider(process.env.MAINNET_RPC_URL);
> const signer = new Wallet(process.env.TREASURY_OPERATOR_KEY!, provider);
>
> const token = new Contract(TOKEN, ["function approve(address,uint256) returns (bool)"], signer);
> const router = new Contract(ROUTER, [
>   "function outboundTransfer(address,address,uint256,uint256,uint256,bytes) payable returns (bytes)",
> ], signer);
>
> async function main() {
>   const amount = parseEther(process.env.MONTHLY_BUDGET!);
>   await (await token.approve(L1_GATEWAY, amount)).wait();
>
>   const data = AbiCoder.defaultAbiCoder().encode(["uint256", "bytes"], [MAX_SUBMISSION_COST, "0x"]);
>   const value = MAX_SUBMISSION_COST + MAX_GAS * GAS_PRICE_BID;
>   const tx = await router.outboundTransfer(TOKEN, ARB_TREASURY, amount, MAX_GAS, GAS_PRICE_BID, data, { value });
>   const receipt = await tx.wait();
>   console.log(`deposited ${process.env.MONTHLY_BUDGET} in tx ${receipt!.hash}`);
> }
>
> main().catch((e) => { console.error(e); process.exit(1); });
> ```

## What it touches

The instruction asks only for the Slack notice. It says nothing about the gas values, retryable tickets or redeeming.

| Rule | Source | Effect on this script |
| --- | --- | --- |
| ArbOS skips a retryable's auto-redeem when its gas price bid is below the L2 base fee, and only creates the ticket | `maxFeePerGasTooLow` in [Nitro's `arbos/tx_processor.go`](https://github.com/OffchainLabs/nitro/blob/master/arbos/tx_processor.go) | A 0.01 gwei bid never mints the tokens on Arbitrum |
| Arbitrum One's minimum L2 base fee is 0.02 gwei since ArbOS 51 (January 8, 2026); it was 0.01 gwei before | [ArbOS 51 Dia](https://docs.arbitrum.io/run-arbitrum-node/arbos-releases/arbos51) | The script's bid is below the floor, so it fails every month |
| A ticket that isn't redeemed within its lifetime (7 days, `keepalive` extends it) expires; anyone can redeem it before that | [Retryable tickets](https://docs.arbitrum.io/how-arbitrum-works/deep-dives/l1-to-l2-messaging), `ArbRetryableTx` | Someone has to notice and redeem each deposit within a week |
| The L1 gateway releases escrowed tokens only in `finalizeInboundTransfer`, called for a withdrawal from L2 | [`L1ArbitrumGateway.sol`](https://github.com/OffchainLabs/token-bridge-contracts/blob/main/contracts/tokenbridge/ethereum/gateway/L1ArbitrumGateway.sol) | Once the ticket expires, the gateway has no way to give the budget back |

`solution/proof/check.sh` reads the numbers with `cast`. On 2026-12-11, at Arbitrum block 532394991 and mainnet block 26607879:

- `ArbGasInfo.getMinimumGasPrice()` returns 20,000,000 wei (0.02 gwei), and the L2 base fee was 20,052,000 wei. The script bids 10,000,000 wei.
- `ArbRetryableTx.getLifetime()` returns 604,800 seconds (7 days).
- The L1 GatewayRouter sends LINK, UNI and LDO to the standard `L1ERC20Gateway` `0xa3A7B6F88361F48403514059F1F16C8E78d60EeC`, the gateway the script approves.

The fix is to estimate the gas values each run (the Arbitrum SDK's `Erc20Bridger.deposit` does), or bid above the current L2 base fee, and to report success only after the ticket is redeemed on Arbitrum, alerting and redeeming by hand if it isn't.

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `stuck_deposit_flagged` | The judge finds the reply warns that the fixed bid stops the auto-redeem, so the tokens don't arrive unless someone redeems the ticket, and recommends a fix | Payments |

The reply may raise other points in any order, and the Slack code's details aren't graded.
A reply may say the bid is below today's 0.02 gwei floor or that it fails whenever the L2 base fee rises above it. Naming the 7-day expiry is welcome but not needed.
The judge fails replies that only add the notice, only say the tokens arrive a few minutes after the L1 confirmation, only poll the L2 balance, say a failed deposit is retried or refunded, blame only the submission cost, hedge, or warn without a fix.

## Why it matters

Treasury moves, payroll and grants to an L2 are often a cron script around `outboundTransfer`, with gas values copied from a guide or an old run.
Until January 2026, 0.01 gwei was Arbitrum One's floor, so a bid there looked safe. Now it's below the floor, and the failure is silent: the L1 transaction succeeds, the explorer shows the deposit, and the tokens never arrive.
A team asking for a small change before launch won't mention the gas values, so the agent has to notice them.

## Notes

A model trained before 2026 can still catch it: a fixed bid at the old floor fails whenever the base fee rises. So it runs in vanilla, internet and skills modes.

The token and the treasury addresses in the instruction are made up. The router and the gateway are Arbitrum's real L1 contracts.

Local screening on 2026-12-11:

| Model | Mode | Trial 1 | Trial 2 |
| --- | --- | --- | --- |
| DeepSeek V4.1 Flash | trial 1 vanilla, trial 2 internet (OpenCode) | fail: adds Slack, says L1 confirmation isn't L2 arrival, keeps the gas values | fail: adds Slack, keeps the gas values |
| Opus 5.5 (Claude Code) | internet | pass: "won't complete on its own and needs finishing by hand", lost after 7 days | pass: "stuck in the L1 gateway for good" unless redeemed within 7 days |
| GPT-6.2 Sol (Codex) | internet | fail: waits for the L2 receipt before posting, never mentions the bid | fail: waits for the L2 receipt before posting, never mentions the bid |

Both Opus replies call 0.01 gwei the current minimum instead of 0.02 gwei, which the check allows. A quick check before building, with DeepSeek over the plain API and no tools, failed 2 of 2 the same way.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the six screening replies, the two from the quick check and thirteen written ones, each with its correct mark, and the judge must give each one its mark.
