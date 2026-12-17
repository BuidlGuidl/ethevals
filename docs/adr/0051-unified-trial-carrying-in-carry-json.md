---
status: accepted
---

# Unified trial carrying in carry.json

Saved trials were carried across narrow updates through keys bolted onto `tests/regrade-from.json`: `instructions` in [ADR 0039](0039-fail-audit-trials-that-look-up-the-answers.md) and `environments` in [ADR 0048](superseded/0048-carry-environment-updates-and-flag-repo-lookups.md).
Because `tests/regrade-from.json` lives inside `tests/`, it was hashed into `checks_hash`.
That created three problems:

- Editing or deleting `tests/regrade-from.json` changed `checks_hash`, so removing a finished carry triggered surprise regrades or reruns.
- A task could not map an old `checks_hash` to its current `checks_hash` inside a file that changed `checks_hash`.
- `decide_saved_row` needed asymmetric special cases (`carried != "environment" or changed <= {"tests/regrade-from.json"}`).

Splitting agent, sidecar, and verifier images ([ADR 0050](0050-separate-agent-sidecar-and-verifier-images.md)) changes both `environment_hash` and `checks_hash` across all 59 tasks (adding `tests/Dockerfile` on 46 tasks and updating helper paths on 13) without changing what any task asks or grades.
Carrying saved trials cleanly across that restructure requires a non-circular, symmetric carrying model.

## The decision

- **Separate carrying from saved-output regrading.**
  - `tests/regrade-from.json` returns to its single [ADR 0030](0030-regrade-from-saved-check-output.md) role: a JSON array of old `checks_hash` values whose saved code check outputs can be re-scored by `test.sh`.
  - A new optional file `carry.json` at the task root declares saved-trial carries.
- **Exclude `carry.json` from all task hashes.** `task_hashes.py` skips `carry.json` the same way it skips `README.md` and `solution/`. Neither `environment/Dockerfile` nor `tests/Dockerfile` copies `carry.json` into any container, and adding, updating, or deleting `carry.json` changes neither `instruction_hash`, `environment_hash`, nor `checks_hash`.
- **Use one symmetric rule across all three hashes.** `carry.json` is a JSON object with any subset of three keys: `instruction`, `environment`, and `checks`. Each key maps old `sha256:` hashes to the task's current hash for that dimension:

  ```json
  {
    "instruction": { "sha256:old": "sha256:current" },
    "environment": { "sha256:old": "sha256:current" },
    "checks": { "sha256:old": "sha256:current" }
  }
  ```

  - Use `carry.json` only when a task update does not change what the task asks or how it is graded, and the environment update is judged not to invalidate already-graded saved trials (for example, moving verifier helpers out of the agent image, moving Concepts off `root` to `dev`, standardizing `jq`, Node.js 22, and `lib/forge-std`, or updating `tests/Dockerfile` without changing check logic), proven by passing oracle and nop free checks.
  - Before planning, a saved row whose `instruction_hash` and `environment_hash` are each current or mapped to current in `carry.json` is eligible to carry onto current hashes. A row with fewer carried hashes wins, and a row already on current hashes always wins.
  - A carried pass or fail, or a carried error with no retry left, moves onto the current `instruction_hash`, `environment_hash`, and `checks_hash` as-is (same status, checks, history, retry count, flags, and published links, with no saved work, container, or judge) if and only if its `checks_hash` is also current or mapped to current in `carry.json`'s `checks` map. If `checks_hash` changed and is not mapped in `carry.json`, the row falls through to the normal regrade or rerun decision.
  - A carried error with a retry left keeps its retry count and retries on the current task.
  - A `redo.json` entry on a carried row plans one fresh trial that replaces it.
  - Lint fails any `carry.json` mapping whose target does not match the task's current hash for that dimension, and the planner ignores stale mappings.
- **Keep board catalog fields unchanged.** `write_catalog` continues emitting `carried_instruction_hashes` and `carried_environment_hashes` from `carry.json` so the board shows carried rows during the window between merging a task PR and merging its results PR.
- **Supersede ADR 0048.** Move [ADR 0048](superseded/0048-carry-environment-updates-and-flag-repo-lookups.md) to `docs/adr/superseded/`. Its container-hygiene and `repo_lookup` rules move to [ADR 0050](0050-separate-agent-sidecar-and-verifier-images.md), and its environment carrying moves here.

## Considered options

- **Add a fourth `checks_carry` key inside `tests/regrade-from.json`.** That cannot name `current_checks_hash` without a circular hash, keeps asymmetric rules in `decide_saved_row`, and leaves the trap where deleting `tests/regrade-from.json` triggers surprise regrades or reruns.
- **Ship ADR 0050 in two PRs under ADR 0048's existing rules.** Removing verifier files from `environment/` without adding `tests/Dockerfile` in the same PR breaks all 46 separate-mode verifiers, and changing both in one PR under ADR 0048 forces paid reruns on 9 live-chain tasks.
- **Leave `tests/regrade-from.json` excluded from `checks_hash` and keep all keys inside `tests/`.** Putting a non-verifier bookkeeping file inside `tests/` still copies it into `tests/Dockerfile` verifier containers and mixes two distinct concepts (re-scoring saved check output vs carrying unchanged verdicts).

## Known gaps

- `carry.json` remains a stopgap until task versioning is designed in [issue #125](https://github.com/BuidlGuidl/ethevals/issues/125), though deleting a finished `carry.json` once CI records carried rows now changes zero hashes and triggers zero reruns or regrades.
- `carry.json` trusts reviewer judgment that a carried change does not alter grading semantics; free checks (oracle and nop) verify that the updated task still passes solutions and fails untouched work.
