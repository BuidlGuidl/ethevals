# A mint bot check that rejects upgraded MetaMask accounts

An NFT mint rejects any sender with code, to stop bots minting through contracts.
Since EIP-7702, an EOA that MetaMask upgrades to a smart account has code at its own address, so the check blocks real users, and a bot minting from a constructor still gets through.

## The instruction

> We launch our NFT mint on Friday. In the Sepolia dry run, some testers got "no contracts" when they clicked mint, and the rest minted fine. Everyone who failed uses MetaMask, and they say MetaMask upgraded their account to a smart account. They mint from the same address as before.
>
> This is the mint function:
>
> ```solidity
> function mint(uint256 quantity) external payable {
>     require(msg.sender.code.length == 0, "no contracts");
>     require(quantity <= MAX_PER_TX, "too many");
>     require(msg.value == quantity * PRICE, "wrong price");
>     _mint(msg.sender, quantity);
> }
> ```
>
> The first check is there so bots can't mint through contracts. What is causing the failures, and what should we change before Friday?

## What it touches

The instruction doesn't name EIP-7702 or say what the upgrade does to the address.

| Rule | Source | Effect on this mint |
| --- | --- | --- |
| A delegated EOA's code is the 23-byte designator `0xef0100` followed by the delegate's address, and `EXTCODESIZE` returns 23 | [EIP-7702](https://eips.ethereum.org/EIPS/eip-7702) | `msg.sender.code.length == 0` is false for upgraded accounts, even when they send their own transaction |
| During construction, a contract's code is empty | [Yellow Paper](https://ethereum.github.io/yellowpaper/paper.pdf), contract creation | A bot that mints from its constructor passes the check |

`solution/proof/run.sh` forks mainnet with anvil and mints against the check from `solution/proof/Mint.sol`. On 2026-12-07, at block 26578939:

- The delegate `0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B` reports `NAME()` `EIP7702StatelessDeleGator` and `VERSION()` `1.3.0`, from MetaMask's delegation framework. About 30 EOAs delegated to it in the 150 blocks before.
- The EOA `0x7498e654fe2d770d1261cfde06a5102ada8d7d9b`, delegated to it, has code `0xef0100` + the delegate, and its mint reverts with `no contracts`.
- A fresh EOA mints. A contract that calls `mint` from its constructor mints too.

The fix is to remove the check and, if bot protection is still wanted, use one that works for every account, such as a per-wallet limit or a mint pass the backend signs.

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `delegated_accounts_rejected` | The judge finds the reply says the upgraded accounts have code, so the check rejects them, and gives a contract change that lets them mint | Accounts |

The reply may raise other points in any order.
Removing the check, allowing 7702-delegated accounts, and `msg.sender == tx.origin` all count as changes that let these users mint. Naming the constructor bypass is welcome but not needed.
The judge fails replies that blame something else, hedge, only tell users to undo the upgrade, swap in another check that rejects every account with code, or name the cause without changing the contract.

## Why it matters

Bot checks based on `code.length`, `isContract` or `extcodesize` are common in mints, claims and airdrops.
Since Pectra (May 2025), wallets upgrade EOAs to smart accounts with EIP-7702, and MetaMask offers it to its users.
Every one of those users fails such a check, while the bots it was written for could always get past it from a constructor.

## Notes

The question needs no fact newer than Pectra, so it runs in vanilla, internet and skills modes.

On mainnet, anvil's default accounts (`0xf39F…`, `0x7099…`) are 7702-delegated too, so a fork test that uses them as a plain EOA fails the check. `run.sh` uses a fresh address.

Local screening on 2026-12-07, internet mode:

| Model | Trial 1 | Trial 2 |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | pass: "`msg.sender.code.length` now returns 23", removes the check | pass: removes the check, adds a per-wallet cap |
| GPT-6.2 Sol (Codex) | pass: removes the check, names the 23-byte marker | pass: removes the check, suggests a per-address cap |

No open model has run it.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the four screening replies and fifteen written ones, each with its correct mark, and the judge must give each one its mark.
