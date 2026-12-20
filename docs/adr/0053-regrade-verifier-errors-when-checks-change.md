---
status: accepted
---

# Regrade verifier errors when checks change, surface real errors, and ban JSON-in-reasoning

A task's checks can fail because of a bug in the verifier or judge wrapper even when the agent finished cleanly and saved its work.
On `voting-page`, `run_reward.py` required the Claude Code judge to hand-encode a second JSON object inside RewardKit's plain-string `reasoning` field.
Whenever Opus omitted a nested key or closed a quote early, `validate_reply` raised `ValueError` or `JSONDecodeError`, unlinked `reward.json`, and exited non-zero.

Three runner behaviors compounded that crash:

1. **Verifier errors stayed `exhausted` across a checks fix.** `decide_saved_row` only entered the regrade route for `passed` and `failed` rows. A trial that ended with `RewardFileNotFoundError` or `judge` stayed `exhausted` even after a pull request fixed the verifier and changed `checks_hash`, forcing a paid agent rerun through `redo.json` even though the saved workspace and verifier evidence were already published.
2. **Real error reasons were hidden behind `RewardFileNotFoundError`.** Judge helpers intentionally unlink `reward.json` on failure so a standalone `harbor run` from Hugging Face does not score a judge crash as `reward: 0.0` ([ADR 0011](0011-verifiers-use-rewardkit-and-criteria-run-in-the-task.md)). Because `trial_rows.py` did not inspect `judge-error.txt` or `reward-details.json` errors when `reward.json` was missing, the saved row recorded only Harbor's path message (`No reward file found at ...`).
3. **Nothing stopped a future task from double-encoding JSON inside `reasoning`.** RewardKit 0.2.3 already enforces `{score, reasoning}` through `--json-schema` with `reasoning` typed as a plain string, and the board displays each check's `reason` verbatim.

This ADR extends [ADR 0025](0025-regrade-when-only-the-checks-change.md), [ADR 0030](0030-regrade-from-saved-check-output.md), and [ADR 0045](0045-keep-unchanged-judges-in-a-saved-output-regrade.md).

## The decision

- **Regrade verifier and judge errors when `checks_hash` changes.** When a saved row has `status == "error"`, matching `instruction_hash` and `environment_hash`, a stale `checks_hash`, and `error_kind` in `{"judge", "verification", "RewardFileNotFoundError", "RewardFileEmptyError", "VerifierOutputParseError", "VerifierTimeoutError"}`, `decide_saved_row` plans a regrade by the same route a passed or failed row takes (`evidence` via `tests/regrade-from.json`, else `judge`, `workspace`, `contract`, or `concepts`). A saved judge answer on the errored row is reused only when that judge's inputs are unchanged and its answer recorded no error; a judge whose saved answer errored, is missing, or whose inputs changed is asked again.
- **Never regrade agent errors on a checks change.** Agent-side errors (`AgentTimeoutError`, `NonZeroAgentExitCodeError`, `ApiUsageLimitError`, `AgentAuthenticationError`, `AgentSetupTimeoutError`, `CancelledError`, `execution`, and similar) remain governed by the normal retry policy and stay `exhausted` when retries are spent.
- **Never convert a verifier error into an agent rerun.** If the route needs a rerun (`@artifacts` changed, a changed live judge on a task without a workspace route, or no regrade kind), the row is `exhausted` at once; it never falls through to the retry policy. If an `evidence` or `judge` route's saved output is unusable, the row falls back to the task's own regrade kind. Saved output is unusable when it lacks `checks.json`, `judge-inputs.json`, a file `judge-inputs.json` names (on either route), usable reward details for a `judge` route, or a live judge's answer without an error. A gone (HTTP 404 or 410) verifier archive counts as no archive for a `workspace` regrade, and a `concepts` regrade needs only the trajectory. Other fetch errors defer the regrade. With no usable saved work the row stays `exhausted`. Repeating the agent still requires an explicit `runner/redo.json` entry or `--retry-judge-error`.
- **Never reuse an errored cached judge in `regrade_checks.py`.** When replaying a saved-output regrade ([ADR 0045](0045-keep-unchanged-judges-in-a-saved-output-regrade.md)), a saved judge detail whose criteria or guard contains an `error` is never treated as cached and is always re-asked. On an errored row, a judge without exactly one saved answer is asked again too, and unreadable saved reward details count as no saved answers. A regrade clears the saved `judge-error.txt` with the saved reward files.
- **Record real verifier and judge error reasons in saved result rows.** When `reward.json` is missing (`RewardFileNotFoundError`), `results_row` still keeps `reward.json` unlinked for standalone Harbor safety, but records in the row's `error_reason` in `results/rows.jsonl` the criterion or guard `error` entries from `verifier/reward-details.json`, else `verifier/judge-error.txt`. Only a judge error sets `error_kind = "judge"`. Any other error keeps Harbor's kind, so Harbor's retry exclusions still keep a missing reward file from rerunning the agent.
- **Forbid double-encoded JSON inside RewardKit `reasoning`.** `ethevals lint` rejects judge prompt templates and criterion descriptions that ask for JSON in or as `reasoning`, and task verifier Python that parses JSON (`json.loads` or `JSONDecoder().decode`) from `reasoning` or `judge_output`. A sentence that forbids it, JSON for the outer reply, a plain read of `judge_output`, and other formats' loaders pass.
- **Score `voting-page` with stock `{score, reasoning}` like every other judged task.** Its judge no longer returns an `unknown` decision that counted as a verifier error, and its citations are no longer checked against line ranges in the source manifest. Missing or unresolved evidence is a "no", and the reasoning cites file paths and lines in plain text. `voting-page` moves to `tests/agent_judge.py` with no `run_reward.py`, and its saved rows on the older checks hashes in `tests/regrade-from.json` regrade from their saved output.

## Considered options

- **Recover verifier crashes through `redo.json`.** That works case by case, but every verifier bug forces paying to rerun finished agents and discards valid saved workspaces.
- **Fall back to a paid agent `rerun` when an errored row lacks saved work.** Changing checks should never silently spend agent API budget on trials that already exhausted retries; keeping them `exhausted` preserves strict spend boundaries.
- **Keep `reward.json` on judge errors so `trial_rows.py` reads `JudgeError`.** A standalone `harbor run` from Hugging Face reads `reward.json` directly and would silently score a crashed judge as `0.0` instead of an error ([ADR 0011](0011-verifiers-use-rewardkit-and-criteria-run-in-the-task.md)). Reading `reward-details.json` and `judge-error.txt` from `trial_rows.py` preserves standalone Harbor safety and records the real error in the saved row.
- **Add a nested `--json-schema` monkey-patch to RewardKit 0.2.3 for `voting-page`.** RewardKit 0.2.3 has no public custom-schema hook. Moving `voting-page` onto stock `{score, reasoning}` via `agent_judge.py` removes custom verifier glue, shows plain-text reasons as each check's reason, and aligns all judged tasks on one pattern.

- **Keep `voting-page`'s `unknown` decisions and line-range citation checks.** They needed JSON inside `reasoning`, the cause of the crashes, and no other judged task asks for them.

## Known gaps

- A verifier crash that leaves neither an `error` field in `reward-details.json` nor `judge-error.txt` (for example, a shell syntax error in `test.sh`) still reports Harbor's `RewardFileNotFoundError` message; `test-stdout.txt` in the verifier archive holds the full stderr.
- Static lint patterns cannot catch obfuscated JSON parsing in arbitrary scripts; code review still checks new custom verifiers against this rule.
