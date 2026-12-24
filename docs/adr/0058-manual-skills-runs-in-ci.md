---
status: accepted
---

# Skills trials in CI runs started by hand, and off the public board

We want to know whether Ethereum skills, as builders install them, raise the scores of agents (starting with open-weight models for now).
Skills mode answers that: it is the Agent mode with a skill bundle installed.
[ADR 0020](0020-two-trials-and-model-only-runs-in-ci.md) and [ADR 0054](0054-v2-evaluation-modes.md) parked it, so no task declared it and CI never planned it.
One agent on the Knowledge, Build and Act tasks is 44 trials, too many to execute one at a time on a laptop.
The first results are an experiment, so they must not start paid trials on their own or reach the public board.

## The decision

- **The first skill bundle is `ethskills`: 21 skills from `austintgriffith/ethskills` at commit `6dfd325dceda`, unchanged.** [Its README](../../runner/skills/ethskills/README.md) lists them. We measure what a builder gets, so nobody edits a file here.
- **Evaluated Harbor agent primitives, such as skills and MCP servers, sit directly under `runner/`, one directory each.** Skill bundles go in `runner/skills/<bundle>/`, starting with `runner/skills/ethskills/`. MCP servers would later get a sibling directory, `runner/mcp/`.
  - The path marks these files as evaluated inputs. This repository's own contributor skills stay in `.agents/skills/`, and no root `skills/` directory exists for a tool to discover and load by mistake.
  - Separate directories let a later run test skills alone, MCP servers alone, or both together, for example as broader capabilities, without copying files or moving paths.
- **Every task in this repository declares `skills`.** Lint accepts a task without it. Mode declarations stay outside the instruction, environment and checks hashes, so no saved trial reruns or regrades.
- **A push to `main` still plans `agent` and `model-only` alone.** Those modes are written in the plan command of `results.yml`, and a push has no inputs that could change them.
- **A CI run started by hand can plan skills trials.** It takes four optional filters beside the budget: `modes`, `models`, `pillars` and `n_attempts`. A blank filter changes nothing. The budget gate, the retry rule and the publish CI job are unchanged.
- **A filter is a list of names, separated by commas or spaces.** `n_attempts` is one positive whole number. Bash passes each input as one quoted variable. `scripts/ci.py` splits it and refuses anything that is not a plain name, so an input can't run a command or set another option, such as the budget.
- **`--pillars` selects tasks by pillar** on `ethevals plan`, `run` and `regrade`. The plan leaves out trials already recorded for the same skills hash, so a later CI run can add Security or another model and pay only for the missing trials.
- **The public board leaves skills rows out.** The site's loader drops them unless `ETHEVALS_SHOW_SKILLS` is `1`, before it builds any page, matrix file or trial file. The rows stay in `results/rows.jsonl`. The `Agent + Skills` tab stays disabled either way.
- **Agents find the skills on their own.** Harbor copies the skill bundle into the harness's global skills folder, such as `~/.config/opencode/skills/`. The instruction and the environment stay as they are, with no hint that skills exist.

## Proof that OpenCode finds the skills

OpenCode 1.18.33 ran in a task's container with the skill bundle installed and a stand-in for the model, so nothing was paid for.
Its first request listed all 21 skills in the system prompt, beside OpenCode's own `customize-opencode`, and offered the `skill` tool.
OpenCode takes a skill's name from `SKILL.md` and ignores the folder name.
`why/SKILL.md` names itself `why-ethereum`, so it loads as `why-ethereum`, and asking for `why` returns "not found" with the list of names.
A Docker test in `runner/tests/test_opencode.py` keeps checking that OpenCode finds all 21.

## Results already recorded

- **No trial identity changes.** Agent and Model only rows keep `skills_hash: null`.
- **No saved trial reruns or regrades.** All 60 tasks keep their three hashes. Only Harbor's whole-folder task hash changes.

## Considered options

- **Plan skills trials on every push.** Each new task or model would spend budget on an experiment.
- **A separate workflow for skills trials.** It would need its own copy of the secrets, subscription limits, recorded-results check and publish CI job.
- **Keep skills rows in another file or branch.** The planner would need a second place to look for recorded trials, and showing them later would need a migration.
- **Hide skills rows in the browser.** The matrix file would still carry them.
- **Tell the agent about the skills in the instruction or an `AGENTS.md`.** That measures a hint that builders don't get.
- **Rename `why-ethereum` to match its folder.** OpenCode loads it as it is, and an edit would break the match with upstream.

## Known gaps

- **Agents may send feedback to ethskills.com.** Five skills end by asking the agent to send a one-line note through `ethskills.com/feedback/SKILL.md`. That page tells the agent to ask its user first, and a trial has no user to ask. An agent has open internet access, so it may post one anyway.
- **Skills link to live pages.** An agent can open `ethskills.com` and read a newer version than the pinned one.
- **Only OpenCode has the discovery proof.** Harbor installs the skill bundle for Claude Code and Codex too. Check each one before paying for its skills trials.
- **A push doesn't regrade skills rows.** When a task's checks change, start a CI run by hand with the `skills` mode to regrade them.
- **A changed skill bundle starts over.** The skills hash covers the whole bundle, so an edit to one skill makes every skills trial count as missing.
- **A local plan without `--modes` includes skills.** The job settings list all three modes. A run needs an explicit budget, but subscription-paid trials reserve $0, so `--budget 0` admits their skills trials too. Pass `--modes` on local runs.
