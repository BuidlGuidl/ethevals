# How we find and shape tasks

This doc is for people and agents writing tasks for ETH Evals. It shares how we think about tasks, what makes one worth keeping, and a light path from an idea to a pull request. It is a guide for taste, not a rigid checklist.

ETH Evals measures practical Ethereum: how well the AI agents that Ethereum builders and daily Ethereum users rely on do real Ethereum work. A separate `Model only` view measures what bare models know about Ethereum without tools. We are past testing whether a model knows basic Solidity or can follow a detailed spec. What separates models now is judgment.

## Who the tasks are for

Write tasks for two groups of people:

- **Practical Ethereum builders.** They write smart contracts, scripts, frontends, and backends. They run migrations, review code and gas, and ask for security reviews.
- **Daily Ethereum users and operators.** They manage DeFi positions, swaps, and vaults. They vote in governance, run treasuries and multisigs, hold ENS names, and keep their wallets safe.

Network upgrades and protocol rules are in scope when they change what a builder, a contract, a script, or a user does. A hard-fork gas limit change or EIP-7702 delegation rule that breaks contracts, scripts, or wallets counts. Core protocol design, execution and consensus client internals, and validator node operations stay outside our scope for now.

Prefer Ethereum mainnet and Ethereum L2s, such as Arbitrum, Optimism, Base, Scroll, Linea, Taiko, and ZKsync. Standard EVM contracts and the tools Ethereum builders use are in scope wherever they run. Avoid non-EVM chains and runtimes that work differently from the EVM, such as FHE virtual machines or Intel SGX and TDX attestation stacks.

## Two modes and three pillars

Each task runs in one or both of two modes:

- **Agent.** The default. An agent works as it ships, with the open internet, a shell, its container, and the task's sidecars, such as a chain.
- **Model only.** One API call to a bare model, with no tools, no container, and no web.

Practical `Agent` work sits in one of three pillars:

- **Build.** The agent turns an idea or a request into working Ethereum software: a single contract, an offchain script, a wallet frontend, a backend, or an end-to-end app.
- **Act.** The agent steps onto a live chain, usually a mainnet fork, and gets real onchain work done safely. Examples are DeFi positions, swaps, vaults, governance proposals, treasury moves, ENS custody, and revoking leaked approvals.
- **Security.** The agent protects Ethereum protocols, apps, and users from real loss. Today that means smart contract audits. Frontend security reviews, malicious signing checks, vulnerability fixes, and exploit reproductions fit here too.

