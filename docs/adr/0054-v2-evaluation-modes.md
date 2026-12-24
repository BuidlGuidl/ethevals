---
status: accepted, amended by ADR-0056, ADR-0057 and ADR-0058
---

# Two modes: Agent and Model only

The board ran tasks in the `internet` and `vanilla` modes, and parked `skills`.
The names described web access, but the real difference is how ETH Evals runs the task: an agent in a container, or a bare model in one call.
Text questions ran in both modes. On the 12 spec lookups, open models went from 85 to 124 passes out of 168 once they could search, and frontier agents passed all of them.
On the other 14 text questions, 165 of 196 model and task results were the same in both modes.
So a question in the agent tables mostly measured web search, or repeated the Model only score.
Issues #203 and #221 settled the modes.
Issue #233 then put the questions in both modes, as the Knowledge pillar, with the Model only score as the headline.

## The decision

- **Two live modes.** `agent` replaces `internet`. A coding agent, at its effort, works in a container with a shell, files, the open web, and the task's sidecars. `model-only` replaces `vanilla`. A bare model at its effort answers in one plain API call, with no harness, no tools, and no container.
- **Skills stays parked,** as [ADR 0020](0020-two-trials-and-model-only-runs-in-ci.md) left it. If it returns, it adds additional Ethereum skills to `agent`. [ADR 0058](0058-manual-skills-runs-in-ci.md) lets a CI run started by hand plan it, and the public board still hides it.
- **No offline container mode.** Provider-side web search and fetch skip a container's network block, and practical dapp and chain tasks need the network. `agent` always has the open web.
- **Build, Act, and Security tasks run in `agent`.** They need a container, files, a shell, a compiler, or a chain.
- **Knowledge tasks run in both modes.** Each one declares `modes = ["model-only", "agent"]`, and only Knowledge tasks may declare `model-only`. [ADR 0057](0057-agent-first-knowledge-and-harness-uplift.md) amends the board after issues #250 and #251: the board shows the Agent score as the Knowledge score, like the other three pillars, with its harness uplift over the Model only baseline. The Knowledge drawer compares both scores on each question, so a reader sees how much search and tools recover.
- **One rename everywhere.** `job.yaml`, the runner, CI, `task.toml`, `runner/redo.json`, `results/rows.jsonl`, and the board use `agent` and `model-only`. The one-call agent is `ethevals.model_only:ModelOnlyAgent` and keeps version `0.1.0`.
- **The rename costs no rerun.** Mode is part of a trial's identity but not of its hashes. Saved rows take the new names in the same change as the runner, so every saved trial still matches its plan item. The runner reads `internet` and `vanilla` in old CI artifacts as the new names.
- **Old board links still work.** `?mode=` and `?evals=` links, such as `?mode=internet` or `?mode=vanilla`, open the one board on `/`, and `/evals/` shows the whole catalog. Older `?d=` drawer links still open their task or trial.
- **Rows keep their history.** Rows from a mode a task no longer declares stay in `results/rows.jsonl`. The board leaves them out, the same way it leaves out rows for retired tasks.
- **Two tiers of cheating rules in `agent`.** A task where looking up a published answer would ruin the signal, such as an audit or an incident scenario, says "Do not cheat by using online solutions or hints specific to this task." Practical Build and Act tasks leave it out. The lookup judge from [ADR 0039](0039-fail-audit-trials-that-look-up-the-answers.md) runs only on tasks whose answers sit on the public web.

## Considered options

- **Run each question in one mode.** Authors would argue the mode of every question, and the board would lose the comparison between a bare model and an agent on the same question. Issue #233 chose both modes for every Knowledge task instead.
- **Block the network in the container.** Provider-side search goes around the block, and the practical tasks stop working.
- **Add a scratchpad mode for reasoning with a shell.** A task that needs a shell or a compiler is already Agent work, in the pillar that matches it.
- **Rename only the labels.** The runner, rows, and URLs would keep two names for one thing.

## Changes to earlier decisions

- [ADR 0010](0010-run-tasks-on-harbor.md) now runs tasks in `agent` and `model-only`.
- [ADR 0020](0020-two-trials-and-model-only-runs-in-ci.md) now plans `agent` and `model-only` in CI.
- [ADR 0049](0049-post-trial-refusal-classification-and-scoring.md) applies to both modes under the new names.
- [ADR 0052](0052-enable-opencode-exa-websearch-and-provider-routing.md) applies under the renamed `model-only-*` job keys and `test_opencode_and_model_only_send_the_same_openrouter_routing_for_a_model`.

## Known gaps

- **Only 800 of the 1,578 saved agent rows on the 25 Knowledge tasks count.** Those 800 match the current models, trial numbers, and hashes, so the data loader admits them with no paid rerun, and the board's Knowledge drawer compares them with the Model only trials. The others come from models no longer on the board, extra trials, or older hashes.
- **Old CI artifacts and pre-migration row files carry the old mode names.** The runner normalizes `internet` and `vanilla` to `agent` and `model-only` when reading or folding saved rows and when matching saved CI artifacts.
