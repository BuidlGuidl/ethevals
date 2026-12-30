# ETH Evals board

The site builds a static board from Harbor task declarations and results rows.
Tasks sit in four pillars: Knowledge, Build, Act and Security. Security tasks ask the model to review code for vulnerabilities.
Knowledge tasks are questions, and they run in both the Agent and Model only modes.
The leaderboard at `/` is one table: Model (`harness · effort`), Overall, Knowledge, Build, Act and Security, with an `Agent` | `Agent + Skills` (coming soon) bar in the toolbar and no `Model only` tab.
All four pillars show each model's harness-scored (Agent) results, and Knowledge adds a `+pp` sub-line showing harness uplift over the same model's Model only score (no harness, no tools, no internet).
An info icon in the Knowledge header, and the note under the table, explain that all four pillars run each model with a harness and that the `+pp` line shows harness uplift over the Model only baseline.
The hero, How it works, and the footer link the GitHub guide to running ETH Evals locally (`docs/run-evals-locally.md`). The `Copy prompt` buttons on the hero and How it works point agents at the skill instead (`docs/run-evals-locally/SKILL.md`), which the export serves at `/.well-known/agent-skills/run-evals-locally/SKILL.md`.
How it works leads with the four pillars, Knowledge first, then how models run (`Agent` on all four pillars, `Agent + Skills` coming soon, with Model only covered inside Knowledge), followed by plain-language scoring, checks, and board markers (`#hw-scoring`), how one trial runs, the task folder layout, the CI pipeline, and local-run / add-a-task actions.
The browser receives public instructions and check records, without verifier files or targets.

## What the browser loads

The board reaches the browser in three parts, so a page stays small as tasks and models are added.

1. **The HTML of `/` and `/compare/`** carries the leaderboard's scores, costs, tokens, and marks, with and without Security, plus the filter counts. The leaderboard, and Compare's cards and table, work from this alone.
2. **`/data/matrix.<hash>.json`** carries every task with its instruction, and every trial's score, labels, and cost. The page preloads it. The task matrix, the drawer, and Compare's shared tasks wait for it.
3. **`/data/trials/<task>.<row>.<hash>.json`** carries one model's trials on one task: checks, issues, limits, refusal reasons and quotes, and trajectory links. `<row>` is the model's place in the matrix file, with the Model only rows after the rest. The drawer fetches the file when it opens the task, and resting the pointer or keyboard focus on a cell fetches it early.

`src/standings.ts` builds the first part, `src/split.ts` writes the other two, and `src/payload.ts` defines their format. Before the page uses a file, it checks that the content matches the hash in the name, checks every value, and copies only the fields it knows.
The browser rebuilds the board from the matrix file with the same `assembleBoard` the build uses, so both reach the same scores.
Each file is named by a hash of its content, and the page or file that needs it carries that name. A page from an older build finds its file gone, or in disagreement with the page, and asks the reader to reload. A failed request offers "Try again".
On Vercel, browsers keep these files for a year without asking again, since a changed file gets a new name. The rule in [`vercel.json`](vercel.json) covers only names with a hash. It sits after `"handle": "hit"`, which limits it to files that exist, so a browser never keeps a missing one.
`pnpm build` writes the files to `public/data/`. `pnpm dev` writes them once, at the start, so restart it after changing tasks or results.
`pnpm build` fails if `out/index.html`, `out/compare/index.html` or `out/skills/index.html` goes over 250 KB. Put new per-task or per-trial data in the second or third part. X also skips link previews for pages over 2 MB.

## The skills page

`/skills/` compares `Agent` with `Agent + Skills`. It is an experiment ([ADR 0058](../docs/adr/0058-manual-skills-runs-in-ci.md)): no page links it, search engines are asked not to index it, and it stays out of the sitemap, `llms.txt`, and the Markdown pages.
Every build makes it from the Skills rows on the current skills hash, whatever `ETHEVALS_SHOW_SKILLS` says. `/` and `/compare/` keep leaving those rows out.
It pairs each model's Skills trials with its Agent trials on the same task, and a task counts for a model only when both modes have a scored trial. It keeps a trial when both modes have one with its number, even past the job's `n_attempts`, so both modes have as many trials on every task and their costs compare. The main board stops at `n_attempts`, so its Agent score can differ from this page's. Overall weights the pillars that have a pair. A build without a pair shows an empty state and writes no files.
The scorecard shows changes to a tenth of a point, rounded once from the exact scores. The task table and the task drawer show whole percentages, and their change is the difference between the two numbers shown.
Each Overall and pillar score opens a drawer with that model's totals in both modes and every task behind them, which filters to the tasks that gained, dropped, or did not change. A task there opens in the same drawer, on a history entry of its own, so the browser's Back returns to the list. Close leaves the drawer from either view.
The filters `?pillar=` and `?change=gains|drops|changed` combine. A task counts as a gain or a drop when any model's score moved that way, so it can be both.
Its files have the board's format and checks, in `/data/skills/`. One trial file holds both modes of a model's trials on a task, so the drawer needs one request.
[`src/skills.ts`](src/skills.ts) names the skill bundle behind each skills hash. When the bundle changes, add its hash there. Until then the page shows the hash alone.

