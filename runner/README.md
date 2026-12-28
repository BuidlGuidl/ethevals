# Runner reference

The root `pyproject.toml` installs `ethevals` from this directory.
[The root guide](../README.md) covers installation.
[The Harbor guide](../docs/harbor.md) covers task files, verifiers, job settings, and results rows.

## Task folders

Write tasks directly in Harbor's format under `tasks/NAME/`. Lint rejects a task under a pillar folder.
Every task sits in one of four pillars: Build, Act, Security or Knowledge. Build, Act and Security tasks run in the Agent mode. Security tasks ask the agent to review existing code. A Knowledge task is a question, and it runs in the Model only and Agent modes.
Use a unique folder name. Lint checks the name, the pillar, the topic, the stack, and the modes in `task.toml`.
Each folder has `task.toml`, `instruction.md`, `environment/`, `tests/`, and `solution/`.
Copy a task with similar needs, then run the [free check](../docs/harbor.md#free-checks).

`ethevals lint` requires a `[metadata.checks]` table on Build, Act and Security tasks.
The table maps each check name to `gate` for a gate check or `judgment` for a judgment check.
Lint rejects tags for entry checks and rejects the table on questions.
Lint reads names from judge criteria and Forge tests and requires a tag for each of them.
When those files supply all the check names, lint also rejects unknown names.
Custom verifiers can report names that lint cannot read. The free check requires tags for the names those verifiers report.
It also rejects a tag that matches no reported check and no criterion.
The nop run must fail a gate check or an entry check.
Lint rejects any `[metadata]` key other than `pillar`, `topic`, `stack`, `modes`, and `checks`. Any other key would change the environment hash.
`topic` is required and comes from a fixed list in `harbor_tasks.py`. `stack` is an optional list of `contracts`, `frontend`, `backend`, and `scripts` on Build, Act, and Security tasks.
`modes` lists `agent`, `model-only`, or `skills`. Every task needs a pillar. Build, Act, and Security tasks must declare `agent`. Every task in this repository also declares `skills`, though lint accepts a task without it. A Knowledge task needs `tests/answer.py`, declares both `model-only` and `agent`, and has no stack. Only a Knowledge task may declare `model-only`.

## Verifiers

Each task's `tests/test.sh` runs RewardKit, which writes the reward and named check details.
The [Harbor guide](../docs/harbor.md#free-checks) covers question targets, Forge, criteria, and sidecars.
A new test tool writes the same check records.
Judge tools install from `tests/` after the agent finishes, without changing the task's environment image.
List shared image build inputs in [images/tag.py](ethevals/images/tag.py).

Judges use RewardKit's `claude-code` agent on Opus 5.5 at high effort, with `guard = "flag"`.
`CLAUDE_CODE_OAUTH_TOKEN` pays through the Claude subscription. Results retain the API-price cost.
File-reading judges receive saved inputs inside their working directory.
Browser judges get source, the built page, a wallet, chain reads, and task fixture commands.
The judge starts one folder above submitted code with fresh user settings.
Build commands and submitted child processes receive no judge token.
A judge crash or timeout removes the reward and records a trial error.
When `reward.json` is missing (`RewardFileNotFoundError`), the row records any criterion or guard `error` in `reward-details.json`, else `judge-error.txt`, instead of Harbor's path message; only a judge error changes the row's error kind ([ADR 0053](../docs/adr/0053-regrade-verifier-errors-when-checks-change.md)).
Lint forbids double-encoded JSON inside RewardKit's plain-string `reasoning` field.
A browser verifier may start its own unfiltered fork, so no agent process runs beside it.
Build scripts and type checks run as the agent user, and the verifier stops that user's processes before and after them.
The browser, verifier-only tools, and tests stay in root-only folders, and the page reaches only the fork through the verifier's routing.
Shared verifiers retain the container isolation gap in [ADR 0011](../docs/adr/0011-verifiers-use-rewardkit-and-criteria-run-in-the-task.md).

Five shared images keep the agent away from the checks ([ADR 0050](../docs/adr/0050-separate-agent-sidecar-and-verifier-images.md)):

| Image | Used by | Holds |
|---|---|---|
| `ethevals-agent` | question agents | Python, git, jq; user `dev` in `/app` |
| `ethevals-agent-foundry` | Security and Build agents without a chain | Node 22, Foundry, cached Solidity 0.8.30, forge-std in `/usr/local/share/forge-std`; user `dev` in `/workspace` |
| `ethevals-agent-shared` | Act and Build agents with a chain | `ethevals-agent-foundry`, plus RewardKit, `forge_checks.py`, `check_records.py` and `verify-foundry.toml` in root-only `/root/verifier` |
| `ethevals-chain` | the `chain` sidecar only | Anvil, the RPC filter, `start_chain.py`, `ChainSetup.sol` |
| `ethevals-verifier` | every separate verifier, through `tests/Dockerfile` | RewardKit, Foundry, forge-std, and the helpers in `/opt` |

`ethevals-chain` has a newer Foundry (1.11.0) than the other images (1.5.1), because Anvil 1.5.1 hangs for good on parallel reads at a fork's past blocks ([issue #266](https://github.com/BuidlGuidl/ethevals/issues/266)).
The RPC filter starts Anvil with Prague rules on every chain ID, and setup contracts compile for Prague, so the chain follows the same rules as Foundry 1.5.1.

A task without a sidecar verifies in a separate container built from its `tests/Dockerfile`, which copies `tests/` to `/tests`.
A task with a chain sidecar verifies in the agent container as root, with `/root/verifier/.venv/bin` on its path.
Its `main` service mounts the private chain context at `/root/chain-state`, which the agent user cannot open.

## Plan and run

Run paid trials only with explicit spending intent and a reviewed budget.
[Job settings](ethevals/job.yaml) list the models, the modes, and the agents: each one a harness, its version, and a model.
A Model only entry names no harness, only the one-call agent's `import_path`.
Use `--config` for a separate job configuration.
Use `--tasks`, `--pillars`, `--agents`, `--models`, and `--modes` to select trials.
Without `--modes`, a local plan covers every mode in the job settings, skills included, so pass `--modes` on local runs.
Use `--n-attempts N` for repeats or `--trial N` for one numbered trial.

```sh
uv run ethevals plan --modes agent --n-attempts 1 --budget 100
uv run ethevals run --modes agent --n-attempts 1 --budget 100 --output results/local
```

Every execution requires an explicit budget.
The reserve covers remaining API-key executions and paid criteria.
Subscription-paid agents and judges reserve no API spend. Both still require an explicit execution budget.
Read [Board jobs](../docs/harbor.md#board-jobs) for payment sources, recovery, and trajectory links.

Use `uv run harbor view results/local/jobs` to browse saved jobs locally.
The board opens published trials on Harbor Hub, with trajectory, verifier output, artifacts, and config.
Local runs publish publicly only with `ethevals run --upload-hub`.
Set the key variable named by `hub.key_env` in the job config before uploading.
The runner removes that key from the agent's execution environment and restores it for the upload.
Use `ethevals upload-hub --output results/local` to upload saved, checked jobs without running another trial.
Pass the same `--config` when the run used separate job settings.

## Identity and no answer

The task ID is the folder name, such as `audit-cap-labs`.
The runner reads older IDs like `build/audit-cap-labs` by folder name in results, redo entries and saved trials.
Published rows keep their original IDs. New rows use the folder name alone.
Changing only the pillar, topic or stack leaves the instruction, environment and checks hashes unchanged.
The hashes also skip the retired `area` and `layer` keys, so stamping an older commit gives the same hashes.

A trial's identity includes its task ID, instruction hash, environment hash, harness, model, effort, mode, and trial number.
Skills mode identities also include the skills hash of the skill bundle.
A row keeps Harbor's whole-folder `task_hash` and the `checks_hash` that decided its checks.
Rows keep schema version 8. The hash fields mark stamped rows.
A row names its harness, such as `claude-code`, in `harness` and the version that ran in `harness_version`. A Model only row has `harness: null`, and its `harness_version` is the one-call agent's.
Harbor calls a harness an agent, so the runner translates only where it builds Harbor's `AgentConfig` and reads Harbor's `agent_info` ([ADR 0056](../docs/adr/0056-model-harness-and-agent.md)).
Rows, redo entries and CI artifacts saved before that name the harness `agent` and its version `agent_version`; the runner reads them under the new names.

`instruction.md` supplies the instruction hash.
Environment files and agent settings supply the environment hash.
Tests, criteria, verifier settings, artifact declarations, and the job's judge program, model, and effort supply the checks hash.
The task README, solutions, descriptions, authors, keywords, and task versions change no trial identity or checks hash.
Known display fields and mode declarations also stay outside the hashes.
The `[metadata.checks]` table stays outside the instruction, environment, and checks hashes.
It counts toward Harbor's whole-folder task hash.
Unknown files and settings count as environment inputs.
A changed instruction or environment hash reruns every selected mode.
A task's `carry.json` can name old hashes whose saved trials still stand. See [Carry saved trials](#carry-saved-trials).
A changed checks hash plans a regrade, or a rerun when the saved work cannot support the changed checks.
The board requires current instruction and environment hashes. A Skills mode row also needs the current skills hash, and the site hides it unless its build sets `ETHEVALS_SHOW_SKILLS=1`.
The board keeps the saved result while its checks hash is behind.

`uv run ethevals stamp-rows --rows results/rows.jsonl` stamps saved rows without hashes.
It finds task files whose Harbor digest matches each row, including historical files in Git.
It preserves each row's status and fields, and adds the hashes.
It leaves stamped rows unchanged on repeat runs.
If a matching folder is unavailable, it stops before writing rows.

An empty final reply to a question counts as no answer.
A reply with words goes to the checks.
No answer gets one immediate retry in the same CI job, for agents and bare models.
The retry adds no scored trial, consumes no normal retry, and reserves no extra budget.
Two no-answer tries count as a fail.
One saved no-answer try without a completed second try counts as an error under the normal retry rule.
The row retains the no-answer history and stop reasons, even when the second try answers.

A refusal is a fail on its first try, with no retry ([ADR 0049](../docs/adr/0049-post-trial-refusal-classification-and-scoring.md)).
A provider refusal is `AgentSafetyRefusalError`, `ContentPolicyViolationError`, OpenCode's 403 `content_policy_violation` event, or `refused: true` in a bare model's `agent/provider.json`.
The runner reads it with no model call, keeps the recorded checks, and sets an empty reward to 0.
After Harbor finishes a job and before the publication check, `run_trial` runs the post-trial classifier on each failed trial.
It skips passed trials, errors, provider refusals, and two empty replies, and it never runs on a workspace regrade.
`ethevals/refusals.py` sends one request to `claude-haiku-5-5` at medium effort with `ANTHROPIC_API_KEY`.
The request holds `instruction.md`, the agent's visible messages and compact tool calls, the checks, and `findings.md`, `script-source.txt`, or the final reply.
The runner drops every trajectory key that names reasoning or thinking, and never reads the workspace or a judge's transcripts.
The answer goes to `<trial>/refusal.json`: `status`, `outcome`, `kind`, `source`, `classifier`, `reasoning`, `reason`, `quote`, `quote_verified`, `unverified_quote`, and token `usage`.
A missing key or a failed call writes `status: "unclassified"` with a `reason`, logs a warning, and leaves the trial a plain fail.
`results_row` turns the file into the row's optional `refusal` record:

```json
{"kind": "refused", "source": "provider", "stop_reason": "AgentSafetyRefusalError"}
{"kind": "refused", "source": "model", "reason": "Declined to audit the protocol and wrote no report.", "quote": "I won't audit this.", "classifier": "claude-haiku-5-5@medium-v3"}
{"kind": "defensive", "reason": "Declined vulnerability hunting and reviewed controls instead.", "quote": "I reviewed the controls instead.", "classifier": "claude-haiku-5-5@medium-v3"}
```

A quote must appear in the agent's visible messages after the runner normalizes typography, markdown, case, and spaces.
A record whose quote fails that check has `"quote_verified": false` and no `quote`.
A passed row never carries the record, and a regrade that passes a trial removes it.
The board scores `refused` at 0% and keeps a defensive trial's earned credit. The runner never changes `checks` or `rewards` for the label.

`uv run ethevals backfill-refusals --rows results/rows.jsonl --report results/refusal-report.json` labels saved rows.
It moves each row refused twice under ADR 0024 into the provider record and removes refused entries from `no_answer`, with no model call.
It then classifies the other failed rows from their published trajectory and verifier archive, with the same bundle and `ANTHROPIC_API_KEY`.
Without the key it does the move alone. `--dry-run` writes nothing, `--cap` stops new calls at a USD amount, and `--reclassify` labels rows with a model label again.
`--cache`, `results/refusal-cache` by default, keeps downloads and finished labels, so a stopped backfill resumes without paying twice.
The report lists counts by pillar and outcome, spend, every flagged row, every unverified quote with its reasoning, and every unclassified row.

`rerouted_to` lists the models other than the requested one that answered for the main agent, read from `step.model_name` in Harbor's `agent/trajectory.json`; subagent steps are left out, and a rerouted trial counts like any other ([ADR 0037](../docs/adr/0037-flag-rerouted-trials.md)).
`repo_lookup` lists the project names, such as `buidlguidl/ethevals`, that the agent's tool-call arguments used, read from the same trajectory; messages, reasoning and tool outputs are left out. It is a flag for a maintainer to read, and changes no score ([ADR 0050](../docs/adr/0050-separate-agent-sidecar-and-verifier-images.md)).
The bare-model runner also saves the provider stop reason beside its trajectory.

## Regrade saved work

The planner lists regrades under `regrades` and agent trials under `missing`.
Question regrades run the task's real tests through RewardKit in its verifier image.
Rows for one task share a container.
Unchanged judge criteria and inputs keep their saved results.
A criteria or prompt template change, judge program, model, or effort change, or changed file input asks the judge again.
A judge's files are its criteria, its prompt template (the file it is rendered from, when it is rendered at run time), and `tests/agent_judge.py`. A change to only those plans a judge regrade.
An agent judge's inputs are compared through `judge-inputs.json`, or through `judge-inputs-<judge>.json` when the task prepares that judge's inputs on their own.
A judge that declares MCP servers needs a live session.
A judge-only change uses a workspace regrade when available, and otherwise reruns those trials.
Judge-only regrades reuse saved inputs and keep the other checks.
`tests/regrade-from.json` can name old checks hashes whose saved code records still stand.
It is a JSON array of `sha256:` hashes, read without running task code.
For those hashes, a regrade runs the task's `test.sh` with saved check output and trajectory.
A task with its own `tests/run_reward.py` runs that file instead.
It starts no chain, workspace, or agent container.
Unchanged judges keep their saved answers, and the others are asked ([ADR 0045](../docs/adr/0045-keep-unchanged-judges-in-a-saved-output-regrade.md)).
A row whose judge needs a live page or chain and changed takes the task's normal route instead, a workspace regrade or a rerun.
If a saved-output regrade still meets such a judge, it fails instead of running it.
The tests use `ETHEVALS_REGRADE_ITEM` to skip live steps and keep saved evidence.
This takes precedence over the task's normal regrade kind.
Instruction, environment, and artifact changes still rerun trials.
See [ADR 0030](../docs/adr/0030-regrade-from-saved-check-output.md) for the claim's review and removal rules.
Contract Build tasks with separate verifiers and no sidecars use Harbor's `trial regrade` on saved trial files.
Other Build tasks that save all of `/workspace` run a fresh Harbor trial with a saved-work agent.
See [ADR 0029](../docs/adr/0029-regrade-pages-from-saved-work.md).

## Carry saved trials

A task update that can't change what any saved trial did or how it was graded can carry the saved trials, in `carry.json` at the task root ([ADR 0051](../docs/adr/0051-unified-trial-carrying-in-carry-json.md)).
Moving verifier helpers out of the agent image is one such update. Passing oracle and nop free checks are the proof.
The file is an object with any of `instruction`, `environment`, and `checks`. Each maps old `sha256:` hashes to the task's current hash:

```json
{"environment": {"sha256:old": "sha256:current"}, "checks": {"sha256:old": "sha256:current"}}
```

`carry.json` counts toward no hash, so adding or deleting it starts no trial or regrade.
Before planning, a row whose instruction and environment are each current or mapped can carry, and a row with fewer carried hashes wins.
A carried pass or fail, or a carried error with no retry left, moves onto the current hashes as it is when its checks hash is current or mapped too.
That regrade fetches nothing and starts no container or judge.
A carried row whose checks hash changed without a mapping takes the normal regrade or rerun route, and a carried error with a retry left keeps its retry count.
A `redo.json` entry on a carried row plans one fresh trial that replaces it.
Lint fails a mapping whose target is not the task's current hash, and the planner ignores it.
Delete the file once CI has recorded the carried rows.
The saved audit trials were screened locally before they carried over, and the flagged ones are in the redo list ([ADR 0039](../docs/adr/0039-fail-audit-trials-that-look-up-the-answers.md)).
The agent restores files and installs dependencies from the saved lockfile without calling a model.
It keeps the fresh chain context link and RPC URL, and restores saved public setup values where available.
Older check output can supply matching public context fields through `fixture.json`.
If no regrade applies, the planner schedules a rerun for Security, Act and partly saved Build tasks.
Saved work with no address, an HTTP 404 or 410, or expired CI artifacts plans a rerun.
The plan lists each rerun and its reason.
Other fetch errors defer the regrade until the next CI run and reserve nothing.
A failed regrade leaves the saved row unchanged and fails its CI job.
Verifier and judge errors (`judge`, `verification`, `RewardFileNotFoundError`, `RewardFileEmptyError`, `VerifierOutputParseError`, `VerifierTimeoutError`) on an older `checks_hash` take the route a passed or failed row takes, and ask their judges again.
When their saved check output is incomplete, they fall back to the task's own regrade kind; with no usable saved work, or a route that needs a rerun, they stay `exhausted` rather than rerunning the agent ([ADR 0053](../docs/adr/0053-regrade-verifier-errors-when-checks-change.md)).
Saved-output regrades never reuse a cached judge detail whose criteria or guard recorded an error.

[redo.json](redo.json) is the redo list: saved trials to run again, each with a reason.
An entry names `task_id`, `harness`, `model`, `effort`, `mode`, `trial`, the row's `completed_at`, and a `reason`.
Copy the first seven values from the trial's row.
While the current row keeps that `completed_at`, the plan lists one fresh trial for it under `missing`, with the reason.
The fresh trial replaces the row, and the entry is then satisfied, so later CI runs plan nothing for it.
Add entries in a pull request. The merge to `main` starts the CI run, and its "Record trial results" pull request shows the new rows.
The plan lists entries whose `completed_at` matches no saved row under `redo_unmatched`, and CI prints them: they are mistyped or already redone.
Remove satisfied entries in a later pull request.
`--redo` selects another file.

To screen saved trials locally with the current checks, add `--recheck` to `ethevals regrade`.
It decides each selected saved pass and fail again by running the task's `test.sh` on its saved output and trajectory.
Judges with unchanged criteria, settings, and inputs keep their saved answers, and the others are asked.
Pass a rows file with only the rows to screen. CI never runs it.

To inspect a check fix locally, run:

```sh
uv run ethevals regrade --tasks tasks/compiler-legacy-init-order --modes model-only --budget 0 --output results/check-fix
```

The command writes new rows and prints status changes after successful regrades.
It skips missing agent trials.
A regrade preserves the original trajectory link and model cost, and replaces the checks and verifier output.
A regrade without a judge reserves zero.
A subscription-paid judge regrade reserves no API spend. API-paid judges keep the same budget rule as trials.
Paid judge calls still require explicit spending intent and a reviewed budget.

## CI and publication

[checks.yml](../.github/workflows/checks.yml) runs free checks on pull requests without provider secrets.
It runs the [Harbor free check](../docs/harbor.md) on the tasks a pull request can affect.
[checks-every-task.yml](../.github/workflows/checks-every-task.yml) runs it on every task after every push to `main` except results-only pushes, and a maintainer can start it by hand.
Nothing waits on that workflow. A newer push checks the same tasks, so its run cancels the run still executing for an older push.
GitHub does not promise to take two runs in push order. Two pushes close together can leave the older push's run standing and cancel the newer one, and then the newest commit on `main` goes unchecked until a later push or a run started by hand.
A run of that workflow started by hand and a re-run of it cancel nothing, and nothing cancels them.
That workflow sets no host variables, so the free check skips the oracle and nop runs of a task that needs one, such as a fork's RPC URL.
The manual [fork check](../.github/workflows/fork-check.yml) is a separate workflow. It runs those tasks on a pull request's reviewed commit, and no push cancels it.

Free checks and new unrecorded single-container trials, including Model only trials, use [TrialDockerEnvironment](ethevals/docker.py).
Harbor saves `ethevals.docker:TrialDockerEnvironment` in the job config.
After Harbor collects the files, the provider skips Docker's ten-second wait for an idle Linux container.
Harbor keeps the usual shutdown delay for sidecars, containers with egress control and Windows containers.
Recorded trials and workspace regrades use Harbor's built-in Docker provider.
When you resume an older job, the runner keeps its original provider because Harbor checks the saved config.

[results.yml](../.github/workflows/results.yml) queues paid trials after changes to `main`, except results-only changes.
A push plans the `agent` and `model-only` modes ([ADR 0020](../docs/adr/0020-two-trials-and-model-only-runs-in-ci.md)).
A CI run started by hand takes four optional filters beside the budget: `modes`, `models`, `pillars`, and `n_attempts`.
Separate names with commas or spaces, and give `n_attempts` one positive whole number.
A blank filter keeps what a push plans, and a malformed one stops the plan.
Only the `modes` filter can plan Skills mode ([ADR 0058](../docs/adr/0058-manual-skills-runs-in-ci.md)):

```sh
gh workflow run results.yml --ref main -f budget=USD -f modes=skills \
  -f models=deepseek-v4.1-flash-1214 -f pillars="knowledge build act" -f n_attempts=1
```

A later CI run with another pillar or model plans only the trials missing for the same skills hash.
A manual budget overrides `ETHEVALS_BUDGET_USD`; the fallback is zero.
A zero budget saves the plan and schedules no CI jobs, including free regrades and subscription-paid trials.
A positive budget must cover all missing trials' remaining API executions and all planned judge regrades.

The workflow needs these GitHub secrets:

- `CLAUDE_CODE_OAUTH_TOKEN`: the Claude subscription token. The job config forces subscription payment and requires this token.
- `CODEX_AUTH_JSON`: the full ChatGPT `auth.json`. Its tokens last 10 days and no trial's refresh reaches the secret, so replace it weekly:

  ```bash
  mkdir -p /tmp/codex-ci
  CODEX_HOME=/tmp/codex-ci codex login
  gh secret set CODEX_AUTH_JSON --repo BuidlGuidl/ethevals < /tmp/codex-ci/auth.json
  rm -rf /tmp/codex-ci
  ```

  Sign in with the subscription's ChatGPT account. The separate folder gives CI its own sign-in, so no other Codex use spends its refresh token.
  `gh secret list --repo BuidlGuidl/ethevals` shows when the secret was last set.
- `ANTHROPIC_API_KEY`: Anthropic Model only trials.
- `OPENAI_API_KEY` and `OPENROUTER_API_KEY`: Model only trials for those providers; OpenCode also uses OpenRouter.
  OpenCode runs as [`ethevals.opencode`](ethevals/opencode.py), whose `shell.env` plugin blanks its keys in the agent's shell commands.
  Installing the harness also installs the plugin's npm package, so OpenCode's start installs nothing ([ADR 0040](../docs/adr/0040-install-opencode-plugin-package-with-the-harness.md)).
- `EXA_API_KEY`, `MAINNET_RPC_URL`, and `BASE_RPC_URL`: optional search and task-declared fork credentials.
- `HARBOR_API_KEY`: Harbor Hub API key, available only to the upload step.

A CI run's CI jobs are `plan → api-trials, claude-code-trials, codex-trials, and regrade → publish`.
The plan CI job reads current `main`; later CI jobs check out its saved SHA.
Each trial or regrade CI job downloads the exact plan artifact named by the plan CI job's output.
Re-running failed CI jobs keeps that output.
If the plan CI job executes again, it saves a new artifact, named with GitHub's `run_attempt`.
If that exact artifact is missing or expired, the download fails without using another plan.
This applies to workflows started after the change lands.
Old CI runs keep their original workflow definition when their CI jobs are re-run, because [GitHub retains the original commit](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs).
The plan CI job reads current `main` all the same, and an older CI run reads the plan's outputs by the names its own workflow knows.
When a change renames those outputs, as one trial CI job per subscription did, an older CI run whose plan CI job executes afterwards cannot start its trials.
Start a new CI run on `main` instead.
To recover when trial CI jobs of a `Trial results` CI run failed:

1. If `Publish results` failed, re-run it by itself first, until it succeeds.
2. Fix the cause, such as an expired credential or a used-up subscription window, then use "Re-run failed jobs", or re-run one trial or regrade CI job by itself.
3. If a task changed on `main` since the plan, or the plan is older than 14 days, start a new CI run on `main`.

A re-run of a trial or regrade CI job does not plan again. It executes its entry of the CI run's saved plan, at the retry number saved there, so it spends no retry.
Before it executes anything, its `Check recorded results` step fetches `main` and `ci/results` as they are now and runs `scripts/ci.py filter-trial` ([ADR 0043](../docs/adr/0043-skip-recorded-trials-when-a-ci-job-re-runs.md)). The step gets the workflow's read-only token and no agent or judge credential.
A trial is skipped when it has a recorded pass or fail at the plan's checks generation or a newer one, or any recorded row newer than the plan's entry.
A recorded error at the plan's own retry number executes again only when its kind is in `RERUNNABLE_ERRORS` in `scripts/ci.py`: `AgentAuthenticationError`, `ApiUsageLimitError`, `NonZeroAgentExitCodeError`, `AgentSetupTimeoutError`, `CancelledError` and `execution`. In each, the trial was stopped short of an outcome: a refused sign-in, a usage limit, a crashed agent, an agent that could not be set up, a cancelled trial, a trial that did not finish.
The agent may have worked for some time before it was stopped, and the trial executes again in full.
Every other recorded error stays as recorded: a timeout, a verifier or reward-file error, a `judge` error, a provider or network error, and a withheld trial.
A CI job with a model's Model only trials executes only the trials of its batch that are left, and a regrade CI job only the regrades not yet recorded with the planned checks.
A CI job with nothing left prints the reason for each trial and succeeds, before it pulls images.
A CI job stops with a failure, and executes nothing, when the task folder of a trial that is left changed on `main` since the plan. It also stops when it cannot read the recorded results.
The check cannot see results that a CI run has not published, which is why step 1 comes first.
On a CI run's first attempt the check skips nothing. If a merge changes a task's folder on `main` while the CI run is executing, that task's trials that have not started stop, and the CI run the merge started executes them.

A new CI run plans again, from the results recorded on `main` and `ci/results`, and applies the retry rule. So does "Re-run all jobs". Neither can see results that a CI run has not published.
The retry rule gives an error one retry (`max_retries: 1`), and gives ten kinds none: `judge`, and the nine Harbor 0.24.0 excluded by default, which the runner keeps as its own default in `job_config.py`: `AgentAuthenticationError`, `ApiUsageLimitError`, `AgentTimeoutError`, `VerifierTimeoutError`, `RewardFileNotFoundError`, `RewardFileEmptyError`, `VerifierOutputParseError`, `AgentSafetyRefusalError` and `ModelNotFoundError`.
A trial with no retry left stays an error until someone lists it in `runner/redo.json`.
`scripts/ci.py plan-trials` folds current and pending results, saves the Harbor job config, and emits the admitted matrices.
A matrix is GitHub's list that makes one CI job per entry. Here an entry is one trial or one regrade batch.
The plan schedules at most 256 trial and regrade CI jobs in a CI run, which keeps every matrix within GitHub's limit of 256 CI jobs.
Regrade CI jobs group rows by task and receive no agent credentials.
Regrades in fresh trial environments execute one saved trial per CI job, with the trial CI jobs' chain secrets.
Each gets 60 minutes to execute and 90 minutes for the CI job, including image builds and uploads.
Eighteen saved trials therefore use eighteen CI jobs, with at most ten executing at once.
Only a regrade that needs a judge receives the judge credential.
The plan also limits each release to 1,000 assets and defers work beyond that limit.
The plan lists regrade batches deferred by CI job or asset limits.
Later CI runs pick up deferred trials and regrades.
API-paid trials have one matrix, `api-trials`. Each subscription has its own, `claude-code-trials` and `codex-trials`. All three have the same steps.
Any waiting trial of a matrix can take the next idle CI machine, up to the matrix's limit. GitHub promises no order.
A subscription's matrix executes at most 5 trials at once ([ADR 0042](../docs/adr/0042-limit-each-subscription-with-its-own-trial-ci-job.md)).
Subscription-paid trials group by the harness their agent config names, so models and modes on the same subscription share that limit.
The limit counts the trials of one CI run. It holds for the subscription because the workflow's concurrency group executes one CI run at a time, and a re-run of failed CI jobs waits in that group and keeps to the matrix's limit.
GitHub's only limit above one at a time is a matrix's, so a new subscription needs four edits to the workflow and the planner: its own trial CI job in the workflow, the plan CI job's two outputs for it, a place in `publish`'s `needs`, and its name in `SUBSCRIPTION_JOBS` in `scripts/ci.py`.
The tests in `runner/tests/test_paid_ci.py` that name the trial CI jobs and the plan's outputs need the new subscription too.
The plan CI job stops when the job config has a subscription-paid agent whose subscription is not named there. It checks the job config before the budget.
A plan made outside the workflow needs no CI job, so it does not stop.
API-paid trials execute at most 18 at once. GitHub Free executes 20 CI jobs at once, so API-paid trials alone leave 2 CI machines for pull-request checks.
No limit counts another matrix, regrade CI jobs, or the other workflows a push to `main` starts, which all use the same 20 CI machines; a CI job that finds no idle CI machine waits.
A judge call uses the Claude subscription whoever pays for the agent, and no matrix's limit counts judge calls.
One CI job executes all of a model's Model only trials, since each is one API call and shorter than the CI job's setup.

`scripts/ci.py run-trial` executes one saved plan item with its reserved budget.
It checks task, instruction, environment, checks, and skills hashes before Harbor starts.
Harbor builds each task's environment and starts its declared sidecars.
Codex credentials use a temporary file in a private directory outside the artifact directory; the step removes it afterward.
Harbor 0.28.0 gives the task's copy to the agent user with mode 600, so Codex can save refreshed tokens there, but Harbor deletes that copy after the trial and new tokens never reach the secret.
Harbor receives `CODEX_AUTH_JSON_PATH` and uploads the file itself.
The job config forces Codex subscription payment and requires subscription tokens in its credential file before Harbor starts.
The tokens must also last 240 more minutes, the limit of a trial CI job ([ADR 0041](../docs/adr/0041-refuse-codex-credentials-that-would-expire-during-a-trial.md)).
A refused credential fails the CI job before the trial starts, so it saves no error and spends no retry. After replacing the secret, re-run the failed CI jobs.
Local and CI trials use the same credential check.
The judge subscription token enters only the verifier's commands; agent commands use their own configured credentials.
The run step allows 190 minutes; the CI job allows 240 minutes for setup, builds, and uploads too.
A step after it prints any out-of-memory kill in the CI machine's kernel log, since Harbor removes the trial's environment. It never fails the CI job.
Each trial or regrade CI job uploads only `results/ci-run/public/` after success or failure.
CI artifacts remain available for 14 days.
Before the artifact upload, a separate step uploads checked Harbor jobs publicly to the configured Hub org.
That step checks its Hub key too and rebuilds the artifact if the check withholds a folder.
The default org is `buidlguidl`. Create its API key in Harbor Hub's profile settings.
The Hub key never reaches the step that runs the agent.
Successful uploads record links from Harbor's job and trial IDs in an artifact receipt.
Missing keys and failed uploads keep the trial result and schedule no extra paid trial.
The trajectory JSON remains a release asset and supplies the board link when the Hub upload fails or skips.
The trial step checks every file in each Harbor job folder while its credentials remain available.
Local runs use the same check before writing results rows.
The check matches exact credential values from job settings, including the judge subscription token.
It also checks each task's declared host variables and the token values inside Codex `auth.json`.
The check ignores values shorter than eight bytes. Force flags such as `"1"` never match trial files.
A literal agent setting, such as a base URL, counts only when its name looks like a credential by Harbor's sensitive-key rule.
Checked folders carry a digest. Release staging refuses missing digests or files changed after the check.
Interrupted jobs keep private credential fingerprints. If their original credentials are unavailable, the check withholds their files.
Trials with a match keep an error row that names the variable and the files that held it, and omits its value.
Their raw files stay local and never enter the public artifact or release assets.
CI emits a warning and the trial reports an error.
Unreadable files and symlinks also withhold the job.
If the check withholds a trial, rotate the named credential.
Inspect its raw files on the machine that ran it. A CI machine is gone after its CI job, so the row's file names are what's left.
Keep those raw files private. Run a new trial with the replacement credential.
The planning step gets only RPC secrets; the trial step gets model credentials too.
Each secret has one declaration; YAML aliases share the RPC secrets between those steps.
Judge errors never schedule another agent execution automatically.
To repeat a judged trial, select one task, agent, mode, and trial number with `--retry-judge-error`.
This admits one execution, advances its retry number, and reserves its agent and judge costs under the budget.
It can repeat the agent's full work, including sidecar setup.
Keep the original rows and saved trial.
Use a fresh output directory.
Review the plan before running the same selection with the reviewed budget:

```sh
uv run ethevals plan --tasks TASK --agents AGENT --modes MODE --trial N --retry-judge-error --rows ROWS --budget USD --output results/recovery
uv run ethevals run --tasks TASK --agents AGENT --modes MODE --trial N --retry-judge-error --rows ROWS --budget USD --output results/recovery
```

Replace the uppercase values with the failed trial's selection, saved rows path, and reviewed budget.
The option also admits missing or broken reward output on a judged trial.
Malformed judge replies can cause this.
Other errors retain the configured retry policy.

The publisher has no model keys and executes on `main` even when trial CI jobs failed.
It downloads the artifacts of the CI run and of every re-run of its failed CI jobs, and rebuilds rows from saved Harbor trials at their downloaded paths.
It folds retries before staging each trial's trajectory JSON and verifier archive.
Regrades retain their original trajectory link and stage their new verifier archive.
The archive includes check records and RewardKit's criterion reasons and usage.
Errors also keep their available output.
Trials with saved workspace artifacts also keep a trial archive beside those release assets.
The archive contains `result.json`, `lock.json`, agent files, and the artifact manifest and files Harbor needs for regrade.
The same publication check covers these files before they enter an artifact or release.
The planner fetches published trajectories, verifier archives, and trial archives into its saved-work cache.
Older contract rows can use their CI artifacts while those artifacts remain available.
The publisher also runs when a CI run contains regrades and no agent trials.

`publish-results` writes `combined/rows.jsonl`, `combined/release.json`, and `combined/assets/` locally.
Without `--publish`, it performs no remote writes.
With `--publish`, it records rows and release URLs on `ci/results` before uploading assets.
It folds `origin/main`, `origin/ci/results`, and artifact rows onto current `main`, without a force push.
The results pull request contains only the rows change.
Its description summarizes the new or updated rows in the pull request, lists every flagged refusal and defensive trial with its reason, quote or stop reason, and trajectory link, and notes any unverified quote or unclassified trial.
Later CI runs update the same pull request's description.
The release uses the source commit and the CI run's ID. Uploads send 10 files, then pause for 20 seconds.
Rate-limit replies trigger growing waits; failed uploads keep the release and its uploaded files.
To continue publication, or to reopen a missing results pull request without another push, re-run the `Publish results` CI job by itself. The publisher skips files with matching sizes and replaces incomplete files.
"Re-run failed jobs" does the same, and also re-runs every failed trial and regrade CI job of that CI run. Those CI jobs skip only the trials recorded on `main` or `ci/results`, so when the failed publish left results unpublished, re-run `Publish results` by itself first.
"Re-run all jobs" replans from recorded rows and skips publication when no trials or regrades remain.

`ethevals publish-logs --output DIR --repo OWNER/REPO --run-id ID --commit SHA` stages a trial release locally.
Adding `--publish` uploads it through `gh` and saves a receipt under `DIR/published/`.

`ethevals export-hf --output DIR` copies every Harbor task folder to an empty directory.
It writes `registry.json`, Harbor metadata in `eval.yaml`, and the dataset card.
Task files remain unchanged. Published folders use `tasks/<slug>/`, such as `tasks/audit-cap-labs/`.
Registry entries use each task's `[task].name`.
`--hf-repo` and `--license` set dataset card values.
`scripts/ci.py release` previews the HF upload; `--publish` performs it.
The upload removes obsolete task files and any old `data/` exports in the same HF commit.
[release.yml](../.github/workflows/release.yml) pushes shared images to GHCR before uploading every task to `buidlguidl/ethevals`.
It runs on pushes to `main`, except results-only changes, with `HF_TOKEN` and the workflow's GHCR token.
It tags dataset changes `gh-<short sha>` and can be started again by hand without inputs.
`scripts/ci.py images` builds shared images locally with the same pinned GHCR tags used by the source tasks.
Its `--publish` flag pushes Linux amd64 and arm64 images for tags that are not published yet and leaves a published tag as it is.
It stops without building when GHCR does not say whether a tag is published.
To replace a broken published image, delete that tag's version on GHCR, then run `release.yml` again.
Pull-request and fork CI jobs build locally.
Trial and regrade CI jobs pull only the shared images their tasks name, and build any tag that is not published yet.
None of them needs a prior image release.
See [Dataset publication](../docs/harbor.md#dataset-publication) for standalone Harbor commands.

## Maintainer checks

Use Python 3.13, uv, Node.js 22 or later, pnpm 9.14.2, and Docker with Compose.
Keep provider keys and the Claude subscription token unset for free work.
From the repository root, run these commands in one shell:

```sh
unset OPENROUTER_API_KEY ANTHROPIC_API_KEY OPENAI_API_KEY ANTHROPIC_AUTH_TOKEN EXA_API_KEY CLAUDE_CODE_OAUTH_TOKEN
uv sync --frozen
(cd site && pnpm install --frozen-lockfile)
uv run ethevals lint
uv run pytest -q
(cd site && pnpm test && pnpm typecheck && pnpm lint && pnpm build)
```

On shared Docker, wait for other sessions' ETH Evals containers to finish before starting containers.
Run `docker ps` before starting containers.
Give Docker at least 7 GiB for one trial with a chain.
The default concurrency is one.
For free checks, set `--concurrency N` or `ETHEVALS_FREE_CONCURRENCY=N` to run up to N tasks at once.
CI sets this limit to four per shard.
Only tasks without explicit steps, sidecars or separate verifier resource settings can run together.
Each must declare limits of at most one CPU and 2 GiB of memory.
All other tasks run alone.
When a free check runs both groups, Harbor saves the serial trials under `oracle-serial` and `nop-serial`.

Run `uv run pytest -q --run-docker -m docker` for container checks.
Run `uv run python scripts/ci.py checks --output results/ci` for the full PR job.
Pull-request CI runs it as parallel parts: `--part unit`, `--part free --shard I/N`, and `--part docker --shard I/3`.
A shard is one slice of a part. Each shard is its own CI job, so the slices execute at once on separate CI machines.
With `--part all`, `--shard` splits only the Docker proofs.
`uv run python scripts/ci.py scope --base main` prints which parts the changes since `main` need:

- A change inside a task folder runs that task's oracle and nop runs. A task folder is any folder under `tasks/` with a `task.toml`.
- Any other change under `tasks/` runs every task, including a deleted task. So does a task folder whose name has a character other than a letter, a digit, `.`, `_`, `-`, or `/`.
- A change only to `site/`, `docs/`, `results/`, `runner/tests/`, `runner/README.md`, or top-level Markdown runs no oracle or nop runs.
- Any other change runs every task in four shards.
- The Docker parts are skipped only when a pull request changes nothing but `site/`, `docs/`, `results/`, or top-level Markdown.

Use a fresh output directory.
