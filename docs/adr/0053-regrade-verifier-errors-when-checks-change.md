---
status: accepted
---

# Regrade verifier errors when checks change, surface real errors, and ban JSON-in-reasoning

A task's checks can fail because of a bug in the verifier or judge wrapper even when the agent finished cleanly and saved its work.
On `voting-page`, `run_reward.py` required the Claude Code judge to hand-encode a second JSON object inside RewardKit's plain-string `reasoning` field.
Whenever Opus omitted a nested key or closed a quote early, `validate_reply` raised `ValueError` or `JSONDecodeError`, unlinked `reward.json`, and exited non-zero.

Three runner behaviors compounded that crash:

1. **Verifier errors stayed `exhausted` across a checks fix.** `decide_saved_row` only entered the regrade route for `passed` and `failed` rows. A trial that ended with `RewardFileNotFoundError` or `judge` stayed `exhausted` even after a pull request fixed the verifier and changed `checks_hash`, forcing a paid agent rerun through `redo.json` even though the saved workspace and verifier evidence were already published.
2. **Real error reasons were hidden behind `RewardFileNotFoundError`.** Judge helpers intentionally unlink `reward.json` on failure so a standalone `harbor run` from Hugging Face does not score a judge crash as `reward: 0.0` ([ADR 0011](0011-verifiers-use-rewardkit-and-criteria-run-in-the-task.md)). Because `trial_rows.py` did not inspect `judge-error.txt` or `reward-details.json` errors when `reward.json` was missing, the board row recorded only Harbor's path message (`No reward file found at ...`).
3. **Nothing stopped a future task from double-encoding JSON inside `reasoning`.** RewardKit 0.2.3 already enforces `{score, reasoning}` through `--json-schema` with `reasoning` typed as a plain string, and the board displays each check's `reason` verbatim.

This ADR extends [ADR 0025](0025-regrade-when-only-the-checks-change.md), [ADR 0030](0030-regrade-from-saved-check-output.md), and [ADR 0045](0045-keep-unchanged-judges-in-a-saved-output-regrade.md).

## The decision

- **Regrade verifier and judge errors when `checks_hash` changes.** When a saved row has `status == "error"`, matching `instruction_hash` and `environment_hash`, a stale `checks_hash`, and `error_kind` in `{"judge", "verification", "RewardFileNotFoundError", "RewardFileEmptyError", "VerifierOutputParseError", "VerifierTimeoutError"}`, `decide_saved_row` plans a regrade using the task's normal regrade route (`evidence` via `tests/regrade-from.json`, else `judge`, `workspace`, `contract`, or `concepts`).
- **Never regrade agent errors on a checks change.** Agent-side errors (`AgentTimeoutError`, `NonZeroAgentExitCodeError`, `ApiUsageLimitError`, `AgentAuthenticationError`, `AgentSetupTimeoutError`, `CancelledError`, `execution`, and similar) remain governed by the normal retry policy and stay `exhausted` when retries are spent.
- **Never convert a verifier error into a silent agent rerun.** If an errored row cannot use `evidence` or `judge` regrade (for example, the verifier crashed before writing `checks.json` or `judge-inputs.json`, or `verifier_url` is missing), the planner falls back to `workspace` regrade when the task supports it and saved workspace artifacts exist. If no usable saved work exists, or if `@artifacts` changed or the task has no regrade kind, the row stays `exhausted`. Repeating the agent still requires an explicit `runner/redo.json` entry or `--retry-judge-error`.
- **Never reuse an errored cached judge in `regrade_checks.py`.** When replaying a saved-output regrade ([ADR 0045](0045-keep-unchanged-judges-in-a-saved-output-regrade.md)), a saved judge detail whose criteria or guard contains an `error` is never treated as cached and is always re-asked.
- **Surface real verifier and judge error reasons in `trial_rows.py`.** When `reward.json` is missing (`RewardFileNotFoundError`), `results_row` still keeps `reward.json` unlinked for standalone Harbor safety, but inspects `verifier/judge-error.txt` and any criterion or guard `error` entries in `verifier/reward-details.json`. When found, the row records that concrete message in `error_reason` (and `error_kind = "judge"` when `judge-error.txt` or a judge error in `reward-details.json` explains the failure).
- **Forbid double-encoded JSON inside RewardKit `reasoning`.** `ethevals lint` rejects task verifier Python files that call `json.loads` on RewardKit's `reasoning` or `judge_output`, and rejects judge prompt templates that ask the judge to JSON-encode an object inside `reasoning`. Tasks that need plain RewardKit judgments use stock `{score, reasoning}` through `agent_judge.py`.

## Considered options

- **Recover verifier crashes through `redo.json`.** That works case by case, but every verifier bug forces paying to rerun finished agents and discards valid saved workspaces.
- **Fall back to a paid agent `rerun` when an errored row lacks saved work.** Changing checks should never silently spend agent API budget on trials that already exhausted retries; keeping them `exhausted` preserves strict spend boundaries.
- **Keep `reward.json` on judge errors so `trial_rows.py` reads `JudgeError`.** A standalone `harbor run` from Hugging Face reads `reward.json` directly and would silently score a crashed judge as `0.0` instead of an error ([ADR 0011](0011-verifiers-use-rewardkit-and-criteria-run-in-the-task.md)). Reading `judge-error.txt` and `reward-details.json` from `trial_rows.py` preserves standalone Harbor safety and surfaces the real error on the board.
- **Add a nested `--json-schema` monkey-patch to RewardKit 0.2.3 for `voting-page`.** RewardKit 0.2.3 has no public custom-schema hook. Moving `voting-page` onto stock `{score, reasoning}` via `agent_judge.py` removes custom verifier glue, fixes raw JSON rendering on the board, and aligns all judged tasks on one pattern.

## Known gaps

- A verifier crash that leaves neither `judge-error.txt` nor an `error` field in `reward-details.json` (for example, a shell syntax error in `test.sh`) still reports Harbor's `RewardFileNotFoundError` message; `test-stdout.txt` in the verifier archive holds the full stderr.
- Static lint patterns cannot catch obfuscated JSON parsing in arbitrary scripts; code review still checks new custom verifiers against this rule.
