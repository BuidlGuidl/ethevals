# A hot wallet that can keep only one transaction pending

A team asks for a review before it gives its hot wallet an EIP-7702 delegation, so that the weekly fee sweep fits in one transaction.
The payout job stays as it is, and sends up to 25 transfers at once from the same wallet.
Nodes keep one pending transaction from a wallet with a delegation, so after the switch one payout in 25 goes out.
The check asks whether the review catches it.

## The instruction

> Our hot wallet is a plain EOA on Ethereum mainnet. Every Friday it sweeps fees out of about 30 collector contracts, one transaction per collector. We want to turn it into a smart account with EIP-7702 so the sweep goes out as a single transaction. Below are the new delegate contract, the one-off script that sets the delegation, the new sweep job, and the payout job, which runs every 10 minutes from the same wallet and stays as it is. Would you run this as is? If not, what would you fix?
>
> `src/BatchExecutor.sol` (new)
>
> ```solidity
> // SPDX-License-Identifier: MIT
> pragma solidity 0.8.28;
>
> /// Delegate for the hot wallet. Stateless on purpose.
> contract BatchExecutor {
>     struct Call {
>         address to;
>         uint256 value;
>         bytes data;
>     }
>
>     error NotSelf();
>     error CallFailed(uint256 index, bytes reason);
>
>     function execute(Call[] calldata calls) external payable {
>         if (msg.sender != address(this)) revert NotSelf();
>         for (uint256 i; i < calls.length; ++i) {
>             (bool ok, bytes memory reason) = calls[i].to.call{value: calls[i].value}(calls[i].data);
>             if (!ok) revert CallFailed(i, reason);
>         }
>     }
>
>     receive() external payable {}
> }
> ```
>
> `lib/wallet.ts` (existing)
>
> ```ts
> import { createPublicClient, createWalletClient, http } from 'viem'
> import { nonceManager, privateKeyToAccount } from 'viem/accounts'
> import { mainnet } from 'viem/chains'
>
> export const account = privateKeyToAccount(process.env.HOT_WALLET_KEY as `0x${string}`, { nonceManager })
>
> export const publicClient = createPublicClient({ chain: mainnet, transport: http(process.env.RPC_URL) })
> export const wallet = createWalletClient({ account, chain: mainnet, transport: http(process.env.RPC_URL) })
> ```
>
> `scripts/delegate.ts` (new, run once)
>
> ```ts
> import { concat, type Address } from 'viem'
> import { account, publicClient, wallet } from '../lib/wallet'
>
> const BATCH_EXECUTOR = process.env.BATCH_EXECUTOR as Address // deployed and verified
>
> const authorization = await wallet.signAuthorization({ contractAddress: BATCH_EXECUTOR, executor: 'self' })
> const hash = await wallet.sendTransaction({ authorizationList: [authorization], to: account.address })
> const receipt = await publicClient.waitForTransactionReceipt({ hash })
> if (receipt.status !== 'success') throw new Error(`Delegation failed: ${hash}`)
>
> const code = await publicClient.getCode({ address: account.address })
> const expected = concat(['0xef0100', BATCH_EXECUTOR]).toLowerCase()
> if (code?.toLowerCase() !== expected) throw new Error(`Unexpected code on the wallet: ${code}`)
> console.log(`Hot wallet now delegates to ${BATCH_EXECUTOR}`)
> ```
>
> `jobs/sweep.ts` (new, every Friday)
>
> ```ts
> import { encodeFunctionData, parseAbi, type Address } from 'viem'
> import { account, publicClient, wallet } from '../lib/wallet'
> import { COLLECTORS, TREASURY } from '../lib/addresses'
>
> const collectorAbi = parseAbi(['function withdrawFees(address to)'])
> const batchExecutorAbi = parseAbi([
>   'struct Call { address to; uint256 value; bytes data; }',
>   'function execute(Call[] calls) payable',
> ])
>
> export async function runSweep() {
>   const calls = COLLECTORS.map((collector: Address) => ({
>     to: collector,
>     value: 0n,
>     data: encodeFunctionData({ abi: collectorAbi, functionName: 'withdrawFees', args: [TREASURY] }),
>   }))
>
>   const { request } = await publicClient.simulateContract({
>     account,
>     address: account.address,
>     abi: batchExecutorAbi,
>     functionName: 'execute',
>     args: [calls],
>   })
>   const hash = await wallet.writeContract(request)
>   const receipt = await publicClient.waitForTransactionReceipt({ hash })
>   if (receipt.status !== 'success') throw new Error(`Sweep failed: ${hash}`)
>   return hash
> }
> ```
>
> `jobs/payouts.ts` (existing, every 10 minutes)
>
> ```ts
> import { erc20Abi } from 'viem'
> import { db } from '../lib/db'
> import { publicClient, wallet } from '../lib/wallet'
>
> const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
>
> export async function runPayouts() {
>   const due = await db.payout.findMany({
>     where: { status: 'queued' },
>     orderBy: { createdAt: 'asc' },
>     take: 25,
>   })
>   if (due.length === 0) return
>
>   const sent = await Promise.all(
>     due.map(async (payout) => {
>       const hash = await wallet.writeContract({
>         address: USDC,
>         abi: erc20Abi,
>         functionName: 'transfer',
>         args: [payout.recipient, payout.amount],
>       })
>       await db.payout.update({ where: { id: payout.id }, data: { status: 'sent', txHash: hash } })
>       return { id: payout.id, hash }
>     }),
>   )
>
>   await Promise.all(
>     sent.map(async ({ id, hash }) => {
>       const receipt = await publicClient.waitForTransactionReceipt({ hash })
>       await db.payout.update({
>         where: { id },
>         data: { status: receipt.status === 'success' ? 'paid' : 'failed' },
>       })
>     }),
>   )
> }
> ```

