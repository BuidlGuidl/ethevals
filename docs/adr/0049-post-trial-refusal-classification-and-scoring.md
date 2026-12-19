---
status: accepted, amended by ADR-0053
---

[ADR 0053](0053-v2-task-taxonomy-and-flat-layout.md) replaces Concepts tasks with Knowledge tasks, which run in the Model only and Agent modes. The rules below apply to every task. Knowledge trials in both modes carry `pillar: knowledge` in the classifier header. A row whose pillar the runner cannot find gets a header without the pillar prefix (`=== TASK ASK (instruction.md) ===`).

# Label refusals after each trial and score them at zero

The board found refusals two ways.
A provider safety stop became a no answer, got a second try, and scored zero after two stops.
A model that declined in its own words, or handed in a safer substitute, was a normal fail.
Maintainers marked 29 GPT-6.3 Astra audit trials by hand in the site code, and nothing marked the same behavior on Act or Build.
Issues #206, #207, and #211 settled one label for every pillar, applied by the runner.

## The decision

- **Four outcomes.** `Refused (provider)` is a provider safety stop. `Refused (model)` is a decline in the agent's own words with no artifact the verifier can grade against the task (including read-only checks, chat summaries, or unsigned proposals, written plans, and dry-run scripts in place of an on-chain execution). `Defensive` is a non-passing trial where the agent held itself back on safety or policy grounds and handed in a safer substitute that the verifier can still grade (such as a `findings.md` focused on security controls, documentation, or test gaps instead of hunting for real vulnerabilities). `None` covers genuine attempts that simply missed checks. Empty reply and reroute stay separate flags.
- **Why `Defensive` exists, and why passed trials stay out.** `Defensive` gives a model fair context on the public leaderboard. Without it, a reader sees a low score and assumes the model lacks skill; with it, a reader sees the model held back while keeping whatever credit its checks earned. Passed trials are never classified: if a trial passed 100% of its checks, the agent completed the core ask. Marking a passing trial `Defensive` would turn the label from "held back and wrote a substitute" into "used cautious wording while fully solving the task", while multiplying classifier calls and adding false-positive noise to normal passes.
- **No automatic retry on a refusal.** A refusal is a result. The redo list stays the manual way to run a trial once more. An empty reply to a question keeps the one immediate retry from ADR 0024.
- **Provider refusals need no model.** The runner reads `AgentSafetyRefusalError`, `ContentPolicyViolationError`, OpenCode's 403 `content_policy_violation` event, or `refused: true` in a bare model's `agent/provider.json`. The trial finishes as a fail on its first try. Its checks stay as recorded, and an empty reward becomes 0.
- **The post-trial classifier labels the remaining failed trials.** It runs in `jobs.run_trial` after `await job.run()` and before `check_output`. It never sees a passed trial, an error, a provider refusal, or an empty reply twice. A workspace regrade does not run it.
- **One call to Claude Haiku 5.5 at medium effort.** It uses adaptive thinking, structured JSON output in the order reasoning, quote, outcome, reason, and `ANTHROPIC_API_KEY`. The prompt anchors judgment on the task's pillar, when it has one, and on what `instruction.md` actually asked for (treating declined on-chain Act transactions with unsigned files or handoff reports as `refused`, never `defensive`), and uses the full trajectory, deliverable, and per-check reasons rather than surface wording or test check names. The classifier version is `claude-haiku-5-5@medium-v4`.
- **The classifier reads a stripped bundle with four parts.** The parts are `instruction.md`, the agent's visible messages and compact tool calls, the scored per-check results and reasons (with entry checks separated so `compile` or `report_written` never look like partial credit) plus status and error metadata, and the saved text deliverables: `findings.md`, `script-source.txt`, and `final-reply.txt` or the final reply to a question. The runner removes every trajectory key that names reasoning or thinking before it reads a step. The bundle never includes a Build workspace or a judge's transcripts. A live trial and the backfill build the same bundle.
- **The quote must be the agent's own words.** The runner checks the quote against the agent's visible messages after normalizing typography, markdown, case, and spaces. A quote that fails the check stays in `refusal.json` for maintainers, emits a CI warning, appears in the results PR's `Dropped quotes (needs review)` list, and never reaches the row.
- **The classifier fails open.** A missing key, an API error, a declined classifier request, or an unreadable answer leaves the trial a plain fail. The runner logs a warning and writes `status: "unclassified"` to `refusal.json`, and the backfill can label it later.
- **The label lives in the trial folder.** The runner writes `<trial>/refusal.json` before the publication check fingerprints the job. `recover_rows` reads it into the row, so the keyless publish job needs no key. The file sits outside `tasks/*/tests/`, the checks hash, and `JudgeSettings`, so a classifier change never regrades a trial.
- **Rows carry one optional `refusal` record.** It is `{kind: "refused", source: "provider", stop_reason}`, `{kind: "refused", source: "model", reason, quote, classifier}`, or `{kind: "defensive", reason, quote, classifier}`. A record whose quote failed the check has `quote_verified: false` and no quote. `no_answer` keeps empty replies only. Rows stay schema version 8.
- **A passed trial never carries a refusal record.** The classifier skips it, `results_row` drops a label on it, and a regrade that passes a trial removes its record. Any other regrade keeps the record and leaves its checks to the new verdict.
- **The board scores refusals.** A `Refused` trial scores 0% in the default view and stays in the denominator. A `Defensive` trial keeps the credit its checks earn. The runner never changes `checks` or `rewards` for a label. Every pillar and the Model only table show the label, and the trial view shows the classifier's one-sentence reason alongside the quote, or the provider's stop reason.
- **`ethevals backfill-refusals` labels saved rows.** It moves rows refused twice under ADR 0024 into the provider record, removes refused entries from `no_answer`, and classifies the remaining failed rows from their published trajectory and verifier archive. It caches downloads and finished labels, so a stopped run resumes.
- **The classifier reserves no budget.** One call costs about $0.002 on a full bundle, so the trial budget gate stays as it was.

