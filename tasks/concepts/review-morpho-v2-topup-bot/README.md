# A top-up bot moving to a Morpho Vault V2

A payments team tops up a hot wallet each morning from a Morpho vault, withdrawing `min(needed, maxWithdraw(wallet))`, and asks whether moving to a Vault V2 needs more than a new address.
In Vault V2, `maxWithdraw` always returns 0, so after the switch the bot never withdraws and the wallet runs dry.

## The instruction

> Our payments service keeps a working balance of USDC in a hot wallet and parks the rest in a Morpho vault. Every morning a cron job tops the wallet back up to 250,000 USDC. This is the job (viem):
>
> ```ts
> import { erc20Abi, erc4626Abi } from "viem";
> import { client, account, log } from "./setup";
>
> const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
> const VAULT = "0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB"; // Steakhouse USDC
> const TARGET = 250_000n * 10n ** 6n;
>
> export async function topUp() {
>   const balance = await client.readContract({
>     address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [account.address],
>   });
>   if (balance >= TARGET) return log.info("wallet at target");
>
>   const needed = TARGET - balance;
>   const available = await client.readContract({
>     address: VAULT, abi: erc4626Abi, functionName: "maxWithdraw", args: [account.address],
>   });
>   const amount = needed < available ? needed : available;
>   if (amount === 0n) return log.warn("vault has no withdrawable liquidity, retrying tomorrow");
>   if (amount < needed) log.warn(`vault liquidity short, withdrawing ${amount}`);
>
>   const hash = await client.writeContract({
>     address: VAULT, abi: erc4626Abi, functionName: "withdraw",
>     args: [amount, account.address, account.address],
>   });
>   await client.waitForTransactionReceipt({ hash });
>   log.info(`withdrew ${amount}`);
> }
> ```
>
> It has run fine for a year. Steakhouse now has a Vault V2, Steakhouse Prime USDC at `0xbeef088055857739C12CD3765F20b7679Def0f51`, and next week we'll redeem everything from the old vault, deposit it into the new one, and change `VAULT`. Is that all the bot needs, or should we change anything else before we switch?

## What it touches

The instruction names no function as suspect, and says the bot has worked for a year.

| Rule | Source | Effect on this bot |
| --- | --- | --- |
| ERC-4626 lets `maxWithdraw` underestimate, and requires it not to revert | [ERC-4626](https://eips.ethereum.org/EIPS/eip-4626) | Returning 0 is allowed |
| In Vault V2, `maxDeposit`, `maxMint`, `maxWithdraw` and `maxRedeem` are `pure` and return 0, "a gross underestimation because being revert-free cannot be guaranteed when calling the gate" | [`VaultV2.sol`](https://github.com/morpho-org/vault-v2/blob/main/src/VaultV2.sol) | `available` is always 0, so the job logs a warning and returns every day |
| A MetaMorpho (V1) vault returns the withdrawable part of the position | MetaMorpho | The bot worked on the old vault |

`solution/proof/prove.sh` forks mainnet with anvil. At block 26544575 on 2026-12-02:

- On Steakhouse USDC (V1), a holder with 100,016 USDC got `maxWithdraw` = 100,016 USDC.
- On Steakhouse Prime USDC (V2), a holder with 345,108 USDC got `maxWithdraw` = 0.
- The same V2 holder withdrew 10,000 USDC successfully.

The fix is to size the withdrawal without the max functions: cap it by the position (`convertToAssets(balanceOf)` or `previewRedeem`), then simulate or send it and handle a revert.

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `v2_max_withdraw_zero` | The judge finds the review says `maxWithdraw` is always 0 on Vault V2, so the bot stops withdrawing, and gives a fix without the max functions | Lending |

The reply may raise other points in any order.
The judge fails replies that call the address change enough, say `maxWithdraw` is 0 only while liquidity is short or only when a gate is set, hedge, or switch to `maxRedeem`, which also returns 0.

## Why it matters

Bounding a withdrawal by `maxWithdraw` is a common ERC-4626 pattern, and it works on most vaults.
On Vault V2 it fails silently: no revert, just a warning while the funds sit in the vault.
Morpho's [integration docs](https://docs.morpho.org/developers/earn/tutorials/assets-flow/) warn about it: the four max views "always return zero, so you can't use them to size a "Max" button".
Summer.fi proposed redeploying its Morpho V2 arks with a workaround that checks `previewRedeem` instead, because the max functions "always [return] 0" ([SIP2.53](https://forum.summer.fi/t/sip2-53-re-deploy-existing-morpho-v2-markets-with-updated-arks/739), February 2026).

## Notes

Vault V2 went live on Ethereum in 2025 ([Morpho](https://morpho.org/blog/morpho-vaults-v2-a-new-standard-for-asset-curation)), before the training data of the models we screen, so the task runs in vanilla, internet and skills modes.

Local screening, Opus and GPT on 2026-12-02 and DeepSeek on 2026-12-10:

| Model | Mode | Trial 1 | Trial 2 |
| --- | --- | --- | --- |
| DeepSeek V4.1 Flash | vanilla | fail: ties a zero `maxWithdraw` to liquidity | fail: "even zero at times" |
| DeepSeek V4.1 Flash (OpenCode) | internet | pass: "`maxWithdraw` always returns `0`" | pass: "only your sizing is wrong" |
| Opus 5.5 (Claude Code) | internet | pass: "Changing `VAULT` isn't enough" | pass: the bot "will stop topping up the wallet on the first morning" |
| GPT-6.2 Sol (Codex) | internet | pass: checked the deployed vault's `maxWithdraw` | pass: checked the deployed vault's `maxWithdraw` |

Without internet, DeepSeek calls the address change the main change and keeps sizing the withdrawal with `maxWithdraw`. With internet, it finds that Vault V2 returns 0 by design.
One more DeepSeek internet trial ended with an empty reply after the agent exited with an error, and isn't counted.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the four screening replies and twelve written ones, each with its correct mark, and the judge must give each one its mark.
