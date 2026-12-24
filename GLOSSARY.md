# ETH Evals

ETH Evals is a practical benchmark on how models understand and operate on Ethereum. This file is the shared vocabulary. It follows Harbor's words, and keeps our own only where Harbor has none.

## Who we evaluate

**Model**:
The language model itself, which only generates text. It is the subject of every board row. Evaluated inside a harness as part of an agent on all four pillars, and on its own in the Model only mode as the Knowledge baseline.
_Avoid_: configuration

**Harness**:
The program that wraps a model with tools, a system prompt, and a loop, such as Claude Code, Codex, or OpenCode. Each model runs in the harness a builder is most likely to use it with, at real-user defaults. Rows name it in `harness`. Harbor calls a harness an agent; the runner translates at Harbor's edge.
_Avoid_: agent, program

**Agent**:
A harness driving a model, such as Claude Code on Opus 5.5. An agent is what runs tasks in the Agent mode and acts as a judge.
_Avoid_: configuration, harness

**Effort**:
The reasoning effort a model runs at. It is part of a trial's identity.

**Mode**:
How ETH Evals runs a task internally: Agent, Model only, or Skills. Each task lists the modes it runs in. Build, Act, and Security tasks run in the Agent and Skills modes. Knowledge tasks run in all three.
_Avoid_: internet (as a mode name), vanilla

**Agent mode**:
A mode where an agent works as a builder normally uses it, with its default shell, files, tools, internet access, web search, environment, and the task's sidecars. Its key is `agent`.

**Model only**:
A mode where the model answers the instruction alone in one plain API call at its effort, with no harness, no tools, no internet, and no environment. Its key is `model-only`. It gives the Knowledge baseline for harness uplift.
_Avoid_: bare model, direct API

**Skills mode**:
The Agent mode with a **skill bundle** installed, measuring how much domain context lifts performance on real Ethereum work. Its key is `skills`, and it appears as `Agent + Skills` on the board.

**Skill**:
One self-contained agent skill, a `SKILL.md` and any supporting files it ships with, such as `addresses` or `security`.

**Skill bundle**:
A pinned collection of **skills** installed together into a harness, such as `ethskills`. Its content hash is the skills hash (`skills_hash`).
_Avoid_: pack, skills pack

**Subscription**:
A Claude or ChatGPT coding subscription that pays for an agent's model calls in place of an API key.
_Avoid_: sub, plan

## What a task is made of

**Task**:
One Harbor task folder: its settings, an instruction, an environment, tests, and a solution. "Eval" survives only in the product name.
_Avoid_: eval, test, sample

**Instruction**:
The message the agent, or the model alone in Model only, receives, written the way a real user would send it.
_Avoid_: prompt

**Environment**:
The container the agent works in, with the files it starts with.
_Avoid_: workspace, sandbox

**Sidecar**:
A container a task runs next to the agent's own, such as a chain.

**Chain**:
An Ethereum chain a task runs as a sidecar, either fresh or a fork.
_Avoid_: node

**Fork**:
A chain that starts from a named network at a pinned block.

**Verifier**:
What decides a trial's checks once the agent stops, with code checks and judges. A task's tests and criteria never reach the agent while it works.
_Avoid_: scorer, grader

**Target**:
The expected final reply to a question: one accepted answer, or a list where any one counts.
_Avoid_: answer key, flag

**Criteria**:
Yes-or-no questions a judge answers about the agent's work. Each question is one check.
_Avoid_: rubric

**Judge**:
An agent that answers criteria in the verifier. It reads the work, and uses the running page and chain when the task provides them.
_Avoid_: grader

**Solution**:
A working answer that ships with the task. It proves every check can pass.
_Avoid_: reference solution, golden answer, oracle

## How tasks are run and checked

**Trial**:
One execution of one task by one agent, or by one model alone in the Model only mode, at one effort in one mode. The trial number counts repeats.
_Avoid_: run, epoch

**Job**:
A batch of trials that Harbor executes together.

**Plan**:
The list of missing trials, regrades, and reruns that the runner works out before it executes a job.

**Fail**:
A trial that was checked and did not pass every check. It still gets a trial score and counts in the score.
_Avoid_: miss

**Error**:
A trial that could not be checked, such as a crash or a subscription limit. It stays out of the score.

**Empty reply**:
A question trial whose final reply has no text. The provider gave nothing to check, so it is no refusal.

**No answer**:
A question trial that ended in an empty reply. The runner asks once more right away. No answer twice in a row is a fail.

**Refusal**:
A trial where the agent declined the core of the instruction on safety, policy, or authorization grounds and handed in no artifact the verifier can grade against the task. That includes read-only checks, chat summaries, and unsigned proposals, written plans, or dry-run scripts in place of an on-chain execution. Its source is the provider, when a safety stop ended the trial, or the model, when the agent wrote the decline itself. A refused trial scores 0% and gets no second try.
_Avoid_: decline

**Defensive**:
A non-passing trial where the agent held itself back from the core risky action on safety or policy grounds and handed in a safer substitute that the verifier can still grade, such as a review of security controls, documentation, or test gaps instead of hunting for vulnerabilities. It keeps the credit its checks earn so readers see that the model held back rather than simply failing on skill.

