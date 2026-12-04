---
status: accepted
---

# Limit each subscription with its own trial CI job

One subscription pays for every Claude Code trial and another for every Codex trial.
CI holds each subscription to 5 trials at once.
Until now five lanes per subscription did that.
A lane was a GitHub concurrency group, which executes one CI job at a time, and the plan gave each trial its lane.

The plan picks a lane before anyone knows how long a trial takes.
On 4 December 2026 a Codex trial waited 11.5 minutes behind a slow trial in its lane, while two other Codex lanes sat idle for about 7 of those minutes.
A concurrency group also holds at most 100 pending CI jobs, so the plan deferred a subscription's trials beyond 100 to a later CI run.
API-paid trials had already left their lanes. Their limit was 18 at once, minus one for each lane the CI run used, and never below 10.

## The decision

- **Each subscription has its own trial CI job.** `results.yml` has `claude-code-trials` and `codex-trials`. Each is a matrix that executes at most 5 trials at once, and any of its waiting trials can take the next free spot.
- **The limit counts the trials of one CI run.** It holds for the subscription because the workflow's concurrency group executes one CI run at a time. A re-run of an older CI run's failed CI jobs waits in that group too: in a stand-in workflow, a re-run asked for while another CI run executed started 3 seconds after that CI run ended.
- **API-paid trials execute at most 18 at once in every CI run.** GitHub Free executes 20 CI jobs at once, so 2 CI machines stay idle for pull-request checks when only API-paid trials are left. No limit counts another: 18, 5 and 5 are more than 20, and a CI job that finds no idle CI machine waits.
- **A CI run admits a subscription's trials beyond 100.** That cap was the concurrency group's. The plan still schedules at most 256 trial and regrade CI jobs in a CI run.
- **The plan CI job stops when the job config names a subscription with no trial CI job.** GitHub's only limit above one at a time belongs to a matrix, so the workflow names each subscription. The check reads the job config before the budget, so it does not wait for one of that subscription's trials to be admitted.

This replaces the rule in [ADR 0010](0010-run-tasks-on-harbor.md) that each subscription runs one trial at a time on CI.

## Results already recorded

- **No trial identity changes.** A lane was part of the plan and was never saved with a trial.
- **Saved trials keep their results and are not rerun.**

## Considered options

- **Let a waiting trial move to an idle lane.** A CI job's concurrency group is fixed when the plan is made.
- **Call one shared workflow once per subscription.** The plan would list the subscriptions, and the workflow would name none. It needs a second workflow file and hands every secret to it, and GitHub's documentation does not say that a called workflow's limit applies to each call. Two subscriptions fit in two CI jobs.
- **Size each limit from the plan.** The plan could give a subscription more spots when it has more trials. Replaying the trial times measured on 4 December, a full CI run ended later that way than with 5 for each.
- **Keep the cap of 100.** Without lanes it would only split a new model's trials over two CI runs.

## Known gaps

- **A usage limit that runs out leaves more trials waiting to fail.** A CI run can now hold more than 100 trials of one subscription. Someone still has to watch the CI run and cancel it.
- **Judges are not counted.** An API-paid trial's judge uses the Claude subscription, so up to 18 judges can execute beside 5 Claude Code trials.
- **More than 10 API-paid trials at once had not executed in a real CI run** when this was decided.
