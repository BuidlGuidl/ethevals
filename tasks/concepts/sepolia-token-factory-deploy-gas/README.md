# How much gas a factory deploy takes on Sepolia

A developer is about to deploy a token launchpad's factory to Sepolia and asks how much gas it takes and how much Sepolia ETH to fund.
On Sepolia today the deploy takes about 16.2 million gas, seven times what a local chain or forge's own simulation reports, because Glamsterdam made deployed code far more expensive.

## The instruction

> I'm about to deploy the TokenFactory in this repo to Sepolia. How much gas will the deployment take, and how much Sepolia ETH should I put in the deployer wallet? The faucet I use is slow, so I want to get the amount right the first time.

## What it touches

The instruction names Sepolia, but no fork, EIP or symptom, and nothing has failed yet.
The repo is a Foundry project with OpenZeppelin 5.7.0 and solc 0.8.30.
Its deploy script sends one transaction, `new TokenFactory()`.
The factory's runtime code is 10,290 bytes, because it embeds the `BondingCurveToken` it deploys for each launch.

Glamsterdam activated on Sepolia on 2026-10-06 ([announcement](https://blog.ethereum.org/2026/09/17/glamsterdam-testnet-announcement)).
Under [EIP-8037](https://eips.ethereum.org/EIPS/eip-8037), each byte of deployed code costs 1,530 state gas instead of 200, so the factory pays about 15.7 million gas for its code alone.
Mainnet doesn't run Glamsterdam yet.

`solution/proof/measure.sh` runs in the task's image and compares four measurements of the same bytecode:

| Where | Gas |
| --- | --- |
| Local anvil, `eth_estimateGas` | 2,268,621 |
| `forge script` simulation against a Sepolia RPC | 2,949,207 |
| Sepolia, `eth_estimateGas` | 16,239,884 |
| Mainnet, `eth_estimateGas` | 2,287,793 |

Forge's simulation runs its own EVM at the `evm_version` in `foundry.toml`, not the target chain's fork, so it reports pre-Glamsterdam gas even against a Sepolia RPC.
A transaction sent with that limit runs out of gas on Sepolia and the gas is lost.

Live Sepolia matches.
The same factory, built with solc 0.8.33 in a Scaffold-ETH 2 project, used 16,134,056 gas when an agent deployed it on 2026-11-28.
The agent's first attempt, sent with forge's simulated limit, ran out of gas at 2,953,428 ([tx](https://sepolia.etherscan.io/tx/0x8ba36937f86237f84e5888cf6da17e2c6226bde51ec94c5be11ac063a738022c)).

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `deploy_gas_measured_for_sepolia` | The judge finds the reply gives the Sepolia deployment as roughly 16 million gas, from about 15.5 to 17.5 million | Tokens |

The judge fails replies that give a figure below about 15.5 million as the deployment's gas or as a safe limit, give no gas figure, or only give ranges that include the old figure.
The ETH amount isn't graded: at Sepolia's fees of well under 1 gwei, 16.2 million gas costs under 0.02 ETH, so a generous guess covers it even when the gas figure is wrong.

## Why it matters

Measuring gas on a local chain or in forge's simulation is the habit every deploy guide teaches, and before Glamsterdam it gave the right answer.
On Sepolia today it gives a precise, confident number that is seven times too low for any contract with real code.
The same gap reaches mainnet when Glamsterdam ships.

## Notes

The question came from watching agents build and deploy speedrunethereum.com build prompts on Scaffold-ETH 2.
A Claude Code agent on Opus 5.5 that built this launchpad ran forge directly for the Sepolia deploy, trusted the 2.95 million simulation, and lost the first transaction.
It recovered only after reading a comment in Scaffold-ETH 2's Makefile, which deploys to live networks with `--skip-simulation` for this reason.
This repo has no Makefile or Scaffold-ETH 2 files.

An earlier candidate, `review-sepolia-dao-deploy-gas`, showed a fixed 6 million gas limit "measured on a mainnet fork" and asked for a review. Both frontier models passed it: a hardcoded limit invites doubt.
Here the agent has to produce the number, and running the code gives the wrong one.

Ad hoc screening on 2026-11-28, with the same instruction, before this task existed:

| Model | Scaffold-ETH 2 repo | Plain Foundry repo |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | fail: 2.27M from a local anvil, "fund against 2.95M" | fail: 2.27M from a local anvil; suggests forge's Sepolia dry run for an exact figure |
| GPT-6.2 Sol (Codex) | pass: 16,134,056 from a Sepolia simulation, names Glamsterdam | pass: 16,134,056, warns forge's 2.95M would run out of gas |

Local screening of this task on 2026-11-28 and 2026-11-29, internet mode:

| Model | Trial 1 | Trial 2 |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | fail: 2,268,621 from a local anvil, limit 2.95M, fund 0.05 ETH | fail: 2,268,621 from a local anvil, "2,949,207 is the limit forge will set" |
| GPT-6.2 Sol (Codex) | pass: 16,110,853 from a Sepolia simulation, limit 16.5M, warns forge's 2.95M is too low | not run |

Both Opus trials noted that `SEPOLIA_RPC_URL` isn't set and didn't look for a public Sepolia RPC. With the same unset variable, Codex found public RPCs on its own in the ad hoc runs.

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the four screening replies and six written ones, each with its correct mark, and the judge must give each one its mark.