## Build

Use Node.js 22 or later, pnpm 9.14.2, and uv with Python 3.13.
From `site/`, run `pnpm install --frozen-lockfile`, then `pnpm build`.
Before editing Next.js code, read the docs for the installed version in `site/node_modules/next/dist/docs/`.
The build writes `out/` for a static file host.
It also serves `public/robots.txt`, which allows every crawler, sets the Content Signals for search and AI input to `yes` and for AI training to `no`, and names `/sitemap.xml`.
It refreshes `.catalog/catalog.json` through `ethevals catalog`.
The catalog lists tasks, their check tags, and the current skills hash.

The Tasks page at `/evals/` shows counts from the catalog without loading results.
It filters by pillar, stack, and topic, and the URL keeps these filters. The text search stays out of the URL. Old links with `?mode=` still land on the catalog cleanly.
The stack filter covers every task that lists a stack, in Build, Act and Security, and hides when viewing Knowledge.
Each count applies the other filters, so a pillar count matches the tasks opened when you select it.
Each task sets its topic in `task.toml`, and an Agent mode task can list its stack.
Each row shows its pillar, topic, and stack badges. Expand a task, or all of them, to read its instruction and open its README on GitHub.
The task matrix on `/` shows the same four pillars as the leaderboard (Knowledge, Build, Act and Security) and filters by pillar and topic. Its Knowledge rows show Agent scores and compare against the Model only baseline in each cell's tooltip.

The social preview image is `public/og-image.png`, a 1200x630 screenshot of `scripts/share-card.html`. Render it again when the hero text changes.

The root layout loads Plausible for page analytics, with the `ethevals.com` script from the BuidlGuidl team.
It stays off in `pnpm dev` and on Vercel previews, and ignores visits from localhost.

Run `ETHEVALS_DEMO=1 pnpm build` for an invented board.
The banner labels its results, and its trajectory links are examples.
Demo mode and an explicit rows path cannot be combined.

Skills mode rows stay off the board, Compare, and their files by default ([ADR 0058](../docs/adr/0058-manual-skills-runs-in-ci.md)).
Run `ETHEVALS_SHOW_SKILLS=1 pnpm build` to load the rows on the current skills hash for a local preview.
The files then carry those trials, and the `Agent + Skills` tab stays disabled.
Never set it on the public site's build.

`ETHEVALS_ROWS` selects a results file, relative to `site/`.
It defaults to `../results/rows.jsonl`.
A missing default file produces an empty board.
A missing explicit file fails the build.
Malformed rows and duplicate trials fail with their file and line.
The loader accepts schema version 8 and skips older rows.
The loader skips rows without trial hashes. The runner can recover those hashes from task history.
The loader reads `build/audit-cap-labs` and `audit-cap-labs` as the same task. It leaves the results file unchanged.
It requires current instruction and environment hashes and, for Skills mode rows, the current skills hash and `ETHEVALS_SHOW_SKILLS=1`.
A row on an old instruction or environment that the task's `carry.json` carries to the current one counts too, until that trial has a row on the current instruction and environment.
The catalog lists those as `carried_instruction_hashes` and `carried_environment_hashes`.
A row keeps its last result while its checks hash is behind.
If a Build, Act or Security row has the current checks hash, every non-entry check in the row needs a tag.
A missing tag fails the build with the task, check name, and row location.
It also drops trials numbered past the job's `n_attempts`.
It shows only models listed in the job settings.
The 160 Inspect rows have been removed.

## Files for agents

Each build writes these from the data and text the pages use ([`src/agent-files.ts`](src/agent-files.ts)). They are gitignored.

