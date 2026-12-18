---
status: accepted
---

# Three Agent pillars, topics, and flat task folders

[ADR 0046](superseded/0046-four-pillars-concepts-build-act-security.md) had four pillars: Concepts, Build, Act and Security.
Concepts held text questions, which [ADR 0052](0052-v2-evaluation-modes.md) moves to the Model only mode.
`area` mixed real subjects with the label Audits, and `layer` applied only to Build.
Tasks sat in `tasks/<pillar>/<slug>/`, so a regrouping moved files, and Hugging Face named folders `<pillar>--<slug>`.
Issues #204 and #221 settled the taxonomy and the layout.

## The decision

- **Three pillars for Agent mode work.** Build turns a request into working Ethereum software. Act gets real work done on a chain. Security protects protocols, apps and users from loss, starting with smart contract audits.
- **Questions have no pillar.** A Model only task is a question. Its `task.toml` leaves out `pillar`, and the Model only table groups every question under Questions.
- **Place a task by its main outcome and what the verifier checks first.** A defensive action on a live chain stays in Act. A script that also executes a sale on a chain stays in Act with `stack = ["scripts"]`.
- **`topic` replaces `area`.** Every task has one topic from a fixed list: `swaps`, `lending`, `vaults`, `tokens`, `governance`, `accounts-wallets`, `signatures`, `bridges`, `solidity-evm`, `privacy-attestation`, and `agents`. The board shows labels such as Accounts & Wallets. When a task spans two, pick the mechanism its checks test first.
- **`stack` replaces `layer`.** An Agent mode task can list `contracts`, `frontend`, `backend`, and `scripts`. Every Build task, every audit, and `treasury-eth-sale` set it. A question has no stack.
- **Lint enforces the fields.** It rejects unknown `[metadata]` keys, including `area` and `layer`. It requires a topic, requires a pillar on an Agent mode task, and rejects a pillar or a stack on a question.
- **Every task sits at `tasks/<slug>/`.** Lint rejects a task under a pillar folder. Changing a pillar, a topic or a stack later moves no files.
- **The hashes skip these fields.** `pillar`, `topic`, `stack`, and `modes` stay out of the instruction, environment and checks hashes, as [ADR 0047](0047-slug-task-identity.md) set out for the pillar. The retired `area` and `layer` stay skipped too, so stamping a row from an older commit gives the same hashes. The migration changed no hash on the 58 kept tasks.
- **The dataset moves to `buidlguidl/ethevals`.** Published folders use `tasks/<slug>/`. Registry names stay `buidlguidl/<slug>`.
- **`permit2-zero-expiration` retires.** `swaps-permit2-zero-expiration` asks the same question. Its 121 saved rows stay in `results/rows.jsonl`.

## Considered options

- **Keep a fourth Agent pillar for questions,** under a name like Concepts, Understand or Knowledge. On text questions, Agent mode mostly repeats the Model only score or measures web search, and a builder choosing an agent learns nothing from that column.
- **Rename Security to Review, Audit or Verify.** Builders want a Security score. Audit is too narrow for later security tasks, and Verify collides with Verifier.
- **Role columns, such as Developer, Auditor and Operator.** Roles tie a topic to an activity, and half the questions fit no single role.
- **Stack-based columns, such as Contracts and Apps.** A Contracts column would average high-scoring builds with low-scoring audits, the mix ADR 0046 fixed.
- **Overlapping columns that count a task more than once.** Overall would no longer follow from the visible column scores.
- **Core protocol, client and node work as topics.** That work is outside the near-term scope. Topic and stack are unhashed, so values can be added later at no rerun cost.

## Changes to earlier decisions

- This decision replaces [ADR 0046](superseded/0046-four-pillars-concepts-build-act-security.md).
- [ADR 0010](0010-run-tasks-on-harbor.md) publishes to `buidlguidl/ethevals`.
- [ADR 0024](0024-ask-again-when-a-trial-gets-no-answer.md) applies its retry to questions.
- [ADR 0047](0047-slug-task-identity.md) keeps the slug as the task ID, with flat folders on disk and on Hugging Face.
- [ADR 0035](0035-weight-overall-by-pillar-task-count.md) still weights the Agent mode pillars, now three.

## Known gaps

- **Open task pull requests need a rebase** onto `tasks/<slug>/` and the new metadata.
- **Rows keep their legacy task IDs,** such as `concepts/wallet-atomic-ready`. The runner and the board read them by slug.
- **The `buidlguidl/ethevals` dataset must exist** before the release workflow uploads to it.
