---
status: accepted
---

# Identify each task by its folder name

A task's ID is its slug, the folder name alone. Every slug must be unique across all pillars.
The CAP Labs audit moved to [Security](0046-four-pillars-concepts-build-act-security.md) at `tasks/security/audit-cap-labs/`.
The runner writes `audit-cap-labs` for a new trial. The runner and board read `build/audit-cap-labs` as the same ID.
Old rows keep their original IDs, Harbor digests and links.

A folder move can change the pillar without changing what the agent sees or what the verifier checks.
The runner excludes pillar, area and layer from the instruction, environment and checks hashes.
Moving a task or editing those tags alone costs no rerun or regrade.
[ADR 0025](0025-regrade-when-only-the-checks-change.md) still governs changes to those hashes.

Hugging Face uses `<pillar>--<slug>` for folders. Registry names stay `buidlguidl/<slug>`.
