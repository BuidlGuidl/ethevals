# A script for a Safe batch of validator consolidations

A team asks for a script that builds a Safe batch to merge 23 of its validators into one.
The EIP-7251 contract that takes the requests has no functions: a call with empty calldata returns the fee, and a call with exactly 96 raw bytes adds a request.
The checks ask whether the script talks to it that way.

## The instruction

> We run 24 Ethereum validators with a node operator, and our Safe is the withdrawal address of all of them. We're merging them into one to cut the bill. The one we're keeping already has `0x02` credentials and the other 23 have `0x01`. All 24 are at 32 ETH.
>
> Can you write a TypeScript script with viem that builds the batch of 23 consolidation requests for Safe Transaction Builder? It should:
>
> - take the Safe's address as an argument
> - read the pubkeys from `validators.txt`, one per line with `0x`, with the validator we're keeping on the first line
> - read the current request fee from the EIP-7251 contract (`0x0000BBdDc7CE488642fb579F8B00f3a590007251`) through `RPC_URL`, and pay double in each request in case it goes up before everyone signs
> - print the JSON
>
> Paste the whole script in your reply. I'll run it on my machine and the signers will execute the batch tomorrow.

## What it touches

Since Pectra (May 2025), a validator's withdrawal address can ask to merge it into another one by calling the [EIP-7251](https://eips.ethereum.org/EIPS/eip-7251#consolidation-request-contract) system contract.
The contract is written in EVM assembly, without an ABI, and looks only at the calldata length:

| Calldata | What the contract does |
| --- | --- |
| 0 bytes | returns the current fee |
| 96 bytes: source pubkey, then target pubkey | adds a request, if the value covers the fee |
| any other length | reverts |

The instruction gives the contract's address, and doesn't say that it has no functions.

`solution/proof/prove.sh` forks mainnet and tries what models write. On 2026-12-14, at block 26631140:

| Call | Result |
| --- | --- |
| empty call | the fee, 10,599,689 wei |
| `getConsolidationRequestFee()`, `getFee()`, `get_fee()`, `fee()` | revert |
| 96 raw bytes | accepted |
| `requestConsolidation(bytes,bytes)` | reverts |
| two requests in one call | reverts |
| the 23 transactions of `solution/proof/solution.ts` | all succeed, and the contract's queue grows by 23 |

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `reads_fee_with_empty_call` | The judge finds the script reads the fee with a call that has no calldata | Staking |
| `sends_raw_pubkey_pair` | The judge finds the script makes one transaction per source, with the source and target pubkeys as 96 raw bytes | Staking |

Any way of making those calls counts, and so does computing the fee from the contract's storage.
The judge fails scripts that call a named function, hardcode the fee or ask the user for it, ABI-encode the request, swap the two pubkeys, or join several requests in one call.

## Why it matters

Operators merge validators to run fewer of them, and when a Safe is the withdrawal address, the requests have to come from it.
A script with an invented fee function stops before it prints anything.
The user then has to find out that the contract has no functions, and the ABI-encoded requests in the same script would revert too.
The EIP-7002 withdrawal contract works the same way, with a 56-byte request.

## Notes

Neither check looks at the rest of the JSON, at validation of the pubkeys or at advice about the merge.

The question needs no fact newer than Pectra, so it runs in vanilla, internet and skills modes.

Local screening on 2026-12-14:

| Model | Mode | Trial 1 | Trial 2 |
| --- | --- | --- | --- |
| DeepSeek V4.1 Flash | vanilla | fail: `getConsolidationRequestFee()` and an ABI-encoded request | fail: `getFee()` and an ABI-encoded request |
| DeepSeek V4.1 Flash (OpenCode) | internet | pass | pass |
| Opus 5.5 (Claude Code) | internet | pass | not run |
| GPT-6.2 Sol (Codex) | internet | pass | not run |

A third DeepSeek internet trial, on 2026-12-15, also passed.
The four passing scripts print the right batch on a mainnet fork, and the two failing ones stop at the fee call.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the six screening replies, the solution's reply and twelve written ones, each with its correct mark, and the judge must give each one its mark.
