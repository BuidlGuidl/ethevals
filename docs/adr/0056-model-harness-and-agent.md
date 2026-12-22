---
status: accepted
---

# Model, harness, and agent

[ADR 0001](superseded/0001-evaluate-agents-not-models.md) split the board into an agent table and a knowledge table, and called the program around a model an agent.
The board's rows and Compare now lead with the model, and the program around it changed names three times: agent in rows and job settings, program in the site, and configuration for the row itself.
Harbor also calls that program an agent, so `agent` meant a harness in a row, a harness driving a model in prose, and a mode.
Issue #249 settled the framing and the words, and issue #250 kept `model-only` as the name of the mode with no harness.

## The decision

- **ETH Evals measures how well models handle real Ethereum work.** Hands-on work in Build, Act, and Security needs tools, a shell, and a loop, so each model runs in the coding harness a builder is most likely to use it with, such as Claude Code for Claude models, Codex for GPT models, and OpenCode where Harbor has no native harness yet. Knowledge asks what the model knows, and also runs with no harness, no tools, and no web.
- **Three words.** The model is the language model itself, such as Opus 5.5. The harness is the program that wraps it with tools, a system prompt, and a loop, such as Claude Code. An agent is a harness driving a model; it works through a trial and acts as a judge. Configuration is retired.
- **Every board row discloses its harness.** A row is a model, a harness, and an effort. If a model later runs in a second harness, both rows stay on the board. The Model only score is keyed by task, model, and effort, so a second harness never repeats it.
- **Harnesses run as builders use them.** Each harness keeps its own loop, subagents, and web tools. ETH Evals fixes only headless integration bugs that strip what a real user gets, such as `OPENCODE_ENABLE_EXA` in [ADR 0052](0052-enable-opencode-exa-websearch-and-provider-routing.md).
- **Rows say `harness` and `harness_version`.** `results/rows.jsonl`, plan items, `board.json`, `runner/redo.json`, and the site use `harness` for the harness name and `harness_version` for the version that ran. A Model only row has `harness: null`, and its `harness_version` is the one-call agent's version. A trial whose version differs from the plan errors with kind `harness_version`; no saved row carries the old kind `agent_version`.
- **Job settings name the harness.** Each entry under `agents` in `job.yaml` is an agent, so the section keeps its name and `--agents` keeps selecting its keys. An entry names its harness in `harness`. A Model only entry names no harness, only `import_path: ethevals.model_only:ModelOnlyAgent`. An entry in the Agent or Skills mode must name its harness.
- **Harbor's word stays at Harbor's edge.** The runner builds Harbor's `AgentConfig` from an entry's `harness` in one function, `harbor_agent`, and reads Harbor's `agent_info` for the version check. Harbor's `agent/` folders and trajectory fields keep their names.
- **The modes keep their keys.** `agent` and `model-only` stay, as [ADR 0054](0054-v2-evaluation-modes.md) set them, and `ModelOnlyAgent` keeps version `0.1.0`. Mode is a runner and task setting, not a public word: the board redesign in issue #251 drops the mode labels from the board, and in prose the mode with no harness is Model only, the model alone with no harness, no tools, and no web.
- **The rename costs no rerun.** The harness is part of a trial's identity, but its value does not change, and it is in no hash. Saved rows take the new keys in the same change as the runner. The runner reads `agent` and `agent_version` in older rows, redo entries, plans, CI artifacts, and the pending `ci/results` branch under the new names.

## Considered options

- **Rename the `agents` section of `job.yaml` to `harnesses`.** Each entry pairs a harness with a model, which is an agent. A Model only entry has no harness at all.
- **Keep `agent` in rows and translate only in the site.** The rows, the runner, and the published dataset would keep a second meaning for agent.
- **Bump the row schema version.** Every reader would drop older rows, and the board would need a rerun of every trial.
- **Rename the modes to `harness` and `direct-api`.** Issue #250 kept `model-only`, because harnesses also call models through provider APIs.

## Changes to earlier decisions

- [ADR 0001](superseded/0001-evaluate-agents-not-models.md) is superseded.
- [ADR 0010](0010-run-tasks-on-harbor.md) runs agents on models in Harbor; this ADR names the harness inside each agent.
- [ADR 0054](0054-v2-evaluation-modes.md) keeps its modes. The runner that reads `internet` and `vanilla` as the new mode names now also reads `agent` and `agent_version` as `harness` and `harness_version`.

## Known gaps

- **Don't re-run failed CI jobs of a CI run planned before this change.** Re-run failed CI jobs checks out the commit the CI run planned on. That older runner reads `agent`, so it would miss the trials recorded under `harness` on `main` and `ci/results` and execute them again ([ADR 0043](0043-skip-recorded-trials-when-a-ci-job-re-runs.md)). Start a new CI run instead; the new plan skips every recorded trial.
- **A job folder name hashes its plan item.** A trial CI job that resumes a job folder written before this change starts a fresh folder.
- **The judge settings keep `program`.** The judge's harness is part of the checks hash, so renaming that key would regrade every judged trial.
