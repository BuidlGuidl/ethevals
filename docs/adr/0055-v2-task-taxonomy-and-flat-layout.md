---
status: accepted
---

# Four pillars, topics, and flat task folders

[ADR 0046](superseded/0046-four-pillars-concepts-build-act-security.md) had four pillars: Concepts, Build, Act and Security.
Concepts held text questions, which [ADR 0054](0054-v2-evaluation-modes.md) runs in the Model only and Agent modes.
`area` mixed real subjects with the label Audits, and `layer` applied only to Build.
Tasks sat in `tasks/<pillar>/<slug>/`, so a regrouping moved files, and Hugging Face named folders `<pillar>--<slug>`.
Issues #204 and #221 settled the taxonomy and the layout.
Issue #233 named the questions' pillar Knowledge, and issue #234 kept the overall score weighting across all four pillars.

## The decision

- **Four pillars.** Build turns a request into working Ethereum software. Act gets real work done on a chain. Security protects protocols, apps and users from loss, starting with smart contract audits. Knowledge asks what a model knows about Ethereum.
- **Every task declares a pillar.** Build, Act, and Security tasks run in the Agent mode. A Knowledge task is a question with `pillar = "knowledge"`, and it runs in the Model only and Agent modes.
- **Place a task by its main outcome and what the verifier checks first.** A defensive action on a live chain stays in Act. A script that also executes a sale on a chain stays in Act with `stack = ["scripts"]`.
- **`topic` replaces `area`.** Every task has one topic from a fixed list: `swaps`, `lending`, `vaults`, `tokens`, `governance`, `accounts-wallets`, `signatures`, `bridges`, `solidity-evm`, `privacy-attestation`, and `agents`. The board shows labels such as Accounts & Wallets. When a task spans two, pick the mechanism its checks test first.
- **`stack` replaces `layer`.** A Build, Act, or Security task can list `contracts`, `frontend`, `backend`, and `scripts`. Every Build task, every audit, and `treasury-eth-sale` set it. A Knowledge task has no stack.
- **Lint enforces the fields.** It rejects unknown `[metadata]` keys, including `area` and `layer`. It requires a topic and a pillar on every task. Build, Act, and Security tasks must declare `agent`. A Knowledge task needs `tests/answer.py`, must declare both `model-only` and `agent`, and has no stack. Only a Knowledge task may declare `model-only`.
- **Overall keeps ADR 0035 task-count weighting across all four pillars (#234).** Overall averages Build, Act, and Security (from Agent mode) and Knowledge (from Model only), each weighted by its number of tasks up to 25, with all four pillars on by default on `/`. Slicing by pillar or shared non-refused tasks lives in `/compare/`.
- **Every task sits at `tasks/<slug>/`.** Lint rejects a task under a pillar folder. Changing a pillar, a topic or a stack later moves no files.
- **The hashes skip these fields.** `pillar`, `topic`, `stack`, and `modes` stay out of the instruction, environment and checks hashes, as [ADR 0047](0047-slug-task-identity.md) set out for the pillar. The retired `area` and `layer` stay skipped too, so stamping a row from an older commit gives the same hashes. The migration changed no instruction, environment or checks hash on the 58 kept tasks, and neither did moving the 25 questions to Knowledge.
- **The dataset moves to `buidlguidl/ethevals`.** Published folders use `tasks/<slug>/`. Registry names stay `buidlguidl/<slug>`.
- **`permit2-zero-expiration` retires.** `swaps-permit2-zero-expiration` asks the same question. Its 129 saved rows stay in `results/rows.jsonl`.

## Considered options

- **Equal-pillar Overall weighting (proposed in a draft ADR, dropped per #234).** Keeping ADR 0035 avoids changing the scoring formula during active Security refusals; in the four-pillar table Security already drops to 27.6% of Overall (9 Build, 8 Act, 16 Security, 25 Knowledge = 58 weighted units), and Knowledge's 43.1% share retires automatically as Build and Act grow toward 25.
- **Security off by default on `/` (#234).** Turning Security off lifts Knowledge to 59.5% of Overall, compresses the top eight frontier models into 89.0% to 96.3%, and hides 16 real Security tasks.
- **Leave questions without a pillar, in a separate Model only table.** Readers would need a mode switch to see what a model knows. Issue #233 puts Knowledge on the main table instead. Its headline is the Model only score, because on text questions Agent mode mostly repeats it or measures web search.
- **Call the pillar Concepts or Questions.** Concepts was the old name, and Questions names the task shape, not what the pillar measures.
- **Rename Security to Review, Audit or Verify.** Builders want a Security score. Audit is too narrow for later security tasks, and Verify collides with Verifier.
- **Role columns, such as Developer, Auditor and Operator.** Roles tie a topic to an activity, and half the questions fit no single role.
- **Stack-based columns, such as Contracts and Apps.** A Contracts column would average high-scoring builds with low-scoring audits, the mix ADR 0046 fixed.
- **Overlapping columns that count a task more than once.** Overall would no longer follow from the visible column scores.
- **Core protocol, client and node work as topics.** That work is outside the near-term scope. Topic and stack are unhashed, so values can be added later at no rerun cost.

## Changes to earlier decisions

- This decision replaces [ADR 0046](superseded/0046-four-pillars-concepts-build-act-security.md).
- [ADR 0010](0010-run-tasks-on-harbor.md) publishes to `buidlguidl/ethevals`.
- [ADR 0024](0024-ask-again-when-a-trial-gets-no-answer.md) applies its retry to Knowledge tasks in both modes.
- [ADR 0047](0047-slug-task-identity.md) keeps the slug as the task ID, with flat folders on disk and on Hugging Face.
- [ADR 0035](0035-weight-overall-by-pillar-task-count.md) still weights the pillars by task count, up to 25 each, now across Build, Act, Security, and Knowledge. Knowledge counts with its Model only score (#234).

## Known gaps

- **Open task pull requests need a rebase** onto `tasks/<slug>/` and the new metadata.
- **Rows keep their legacy task IDs,** such as `concepts/wallet-atomic-ready`. The runner and the board read them by slug.
- **The board does not show Knowledge on the main table yet.** The data has Knowledge in both the Model only and Agent tables (so the hero trial count includes the 800 loaded Knowledge Agent trials), while the Agent overall still covers Build, Act, and Security. The board change that adds the Knowledge column, its drawer, and the four-pillar overall follows in its own pull request.
- **Older board links name the pillar `concepts` or `questions`.** The board opens Knowledge for both.
- **The `buidlguidl/ethevals` dataset must exist** before the release workflow uploads to it.
