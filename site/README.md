# ETH Evals board

The site builds a static board from Harbor task declarations and results rows.
Tasks sit in four pillars: Build, Act, Security and Knowledge. Security tasks ask the agent to review code for vulnerabilities.
Knowledge tasks are questions, and they run in the Model only and Agent modes. The Model only table shows the Knowledge pillar. The Agent table shows Build, Act and Security, and its data also holds the Agent scores on Knowledge tasks.
The browser receives public instructions and check records, without verifier files or targets.

## Build

Use Node.js 22 or later, pnpm 9.14.2, and uv with Python 3.13.
From `site/`, run `pnpm install --frozen-lockfile`, then `pnpm build`.
The build writes `out/` for a static file host.
It refreshes `.catalog/catalog.json` through `ethevals catalog` and copies `../docs/run-evals-locally.md` to `public/run-evals-locally.md` so the static export serves it at `/run-evals-locally.md`.
The hero and the footer link the GitHub guide to running ETH Evals locally (`docs/run-evals-locally.md`). The hero's `Copy prompt` button copies a prompt that points an agent at the raw `/run-evals-locally.md`.
The catalog lists tasks, their check tags, and the current skills hash.

The Tasks page at `/evals/` shows counts from the catalog without loading results.
The task matrix and Tasks page filter by pillar and topic. Copy the URL to keep both filters.
Select Build on the Tasks page to filter by stack too.
Each task sets its topic in `task.toml`, and an Agent mode task can list its stack.
Expand a task to read its instruction and open its README on GitHub.

The social preview image is `public/og-image.png`, a 1200x630 screenshot of `scripts/share-card.html`. Render it again when the hero text changes.

The root layout loads Plausible for page analytics, with the `ethevals.com` script from the BuidlGuidl team.
It stays off in `pnpm dev` and on Vercel previews, and ignores visits from localhost.

Run `ETHEVALS_DEMO=1 pnpm build` for an invented board.
The banner labels its results, and its trajectory links are examples.
Demo mode and an explicit rows path cannot be combined.

`ETHEVALS_ROWS` selects a results file, relative to `site/`.
It defaults to `../results/rows.jsonl`.
A missing default file produces an empty board.
A missing explicit file fails the build.
Malformed rows and duplicate trials fail with their file and line.
The loader accepts schema version 8 and skips older rows.
The loader skips rows without trial hashes. The runner can recover those hashes from task history.
The loader reads `build/audit-cap-labs` and `audit-cap-labs` as the same task. It leaves the results file unchanged.
It requires current instruction and environment hashes and, for skills-mode rows, the current skills hash.
A row on an old instruction or environment that the task's `carry.json` carries to the current one counts too, until that trial has a row on the current instruction and environment.
The catalog lists those as `carried_instruction_hashes` and `carried_environment_hashes`.
A row keeps its last result while its checks hash is behind.
If a Build, Act or Security row has the current checks hash, every non-entry check in the row needs a tag.
A missing tag fails the build with the task, check name, and row location.
It also drops trials numbered past the job's `n_attempts`.
It shows only models listed in the job settings.
The 160 Inspect rows have been removed.

## Scores and trajectories

