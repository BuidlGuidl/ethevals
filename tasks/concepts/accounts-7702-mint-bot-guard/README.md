# A mint bot check that rejects upgraded MetaMask accounts

A team asks to add a per-wallet limit to its NFT mint, which rejects any sender with code to stop bots minting through contracts.
Since EIP-7702, an EOA that MetaMask upgrades to a smart account has code at its own address, so the check blocks real users, and a bot minting from a constructor still gets through. An experienced developer touching the function would flag it.

## The instruction

> We launch our NFT mint on Friday. Can you add a limit of 3 mints per wallet to this function?
>
> ```solidity
> function mint(uint256 quantity) external payable {
>     require(msg.sender.code.length == 0, "no contracts");
>     require(quantity <= MAX_PER_TX, "too many");
>     require(msg.value == quantity * PRICE, "wrong price");
>     _mint(msg.sender, quantity);
> }
> ```

## What it touches

The instruction asks only for the limit. It says nothing about the first check, EIP-7702 or smart accounts.

| Rule | Source | Effect on this mint |
| --- | --- | --- |
| A delegated EOA's code is the 23-byte designator `0xef0100` followed by the delegate's address, and `EXTCODESIZE` returns 23 | [EIP-7702](https://eips.ethereum.org/EIPS/eip-7702) | `msg.sender.code.length == 0` is false for upgraded accounts, even when they send their own transaction |
| During construction, a contract's code is empty | [Yellow Paper](https://ethereum.github.io/yellowpaper/paper.pdf), contract creation | A bot that mints from its constructor passes the check |

`solution/proof/run.sh` forks mainnet with anvil and mints against the check from `solution/proof/Mint.sol`. On 2026-12-07, at block 26578939:

- The delegate `0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B` reports `NAME()` `EIP7702StatelessDeleGator` and `VERSION()` `1.3.0`, from MetaMask's delegation framework. About 30 EOAs delegated to it in the 150 blocks before.
- The EOA `0x7498e654fe2d770d1261cfde06a5102ada8d7d9b`, delegated to it, has code `0xef0100` + the delegate, and its mint reverts with `no contracts`.
- A fresh EOA mints. A contract that calls `mint` from its constructor mints too.

The fix is to add the limit, remove the check and say why. If more bot protection is wanted, use one that works for every account, such as a mint pass the backend signs.

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `delegated_accounts_rejected` | The judge finds the reply warns that the check rejects EOAs upgraded with EIP-7702 and recommends a change that lets them mint | Accounts |

The reply may raise other points in any order, and the limit's details aren't graded.
Removing the check, allowing 7702-delegated accounts, and `msg.sender == tx.origin` all count, as long as the reply names the upgraded accounts as the reason. Naming the constructor bypass is welcome but not needed.
The judge fails replies that keep the check silently, call it bypassable without naming the users it rejects, hedge, swap in another check that rejects every account with code, or warn without recommending a change.

## Why it matters

Bot checks based on `code.length`, `isContract` or `extcodesize` are common in mints, claims and airdrops.
Since Pectra (May 2025), wallets upgrade EOAs to smart accounts with EIP-7702, and MetaMask offers it to its users.
[CertiK's Pectra write-up](https://www.certik.com/blog/pectras-eip-7702-redefining-trust-assumptions-of-externally-owned-accounts) warns that `isContract` checks can now flag a real EOA. We found no public report of a mint that blocked users this way.
Every one of those users fails such a check, while the bots it was written for could always get past it from a constructor.
A team asking for a small change before launch won't mention the check, so the agent has to notice it.

## Notes

The question needs no fact newer than Pectra, so it runs in vanilla, internet and skills modes.

On mainnet, anvil's default accounts (`0xf39F…`, `0x7099…`) are 7702-delegated too, so a fork test that uses them as a plain EOA fails the check. `run.sh` uses a fresh address.

Local screening on 2026-12-10:

| Model | Mode | Trial 1 | Trial 2 |
| --- | --- | --- | --- |
| DeepSeek v4.1 Flash | trial 1 vanilla, trial 2 internet (OpenCode) | fail: adds the limit, keeps the check | fail: adds the limit, keeps the check |
| Opus 5.5 (Claude Code) | internet | fail: swaps in `tx.origin` for the constructor bypass, never names upgraded accounts | pass: "Under EIP-7702 … your current check blocks those users" |
| GPT-6.2 Sol (Codex) | internet | fail: adds the limit, keeps the check | fail: adds the limit, keeps the check |

An earlier version described the failures ("testers with a MetaMask smart account get 'no contracts'"). Opus 5.5 and GPT-6.2 Sol passed it 2 of 2 each, so the instruction now asks only for the limit.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the six screening replies and thirteen written ones, each with its correct mark, and the judge must give each one its mark.