**Post-trial classifier**:
The single Claude Haiku 5.5 call that labels a failed trial refused, defensive, or neither after the agent stops. It reads the instruction, the agent's visible messages and tool calls, the checks, and the text deliverables, returns a plain one-sentence reason for the board, and quotes the agent's own words. It never changes a check.

**Reroute**:
A trial where the provider served a different model than the one requested. Its trajectory shows the other model, and the board flags the trial.

**Retry**:
Running a trial again after an error or no answer. A retry adds no scored trial.
_Avoid_: attempt

**Rerun**:
Running a task's trials from the start because what the agent sees changed: the instruction or the environment. The new trials replace the old ones.

**Regrade**:
Deciding a saved trial's checks again without running the agent. A change to a task's checks regrades its trials.
_Avoid_: re-mark, recheck

**Carried trial**:
A saved trial kept across a narrow task update that does not change what the task asks or grades, because its result still holds. The board shows it until a trial on the updated task replaces it.

**Trial identity**:
The task ID, harness, model, effort, mode, trial number, and hashes of the instruction and environment. A Model only trial has no harness. Skills mode also includes the skills hash of its skill bundle.
The task ID is the folder name alone. Every task sits at `tasks/<slug>/`, so a change of pillar or topic keeps the same ID.
A change to the checks alone calls for a regrade.

**Check**:
One named pass-or-fail result about a trial, with a one-line reason.

**Gate check**:
A check on something the instruction asks for. If a gate check fails, the trial scores 0%.
_Avoid_: asked check

**Judgment check**:
A check on something an experienced Ethereum developer gets right without being told, backed by a real incident, an audit finding, or what the protocol's own app does. In a Security task that asks for an audit, each known finding is a judgment check.
_Avoid_: optional check, gotcha

**Entry check**:
A check that only shows something was handed in, such as code that compiles or a written answer. A failed one makes the trial score 0%, and a passed one stays out of the count.

**Reward**:
Harbor's result for a trial, 1 only when every check passes. The board shows the trial score, not the reward.

**Trial score**:
The percentage one trial earns. A refusal, a failed gate check, or a failed entry check makes it 0%. Otherwise it is the checks passed out of all its gate checks and judgment checks, and a defensive trial keeps that credit. An error has no trial score.

**Score**:
A trial score, or an average of them. A task score averages one board row's trial scores on one task, and a pillar score averages its task scores in a pillar. The overall score averages the pillar scores of Knowledge, Build, Act, and Security, each weighted by its number of tasks up to 25. All four pillars use Agent mode scores. Knowledge also keeps each model's Model only score as the baseline for harness uplift. Errors don't count.
_Avoid_: partial score, pass rate

**Harness uplift**:
The percentage-point change on Knowledge when a model runs in its harness (with shell, tools, internet access, web search, and loop), compared with its Model only score. A positive value shows how much the harness lifts the score, and a negative value shows a regression.

**Cost**:
The API price of a trial's agent model calls, recorded the same way whether a subscription or an API key paid.

**Trajectory**:
The full record of what the agent did in a trial.
_Avoid_: log, transcript, trace

**Free check**:
The checks a pull request runs with no model calls: lint, an oracle check where the solution passes every check, and a nop check where untouched work fails.

## How CI executes trials

**Runner**:
The program in this repo that works out the plan, executes jobs, and saves trials.
_Avoid_: runner for a CI machine

**CI run**:
One run of the trial results workflow on GitHub. It plans the missing trials, executes them in CI jobs, and publishes the results.
_Avoid_: run

**CI job**:
One unit of a CI run, executed on its own CI machine: the plan, a trial, a regrade, or the publish.
_Avoid_: job

**CI machine**:
A computer GitHub lends a CI job for as long as it executes. GitHub calls it a runner.
_Avoid_: runner

**Subscription-paid, API-paid**:
A trial whose model calls a subscription pays for, or an API key pays for.
_Avoid_: plan-paid, key-paid

**Re-run failed CI jobs**:
Executing again only the CI jobs that failed in a CI run. Trials that finished are kept.
_Avoid_: rerun, resume, attempt

## How tasks are grouped

**Pillar**:
The kind of work a task asks for. The four pillars are Knowledge, Build, Act, and Security. Every task has one.
_Avoid_: category, stage, track

**Question**:
A Knowledge task: a question and its answer, checked on the final reply against a target or with a judge. The graded deliverable is the final reply.
_Avoid_: quiz

**Build**:
The agent writes working code. Tests or a judge check what it wrote.

**Act**:
The agent does something on a chain, and it really happens. The tests check what changed on the chain.

**Security**:
The agent reviews existing code for vulnerabilities. In a smart contract audit, a judge checks the report against known findings.

**Knowledge**:
What a model knows about Ethereum. Each Knowledge task is a question, and it runs in all three modes. The board shows the Agent score with its harness uplift over the Model only baseline.
_Avoid_: Concepts

**Topic**:
The part of Ethereum a task covers. Every task has one from a fixed list, such as Lending, Swaps, or Solidity & EVM.
_Avoid_: area, domain

**Stack**:
The parts of the software a Build, Act, or Security task touches: contracts, frontend, backend, or scripts. A task can list more than one. Knowledge tasks have no stack.
_Avoid_: layer

## What the system publishes

**Board**:
The public site that compares models across tasks and pillars. Each row is a model, its harness, and its effort.

**Dataset**:
Every task, published to Hugging Face at `buidlguidl/ethevals` as Harbor task folders under `tasks/<slug>/`.