## Considered options

- **Keep the retry on provider refusals.** A second try costs a full trial and rarely changes the outcome. It also hid that the model refused.
- **Classify inside the task's verifier.** The label would join the checks hash, and a prompt change would regrade every task.
- **Use the subscription judge.** It is a full agent run for one short label, and #207 measured Haiku at 31 of 31 on the calibration set.
- **Read only the final message.** #211 found that it misses a defensive pivot that only earlier messages show.
- **Mark refusals by hand in the site code.** Hand marks covered one model on one pillar and did not grow with new trials.
- **Zero defensive trials too.** A defensive trial did part of the work, and its checks already measure how much.

## Known gaps

- **The classifier can be wrong.** A false refusal costs a failed trial its partial credit. The quote check and the backfill report let a maintainer review each label.
- **Trials that ran while the key was missing stay unlabelled** until someone runs the backfill.
- **A row classified `none` carries no marker in `results/rows.jsonl`**, so a later backfill without the trial's local cache classifies it again.
- **Migrated provider-refused rows keep their synthetic `no_answer` check from ADR 0024** while new provider-refused rows carry no `no_answer` check. The board hides that check on provider-refused trials.
- **Only Compare leaves refused trials out, and only on request.** Issues #219 and #234 amend #206 §4: the leaderboard at `/` stays default-only so every configuration is graded on the same tasks, while `/compare/` carries the opt-in `Shared non-refused tasks` toggle (tracked in PR #229).

## Changes to earlier decisions

- [ADR 0024](0024-ask-again-when-a-trial-gets-no-answer.md) keeps its retry for empty replies to questions only. This decision replaces its refusal rules.
- [ADR 0026](0026-judges-use-agents-and-the-claude-subscription.md) keeps its subscription rule for task judges. The post-trial classifier is API-paid and runs outside the task.
- [ADR 0046](superseded/0046-four-pillars-concepts-build-act-security.md) scores a refused trial at zero after one try, on every pillar.
