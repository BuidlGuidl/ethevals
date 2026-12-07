---
status: accepted
---

# Skip recorded trials when a CI job re-runs

When trial CI jobs of a `Trial results` CI run fail, a maintainer has two ways to get the missing trials: "Re-run failed jobs" on that CI run, or a new CI run on `main`.

A new CI run plans again and applies the retry rule.
The retry rule gives most errors one retry, and gives ten kinds none: `judge` and the nine that Harbor excludes by default, among them `AgentAuthenticationError` and `ApiUsageLimitError`.
A trial with no retry left stays an error until someone lists it in `runner/redo.json`.
On 4 December 2026 an expired Codex sign-in left 8 trials as `AgentAuthenticationError`. A new CI run would have planned none of them.
A Claude Code session limit saves `NonZeroAgentExitCodeError`, which gets one retry, so a trial stopped by the limit twice has none left.
One CI run was re-run 15 times between 26 and 30 November 2026 before all its trials finished.

A re-run of failed CI jobs spends no retry, because each CI job executes its entry of the saved plan at the retry number saved there.
Until now it also looked at nothing else.
It executed a trial again when another CI run had recorded a result for it since the plan, and the later row replaced that result, because rows with the same `(checks_generation, retry)` are ordered by time alone.
A CI job with a model's Model only trials executed its whole batch again, passes included.
It executed a recorded timeout again, which the retry rule leaves alone.
When `main` had changed the task since the plan, it executed the trial on the plan's commit. The board ignores that row when the instruction or environment changed.

## The decision

- **A trial or regrade CI job reads the recorded results before it executes anything.** A step named `Check recorded results` fetches `main` and `ci/results` as they are at that moment and runs `scripts/ci.py filter-trial`. It comes before images are pulled, and it gets the workflow's read-only token and no agent or judge credential.
- **A trial that has a result is skipped.** A recorded pass or fail at the plan's checks generation or a newer one skips the trial. So does any recorded row with a higher `(checks_generation, retry)` than the plan's entry.
- **A recorded error executes again only when its kind is in `RERUNNABLE_ERRORS`.** This applies to an error recorded at the plan's own `(checks_generation, retry)`. The list in `scripts/ci.py` holds the kinds where the trial was stopped short of an outcome: a refused sign-in (`AgentAuthenticationError`), a usage limit (`ApiUsageLimitError`), a crashed agent (`NonZeroAgentExitCodeError`, which a Claude Code session limit also saves), an agent that could not be set up (`AgentSetupTimeoutError`), a cancelled trial (`CancelledError`) and a trial that did not finish (`execution`). The agent may have worked for some time before it was stopped, and the trial executes again in full. Every other recorded error stays as recorded: a timeout, a refusal, a verifier or reward-file error, a `judge` error, and a withheld trial (`secret`, `publication`).
- **A batch executes only what is left.** A CI job with a model's Model only trials drops the trials that are skipped and executes the rest. A regrade CI job does the same for regrades already recorded with the planned checks.
- **A CI job with nothing left succeeds.** It prints one line for each trial with the reason, and ends before images, Harbor and uploads.
- **A trial whose task changed on `main` since the plan is not executed.** The CI job compares the task's folder between the plan's commit and `main`. When it differs for a trial that is left, the CI job fails, executes nothing, and says to start a new CI run on `main`.
- **When the recorded results cannot be read, nothing executes.** A failed fetch or an unreadable `results/rows.jsonl` fails the CI job before any trial starts.
- **A first attempt executes what the plan lists.** One CI run executes at a time, so nothing is recorded between its plan and its trials, and the check skips nothing. One case differs: when a merge changes a task's folder on `main` while the CI run is still executing, that task's trials that have not started now stop. The CI run that the merge started executes them.
- **Recovery has three steps.** If `Publish results` failed, re-run it by itself first. Then fix the cause and use "Re-run failed jobs". If a task changed on `main` since the plan, or the plan is older than 14 days, start a new CI run on `main`.

## Results already recorded

- **No trial identity changes.** The check reads rows and writes none.
- **Saved trials keep their results.** No trial is rerun.

## Considered options

- **Always start a new CI run, and never re-run a failed trial CI job.** It cannot execute a trial that has a result. It also cannot recover the ten kinds of error that get no retry, and it uses up the one retry of a trial stopped twice by a subscription limit. Both end in `runner/redo.json`.
- **A list of conditions in the README for when a re-run is safe.** A maintainer would check other CI runs, `ci/results`, Model only batches, error kinds and changes on `main` by hand each time. One missed condition executes paid trials again and can replace a recorded result.
- **Check inside `run-trial`.** A CI job with nothing left would still pull and build images, and the step that reads recorded results would hold agent and judge credentials.
- **Plan again inside each trial CI job.** Every CI job would need the whole plan's inputs, CI jobs of one CI run could disagree as `main` moves, and a trial would spend a retry.

## Known gaps

- **Results that a CI run has not published.** The check reads `main` and `ci/results`. Rows that exist only in a CI run's artifacts are invisible to it, which is why a failed `Publish results` is re-run first. A CI run that was already waiting starts right after a failed publish, before anyone can do that.
- **CI runs started before this change.** GitHub re-runs a CI job with the workflow of the commit that started its CI run, so those CI runs have no check.
- **An agent crash that would crash again.** `NonZeroAgentExitCodeError` covers a session limit and a broken agent alike. "Re-run failed jobs" executes both again, and an API-paid trial that crashed late is paid for twice. Re-run one CI job by itself to leave the other alone.
- **Errors left off the list.** A provider or network error can come before the agent's first step or in the middle of its work, so it stays on a re-run. A new CI run retries it while it has a retry left. `EnvironmentStartTimeoutError` stays too: Harbor raises it when the task's environment is slow to start, and also when the verifier's environment is, after the agent's work. A Model only trial saves a refused API key as `AuthenticationError`, which is also left off.
- **A job config that changed on `main`.** The check compares the task's folder and not the job config. When `main` drops the trial's agent or changes its model or effort, a re-run still executes the trial, and no board row uses the result. When `main` changes the judge, a re-run records a row graded by the old judge, and the next CI run regrades it.
- **`CancelledError` and `execution` are on the list without a recorded case.** They cover a cancelled trial and a trial that did not finish. CI runs have been cancelled, and no row of either kind is in the history of `main` or `ci/results` that git still holds.
- **A change in a task's folder that changes no hash.** An edit to a task's `README.md` or `solution/` stops a re-run of that task's trials although their rows would still count. A new CI run executes them.