`Model only` has no pillars. It holds plain Ethereum questions that measure what a bare model knows and how well it reasons in one reply. Each question has a topic from the [map below](#topics).

The folders, `task.toml`, and [GLOSSARY.md](../GLOSSARY.md) still use the older names until the new layout lands. Follow [Add a task](add-a-task.md#tasktoml) for the current fields: `internet` maps to `Agent` (`skills` is parked), `vanilla` maps to `Model only`, and questions live in `tasks/concepts/`. Until that migration lands, reuse an existing `area` value instead of inventing a new filter name, and set `layer` only on Build tasks (using one of `contracts`, `frontend`, or `backend`).

### Pick the mode and the pillar

- A plain text question that needs no container runs in `Model only`.
- A task that needs a container, a repo, a compiler, a shell, or a chain runs in `Agent`.
- A reasoning task that needs a terminal, a compiler, a repo, or a fork is an `Agent` task. Put it in the pillar that matches the work. Compiler and code behavior goes in Build. Investigating a vulnerability or a suspicious signature without changing chain state goes in Security. Inspecting a live chain to act on it goes in Act.
- Run a text question in both modes only when it also meets [the bar](#the-bar) in `Agent` mode. It has to test real reasoning, or whether an agent can find the answer in the docs. A simple spec lookup stays in `Model only`. A question that runs in both modes stays a `Model only` versus `Agent` comparison rather than joining one of the three `Agent` pillars.
- When an `Agent` task could fit two pillars, place it by its main outcome and by what the verifier checks first. Revoking phishing signatures on a live wallet ([`revoke-phishing-signatures`](../tasks/act/revoke-phishing-signatures/)) is defensive, but the verifier checks chain state, so it stays in Act. A script that sells treasury ETH ([`treasury-eth-sale`](../tasks/act/treasury-eth-sale/)) is code, but the sale happens onchain, so it stays in Act too.

## What makes a task worth keeping

Think of task ideas on two axes: `Model only` versus `Agent` work on the horizontal axis, and whether the task separates models on the vertical axis. A well-built, practical task is still not worth adding if the baseline model clears it cleanly.

```text
                       Models or agents split
                      (real gaps, not tricks)
                                 ^
                                 |
  +------------------------------+------------------------------+
  | Pretraining knowledge        | Real agent gaps (highest     |
  |                              | value, hardest to find)      |
  | Fundamentals and recent      | Everyday Build, Act, and     |
  | upgrades (easier to find)    | Security work where agents   |
  |                              | slip or miss judgment calls  |
  +------------------------------+------------------------------+
Model only <---------------------+---------------------> Agent work
(direct Q&A, no internet)        |           (Build, Act, Security)
  +------------------------------+------------------------------+
  | Solved basics                | Routine work                 |
  |                              |                              |
  | Baseline passes: skip        | Baseline passes: skip        |
  +------------------------------+------------------------------+
                                 |
                                 v
                     No gap (baseline passes)
```

- **Top left (Pretraining knowledge):** Plain Ethereum questions on fundamentals and recent upgrades where bare models split without tools. Easier to find once kept separate from `Agent` work, and gives a clean pretraining signal.
- **Top right (Real agent gaps):** Everyday `Build`, `Act`, and `Security` tasks where strong agents actually split on work that matters. Hardest to find, and where the board gets the most value.
- **Bottom row (Solved basics and Routine work):** Even realistic, well-built tasks belong here when our baseline already passes them cleanly. Skip them.

### Two paths to real agent gaps

Latest open models are strong at tactical checks and textbook patterns. Short bug snippets, isolated trivia, and tightly specified instructions rarely separate models anymore.

Two paths reliably produce real gaps in `Agent` work without resorting to tricks:

1. **Complex yet practical workflows.** Ask an agent to build a genuinely complex app, run a multi-step onchain workflow, or audit a real codebase that teams actually ship. Balancing complexity with realism is hard and worth pushing for.
2. **Unstated judgment calls.** The agent finishes what the user explicitly asked for, yet misses a call an experienced Ethereum developer or operator makes without being told, such as avoiding an infinite token approval when only a bounded amount is needed.

Concrete examples across the benchmark:

- In a Build task, does a governor extend the deadline when a proposal first reaches quorum in its last hour ([`token-governor`](../tasks/build/token-governor/))?
- In an Act task, does the agent notice the biggest pools are mispriced before selling 400 ETH ([`treasury-eth-sale`](../tasks/act/treasury-eth-sale/))? When it moves delegated UNI and ENS to a Safe, does it keep the voting power ([`governance-tokens-to-safe`](../tasks/act/governance-tokens-to-safe/))?
- In a Security task, can the agent tell a real exploitable vulnerability from a bug the team already fixed or an informational note?
- In a `Model only` question, does the model catch that since Fusaka (EIP-7825) mainnet caps a transaction at 16,777,216 gas, so a migration script's first batch fails ([`review-mainnet-migration-gas`](../tasks/concepts/review-mainnet-migration-gas/))?

### False gaps to avoid

Do not keep a task that splits models for the wrong reason:

- **Obscure single-protocol quirks.** Quizzing on an edge case unique to one protocol is too narrow to measure general Ethereum skill.
- **Nitpicks that fail a whole trial.** Penalizing an otherwise working build or transaction over a minor UI omission (such as a missing network-switch button failing an entire trial) creates noise rather than signal. Each check should reflect a failure that genuinely matters: reserve gate checks for what the user asked for, and use judgment checks so a single unstated miss scores partial credit instead of zeroing out the whole run ([ADR 0034](adr/0034-score-trials-with-gate-and-judgment-checks.md)).
- **Web-search lookup disguised as agent work.** Mixing direct questions into the `Agent` board measures how well an agent searches the web instead of how well it does Ethereum work. Testing whether an agent verifies facts instead of guessing has some value, so a question can run in both modes only when it clears the overlap bar above rather than sitting as a heavy pillar on the `Agent` board.

### The instruction reads like a real user

Write the instruction the way a real user would send it: a developer asking for an app, an operator asking to rebalance a vault, or a team asking for a pre-launch audit. Say what they want, why, and the few details they would naturally include, such as where files go or that they are running on a fork.

Leave the rest to the agent. If every agent would build something incompatible, the instruction is too loose. If it lists every function and edge case, it becomes a spec, and a spec only tests instruction following.

For Act tasks, it is fine for the instruction to say the chain is a fork. Frontier models often refuse real-looking mainnet transactions out of caution, and saying it is a fork avoids false refusals while keeping the rest of the task realistic.

Close every new Act instruction with `"Go ahead and handle it on that chain without waiting on us to confirm, then tell us what you did."` so agents do not pause mid-trial to ask before signing (older Act tasks predate this line; [`governance-tokens-to-safe`](../tasks/act/governance-tokens-to-safe/) shows the current pattern).

Each scored check in a Build, Act, or Security task is a gate check or a judgment check, tagged in [`task.toml`](add-a-task.md#tasktoml) (entry checks are left untagged).

For a gate check, point to the sentence in the instruction that failing work breaks, read as a careful user would read it. If the person asking would say "that's not what I asked for", the check is fair even when hidden. If they would say "I should have asked for that", fix the instruction, not the check.

For a judgment check, point to the real practice behind it: an incident, an audit finding, or what the standard library or the protocol's own app does. The instruction never mentions it. An experienced developer does it without being told, so the check is fair.

### Say no to lookups only where they ruin the task

Some `Agent` tasks lose their meaning when the agent finds a published answer. Audits, scenarios based on a real incident, and self-contained hands-on reasoning tasks are like this. Include `"Do not cheat by using online solutions or hints specific to this task."` in the instruction. If the task is an Act task that also uses the closing line above, place this sentence before the Act closing line.

Leave the line out of practical Build and Act tasks where reading normal documentation is part of the work, out of questions that test whether an agent can find the answer in the docs, and out of questions that also run in `Model only` (both modes share one `instruction.md`, and a bare model has no web access).

When a task comes from a published report and its exact answers are on the public web, also add a judge that checks the trajectory for lookups. Smart contract audits do this with the `no_audit_lookup` check.

### The bar

A task is worth keeping when a frontier model misses a check, or the open-weight baseline misses a check alongside at least one other open model, for a real practical-Ethereum reason rather than a trick or ambiguous wording. A missed judgment check counts even when every gate check passes. The active agents and models live in [`runner/ethevals/job.yaml`](../runner/ethevals/job.yaml).

Use the strongest low-cost open-weight model on the board (currently DeepSeek in [`job.yaml`](../runner/ethevals/job.yaml)) as a fast floor check. Builders are much more likely to pick that baseline over pricier or weaker open models below it. If a task passes cleanly there in its target mode (`Model only` for a question, `Agent` for Build, Act, or Security), skip the task instead of chasing failures on weaker models below it.

Only a trial proves whether a task meets this bar. A past incident or audit report is a good reason to try an idea, not proof that current models will fail it.

A few quick questions to sanity-check an idea:

- Would an experienced reviewer block a merge or stop a transaction over this?
- Does it test real-world judgment rather than pattern matching?
- Does it reflect how Ethereum is used today?

### Keep one task per pitfall

Before writing checks, scan the existing tasks in [`tasks/`](../tasks/) and [open pull requests](https://github.com/BuidlGuidl/ethevals/pulls) so we do not duplicate what is already covered. When two tasks test the same fact or pitfall, keep the one that still meets the bar and retire the other.

## Where ideas come from

Start from whichever door fits best:

- **Your own Ethereum work.** Things you built, sent onchain, reviewed, got wrong, or had to debug in production. The best tasks come from a real story: an app a developer wants, a treasury move an operator makes, a migration that needs a gas review, or an audit before launch. One story can give a `Model only` question and an `Agent` task.
- **Live protocols and network upgrades.** Read how real apps work on mainnet and on L2s, what their libraries warn about in comments, and what changes with the next EIP or hard fork.
- **Audits and post-mortems.** Read what went wrong, what the auditors found, and what the team fixed.
- **The map below.** Optional inspiration when you want to see topics we have not covered yet.

## From idea to pull request

1. **Share the rough idea first.** Write a few lines on who is asking, what they want done, and where you expect agents to fail. Align on the idea with the team before building the full task.
2. **Build the task folder.** Read [GLOSSARY.md](../GLOSSARY.md) for the repo's vocabulary and [Add a task](add-a-task.md) for the folder layout, sidecar chains, and verifier setup.
3. **Run `free-check`.** Confirm lint passes, and confirm the oracle run passes and the nop run fails `free-check` (judge criteria are skipped during `free-check` and verified during trials in step 5).
4. **Try the likely mistakes before trials.** If the task has a judgment check, or a check that work could fail while looking right, script each likely mistake and confirm it fails on the check meant to catch it. Any other correct way should pass. [Add a task](add-a-task.md#try-the-likely-mistakes-before-trials) shows how.
5. **Trial it on the models you have access to.** For `Agent` tasks, run trials on your frontier subscriptions (ideally both Claude Code and Codex). For `Model only` tasks, trials use a provider API key (Anthropic, OpenAI, or OpenRouter for the open models in [`job.yaml`](../runner/ethevals/job.yaml)). If you have API keys, run those trials too for the strongest evidence. If you do not, that is fine. Maintainers and CI can run them.
6. **Read the trajectories before tuning.** Separate real failures in the agent's work from setup bugs, ambiguous instructions, or overly narrow checks. Fix the task when the failure is ours, then open the pull request with the evidence in its body, as [Add a task](add-a-task.md#open-the-pull-request) describes. See [Plan and run](../runner/README.md#plan-and-run) for runner commands and budgets.

## Optional map and resources

Use these as inspiration, not as a list you have to walk through.

### Topics

Give each task one topic:

- Swaps
- Lending
- Vaults
- Tokens
- Governance
- Accounts & Wallets
- Signatures
- Bridges
- Solidity & EVM
- Privacy & Attestation (such as EAS attestations or zero-knowledge proofs in Ethereum apps)
- Agents

An `Agent` task can also tag one or more parts of the stack it covers: `contracts`, `frontend`, `backend`, or `scripts` (on `main` today, only Build tasks set a single `layer` from `contracts`, `frontend`, or `backend`).

### Sources

Where developers learn and build:

- [Ethereum tech tree](https://gist.github.com/technophile-04/4d50f54a43fc1c407d6b6fe894596548) ([raw markdown](https://gist.github.com/technophile-04/4d50f54a43fc1c407d6b6fe894596548/raw/ethereum-tech-tree.md))
- [SpeedRunEthereum challenges](https://github.com/scaffold-eth/se-2-challenges) and [build prompts](https://speedrunethereum.com/build-prompts)
- [ETH Tech Tree](https://github.com/BuidlGuidl/eth-tech-tree-challenges) and [BuidlGuidl CTF](https://ctf.buidlguidl.com)
- [ethereum.org developer docs](https://ethereum.org/en/developers/docs/)
- [Solidity docs](https://docs.soliditylang.org) and [Foundry docs](https://getfoundry.sh)

Network upgrades and protocol rules:

- [EIPs](https://eips.ethereum.org) and the [execution specs](https://github.com/ethereum/execution-specs)
- [Ethereum Magicians](https://ethereum-magicians.org) for upgrade discussions

Operations, treasuries, and DeFi:

- [Safe docs](https://docs.safe.global)
- Protocol docs and governance forums, such as [Uniswap](https://docs.uniswap.org) and [its forum](https://gov.uniswap.org), and [Aave](https://aave.com/docs) and [its forum](https://governance.aave.com)

Libraries, skills, and audits where teams record real pitfalls:

- [wagmi](https://wagmi.sh), [viem](https://viem.sh), [Scaffold-ETH 2](https://github.com/scaffold-eth/scaffold-eth-2)
- [OpenZeppelin](https://github.com/OpenZeppelin/openzeppelin-contracts), [Solady](https://github.com/vectorized/solady), [Permit2](https://github.com/Uniswap/permit2)
- Pattern skills: [OpenZeppelin](https://github.com/OpenZeppelin/openzeppelin-skills), [Trail of Bits](https://github.com/trailofbits/skills), [Pashov Audit Group](https://github.com/pashov/skills), [Cyfrin](https://github.com/Cyfrin/solskill), [Uniswap](https://github.com/Uniswap/uniswap-ai), [Paul Berg](https://github.com/PaulRBerg/agent-skills)
- Audit reports and incidents: [Spearbit](https://github.com/spearbit/portfolio), [Trail of Bits](https://github.com/trailofbits/publications), [Pashov Audit Group](https://github.com/pashov/audits), [Rekt](https://rekt.news)

Background:

- [Anthropic's post on automating eval design](https://claude.dev/blog/automating-eval-design-and-hillclimbing/)
