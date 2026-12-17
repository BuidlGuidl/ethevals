---
status: superseded by ADR-0049 and ADR-0050
---

# Carry trials across an environment update, and flag repository lookups

Agents in the internet mode could find this project's own repository and read a task's tests and solution.
Every agent container on the shared chain image had `/opt/setup-foundry.toml`, whose remapping named the project.
OpenCode agents also had a key-hiding plugin file named after it.
Six live passes on four Build and Act tasks came from the published task files.

Removing the name changes the chain image, so its tag and every chain-based task's environment hash change.
Without a carry, that one change would rerun every saved trial on 33 tasks.

## The decision

- **The agent sees no project name.** The plugin file is `env.js`. The Solidity remapping is `chain/`, and the chain sidecar's work folder is `/chain-setup`.
- **Lint bans the name.** `ethevals` and `buidlguidl` join the forbidden words in the instruction and every file under `environment/`. A Dockerfile's `FROM ghcr.io/buidlguidl/ethevals-…` line is skipped, since the agent doesn't see the image name and the pin check needs it.
- **A claim can carry trials across an environment update.** In `tests/regrade-from.json`, `environments` maps an old environment hash to the environment hash it carries to, the same way `instructions` does ([ADR 0039](0039-fail-audit-trials-that-look-up-the-answers.md)). Use it only when the change can't change what any saved trial did or how it was checked.
  - Before planning, a saved row whose instruction and environment are each current or mapped moves onto the current hashes. A row with fewer carried hashes wins, and a row on both current hashes always wins.
  - A carried pass or fail, or a carried error with no retry left, moves over as it is: the same status, checks, history, retry count, flags, and published links, with no saved work, container, or judge. An environment-only carry takes that shortcut only when `tests/regrade-from.json` is the sole changed checks input; any other checks change falls through to the normal regrade or rerun decision.
  - Lint fails a mapping whose target isn't the current environment, and the planner ignores it.
  - The catalog lists `carried_environment_hashes` beside `carried_instruction_hashes`. The board shows a carried trial until that trial has a row on the current instruction and environment.
- **Spoiled trials go on the redo list.** The carry moves every trial over unchecked, so the six passes that read the task's own files are listed in `runner/redo.json`. They rerun once, on the new environment.
- **The results row flags repository lookups.** `repo_lookup` lists the project names that the agent's tool-call arguments used, in order of first use: `austintgriffith/ethevals`, `buidlguidl/ethevals`, `ethevals.com`, or `ethevals`. The runner reads them from Harbor's ATIF `agent/trajectory.json` when it records the row, including embedded subagent trajectories. The agent's messages, its reasoning, and tool outputs are left out. A missing or damaged trajectory gives an empty list.
  - The flag changes no score and plans no rerun. A maintainer reads the trial and decides whether it goes on the redo list.
  - Regrades and carries keep it. A withheld row has none.
  - Rows stay on schema version 8. The field is optional, and trial identity and the scoring rules do not change.

## Considered options

- **Rerun every chain-based trial.** It is the plain rule, and it pays again for about 900 trials, few of which looked anything up.
- **Keep the name and fail lookups with a judge in each task,** as audits do. Build and Act tasks have no lookup judge, and a judge doesn't stop the next agent from finding the name.
- **Zero a flagged trial automatically.** A search that names the project can find nothing useful, and that is a maintainer's call, as in ADR 0039.
- **Use `/chain` for the sidecar's work folder.** `/chain` is the public context volume the agent reads, so the setup sources and the private chain context would reach the agent.

## Known gaps

- `repo_lookup` covers only new rows. Saved rows recorded before it have no field. The saved trials on Harbor Hub were screened by hand from their published trajectories.
- OpenCode subagent tool calls are not recorded in Harbor's trajectory, so a lookup inside an OpenCode subagent goes unseen.
- The flag names only this project. A lookup through another fork or a mirror goes unseen.
- Like `instructions`, `environments` is a stopgap until task versions are settled in [issue #125](https://github.com/BuidlGuidl/ethevals/issues/125). Deleting a task's `regrade-from.json` changes its checks hash and regrades or reruns every carried trial, running the judge where the task has one.
