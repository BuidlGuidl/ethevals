---
status: accepted
---

# Keep unchanged judges in a saved-output regrade

The swap page has 28 board trials on checks hash `sha256:4e7cfae8…`.
Its approval gate changes and a second judge adds `handles_open_approval`.
The page judge's criteria, prompt, and settings stay the same.
That judge drives a live page and chain, which a regrade from saved check output cannot start.
[ADR 0030](0030-regrade-from-saved-check-output.md) said such a regrade never reuses saved judge answers, so these trials could keep no page judge answers at all.
[ADR 0039](0039-fail-audit-trials-that-look-up-the-answers.md) already lets unchanged judges keep their answers in other regrades.

## The decision

- A regrade from saved check output keeps a judge's saved answers when that judge is unchanged, and asks every other judge.
  A judge is unchanged when its criteria file, its prompt template, the judge settings, its inputs manifest, and its file inputs match the saved trial.
  This is the same comparison other regrades already make, in one place in the runner.
- A task whose tests run RewardKit from their own `tests/run_reward.py` regrades in the runner's check step.
  That step replaces RewardKit's run with the saved-answer replay, then runs `run_reward.py`.
  The tests read `ETHEVALS_REGRADE_ITEM`, skip live steps, and recompute their code checks from saved output.
  Other tasks keep running `tests/test.sh`, and their RewardKit command goes through the same replay.
- A judge that prepares its own inputs writes `judge-inputs-<judge>.json`, as the audit lookup judge does.
  A judge new to the task has no saved manifest, so it is asked.
- The swap page names its current checks hash in `tests/regrade-from.json`.
  Its regrade recomputes the code checks from the saved swap log, keeps the page judge's three answers, and asks the approval judge.
  The approval judge reads a summary built from the saved swap log and the page captures the page judge's browser saved.
  It opens no page and reads no chain.

## Considered options

- **Rerun the page judge.** It needs the page and chain, which a saved-output regrade does not start, and a rerun makes unchanged answers drift.
- **Keep answers only for the swap page.** A task rule in shared code is the pattern ADR 0030 rejected.
- **Route the replay through a `rewardkit` wrapper for every task.** A task whose `run_reward.py` calls RewardKit would call itself through the wrapper.

## Known gaps

- The voting page also has `run_reward.py`, so its saved-output regrades now start in the check step instead of `test.sh`.
  Its `run_reward.py` calls the `rewardkit` command, which is not wrapped there, so its judge is still asked every time.
- A saved trial whose captures don't show the page after a swap that left an approval open can't be judged from saved output.
  The approval judge's reason says so, and that trial needs a live re-test through the existing single-trial path.