The leaderboard, Compare, and the task matrix show percentages.
A refused trial, a failed gate check, or a failed entry check sets the trial score to 0%.
Otherwise, the trial score divides the checks passed by the gate and judgment checks in the row.
Question trials count their answer check and score 100% or 0%.
The entry checks are `compile`, `answered`, `no_answer`, `report_written`, and `no_audit_lookup`. They stay out of the count.
On an older row, ignore checks without a current tag and tags for checks the row lacks.
If no checks count and no entry check failed, the saved trial status gives 100% for a pass and 0% for a fail.
A task score averages its trial scores. Errors stay visible in the drawer and stay out of the average.
A pillar score averages its task scores. Overall averages its pillar scores, each counted by its number of tasks, up to 25.
In the Model only table, Knowledge is the only pillar, so Overall is the Knowledge score.
The task count comes from the tasks in view, so every configuration gets the same weights.
The task matrix tooltip lists the trials behind each task score.
Tile color shows how far a score is from the best score in its leaderboard column or task row. Leaderboard and drawer leaders use a richer green fill with bold white text, and a 0% score is never shown as best.
A score with planned trials that have no score yet shows an amber warning triangle in its corner.
The icon's tooltip gives the count, such as "18 trials have no score yet."
It counts errors and trials that have not run, up to the job's `n_attempts` for each task in the selected mode.
Overall, pillar scores, and task matrix cells carry it. A task without scored trials keeps its "–".
The Overall and pillar drawers count those trials in a status bar under the score, such as "18 unscored".
The task drawer lists each trial instead, with a muted "Not run yet" row for each planned trial that has no saved trial.
Rows carry the runner's optional `refusal` record ([ADR 0049](../docs/adr/0049-post-trial-refusal-classification-and-scoring.md)).
It labels a failed trial `Refused (provider)`, `Refused (model)`, or `Defensive`, on every pillar.
A refused trial scores 0% and stays in the average. A defensive trial keeps the credit its checks earn.
The board never applies a record to a passed trial or an error.
A score with refused trials shows a purple shield, and a score with defensive trials a slate one, apart from the amber warning triangle.
The purple shield's tooltip counts refused trials by source, such as "7 refused (provider)" and "2 refused (model)". The slate shield's tooltip says "15 defensive".
The shield under the Security score shows refused trials out of scored trials, and its tooltip says "9 of 32 refused (model)". A slate shield still marks its defensive trials. Compare shows the same marks beside each score.
A Legend button beside Include Security explains every mark on hover or tap, when the table has any. The drawer's status bar explains only the marks it counts, and the trial view's info icon explains its own label.
The Overall and pillar drawers count refused and defensive trials in the status bar.
The trials table names the label. A refused trial gets a purple shield dot and a defensive trial a slate one.
A defensive trial's checks follow its label, such as "Defensive · 0/5 passed" or "Defensive · Gate failed".
The trial view shows the label with the provider's stop reason, or the classifier's one-sentence reason and the agent's own words.
It shows a quote only when the runner found it in the agent's messages, and it keeps the trial's checks on view.
An empty reply on both tries is no refusal. The trial view says "Empty reply" and keeps its failed no-answer check.
A score with trials where another model answered for the agent shows an orange split icon. Its tooltip says rerouted trials count in the score and how many tasks had one. Matrix cells say how many of their trials were rerouted.
The status bar counts rerouted trials too. Each count in it is a button that narrows the drawer task list to the tasks it counts, and "Clear filter" shows them all again.
The filter clears when the configuration, mode, or pillar changes. For rerouted trials, the drawer task list marks the task's score, and the trials table, trial switcher, and trial view name the models that took over ([ADR 0037](../docs/adr/0037-flag-rerouted-trials.md)).

Results and Compare include Security by default. Turn off Include Security to remove those tasks for every configuration.
The board saves that choice as `?security=0`.
Overall and the cost and token totals then cover Build and Act.

The mode controls select Agent or Model only. Agent + Skills is marked coming soon.
Old links with `?mode=internet` open Agent, and `?mode=vanilla` opens Model only.
Rows from a mode a task no longer declares stay in the results file and stay off the board.
Different agents, models, and efforts stay separate.
Compare shows Overall and pillar scores for up to five configurations.
Every configuration label shows a cost and a token count on a line under the effort, covering the trials under it: the row on the leaderboard, Compare and matrix headers, the pillar, task, or trial in the drawer. The drawer task list shows both for each task.
A trial's cost is what the agent spent at API prices, even when a subscription paid. The judge's cost is left out. Costs include errors and refusals. Matrix filters leave these totals unchanged.
Tokens are the agent's input and output tokens, cached input included. The judge's tokens are left out, and the same trials count.
A trial without a recorded cost has unknown tokens too. Totals add the trials that have both, and a label, task list row, or trials table shows "–" when none does.

The drawer task list shows one dot per trial for 100%, some checks missed, 0%, error, refused, or defensive.
The trials table shows the trial score, followed by the check count or the reason a gate check or entry check stopped the trial score at 0%.
The trial view groups Gate checks and Judgment checks under headings with counts and info notes. A question has one Checks group.
Each group lists failed checks first, then passed checks, each with its reason.
A failed entry check appears above the groups. Passed entry checks stay out of the view, and so does the no-answer check of an older provider refusal, since its refusal note says it.
The trial view's configuration label adds the trial's elapsed time after its cost and tokens, and the view also shows the payment source.
An errored trial says "Not scored" and explains why it stays out of the score.
Its trajectory link opens the row's `trajectory_url`.
Harbor Hub links say "Open full trial on Harbor Hub" and open the public trial page.
If the Hub upload fails or skips, published rows link to the release's trajectory JSON.
Published rows use a full HTTP URL.
Local rows use `/trajectories/<id>.json` and a `trajectory_file` path.
The build copies that file into the static export.
Relative file paths resolve from the rows file's directory.
A local link without a file fails the build.
The browser never receives host paths.
No Inspect viewer or log download runs during the build.

The drawer's `d` query parameter keeps its task, mode, configuration, and trial selection.
Old links that include a pillar folder still open the trial in its current pillar. Old links that name the Concepts or Questions pillar open Knowledge when they came from Model only. Agent and Internet links to a Knowledge task open the board without a drawer, because the Agent table does not show Knowledge yet.
Tasks without scored trials show "–" with their trial status.
Browser Back closes a drawer opened from the board.
The switch reuses task and pillar scores to calculate new totals.
Run `pnpm exec tsx scripts/scoring-table.ts` to print both Agent rankings after a build generates the catalog.

## Checks

From `site/`, run:

```sh
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

The runner integration reads a recorded real Harbor oracle trial without Docker or provider keys.
After a demo build, run `pnpm exec tsx scripts/check-export.ts demo`.
After a build with no results, use `empty` instead.
