---
status: accepted, amended by ADR-0054 and ADR-0058
---

[ADR 0054](0054-v2-evaluation-modes.md) renames the modes. `internet` is now `agent`, and `vanilla` is now `model-only`. The skills mode stays parked.
[ADR 0058](0058-manual-skills-runs-in-ci.md) lets a CI run started by hand plan the skills mode. A push to `main` still plans `agent` and `model-only` alone.

# Two trials, and Model only runs in CI

The board needs every cell filled before the first showing: every agent on every task, and every bare model on every quiz.
CI planned only the internet mode at three trials, so bare models never got a quiz trial, and the third trials took runner time that the first two still needed.

## The decision

- **`n_attempts` is 2.** Every task, agent, and mode gets two scored trials.
- **CI plans the `agent` and `model-only` modes.** The skills mode stays out of CI.
- **Fable 5.1 and GPT-6 Astra join the Model only agents,** so the Model only table lists the same models as the agent tables.
- **A Model only trial's cost limit is $2.** It makes one API call with no tools, and the $20 agent limit made the reserve for 216 quiz trials larger than the CI budget.
- **The board shows trials up to `n_attempts`.** The catalog carries `n_attempts`, and the site drops rows with a higher trial number. Third trials already recorded stay in `results/rows.jsonl`.
- **One CI job runs all of a model's Model only trials.** A Model only trial is one API call and takes less time than a job's setup, and 216 separate jobs would push the run past GitHub's 256-job matrix.
- **The budget gate and the retry rule are unchanged.**

## Consequences

- The Model only view goes live. It shows the questions, the only tasks that declare the `model-only` mode.
- Raising `n_attempts` again brings the hidden third trials back onto the board and plans the missing ones.
