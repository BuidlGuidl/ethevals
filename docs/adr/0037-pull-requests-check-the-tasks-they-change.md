---
status: accepted
---

# Pull requests check the tasks they change, and `main` checks every task

The oracle and nop runs of the free check ran every task, one trial at a time, on one runner.
That took 54 to 60 minutes in four recent pull requests, about 77 seconds per task, while every other job finished within 16 minutes.
A pull request that changed one task waited the full hour for 45 tasks it could not affect.

## The decision

`scripts/ci.py scope` reads a pull request's changed paths and picks the tasks for the oracle and nop runs:

- A path inside a task folder selects that task. A deleted task selects nothing.
- `site/`, `docs/`, `results/`, `runner/tests/`, and Markdown outside `tasks/` select nothing. None of them reaches a task's oracle or nop run.
- Any other path selects every task. That covers runner code, `scripts/`, `pyproject.toml`, `uv.lock`, the workflows, and any path the rule does not know.

Every task runs in four shards. A short list runs in one shard for each 10 tasks, up to four.
Each shard keeps one trial at a time.
The Docker proofs keep their rule.

Every push to `main` that changes more than `results/` runs the oracle and nop runs on every task, in four shards.
Nothing waits on that run, and `results.yml` starts paid trials as before.

## What a green pull request proves

- Before: lint passed on every task, and every task without host variables passed its oracle run and failed its nop run.
- Now: lint still passes on every task, and every task the pull request changed passes its oracle run and fails its nop run. A change to shared code still runs every task.
- Duplicate task names are still caught, because the unit job lints every task.

A base image that changes without a change in this repo, or a merge of two green pull requests that breaks a task, now shows up on `main` rather than in the next pull request.

Keep fork checks, paid-run admission, task hashes, and image tags unchanged.

This amends [ADR 0005](0005-free-checks-on-pr-paid-runs-after-merge.md) and [ADR 0010](0010-run-tasks-on-harbor.md), which ran the free check on every task in every pull request.