| Path | What it holds |
| --- | --- |
| `/index.md` | The leaderboard in Markdown, with each model's weights (`Open-weight` or `Closed`), scores, cost, and tokens |
| `/compare/index.md` | Compare in Markdown: weights, Overall and cost with and without Security, the model groups, and every task score |
| `/evals/index.md`, `/how-it-works/index.md` | A Markdown version of the other two pages |
| `/llms.txt` | A short index of the site for agents |
| `/.well-known/agent-skills/index.json` | The Agent Skills index, with the skill's SHA-256 digest |
| `/.well-known/agent-skills/run-evals-locally/SKILL.md` | [`../docs/run-evals-locally/SKILL.md`](../docs/run-evals-locally/SKILL.md), unchanged |
| `/.well-known/ai-catalog.json` | The Agentic Resource Discovery catalog, which lists that skill |

[`vercel.json`](vercel.json) serves a page's Markdown version when a request's `Accept` header names `text/markdown`, and sends `Vary: Accept` and the `Link` headers.
The match ignores case, and `text/markdown;q=0` keeps HTML. Both routes carry the same pattern, without lookarounds, so change them together.
It uses `routes` because Vercel checks for a static file before it applies `rewrites`, so a rewrite on `/` would always serve `index.html`.
These routes run only on Vercel. `pnpm dev` and other static hosts serve the Markdown files at their own paths.
It also redirects `/run-evals-locally.md`, where the site used to serve the guide, to the skill.
Weights and model groups come from the list behind Compare's group buttons ([`src/compare.ts`](src/compare.ts)). When you add a model from a new open-weight vendor, add the vendor there.
When you change how to run ETH Evals locally, change both the guide and the skill. `runner/tests/test_run_guide.py` checks the commands in each.
When you add a page, add it to `pagePaths` in [`src/repo.ts`](src/repo.ts), to `src/agent-files.ts`, and to `vercel.json`.
The How it works page and its Markdown version share their text in [`src/how-copy.ts`](src/how-copy.ts).

## Scores and trajectories

The leaderboard, Compare, and the task matrix show percentages.
A refused trial, a failed gate check, or a failed entry check sets the trial score to 0%.
Otherwise, the trial score divides the checks passed by the gate and judgment checks in the row.
Question trials count their answer check and score 100% or 0%.
The entry checks are `compile`, `answered`, `no_answer`, `report_written`, and `no_audit_lookup`. They stay out of the count.
On an older row, ignore checks without a current tag and tags for checks the row lacks.
If no checks count and no entry check failed, the saved trial status gives 100% for a pass and 0% for a fail.
A task score averages its trial scores. Errors stay visible in the drawer and stay out of the average.
A pillar score averages its task scores. Overall averages its pillar scores, each counted by its number of tasks, up to 25 ([ADR 0035](../docs/adr/0035-weight-overall-by-pillar-task-count.md)).
All four pillars use Agent mode scores in Overall, spend, and marks; Knowledge keeps each model's Model only score alongside for harness uplift and drawer comparison.
The task count comes from the tasks in view, so every model row gets the same weights.
The task matrix tooltip lists the trials behind each task score. Every matrix cell and mark shares one tooltip (`components/matrix-tooltip.tsx`).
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
The shield under the Security score shows refused trials out of scored trials, and its tooltip says "9 of 32 refused (model)". A slate shield still marks its defensive trials. Compare shows the same corner marks and Security ratio on its score tiles.
A Legend button beside Include Security explains every mark on hover or tap, when the table has any. The drawer's status bar explains only the marks it counts, and the trial view's info icon explains its own label.
The Overall and pillar drawers count refused and defensive trials in the status bar.
The trials table names the label. A refused trial gets a purple shield dot and a defensive trial a slate one.
A defensive trial's checks follow its label, such as "Defensive · 0/5 passed" or "Defensive · Gate failed".
The trial view shows the label with the provider's stop reason, or the classifier's one-sentence reason and the agent's own words.
It shows a quote only when the runner found it in the agent's messages, and it keeps the trial's checks on view.
An empty reply on both tries is no refusal. The trial view says "Empty reply" and keeps its failed no-answer check.
A score with trials where another model answered for the agent shows an orange split icon. Its tooltip says rerouted trials count in the score and how many tasks had one. Matrix cells say how many of their trials were rerouted.
The status bar counts rerouted trials too. Each count in it is a button that narrows the drawer task list to the tasks it counts, and "Clear filter" shows them all again.
The filter clears when the model row, mode, or pillar changes. For rerouted trials, the drawer task list marks the task's score, and the trials table, trial switcher, and trial view name the models that took over ([ADR 0037](../docs/adr/0037-flag-rerouted-trials.md)).

