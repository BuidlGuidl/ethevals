---
status: accepted
---

# Install OpenCode's plugin package with the harness

OpenCode runs with our key-hiding plugin ([PR #61](https://github.com/buidlguidl/ethevals/pull/61)).
When a plugin is configured, OpenCode 1.18.33 installs the npm package `@opencode-ai/plugin` into `~/.config/opencode` as it starts, unless that folder already has `node_modules` and a `package-lock.json` that lists the package.
That install runs inside the trial's agent execution, so inside its time limit.
In the CI runs of December 2026, OpenCode trials that were not killed sat silent for 110–173 seconds before their first model call.
In two of those CI runs, 21 OpenCode trials ended with exit 137 during that silence, before any model call. Each was an error.
Task environments have 1–4 GB of memory and no swap.
In a Concepts task's environment, with 1 GB, 1 CPU, and no swap, the same start used 996 MB of process memory and the kernel's out-of-memory killer ended OpenCode after 50–70 seconds.

## The decision

- **Installing the harness puts the package in place.** After Harbor installs OpenCode, `ethevals.opencode` runs plain `npm install` of `@opencode-ai/plugin` at the installed OpenCode version in `~/.config/opencode`. That runs in Harbor's agent setup, which has its own timeout and is outside the agent's time limit.
- **OpenCode's start installs nothing.** In the same environment, OpenCode made its first model call 1.8 seconds after it started, peaked at 552 MB, and asked no package registry for anything, with the network cut.
- **The plugin is unchanged.** It still blanks `OPENROUTER_API_KEY` and `EXA_API_KEY` in the agent's shell commands.
- **A Docker check guards it.** `test_opencode_starts_without_installing_its_plugin_package` installs the harness in a Concepts task's environment, then starts OpenCode against a registry that records requests. A start that tries the install fails it.

## Results already recorded

- **No trial identity changes.** The harness and its version, the tasks, and the shared images stay the same.
- **Saved trials keep their results and are not rerun.** The slow install is recent: the agent execution of a saved OpenCode trial on a Concepts task took a median 34 seconds in October 2026, 41 in November, and 168 in December. New OpenCode trials get about the time the October and November ones had, and two to three minutes more than December's.
- **Trials that errored with exit 137 during the install** get a retry on a later CI run, like other errors.

## Considered options

- **Hide the keys without a plugin.** OpenCode 1.18.33's code starts the same install without a plugin too, in the background. And the keys must stay out of the shell some other way, which would need its own proof.
- **Raise the tasks' memory.** That changes each task's environment, so its trial identity, and reruns its saved trials. A 4 GB cap still lost 4 of 22 trials.
- **Retry a trial killed before its first model call.** It hides a fault in our setup and still loses the minutes in every trial that survives.
