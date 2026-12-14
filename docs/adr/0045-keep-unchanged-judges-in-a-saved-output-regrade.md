---
status: accepted
---

# Keep unchanged judges in a saved-output regrade

The swap page has 26 board trials on checks hash `sha256:4e7cfae8…`.
Its approval gate changes and a second judge adds `handles_open_approval`.
The page judge's criteria, prompt, and settings stay the same.
That judge drives a live page and chain, which a regrade from saved check output cannot start.
[ADR 0030](0030-regrade-from-saved-check-output.md) said such a regrade never reuses saved judge answers, so these trials could keep no page judge answers at all.
[ADR 0039](0039-fail-audit-trials-that-look-up-the-answers.md) already lets unchanged judges keep their answers in other regrades.

## The decision

- A regrade from saved check output keeps a judge's saved answers when that judge is unchanged, and asks every other judge.
  A judge is unchanged when its criteria file, its prompt, its settings (`tests/<judge>-settings.json`, else `tests/judge-settings.json`), the judge identity, its inputs manifest, and its file inputs match the saved trial.
  A prompt template rendered at run time, such as `prompt-rendered.md`, is compared through the file it is rendered from, `prompt.md`.
  The planner and the replay take these files from one function in the runner.
- A judge that needs a live page or chain never runs from saved output.
  A row on a named hash whose live judge changed is planned on the task's own route instead: a workspace regrade, which runs that judge on the saved workspace ([ADR 0029](0029-regrade-pages-from-saved-work.md)), or a rerun.
  If a saved-output regrade still meets a changed live judge, it fails with an error naming it, and the saved row stays as it was.
- A task whose tests run RewardKit from their own `tests/run_reward.py` regrades in the runner's check step.
  That step replaces RewardKit's run with the saved-answer replay, then runs `run_reward.py`.
  For a saved-output item, the tests read `ETHEVALS_REGRADE_ITEM`, skip live steps, and recompute their code checks from saved output.
  A workspace regrade item runs the live path, page judge included.
  Other tasks keep running `tests/test.sh`, and their RewardKit command goes through the same replay.
- A judge that prepares its own inputs writes `judge-inputs-<judge>.json`, as the audit lookup judge does.
  A judge new to the task has no saved manifest, so it is asked.
- The swap page names its current checks hash in `tests/regrade-from.json`.
  Its regrade recomputes the code checks from the saved swap log, keeps the page judge's three answers, and asks the approval judge.
  The approval judge reads a summary built from the saved swap log and the page captures the page judge's browser saved.
  It opens no page and reads no chain.
  Tuning the approval judge later means naming the then-current checks hash in `tests/regrade-from.json`.

## Considered options

- **Rerun the page judge.** It needs the page and chain, which a saved-output regrade does not start, and a rerun makes unchanged answers drift.
- **Keep answers only for the swap page.** A task rule in shared code is the pattern ADR 0030 rejected.
- **Route the replay through a `rewardkit` wrapper for every task.** A task whose `run_reward.py` calls RewardKit would call itself through the wrapper.

## Consequences

- Treasury and voting saved-output regrades keep unchanged judges too.
  Treasury's `test.sh` calls the wrapped `rewardkit` command, and voting's `run_reward.py` calls RewardKit's run, which the check step replaces.
  Voting now skips `test.sh` in these regrades.
  Its regrade branch there only logs which credential the judge uses and locks the test folders, and no agent code runs in a regrade.
  The judge helper still refuses to start without a credential.

## Known gaps

- A saved swap page trial whose captures don't show the page after a failed swap that left an approval open can't be judged from saved output.
  Its regrade fails with an error naming the trial and the swap, and the trial goes on the redo list.
- The saved logs don't record when the page cancelled a swap after the price moved.
  That swap's captures start at its last transaction, so they can include the review step before the cancel.