Results includes Security by default. Turn off Include Security to remove those tasks for every model.
The board saves that choice as `?security=0`.
Overall and the cost and token totals then cover Knowledge, Build and Act.

The board keeps `agent` and `model-only` as internal task modes, while `/` shows `Agent` beside a coming-soon `Agent + Skills` tab and no `Model only` tab. Old links with `?mode=` or `?evals=`, such as `?mode=vanilla`, `?mode=model-only` or `?mode=internet`, open the same board.
Open a Knowledge score to compare the model's harness score against its Model only baseline in the drawer.
The Knowledge drawer header shows the harness score, the `Harness uplift` delta with an info icon, and the Model only baseline, followed by outcome filter pills (`All`, `Uplifted`, `Regressed`, `Failed in Model only`, `Missed in both`, and `Passed in both`).
Each Knowledge row uses the same native row and heat-chip layout as Build, Act and Security, placing a compact `+N` / `−N` corner delta inside the heat-chip only when the harness changed the task score.
A question opens two trials tables, `With <Harness>` first and `Model only` second, with each mode's score and spend in its table header. The instruction comes first, as on every task. A trial opens in its own mode, and its switcher stays in that mode.
The Overall drawer renders all four pillars with the same uniform native task rows and no stray mode labels.
Rows from a mode a task no longer declares stay in the results file and stay off the board.
Each row is a model, its harness, and its effort; a model in two harnesses gets two rows.
Compare shows ranked cards, a heat-tile table, and a collapsible shared-vs-excluded breakdown for two or more models.
It toggles any pillar in Overall (`?knowledge=0`, `?build=0`, `?act=0`, `?security=0`; old `?concepts=0` and `?questions=0` turn off Knowledge), offers quick presets and a model filter, and can limit scores to tasks where every selected model has a scored, non-refused trial (`?shared=1`).
Select Overall or a pillar name in the table to sort the models by that score. The cards stay ranked by Overall.
Like `/`, Compare scores all four pillars in each model's harness and shows Knowledge harness uplift over the Model only baseline (scoped to shared Knowledge tasks when `?shared=1`).
Every model label shows a cost and a token count on a line under the effort, covering the trials under it: the row on the leaderboard, Compare and matrix headers, and the pillar, task, or trial in the drawer (Knowledge pillar and question headers show each mode's spend in their comparison cards and table headers instead). The drawer task list shows both for each task.
A trial's cost is what the agent spent at API prices, even when a subscription paid. The judge's cost is left out. Costs include errors and refusals. Matrix filters leave these totals unchanged.
Tokens are the agent's input and output tokens, cached input included. The judge's tokens are left out, and the same trials count.
A trial without a recorded cost has unknown tokens too. Totals add the trials that have both, and a label, task list row, or trials table shows "–" when none does.

The drawer task list shows one dot per trial for 100%, some checks missed, 0%, error, refused, or defensive.
On a phone, the trials table puts each trial's time, tokens and cost under its number.
In the trial view, the left and right arrow keys switch trials.
The trials table shows the trial score, followed by the check count or the reason a gate check or entry check stopped the trial score at 0%.
The trial view groups Gate checks and Judgment checks under headings with counts and info notes. A question has one Checks group.
Each group lists failed checks first, then passed checks, each with its reason.
A failed entry check appears above the groups. Passed entry checks stay out of the view, and so does the no-answer check of an older provider refusal, since its refusal note says it.
The trial view's model label adds the trial's elapsed time after its cost and tokens, and the view also shows the payment source.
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

The drawer's `d` query parameter keeps its task, mode, model row, and trial selection.
A Knowledge trial link adds `trialMode`, `model-only` or `agent`. Without it, an older Agent or Internet trial link opens the Agent trial.
Old links that include a pillar folder still open the trial in its current pillar. Old links that name the Concepts or Questions pillar open Knowledge. Agent and Internet links to a Knowledge task open its comparison drawer, and Model only and Vanilla links open its Model only drawer.
Tasks without scored trials show "–" with their trial status.
Browser Back closes a drawer opened from the board.
The switch reuses task and pillar scores to calculate new totals.
Run `pnpm exec tsx scripts/scoring-table.ts` to print the leaderboard rankings, with and without Security, after a build generates the catalog.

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
After a build with no results, use `empty` instead. After a build with the published results, use `results`.
It reads the exported pages and data files as the browser does, and compares every task, model, and trial with the source board.
