---
status: accepted
---

# Agent-first Knowledge and harness uplift

[ADR 0054](0054-v2-evaluation-modes.md) runs every Knowledge question in the Agent and Model only modes, and [ADR 0055](0055-v2-task-taxonomy-and-flat-layout.md) counted Knowledge in Overall with its Model only score.
So one board row mixed two setups: Build, Act, and Security scored the model in its harness, and Knowledge scored the model alone.
Issue #250 had kept Model only as the Knowledge headline. The board prototype for issue #251 tested both framings on real results, and Option A, Agent-first Knowledge, was signed off.

## The decision

- **All four pillars score each model in its harness.** The board's Knowledge, Build, Act, and Security scores all come from the Agent mode, so every number in a row describes the same model, harness, and effort.
- **Overall keeps [ADR 0035](0035-weight-overall-by-pillar-task-count.md) weights.** Each pillar counts by its number of tasks, up to 25. Knowledge now counts with its Agent score.
- **Knowledge comes first.** Pillars read Knowledge, Build, Act, Security on the leaderboard, the task matrix, Compare, the Tasks page, and How it works.
- **The Model only score stays as the baseline.** Every Knowledge task still runs in both modes, at no paid rerun. The board matches each row to its model's Model only score by model and effort, and shows the difference as harness uplift: a `+pp` line under the Knowledge score, and the Knowledge drawer that sets the harness score beside the Model only score for the pillar, each question, and each trial.
- **Mode stays internal.** The board drops its mode switch. Its toolbar shows Agent beside a coming-soon Agent + Skills tab, and no Model only tab.

## Measured effect

Overall on the saved results, across all 16 models, with 58 tasks and Security on. The Agent column is what `site/scripts/scoring-table.ts` prints. The Model only column swaps in each row's Model only Knowledge score.

| Model | Model only Knowledge in Overall | Agent Knowledge in Overall |
| --- | ---: | ---: |
| OpenCode / Gemini 4 Neon | 90.6 | 90.6 |
| Claude Code / Fable 5.2 | 89.6 | 90.5 |
| OpenCode / Gemini Helium | 87.2 | 87.2 |
| Claude Code / Opus 5.5 | 83.7 | 83.7 |
| OpenCode / Gemini 4 Argon | 78.6 | 79.4 |
| Codex / GPT-6 Astra | 77.2 | 79.0 |
| Codex / GPT-6.1 Sol | 75.1 | 77.7 |
| Codex / GPT-6.2 Sol | 71.6 | 74.2 |
| Codex / GPT-6.3 Astra | 68.8 | 70.5 |
| Codex / GPT-6.2 Astra | 68.1 | 69.9 |
| OpenCode / Muse Glimmer 1.5 | 42.0 | 64.4 |
| OpenCode / DeepSeek V4.1 Flash 1017 | 42.0 | 54.9 |
| OpenCode / DeepSeek V4.1 Flash 1214 | 47.5 | 53.6 |
| OpenCode / Ergo 1.0 | 40.6 | 51.8 |
| OpenCode / Kimi K3.1 Pro | 44.3 | 51.2 |
| OpenCode / GLM 5.3 | 31.8 | 43.0 |

The top ten keep their order and move up by 0 to 2.6 points. Open models gain the most, because the harness adds the web search they need for spec lookups: Muse Glimmer 1.5 goes from 34% to 86% on Knowledge and from 42.0 to 64.4 Overall.

## Considered options

- **Keep Model only Knowledge in Overall (issue #250).** Overall would track what a model knows alone, but each row would mix two setups, and the Knowledge column would disagree with the drawer that leads with the harness.
- **Show Knowledge on its own, outside Overall.** Readers would need a second table or a mode switch to see the whole model, which ADR 0055 moved away from.
- **Show both Knowledge scores as two columns.** The leaderboard would grow a fifth score column for one pillar, and the uplift line says the same thing in less space.

## Changes to earlier decisions

- [ADR 0035](0035-weight-overall-by-pillar-task-count.md) still weights each pillar by task count, up to 25. Knowledge counts with its Agent score.
- [ADR 0054](0054-v2-evaluation-modes.md) keeps both modes on every Knowledge task. The board leads with the Agent score and keeps the Model only score as the baseline, and older `?mode=internet` and `?mode=vanilla` links both open the one board on `/`.
- [ADR 0055](0055-v2-task-taxonomy-and-flat-layout.md) keeps four pillars in Overall, now in the order Knowledge, Build, Act, Security, all from the Agent mode.

## Known gaps

- **A row needs a Model only trial at the same effort for its uplift.** The baseline matches by model and effort. A row whose model has no Model only trials at that effort shows no uplift.
- **Only Agent trials that match the current plan count.** [ADR 0054](0054-v2-evaluation-modes.md) admits 800 of the 1,578 saved Agent rows on Knowledge tasks. The rest belong to models no longer on the board, extra trials, or older hashes.
