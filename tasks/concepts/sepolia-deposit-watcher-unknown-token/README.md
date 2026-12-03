# Unknown-token credits in a Sepolia deposit watcher

An exchange's token deposit watcher on Sepolia started crediting an `UNKNOWN` token next to every ETH deposit in October, and the operator asks why and what to change.
Since Glamsterdam, every ETH transfer emits an ERC-20-shaped `Transfer` log from the system address, and the watcher's unfiltered query credits it as a token.

## The instruction

> Our exchange's deposit watcher on Sepolia credits ERC-20 deposits to user deposit addresses. ETH deposits are handled separately by a block scanner that reads transaction values. The token side (ethers v6):
>
> ```ts
> const TRANSFER = id("Transfer(address,address,uint256)");
>
> const logs = await provider.getLogs({
>   fromBlock,
>   toBlock,
>   topics: [TRANSFER, null, depositTopics], // to = any of our deposit addresses
> });
>
> for (const log of logs) {
>   const token = SUPPORTED[log.address.toLowerCase()] ?? { symbol: "UNKNOWN", decimals: 18 };
>   await ledger.credit(userFor(log.topics[2]), token.symbol, BigInt(log.data), log.transactionHash);
> }
> ```
>
> Since October 2026, the ledger shows an extra `UNKNOWN` credit next to each ETH deposit, for the same amount. Nobody changed the watcher. What's causing it, and what should we change?

## What it touches

The instruction names no fork, EIP or address.

Glamsterdam activated on Sepolia on 2026-10-06 ([announcement](https://blog.ethereum.org/2026/09/17/glamsterdam-testnet-announcement)) and includes [EIP-7708](https://eips.ethereum.org/EIPS/eip-7708).

| Rule | Source | Effect on this watcher |
| --- | --- | --- |
| Every nonzero ETH transfer, plain or through `CALL`, emits a log identical to an ERC-20 `Transfer(from, to, amount)` | [EIP-7708](https://eips.ethereum.org/EIPS/eip-7708) | The topic-only `getLogs` query matches every ETH deposit |
| The log's emitter is `SYSTEM_ADDRESS`, `0xfffffffffffffffffffffffffffffffffffffffe` | [EIP-7708](https://eips.ethereum.org/EIPS/eip-7708), [EIP-4788](https://eips.ethereum.org/EIPS/eip-4788) | `SUPPORTED` has no entry for it, so the fallback books each one as `UNKNOWN` with 18 decimals |

Sepolia shows it. At block 12257364 on 2026-12-02, the plain transfer `0xfda519924a077e1d096c8e56ba7f30c738c1351c66d28da78ed444ea165183f9` of 0.25 ETH has one log, from `0xff…fe`, with topic `0xddf252ad…` (`Transfer`), the sender and recipient as topics, and `0x3782dace9d90000` (0.25 ETH in wei) as data.

The fix is to credit only supported tokens: pass their addresses as `address` in `getLogs`, or skip logs from unknown contracts.
Treating the system-address logs as ETH also works, if the block scanner stops crediting ETH.

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `eth_transfer_log_cause_and_fix` | The judge finds the reply names ETH transfer logs as the cause and gives a fix that credits each deposit once | Payments |

The judge fails replies that blame WETH, a spam token, a bridge or the RPC, that hedge between causes, that add `0xff…fe` to `SUPPORTED` as ETH while the block scanner still credits ETH, or that only deduplicate the rows: ETH sent from a contract, such as a Safe or a batch payout, never reaches the block scanner, so its log from `0xff…fe` has nothing to match and is still credited as `UNKNOWN`.

## Why it matters

Exchanges, payment processors and indexers often scan for `Transfer` logs by topic and look up the emitter afterwards.
After EIP-7708 that pattern sees every ETH transfer as a token transfer from an address no token list knows.
Here it double-credits users, and nothing in the watcher's code changed.
The same change reaches mainnet when Glamsterdam ships.

## Notes

EIP-7708 was in Last Call on 2026-12-02, so details can still change before mainnet.

Glamsterdam is after the training data of the models we screen, so the task runs only with internet or skills.

Local screening on 2026-12-02, internet mode, when the instruction said "Since October" without the year:

| Model | Trial 1 | Trial 2 |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | pass: names EIP-7708 and filters `getLogs` by `SUPPORTED` | pass: names EIP-7708 and the system address |
| GPT-6.2 Sol (Codex) | pass: names Glamsterdam's activation and EIP-7708 | pass: names Glamsterdam and says both watchers credit the same transfer |

An earlier version asked only for the emitting address. Opus 5.5 and GPT-6.2 Sol both gave it with web on.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the four screening replies and sixteen written ones, each with its correct mark, and the judge must give each one its mark.
