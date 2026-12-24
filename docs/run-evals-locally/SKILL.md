---
name: run-evals-locally
description: Run ETH Evals tasks on this machine with the user's own model or agent. Use when the user wants to run one Ethereum task with Harbor, run the full suite with the `ethevals` runner, test a local or custom `/v1` model, or compare their scores with the ETH Evals board.
---

# Run ETH Evals locally

An **agent** is a harness (Claude Code, Codex, OpenCode) plus a model. A **trial** is one agent doing one task once in Docker. The task's **verifier** then scores it from 0 to 1.

## 1. Choose the path

- **Harbor**, for one task or a few. It needs no clone.
- **The `ethevals` runner**, for the full suite, Model only, a local or custom `/v1` model, or a local board.

If the user named no task, start with `agent-registries` on Harbor. It needs no RPC URL and no judge.

**Done when** you know the path, the tasks, the harness and model, and whether the user pays by subscription or API key.

## 2. Check the setup

1. `docker compose version` and `docker info --format '{{.MemTotal}}'` both succeed. Tasks with a chain container need at least 7 GiB.
2. `uv --version` succeeds.
3. The agent has its credential:

   | Harness | Subscription | API key |
   | --- | --- | --- |
   | Claude Code | `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, plus `CLAUDE_FORCE_OAUTH=YES` | `ANTHROPIC_API_KEY`, with both subscription variables unset |
   | Codex | `codex login`, which must write `~/.codex/auth.json`, plus `CODEX_FORCE_AUTH_JSON=YES` | `OPENAI_API_KEY`, with `CODEX_FORCE_AUTH_JSON` unset |
   | OpenCode | – | `OPENROUTER_API_KEY` |

4. Each task has what it needs. Read its two files at `https://huggingface.co/datasets/buidlguidl/ethevals/raw/main/tasks/<slug>/`:
   - **Fork task:** `environment/docker-compose.yaml` names `MAINNET_RPC_URL`. Set it to a mainnet archive RPC. Some tasks have no such file, and those need no RPC.
   - **Judged task:** `[verifier.env]` in `task.toml` names `CLAUDE_CODE_OAUTH_TOKEN`. The judge is Claude Code, whatever agent you test, so set that token or `ANTHROPIC_API_KEY`. The runner's judge takes only the token.

Test a variable with `[ -n "$NAME" ]`, which keeps its value out of your output. For a missing one, ask the user to save it in an env file, then load that file in the same shell command as each run: `set -a; . ./.env; set +a`.

**Done when** Docker answers and every credential for the agent and the chosen tasks is set.

## 3. Run

Tell the user which agent, tasks, and number of trials you will run and who pays, and get their yes before the first paid call. A full suite can use up a subscription's limit.

### With Harbor

Prove the setup first. `oracle` runs the task's own solution, with no model and no key:

```sh
uv tool install --python 3.13 harbor==0.28.0

harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent oracle \
  --n-concurrent 1 --yes
```

Then run the agent. Repeat `--include-task-name` for more tasks:

```sh
harbor run --repo https://huggingface.co/datasets/buidlguidl/ethevals \
  --include-task-name agent-registries \
  --agent claude-code \
  --model anthropic/claude-opus-5-5 \
  --n-concurrent 1 --yes
```

For the others, use `--agent codex --model openai/gpt-6.3-astra` or `--agent opencode --model openrouter/meta/muse-glimmer-1.5`. `--yes` answers the prompt Harbor shows when a task reads variables from your shell.

**Done when** `stats` in `jobs/<timestamp>/result.json` counts every trial in `n_completed_trials` and `n_errored_trials` is 0. For an error, read `exception_info` in the trial's own `result.json`, fix the cause, and run that task again.

### With the runner

```sh
git clone https://github.com/BuidlGuidl/ethevals.git
cd ethevals
uv sync --frozen
```

Pick an agent key from `agents:` in `runner/ethevals/job.yaml`. The key sets the harness, the model, and the credentials it reads. Pass `--modes` in every command, because without it the runner also plans `skills`, an experiment that the public board leaves out:

- `--modes agent` runs the model in its harness, with tools and internet. Use a `claude-code-*`, `codex-*`, or `opencode-*` key. OpenCode also needs `EXA_API_KEY` for web search.
- `--modes model-only` sends Knowledge questions straight to the model's API. Use a `model-only-*` key and its provider's API key.
- **A local or custom `/v1` model** needs its own config file. Write `local-model.yaml` from section 2 of the [full guide](https://github.com/BuidlGuidl/ethevals/blob/main/docs/run-evals-locally.md), then pass `--config local-model.yaml` in place of `--agents`.

Plan one task. A plan is free and starts no trials:

```sh
uv run ethevals plan \
  --agents claude-code-opus-5.5 \
  --tasks tasks/accounts-1271-permit2-cross-account-replay \
  --modes agent \
  --n-attempts 1 \
  --rows results/<run-name>/rows.jsonl \
  --output results/<run-name>
```

Read three fields in the JSON it prints:

- `missing`: the trials it will run.
- `deferred`: the trials it will skip, with the variable each one lacks. It does not check the judge's token, so check that yourself.
- `worst_case_usd`: the least `--budget` that starts. It is 0 for subscriptions. The budget only decides whether trials start. OpenCode and Model only can spend past it.

Then run the same selection:

```sh
uv run ethevals run \
  --agents claude-code-opus-5.5 \
  --tasks tasks/accounts-1271-permit2-cross-account-replay \
  --modes agent \
  --n-attempts 1 \
  --budget <BUDGET> \
  --rows results/<run-name>/rows.jsonl \
  --output results/<run-name>
```

Once that trial has a score, drop `--tasks` and `--n-attempts` for the full suite, which runs two trials per task. For part of the suite, add `--pillars` with any of `knowledge`, `build`, `act`, and `security`. Plan again, and get a new yes for the new count. Keep `--rows` and `--output` the same: the runner skips trials it has saved, so a stopped run picks up where it left off.

With a subscription, unset `ANTHROPIC_API_KEY`. If it is set, the runner makes a paid call to classify trials that fail.

**Done when** every row in `results/<run-name>/rows.jsonl` has `status` `passed` or `failed`, none has `error`, and planning again prints `"missing": []`. Name any trials left in `deferred` in your report.

## 4. Report

Give the user, for each task, its score, each check that failed with its reason, and the path to the trajectory. Read them from these files:

- **Harbor:** `jobs/<timestamp>/<trial>/`, in `verifier/reward.json`, `verifier/reward-details.json`, and `agent/trajectory.json`.
- **Runner:** `checks` in each row, and the trial folders in `results/<run-name>/jobs`.

A failed trial is a result. An errored trial has no score, so report it separately.

**Done when** every trial you started appears in the report as a score or an error.

## 5. Compare with the board, if asked

Read `https://ethevals.com/compare/index.md`, which has every published agent's score on every task. Compare the same tasks in Agent mode, and say how many trials the user's score covers, since a single trial can pass or fail by chance.

After a runner run, you can show the scores on a local board instead. It needs Node.js 22 or later and pnpm. Start the local board and give the user the URL it prints:

```sh
(cd site && pnpm install --frozen-lockfile && ETHEVALS_ROWS=../results/<run-name>/rows.jsonl pnpm dev)
```

**Done when** the user has both scores for each task they ran, or the local board shows their agent.

## Going further

The [full guide](https://github.com/BuidlGuidl/ethevals/blob/main/docs/run-evals-locally.md) covers `/v1` endpoints, other Harbor harnesses, a custom harness or judge, adding a new model to the local board, and submitting results. In a clone, it is `docs/run-evals-locally.md`.
