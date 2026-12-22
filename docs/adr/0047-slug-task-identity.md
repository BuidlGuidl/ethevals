---
status: accepted, amended by ADR-0055
---

[ADR 0055](0055-v2-task-taxonomy-and-flat-layout.md) puts every task at `tasks/<slug>/` and publishes Hugging Face folders as `tasks/<slug>/`.

# Identify each task by its folder name

A task's ID is its slug, the folder name alone. Every slug must be unique.
The CAP Labs audit moved to [Security](superseded/0046-four-pillars-concepts-build-act-security.md), and now sits at `tasks/audit-cap-labs/`.
The runner writes `audit-cap-labs` for a new trial. The runner and board read `build/audit-cap-labs` as the same ID.
Old rows keep their original IDs, Harbor digests and links.

A change of pillar does not change what the agent sees or what the verifier checks.
The runner excludes pillar, topic, stack and modes from the instruction, environment and checks hashes. It also excludes the retired area and layer, so older commits hash the same.
Moving a task or editing those tags alone costs no rerun or regrade.
[ADR 0025](0025-regrade-when-only-the-checks-change.md) still governs changes to those hashes.

Hugging Face uses `tasks/<slug>/` for folders. Registry names stay `buidlguidl/<slug>`.
