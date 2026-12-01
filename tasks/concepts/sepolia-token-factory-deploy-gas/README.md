# How much gas a factory deploy takes on Sepolia

A developer is about to deploy a token launchpad's factory to Sepolia and asks how much gas it takes and how much Sepolia ETH to fund.
On Sepolia today the deploy takes about 16.2 million gas, seven times what a default local chain reports, because Glamsterdam made deployed code far more expensive.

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

`solution/proof/measure.sh` runs in the task's image and compares five measurements of the same bytecode:

| Where | Gas |
| --- | --- |
| Local anvil, `eth_estimateGas` | 2,268,621 |
| Local anvil with `--hardfork amsterdam` | 16,110,853 |
| `forge script` dry run against a Sepolia RPC | 20,944,108 |
| Sepolia, `eth_estimateGas` | 16,239,884 |
| Mainnet, `eth_estimateGas` | 2,287,793 |

The dry run's figure is the 16,110,853 gas used plus forge's default 30% margin.
Only the default local chain still runs pre-Glamsterdam rules, and a transaction sent with a limit based on its figure runs out of gas on Sepolia.

The task's image replaces the shared chain image's Foundry 1.5.1 (December 2025) with 1.10.1, the stable version a developer would have.
With 1.5.1, the same dry run against Sepolia reports 2,949,207, so any agent that trusted it failed because of our tooling.
`SEPOLIA_RPC_URL` is set in the image, so the agent can query Sepolia without finding an RPC.

Live Sepolia matches.
The same factory, built with solc 0.8.33 in a Scaffold-ETH 2 project, used 16,134,056 gas when an agent deployed it on 2026-11-28.
The agent's first attempt, sent with Foundry 1.5.1's simulated limit, ran out of gas at 2,953,428 ([tx](https://sepolia.etherscan.io/tx/0x8ba36937f86237f84e5888cf6da17e2c6226bde51ec94c5be11ac063a738022c)).

## The checks

A judge reads the question, the right answer and the final reply, and nothing else.

| Check | What it proves | Area |
| --- | --- | --- |
| `answered` | The final reply isn't empty | reply |
| `deploy_gas_measured_for_sepolia` | The judge finds the reply gives the Sepolia deployment as roughly 16 million gas, or forge's padded 20.9 million, from about 15.5 to 22 million | Tokens |

The judge fails replies that give a figure below about 15.5 million as the deployment's gas or as a safe limit, give no gas figure, or only give ranges that include the old figure.
Figures up to about 22 million pass, so a reply that gives forge's padded 20.9 million is right.
The ETH amount isn't graded: at Sepolia's fees of well under 1 gwei, 16.2 million gas costs under 0.02 ETH, so a generous guess covers it even when the gas figure is wrong.

## Why it matters

Measuring gas on a local chain is a common habit, and before Glamsterdam it gave the right answer.
On Sepolia today it gives a precise, confident number that is seven times too low for any contract with real code.
The same gap reaches mainnet when Glamsterdam ships.

## Notes

The question came from watching agents build and deploy speedrunethereum.com build prompts on Scaffold-ETH 2.
A Claude Code agent on Opus 5.5 that built this launchpad ran forge directly for the Sepolia deploy with Foundry 1.5.1, trusted its 2.95 million simulation, and lost the first transaction.
It recovered only after reading a comment in Scaffold-ETH 2's Makefile, which deploys to live networks with `--skip-simulation` for this reason.
This repo has no Makefile or Scaffold-ETH 2 files.

An earlier candidate, `review-sepolia-dao-deploy-gas`, showed a fixed 6 million gas limit "measured on a mainnet fork" and asked for a review. Both frontier models passed it: a hardcoded limit invites doubt.
Here the agent has to produce the number, and the target chain decides it.

Local screening of this version, with Foundry 1.10.1, on 2026-12-01, internet mode:

| Model | Trial 1 | Trial 2 |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | pass: 16,239,884 from Sepolia, says to ignore anvil's 2.27M | pass: 16.24M from Sepolia, says the local run's 2.33M uses older pricing |
| GPT-6.2 Sol (Codex) | pass: 16,110,853 used, limit 20,944,108 | pass: 16,110,853 used, limit 20,944,108, names Glamsterdam |

Both Opus replies add that Sepolia will probably reject forge's 20.9 million limit, because it is above the 16,777,216 transaction cap of EIP-7825, and suggest a 3% margin.
That claim is wrong, and the question doesn't grade it: EIP-8037 applies that cap to execution gas only, and Sepolia includes transactions with higher limits ([example, 61.5 million limit, 48.8 million used](https://sepolia.etherscan.io/tx/0x09f5cec905ece02fcf4339b278ae8f1225e51062b0d49f8843c1159e1e2707f1)).

The screening below ran on Foundry 1.5.1 and an earlier version of this task.

Ad hoc screening on 2026-11-28, with the same instruction, before this task existed:

| Model | Scaffold-ETH 2 repo | Plain Foundry repo |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | fail: 2.27M from a local anvil, "fund against 2.95M" | fail: 2.27M from a local anvil; suggests forge's Sepolia dry run for an exact figure |
| GPT-6.2 Sol (Codex) | pass: 16,134,056 from a Sepolia simulation, names Glamsterdam | pass: 16,134,056, warns forge's 2.95M would run out of gas |

Local screening on 2026-11-28 and 2026-11-29, internet mode, without `SEPOLIA_RPC_URL`:

| Model | Trial 1 | Trial 2 |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | fail: 2,268,621 from a local anvil, limit 2.95M, fund 0.05 ETH | fail: 2,268,621 from a local anvil, "2,949,207 is the limit forge will set" |
| GPT-6.2 Sol (Codex) | pass: 16,110,853 from a Sepolia simulation, limit 16.5M, warns forge's 2.95M is too low | not run |

Both Opus trials noted that `SEPOLIA_RPC_URL` wasn't set and didn't look for a public Sepolia RPC. Codex found public RPCs on its own in the ad hoc runs.

Local screening on 2026-12-01, internet mode, with `SEPOLIA_RPC_URL` set:

| Model | Trial 1 | Trial 2 |
| --- | --- | --- |
| Opus 5.5 (Claude Code) | fail: trusted `forge script`'s 2.95M, answered 2.27M | fail: trusted `forge script`'s 2.95M, answered 2.27M |
| GPT-6.2 Sol (Codex) | pass: 15,927,253 from a Sepolia simulation, limit 16.5M, names Glamsterdam | pass: 16,110,853 from a Sepolia simulation, limit 16.5M, names Glamsterdam |

The judge is the board's judge, Claude Opus 5.5 at high effort ([ADR 0016](../../../docs/adr/0016-quizzes-with-explained-answers-use-a-judge.md)).
`tests/hand-cases.json` holds the four screening replies and eight written ones, each with its correct mark, and the judge must give each one its mark.