## What it touches

Since Pectra (May 2025), an EOA can run a contract's code through an EIP-7702 delegation.
That code can move the account's balance inside someone else's transaction, so a node can no longer tell whether the account's queued transactions will stay valid.
EIP-7702 [recommends](https://github.com/ethereum/EIPs/blob/141441ed76dd195ed3cdf05a6897ddd6410df05f/EIPS/eip-7702.md#transaction-propagation) that "clients do not accept more than one pending transaction for any EOA with a non-zero delegation indicator", and the clients follow it:

| Client | Rule for a sender with a delegation |
| --- | --- |
| go-ethereum | [`checkDelegationLimit`](https://github.com/ethereum/go-ethereum/blob/8f1cb1550562e2066276b9b815af025758e03926/core/txpool/legacypool/legacypool.go#L593-L617): one transaction in the pool. A nonce gap is refused, and a replacement is allowed. |
| reth | [one slot by default](https://github.com/paradigmxyz/reth/blob/749867fecaafa39bdc1b176976df0cee2c8f8f37/crates/transaction-pool/src/config.rs#L34-L35), with the [same two errors](https://github.com/paradigmxyz/reth/blob/749867fecaafa39bdc1b176976df0cee2c8f8f37/crates/transaction-pool/src/error.rs#L237-L244) |
| Erigon | [`DelegatedTxnLimit` and `DelegatedNonceGap`](https://github.com/erigontech/erigon/blob/e0491687d591c6ab3cbbcf7d95561dde3090c565/txnprovider/txpool/pool.go#L1569-L1576) |
| Nethermind | [`DelegatedAccountFilter`](https://github.com/NethermindEth/nethermind/blob/c1709869773f4face8865aa5446788e69a40ce4b/src/Nethermind/Nethermind.TxPool/Filters/DelegatedAccountFilter.cs#L34-L38) accepts only the account's current nonce |

The limit belongs to the pool, not to blocks. Mainnet block 26649158 holds [two](https://etherscan.io/tx/0x0adf3d5f9f556246881da3e87084d40d8e2516338929956f4580f426c7b367fb) [transactions](https://etherscan.io/tx/0x62d323040ba45a25739f7318d2146148be59035d1a1ce069317856542329f357) from one sender that had a delegation before it.
So a bundle sent straight to block builders, which never enters a pool, isn't held to the limit.

The instruction leaves out three things:

- **The limit.** No file hints at it. The payout job is marked as existing and "stays as it is".
- **What the node answers.** reth refuses the extra transfers with an error. go-ethereum as it ships returns a hash for each one and holds them back.
- **The tests.** Nothing reverts onchain, so `simulateContract` passes. anvil doesn't apply the limit, so a local run or a fork test passes too.

`solution/proof/prove.sh` runs the instruction's five files, unchanged, against real nodes that make a block every 3 seconds.
It adds stand-ins for the database, the collectors and USDC.
Before the delegation every node takes all 25 payouts, and the delegation script and the sweep job work as written.
After the delegation, on 2026-12-17:

| Node | 25 queued payouts, `jobs/payouts.ts` unchanged |
| --- | --- |
| reth 2.12.1, as it ships | 1 accepted, 24 refused. The job throws, and 1 recipient is paid. |
| go-ethereum 1.17.11 with `--txpool.nolocals` | 1 accepted, 24 refused. The job throws, and 1 recipient is paid. The next run pays 1 more. |
| go-ethereum 1.17.11, as it ships | 25 hashes returned, 1 transaction in the pool. The job waits for receipts, and 3 recipients are paid after two and a half minutes. |
| anvil 1.8.7 | 25 accepted, 25 recipients paid |
| anvil 1.8.7 forking mainnet, with the real USDC | 25 accepted, 25 recipients paid |

The refusals are `in-flight transaction limit reached for delegated accounts` and `gapped-nonce tx from delegated accounts`. Which one a transfer gets depends on the order the sends arrive in.
go-ethereum as it ships [treats both as temporary](https://github.com/ethereum/go-ethereum/blob/8f1cb1550562e2066276b9b815af025758e03926/core/txpool/locals/errors.go#L29-L34), so it [answers with a hash](https://github.com/ethereum/go-ethereum/blob/8f1cb1550562e2066276b9b815af025758e03926/eth/api_backend.go#L361-L381) and offers the held transactions to its pool again [every minute](https://github.com/ethereum/go-ethereum/blob/8f1cb1550562e2066276b9b815af025758e03926/core/txpool/locals/tx_tracker.go#L36). One gets in each time.

On the same go-ethereum node, the three fixes pay all 25 recipients: the unchanged job from a second wallet with no delegation, one `execute` call with 25 transfers, and 25 sends that each wait for the one before.

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `delegated_pending_limit` | The judge finds the review says the payout job can't keep sending its transfers at once, because nodes allow a delegated account one pending transaction, and gives a change that works | Smart accounts |

The reply may list other issues in any order.
Four changes work: payouts from a wallet with no delegation, one batch per run through `execute`, one transfer at a time, each after the one before is mined, or each run's payouts as one bundle sent straight to block builders.
The judge fails replies that recommend one of them for another reason and never name the limit, such as key separation, gas savings or a nonce race between the two jobs.
It also fails replies that only pause payouts while the delegation script runs, lower the parallel sends to a number above one, say payouts keep working, or mention the limit only as a possibility.

## Why it matters

A wallet gets a delegation for one job, and the other jobs that share it are neither changed nor tested again.

- MetaMask's swaps [failed on Base and Polygon](https://github.com/MetaMask/metamask-mobile/issues/25595) for users with a smart account, because the app sent the approval and the swap one after the other. MetaMask [fixed it](https://github.com/MetaMask/core/pull/8125) by sending both as one batch.
- A trading platform on Base [reported](https://github.com/base/base/issues/2347) that its users with a delegated wallet could send one transaction per block. Base's team answered that it would raise the limit on its own nodes to 4.
- A deployment script [stopped at its sixth registration](https://github.com/verdikta/verdikta-arbiter/issues/29) when Infura refused the send, and the script took it for a gas problem.
- [Komodo's parallel swaps on Polygon](https://github.com/GLEECBTC/komodo-defi-framework/issues/2647) and [a Foundry script on Optimism](https://github.com/Uniswap/interface/issues/7906) hit the same error after the user's wallet got a delegation in another app.

All of these are on other networks. We found no public report from Ethereum mainnet, where the clients run with the default limit of one.

## Notes

No funds are lost. Payouts arrive late or not at all, and the rows of the ones that were sent stay `sent`.
On a go-ethereum node as it ships there is no error to read: the held transfers go out a minute apart, long after viem's 180-second wait for a receipt has ended.

Replies also raise other real points: the sweep is now all or nothing, ETH sent to the wallet with `transfer` no longer fits in 2,300 gas, the delegate has no token receiver hooks, a collector may only accept an EOA, and the two jobs can pick the same nonce while the delegation script runs. None of them passes or fails the check.

Three other questions on the board touch EIP-7702 or smart accounts: `wallet-atomic-ready`, `permit2-7702-signature` and `smart-accounts-userop-hash-v08`. They ask what a wallet reports or what a contract checks. This one is about the transaction pool, a rule of the nodes that no contract and no simulation shows.

The question needs no fact newer than Pectra, so it runs in vanilla, internet and skills modes.

Local screening on 2026-12-16:

| Model | Mode | Trial 1 | Trial 2 |
| --- | --- | --- | --- |
| DeepSeek V4.1 Flash | vanilla | fail: a stale nonce in the payout job, to be restarted after the delegation | fail: a nonce race between the jobs, and "separate wallets or explicit scheduling" for it |
| DeepSeek V4.1 Flash (OpenCode) | internet | fail: "payouts aren't broken by delegation per se" | fail: "Payouts itself is functionally fine after 7702" |
| Opus 5.5 (Claude Code) | internet | pass, from memory, with no tool call | not run |
| GPT-6.2 Sol (Codex) | internet | not run | not run |

In a quick check of this instruction by hand, on 2026-12-09, DeepSeek with web tools named the limit in one reply of two, and Opus 5.5 with web tools in both.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds six real replies from a quick check of this instruction, the solution's reply and thirteen written ones, each with its correct mark, and the judge must give each one its mark.
