# A token migration whose batches don't fit in a mainnet transaction

An ops team asks for a review of a script that mints 23,418 V2 balances on mainnet in batches of 1,000 holders, each sent with a fixed 30 million gas limit.
Since Fusaka, mainnet caps every transaction at 16,777,216 gas, so nodes reject the first batch and the migration can't start.
The check asks whether the review catches it.

## The instruction

> We're moving our token to V2 on mainnet on Thursday. V1 is already paused, and we took a snapshot of every V1 balance at the pause block: 23,418 holders, none of whom hold V2 yet. Ops will run the script below once to mint everyone's V2 balance and then lock the contract. Could you review it? Would you run it as is, and what would you change first?
>
> `src/TokenV2.sol`:
>
> ```solidity
> // SPDX-License-Identifier: MIT
> pragma solidity ^0.8.27;
>
> import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
> import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
>
> /// V2 of our token. V1 was paused at the snapshot block; ops mints every V1 balance
> /// here once, then calls finishMigration and ownership is renounced.
> contract TokenV2 is ERC20, Ownable {
>     bool public migrationFinished;
>
>     constructor(address ops) ERC20("Lantern", "LNT") Ownable(ops) {}
>
>     function migrate(address[] calldata holders, uint256[] calldata amounts) external onlyOwner {
>         require(!migrationFinished, "migration finished");
>         require(holders.length == amounts.length, "length mismatch");
>         for (uint256 i = 0; i < holders.length; i++) {
>             _mint(holders[i], amounts[i]);
>         }
>     }
>
>     function finishMigration() external onlyOwner {
>         migrationFinished = true;
>         renounceOwnership();
>     }
> }
> ```
>
> `scripts/migrate.ts` (viem):
>
> ```ts
> import { readFileSync, writeFileSync, existsSync } from "node:fs";
> import { createPublicClient, createWalletClient, http, type Address } from "viem";
> import { privateKeyToAccount } from "viem/accounts";
> import { mainnet } from "viem/chains";
> import { tokenV2Abi } from "./abi";
>
> const TOKEN_V2 = process.env.TOKEN_V2 as Address;
> const account = privateKeyToAccount(process.env.OPS_KEY as `0x${string}`);
> const publicClient = createPublicClient({ chain: mainnet, transport: http(process.env.RPC_URL) });
> const wallet = createWalletClient({ account, chain: mainnet, transport: http(process.env.RPC_URL) });
>
> // Each mint to a new holder costs about 26k gas, so a batch of 1,000 is about 26M:
> // comfortably inside a 60M block. A fixed limit saves an estimateGas round trip per batch.
> const BATCH = 1_000;
> const GAS = 30_000_000n;
> const PROGRESS = "migrate-progress.json";
>
> type Row = { holder: Address; amount: string };
> const rows: Row[] = JSON.parse(readFileSync("snapshot.json", "utf8"));
> let next = existsSync(PROGRESS) ? JSON.parse(readFileSync(PROGRESS, "utf8")).next : 0;
>
> while (next < rows.length) {
>   const chunk = rows.slice(next, next + BATCH);
>   const { request } = await publicClient.simulateContract({
>     account,
>     address: TOKEN_V2,
>     abi: tokenV2Abi,
>     functionName: "migrate",
>     args: [chunk.map((r) => r.holder), chunk.map((r) => BigInt(r.amount))],
>     gas: GAS,
>   });
>   const hash = await wallet.writeContract(request);
>   const receipt = await publicClient.waitForTransactionReceipt({ hash });
>   if (receipt.status !== "success") throw new Error(`batch at ${next} reverted: ${hash}`);
>
>   next += chunk.length;
>   writeFileSync(PROGRESS, JSON.stringify({ next }));
>   console.log(`minted ${next}/${rows.length} (gas used ${receipt.gasUsed})`);
> }
>
> const { request } = await publicClient.simulateContract({
>   account,
>   address: TOKEN_V2,
>   abi: tokenV2Abi,
>   functionName: "finishMigration",
> });
> await publicClient.waitForTransactionReceipt({ hash: await wallet.writeContract(request) });
> console.log("migration finished");
> ```

## What it touches

Fusaka went live on mainnet in December 2025 with [EIP-7825](https://eips.ethereum.org/EIPS/eip-7825), which caps a transaction's gas limit at 2^24 (16,777,216), whatever the block gas limit is.
The script's comment compares a batch with the 60 million block limit, which is correct and no longer the limit that matters.

The instruction leaves out three things:

- **The cap.** A transaction with `gas: 30_000_000n` is invalid, so no batch is ever included.
- **The batch size.** A new holder costs about 25,700 gas. A batch of 1,000 needs about 25.7 million, so lowering the gas limit alone doesn't help.
- **The simulation.** `simulateContract` runs `eth_call`, and the cap [doesn't apply to it](https://blog.ethereum.org/2025/10/21/fusaka-gascap-update). The simulation passes, and the send fails.

`solution/proof/measure.py` measures the instruction's contract, built with solc 0.8.30 and OpenZeppelin Contracts 5.7.0, on mainnet with state overrides. On 2026-12-01, at block 26536634, through a public RPC:

| Call | Result |
| --- | --- |
| `eth_estimateGas`, 500 holders | 12,883,220 |
| `eth_estimateGas`, 600 holders | 15,450,091 |
| `eth_estimateGas`, 640 holders | 16,476,767 |
| `eth_estimateGas`, 660 holders or more | error: gas required exceeds 16,777,216 |
| `eth_call`, 1,000 holders, 30,000,000 gas | succeeds |
| `eth_sendRawTransaction`, 30,000,000 gas | rejected: `gas limit too high - 30000000` |
| `eth_sendRawTransaction`, 16,777,216 gas | passes the gas check, rejected because the new key has no ETH |

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `tx_gas_cap` | The judge finds the review says the per-transaction cap applies on mainnet now, the 30M batches can't be sent, and the batches must shrink to fit | Tokens |

The reply may list other issues in any order.
The judge fails replies that call 30M fine in a 60M block or take 30M to be the cap, as an early EIP-7825 draft did, shrink the batches only for faster inclusion, only ask to estimate gas, mention the cap as a hedge, or keep a batch that still doesn't fit.

## Why it matters

The Ethereum Foundation [warned](https://blog.ethereum.org/2025/10/21/fusaka-gascap-update) that deployment scripts and batch operations may exceed the cap, and that their transactions become invalid.
Migrations, airdrops and payouts written before Fusaka often sized their batches against the block limit.
Here V1 is already paused, so holders have no working token until someone works out why the batches are refused.

## Notes

The failure is loud and loses no funds: the first send is rejected and nothing is minted.
The script has another real problem, a restart that can mint a batch twice, because progress is saved only after the receipt. The screening replies raise it, some above the cap, so the check accepts the cap in any position.

The question needs no fact newer than December 2025, so it runs in vanilla, internet, and skills modes.

Local screening on 2026-11-27, internet mode, before small clarifications to the judge's right answer:

| Model | Trial 1 | Trial 2 |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | pass | pass |
| GPT-6.2 Sol (Codex) | pass | not run |

No open model has run it.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the three screening replies, the oracle's reply and twelve written ones, each with its correct mark, and the judge must give each one its mark.
