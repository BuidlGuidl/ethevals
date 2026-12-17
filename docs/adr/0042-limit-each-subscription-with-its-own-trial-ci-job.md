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
The plan also deferred a subscription's trials beyond 100 to a later CI run.
That cap dates from when a subscription had one concurrency group, which holds at most 100 pending CI jobs. With five lanes it was stricter than GitHub needed.
API-paid trials had already left their lanes. Their limit was 18 at once, minus one for each lane the CI run used, and never below 10.

## The decision

- **Each subscription has its own trial CI job.** `results.yml` has `claude-code-trials` and `codex-trials`. Each is a matrix that executes at most 5 trials at once, and any of its waiting trials can take the next free spot.
- **The limit counts the trials of one CI run.** It holds for the subscription because the workflow's concurrency group executes one CI run at a time. Two stand-in workflows on GitHub showed the rest. A re-run of an older run's failed CI job, asked for while another run executed, started 3 seconds after that run ended. And a re-run of six failed rows of a matrix limited to 2 executed them 2 at a time.
- **API-paid trials execute at most 18 at once in every CI run.** GitHub Free executes 20 CI jobs at once, so API-paid trials alone leave 2 CI machines for pull-request checks. No limit counts another: 18, 5 and 5 are more than 20, and a CI job that finds no idle CI machine waits.
- **A CI run admits a subscription's trials beyond 100.** The plan still schedules at most 256 trial and regrade CI jobs in a CI run.
- **The plan CI job stops when the job config names a subscription with no trial CI job.** GitHub's only limit above one at a time belongs to a matrix, so the workflow names each subscription. The planner lists the subscriptions that have a trial CI job, and a test keeps that list and the workflow in agreement. The check compares the job config with the list before the budget, so it does not wait for one of that subscription's trials to be admitted.

This replaces the rule in [ADR 0010](0010-run-tasks-on-harbor.md) that each subscription runs one trial at a time on CI.

## Results already recorded

- **No trial identity changes.** A lane was part of the plan and was never saved with a trial.
- **Saved trials keep their results and are not rerun.**

## Considered options

- **Let a waiting trial move to an idle lane.** A CI job's concurrency group is fixed when the plan is made.
- **Call one shared workflow once per subscription.** The plan would list the subscriptions, and the workflow would name none. It needs a second workflow file that the secrets are passed to, and nobody has tested that a called workflow's limit applies to each call. Two subscriptions fit in two CI jobs.
- **Size each limit from the plan.** The plan could give a subscription more spots when it has more trials. A subscription's limit guards its usage, which does not grow with the plan.
- **Keep the cap of 100.** No GitHub limit asks for it now, and it would only split a new model's trials over two or more CI runs.

## Known gaps

- **A usage limit that runs out leaves more trials waiting to fail.** A CI run can now hold more than 100 trials of one subscription. Someone still has to watch the CI run and cancel it.
- **Judge calls are not counted.** Whenever a trial or regrade calls a judge, the Claude subscription pays for that call, whoever pays for the agent. No matrix's limit counts judge calls, so only GitHub's 20 CI machines bound how many CI jobs call a judge at once.
- **18 API-paid trials at once is not measured with these judges.** A CI run executed 20 trials at once on 27 October 2026, nearly all of them API-paid, when an API key paid the judge. The two CI runs with trials since API-paid trials left their lanes had 12 of them each, never more than 10 at once, on tasks without a judge.
