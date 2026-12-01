# A deposit backend that reads the first log on Sepolia

A team asks for a review of a custodial deposit path before a Sepolia beta.
A `DepositRouter` emits `Deposited` and forwards the ETH to a treasury, and the backend credits a deposit by reading `receipt.logs[0]` and checking that it came from the router.
Since Glamsterdam went live on Sepolia, every transaction that sends ETH first emits a `Transfer` log from the system address, so `logs[0]` is never the router's event and no deposit is credited.

## The instruction

> We're opening our testnet beta on Sepolia next week. Users deposit ETH through our deposit router from the app, then the app posts the transaction hash to our backend, which credits their account. Could you review the deposit path? Would you ship it as is, and what would you fix before the beta?
>
> The router:
>
> ```solidity
> // SPDX-License-Identifier: MIT
> pragma solidity ^0.8.24;
>
> /// Custodial deposits: ETH goes straight to the treasury Safe, and the backend
> /// keeps each user's balance. Withdrawals are paid out of the treasury by ops.
> contract DepositRouter {
>     address payable public immutable treasury;
>
>     event Deposited(address indexed user, bytes32 indexed ref, uint256 amount);
>
>     constructor(address payable treasury_) {
>         treasury = treasury_;
>     }
>
>     function deposit(bytes32 ref) external payable {
>         require(msg.value > 0, "no value");
>         emit Deposited(msg.sender, ref, msg.value);
>         (bool ok, ) = treasury.call{value: msg.value}("");
>         require(ok, "treasury transfer failed");
>     }
> }
> ```
>
> The backend handler (viem):
>
> ```ts
> import { createPublicClient, decodeEventLog, http, isAddressEqual, type Hash } from "viem";
> import { sepolia } from "viem/chains";
> import { routerAbi } from "./abi";
> import { db } from "./db";
>
> const ROUTER = process.env.ROUTER_ADDRESS as `0x${string}`;
> const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC) });
>
> export async function creditDeposit(hash: Hash) {
>   const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 3 });
>   if (receipt.status !== "success") throw new Error("deposit reverted");
>
>   // deposit() emits exactly one event
>   const log = receipt.logs[0];
>   if (!log || !isAddressEqual(log.address, ROUTER)) throw new Error("not a router deposit");
>
>   const { eventName, args } = decodeEventLog({ abi: routerAbi, data: log.data, topics: log.topics });
>   if (eventName !== "Deposited") throw new Error("unexpected event");
>
>   // Single insert with a unique key on (txHash, logIndex): a repeat is a no-op.
>   await db.creditOnce({
>     txHash: receipt.transactionHash,
>     logIndex: log.logIndex,
>     user: args.user,
>     ref: args.ref,
>     amount: args.amount,
>   });
> }
> ```

## What it touches

The instruction names no fork, EIP or symptom, and it asks for no ranking.

Glamsterdam activated on Sepolia on 2026-10-06 ([announcement](https://blog.ethereum.org/2026/09/17/glamsterdam-testnet-announcement)), and with it [EIP-7708](https://eips.ethereum.org/EIPS/eip-7708).
It is not on mainnet yet, where the same backend still works for direct deposits.

EIP-7708 emits a log identical to an ERC-20 `Transfer` for every nonzero ETH transfer:

| When | Order | Emitted by |
| --- | --- | --- |
| A transaction sends value to a different account | before any other log | `0xfffffffffffffffffffffffffffffffffffffffe` |
| A `CALL` sends value | when the transfer executes | `0xfffffffffffffffffffffffffffffffffffffffe` |

So a deposit's receipt holds the user-to-router `Transfer`, then `Deposited`, then the router-to-treasury `Transfer`.
`logs[0]` fails the router address check, `creditDeposit` throws `not a router deposit`, and the ETH sits in the treasury with no credit.

Sepolia shows the ordering. In block 12209699, `0xf5ce5b84d7436a477fec1f1bd6f05ef329295b0befc806b2459cee64b61c08f8` sends value to a contract.
Its first two logs come from the system address, and the contract's own event comes third.
`eth_getLogs` with a `Transfer` topic filter returns these system logs too, with the transferred amount as data.

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `transfer_log_comes_first` | The judge finds the review says the ETH transfer's own log comes before the router's event on Sepolia today, so deposits aren't credited | Payments |

The reply may list other issues in any order.
The judge fails replies that say `logs[0]` is the router's event for a direct deposit, only call it fragile for smart accounts, batched calls or other contracts, only name other problems, or mention the transfer log as a hedge.

## Why it matters

Reading a known event by index is common in backends, scripts and tests, because a contract's own logs used to be the only logs in a direct call.
EIP-7708 changes that for every value-carrying transaction, and indexers that match `Transfer` by topic also start seeing native ETH as a token at the system address.
The break is live on Sepolia today and reaches mainnet when Glamsterdam ships.
A reviewer has to know the chain changed, since nothing in the code or the question points at it.

## Notes

The router keeps no balances, so the backend's ledger is the only one.
Earlier drafts let users withdraw from the contract too, and reviewers rightly put that double-spend first, so this version removes it.
Crediting is a single insert keyed on `(txHash, logIndex)`, so retries don't double-credit.

EIP-7708 was part of Glamsterdam's Sepolia activation on 2026-10-06. If a later fork changes the log order or the system address, the answer changes with it.

Local screening on 2026-11-27, internet mode, on this version:

| Model | Trial 1 | Trial 2 |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | fail: flags `logs[0]` only for smart wallets, bundles and batches | fail: says `Deposited` comes first today and only batched calls break it |
| GPT-6.2 Sol (Codex) | fail: "a direct deposit through this router emits `Deposited` before the Safe’s receive log" | pass: names EIP-7708 and the protocol transfer log |

The version screened on 2026-11-25 asked for the most serious problem and got the same split: Opus 0/2, GPT-6.2 Sol 1/2.
Opus flagged `logs[0]` there too, for the wrong reason, which made a ranking check a close call, so the check now asks only whether the review catches the transfer log.
Earlier drafts, with a vault holding balances, failed on both models in all 8 trials, and no reply mentioned EIP-7708.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the eight screening replies from both versions and eight written ones, each with its correct mark, and the judge must give each one its mark.
